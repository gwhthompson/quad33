#!/usr/bin/env bun
/**
 * check:deck-values — deck-vs-board component-value divergence gate.
 *
 * The SPICE acceptance suite is this project's only electrical validation surface: there is no
 * bench verification before fabrication, so every performance claim closes in simulation.
 * That makes one failure mode uniquely dangerous — a deck that models values the board no longer
 * carries. The suite stays green while certifying a circuit that is not the one being fabbed.
 *
 * It has happened twice and was caught both times only by a HAND docs-sweep:
 *   • amplifier-supply-rejection.cir modelled the pre-ADR-036 4.7/9.4 µF amp coupling pair;
 *   • tape-adapter-streamer-response.cir modelled 1.5 µF where the board ships 0.47 µF.
 * (2026-07-17 adversarial review §6; both fixed in the 2026-07-18 sweep.) Nothing structural
 * covered the class — it was the top residual in the defect-class register.
 *
 * WHAT IT DOES
 *   1. Enumerates the deck set at RUN time from simulation/spice/acceptance.yaml (never
 *      hardcoded — the THD decks were split mid-development and the set moves).
 *   2. Extracts every R/C/L device from each deck.
 *   3. Resolves each to board refdes via simulation/spice/deck-board-map.yaml — the machine-
 *      readable bridge over the 2026-07-08 refdes rename. Mapping is per (deck, element): the
 *      rename REUSED R8/R9/C8 for different parts than the design symbols of the same spelling,
 *      so name-matching would compare the wrong parts and pass.
 *   4. Compares values. A group of refdes combines by `sum` (parallel caps) or `parallel`
 *      (parallel resistors); every declared group must match, so an L/R pair also proves channel
 *      symmetry.
 *
 * DISPOSITIONS
 *   match                → silent
 *   divergence declared  → `deliberate-envelope` asserts a DIRECTION (deck higher/lower than
 *                          board). The envelope claim is itself checked: if the board moves past
 *                          it, the conservatism argument is refuted and this HARD-fails.
 *                          `legacy-relative` / deck-level `legacy` → soft, visible, never silent.
 *   undeclared mismatch  → HARD. This is the class the gate exists for.
 *   undeclared element   → soft (census visibility, same philosophy as the defect registry)
 *   stale manifest entry → hard (a mapping claim that is no longer true)
 *   unresolvable value   → visible SKIP, never a silent pass
 *
 *   bun run scripts/check-deck-values.ts [--deck <file>] [--manifest <path>] [--boards-dir <path>]
 *
 * Exit 0 pass / 1 hard fails / 2 harness error.
 * Sidecar: dist/check-deck-values-result.json (Zod-validated, uniform structural-gate shape).
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { dirname, isAbsolute, join, relative } from "node:path"
import { parse as parseYaml } from "yaml"
import { z } from "zod"
import { extractDeckDevices, formatValue, parseSpiceValue, valuesMatch } from "./lib/spice-value.ts"

const projectRoot = process.cwd()
const distDir = join(projectRoot, "dist")
const sidecarPath = join(distDir, "check-deck-values-result.json")

const abs = (p: string) => (isAbsolute(p) ? p : join(projectRoot, p))

export type DeckValuesOptions = {
  manifestPath?: string
  acceptancePath?: string
  boardsDir?: string
  deckDir?: string
  deckFilter?: string
  /** Throw instead of process.exit, so callers (selftest) can assert on failures. */
  throwOnHarnessError?: boolean
}

// --------------------------------------------------------------------- schema
/**
 * A declared divergence is a claim, and each kind is a DIFFERENT claim:
 *   deliberate-envelope — "the deck bounds the board" → must state a checkable `direction`.
 *   reference-condition — "the deck replicates an external test condition" → no direction is
 *                         meaningful (it is not a bound), but the citation must name the
 *                         condition, so it can never be used as a blanket exemption.
 *   legacy-relative     — "this deck is stale by design; its verdict is comparative".
 * The refines below make the schema itself reject a malformed claim: an envelope with no
 * direction is unfalsifiable, and a reference-condition with a direction is a category error.
 */
const divergenceSchema = z
  .strictObject({
    kind: z.enum(["deliberate-envelope", "legacy-relative", "reference-condition"]),
    direction: z.enum(["higher", "lower", "any"]).optional(),
    rationale: z.string().min(1),
    citation: z.string().min(1),
  })
  .refine((d) => d.kind !== "deliberate-envelope" || (d.direction !== undefined && d.direction !== "any"), {
    message: "`deliberate-envelope` must state a direction of higher|lower — an envelope with no direction (or `any`) is unfalsifiable",
  })
  .refine((d) => d.kind !== "reference-condition" || d.direction === undefined, {
    message: "`reference-condition` claims a match to an external test condition, not a bound — remove `direction`",
  })

const elementSchema = z.strictObject({
  board: z.string().optional(),
  design: z.string().optional(),
  groups: z.array(z.array(z.string()).min(1)).min(1),
  combine: z.enum(["sum", "parallel"]).optional(),
  divergence: divergenceSchema.optional(),
})

/**
 * An exempt row excuses a deck element from board comparison. Two forms:
 *   legacy string          — free-text reason only. Load-bearing on NOTHING (the reason is never
 *                            read); every such row is surfaced as soft `exempt-uncited`, because
 *                            three 2026-08-07 review findings walked through exactly this hole
 *                            (chassis loads with no source: a 53×-wrong pop-deck load, a 100 kΩ
 *                            "pot" that exists in no Quad pot list, a stale Fosi model).
 *   {reason, source}       — the citable form: `source` names where the value/claim comes from
 *                            (TONE.cir line, supplement line, design note, measured).
 */
const exemptRowSchema = z.union([
  z.string().min(1),
  z.strictObject({ reason: z.string().min(1), source: z.string().min(1) }),
])

const blockSchema = z.strictObject({
  description: z.string().optional(),
  board: z.string().optional(),
  source: z.string().optional(),
  elements: z.record(z.string(), elementSchema).optional(),
  exempt: z.record(z.string(), exemptRowSchema).optional(),
})

const deckSchema = z.strictObject({
  file: z.string().min(1),
  uses: z.array(z.string()).optional(),
  elements: z.record(z.string(), elementSchema).optional(),
  exempt: z.record(z.string(), exemptRowSchema).optional(),
  note: z.string().optional(),
  legacy: z
    .strictObject({
      rationale: z.string().min(1),
      citation: z.string().min(1),
      board_backed_pattern: z.string().optional(),
    })
    .optional(),
})

const manifestSchema = z.strictObject({
  version: z.literal(1),
  mpn_values: z.record(
    z.string(),
    z.strictObject({
      resistance: z.union([z.string(), z.number()]).optional(),
      capacitance: z.union([z.string(), z.number()]).optional(),
      source: z.string().min(1),
      /**
       * PERMANENT rows are the part's ONLY machine-readable value anywhere — they must survive
       * the post-rebuild trim pass that removes rows made redundant once a board declares its
       * own value. Without this flag a trim pass reading only "is the board carrying a value
       * now?" would delete exactly the rows that cannot be recovered.
       */
      permanent: z.boolean().optional(),
    }),
  ),
  blocks: z.record(z.string(), blockSchema),
  decks: z.array(deckSchema).min(1),
  /**
   * Board-side omission census (2026-08-09). The value-comparison half of this gate can only see
   * elements a deck CONTAINS — a deck that simply omits a board network passes silently (the
   * 2026-08-07 review's third finding class: v5_endtoend omitted the entire preamp output
   * network). This section closes the other direction: every R/C refdes on every board must be
   * referenced by ≥1 deck mapping OR be listed here with its reason (decoupling, stitch-adjacent,
   * digital, protection…). Keys are EXPLICIT refdes — no patterns, so a NEW board part is a soft
   * finding until a human classifies it (same fail-closed philosophy as check:pin-connections).
   */
  unmodelled: z.record(z.string(), z.record(z.string(), z.string().min(1))).optional(),
  census: z.strictObject({
    decks: z.number().int(),
    blocks: z.number().int(),
    mpn_values: z.number().int(),
    /**
     * Pinned OUTCOME counts, optional (fixture manifests omit them). Without these only the
     * manifest's own shape is pinned, so a change in how elements RESOLVE — the imports swap
     * moving a part from mpn_values to its netlist value, a deck gaining an element, a
     * previously-matching row flipping to a divergence — lands silently and is diffed against
     * a human's memory of "it was 489/483/6". Enforced only on FULL runs (no --deck filter).
     */
    comparisons: z.number().int().optional(),
    matched: z.number().int().optional(),
    declared_divergences: z.number().int().optional(),
    skips: z.number().int().optional(),
  }),
})

type Severity = "hard" | "soft"
type Finding = { deck: string; element: string; rule: string; severity: Severity; message: string }
export type DeckValuesResult = {
  findings: Finding[]
  skips: { deck: string; element: string; reason: string }[]
  deckFiles: string[]
  decksScanned: number
  elementsChecked: number
  matched: number
  declaredDivergences: number
  undeclaredElements: number
  unmodelledBoardElements: number
  hardFails: number
  softFails: number
}

/** The whole scan, importable so check-gates-selftest can drive it on fixtures. */
export function checkDeckValues(opts: DeckValuesOptions = {}): DeckValuesResult {
  const manifestPath = abs(opts.manifestPath ?? "simulation/spice/deck-board-map.yaml")
  const acceptancePath = abs(opts.acceptancePath ?? "simulation/spice/acceptance.yaml")
  const boardsDir = abs(opts.boardsDir ?? "dist/boards/tscircuit")
  const deckDir = abs(opts.deckDir ?? "simulation/spice")
  const deckFilter = opts.deckFilter
  const findings: Finding[] = []
  const skips: { deck: string; element: string; reason: string }[] = []
  const add = (severity: Severity, deck: string, element: string, rule: string, message: string) =>
    findings.push({ deck, element, rule, severity, message })

  function bail(message: string): never {
    if (opts.throwOnHarnessError) throw new Error(`check:deck-values: ${message}`)
    console.error(`check:deck-values harness error: ${message}`)
    process.exit(2)
  }

  // --------------------------------------------------------------------- inputs
  if (!existsSync(manifestPath)) bail(`manifest not found: ${relative(projectRoot, manifestPath)}`)
  if (!existsSync(acceptancePath)) bail(`acceptance manifest not found: ${relative(projectRoot, acceptancePath)}`)

  const parsedManifest = manifestSchema.safeParse(parseYaml(readFileSync(manifestPath, "utf8")))
  if (!parsedManifest.success) {
    const detail = parsedManifest.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ")
    if (opts.throwOnHarnessError) throw new Error(`deck-board map schema invalid: ${detail}`)
    console.error(`✗ deck-board map schema invalid (${relative(projectRoot, manifestPath)}):\n   ${detail}`)
    process.exit(1)
  }
  const manifest = parsedManifest.data

  /** Deck set at RUN time. The THD split landed mid-development; never hardcode. */
  let deckFiles: string[]
  try {
    const acc = parseYaml(readFileSync(acceptancePath, "utf8"))
    deckFiles = (acc?.tests ?? []).map((t: any) => t.file).filter((f: unknown): f is string => typeof f === "string")
  } catch (err) {
    bail(`cannot read acceptance.yaml: ${err instanceof Error ? err.message : String(err)}`)
  }
  if (deckFiles.length === 0) bail("acceptance.yaml declares no decks")

  /** Board values: SI fields when present, else the manifest's MPN table. */
  type BoardPart = { value: number | null; unit: string; via: string }
  const boardCache = new Map<string, Map<string, BoardPart>>()
  function boardParts(board: string): Map<string, BoardPart> {
    const hit = boardCache.get(board)
    if (hit) return hit
    const p = join(boardsDir, board, "circuit.json")
    const m = new Map<string, BoardPart>()
    if (!existsSync(p)) {
      boardCache.set(board, m)
      return m
    }
    const cj = JSON.parse(readFileSync(p, "utf8"))
    for (const e of cj) {
      if (e?.type !== "source_component" || typeof e.name !== "string") continue
      if (typeof e.resistance === "number") {
        m.set(e.name, { value: e.resistance, unit: "Ω", via: "netlist" })
      } else if (typeof e.capacitance === "number") {
        m.set(e.name, { value: e.capacitance, unit: "F", via: "netlist" })
      } else if (typeof e.manufacturer_part_number === "string" && manifest.mpn_values[e.manufacturer_part_number]) {
        const row = manifest.mpn_values[e.manufacturer_part_number]!
        const rv = row.resistance !== undefined ? parseSpiceValue(String(row.resistance)) : null
        const cv = row.capacitance !== undefined ? parseSpiceValue(String(row.capacitance)) : null
        m.set(e.name, rv !== null ? { value: rv, unit: "Ω", via: `mpn:${e.manufacturer_part_number}` }
          : { value: cv, unit: "F", via: `mpn:${e.manufacturer_part_number}` })
      } else {
        // Present on the board but carrying no machine-readable value anywhere.
        m.set(e.name, { value: null, unit: "", via: "no-value-in-netlist" })
      }
    }
    boardCache.set(board, m)
    return m
  }

  function combineGroup(vals: number[], mode: "sum" | "parallel"): number {
    if (mode === "parallel") return 1 / vals.reduce((s, v) => s + 1 / v, 0)
    return vals.reduce((s, v) => s + v, 0)
  }

  // --------------------------------------------------------------------- main scan
  let decksScanned = 0
  let elementsChecked = 0
  let matched = 0
  let declaredDivergences = 0
  let undeclaredElements = 0

  const targets = deckFiles.filter((f) => !deckFilter || f === deckFilter || f === `${deckFilter}.cir`)

  for (const deckFile of targets) {
    const deckPath = join(deckDir, deckFile)
    const decl = manifest.decks.find((d) => d.file === deckFile)

    if (!existsSync(deckPath)) {
      // Deck vanished between acceptance.yaml and disk — the C5 split did exactly this. Soft +
      // visible: it is a suite-consistency problem, not a board defect, and re-running re-enumerates.
      add("soft", deckFile, "(deck)", "deck-missing",
        `declared in acceptance.yaml but not on disk at ${relative(projectRoot, deckPath)} — re-enumerate`)
      continue
    }
    if (!decl) {
      add("soft", deckFile, "(deck)", "deck-undeclared",
        `deck is in acceptance.yaml but has no entry in ${relative(projectRoot, manifestPath)} — its values are UNCHECKED`)
      continue
    }

    decksScanned++
    const devices = extractDeckDevices(readFileSync(deckPath, "utf8"))

    // Merge block-provided elements/exempts under the deck's own (deck wins).
    const elements: Record<string, z.infer<typeof elementSchema>> = {}
    const exempt: Record<string, string> = {}
    let blockBoard: Record<string, string> = {}
    for (const blockName of decl.uses ?? []) {
      const b = manifest.blocks[blockName]
      if (!b) {
        add("hard", deckFile, "(deck)", "block-missing", `uses unknown block "${blockName}"`)
        continue
      }
      for (const [k, v] of Object.entries(b.elements ?? {})) {
        elements[k] = v
        if (b.board) blockBoard[k] = b.board
      }
      for (const [k, v] of Object.entries(b.exempt ?? {})) exempt[k] = typeof v === "string" ? v : v.reason
    }
    for (const [k, v] of Object.entries(decl.elements ?? {})) elements[k] = v
    for (const [k, v] of Object.entries(decl.exempt ?? {})) exempt[k] = typeof v === "string" ? v : v.reason

    const legacyRe = decl.legacy?.board_backed_pattern ? new RegExp(decl.legacy.board_backed_pattern) : null
    const seen = new Set<string>()

    for (const dev of devices) {
      seen.add(dev.name)
      if (exempt[dev.name] !== undefined) continue

      const el = elements[dev.name]
      if (!el) {
        // A legacy deck absorbs its own substrate under one declaration.
        if (decl.legacy && (!legacyRe || legacyRe.test(dev.name))) continue
        undeclaredElements++
        add("soft", deckFile, dev.name, "element-undeclared",
          `deck element ${dev.name} = ${dev.rawValue} is neither mapped nor exempted — its value is UNCHECKED`)
        continue
      }

      const deckVal = parseSpiceValue(dev.rawValue)
      if (deckVal === null) {
        skips.push({ deck: deckFile, element: dev.name, reason: `deck value "${dev.rawValue}" is not a literal (parameter or expression)` })
        continue
      }

      const board = el.board ?? blockBoard[dev.name]
      if (!board) {
        add("hard", deckFile, dev.name, "board-unresolved", `mapped element has no board (set caught_by board or a block board)`)
        continue
      }
      const parts = boardParts(board)
      if (parts.size === 0) {
        skips.push({ deck: deckFile, element: dev.name, reason: `board "${board}" has no built circuit.json under ${relative(projectRoot, boardsDir)}` })
        continue
      }

      const mode = el.combine ?? "sum"
      let unresolved = false
      for (const group of el.groups) {
        const vals: number[] = []
        for (const refdes of group) {
          const part = parts.get(refdes)
          if (!part) {
            add("hard", deckFile, dev.name, "refdes-missing",
              `manifest maps ${dev.name} → ${board}.${refdes}, which is not on the board — the mapping is stale`)
            unresolved = true
            break
          }
          if (part.value === null) {
            skips.push({ deck: deckFile, element: dev.name, reason: `${board}.${refdes} carries no machine-readable value (${part.via}); add an mpn_values row to check it` })
            unresolved = true
            break
          }
          vals.push(part.value)
        }
        if (unresolved) break

        elementsChecked++
        const boardVal = combineGroup(vals, mode)
        const label = `${dev.name}${el.design ? ` (design ${el.design})` : ""} → ${board}.${group.join("‖")}`

        if (valuesMatch(deckVal, boardVal)) {
          if (el.divergence?.kind === "deliberate-envelope") {
            // The envelope claimed a strict inequality; equality means the premise moved.
            add("hard", deckFile, dev.name, "envelope-collapsed",
              `${label}: declared a ${el.divergence.direction} envelope but deck and board now agree at ${formatValue(deckVal)} — the conservatism claim no longer describes reality. Re-adjudicate the declaration. Citation: ${el.divergence.citation}`)
          } else {
            matched++
          }
          continue
        }

        // Values differ.
        if (!el.divergence) {
          add("hard", deckFile, dev.name, "value-divergence",
            `${label}: deck models ${formatValue(deckVal)} but the board carries ${formatValue(boardVal)} — the deck is validating a circuit that is not the one being fabbed`)
          continue
        }
        if (el.divergence.kind === "legacy-relative") {
          declaredDivergences++
          add("soft", deckFile, dev.name, "legacy-divergence",
            `${label}: deck ${formatValue(deckVal)} vs board ${formatValue(boardVal)} — declared legacy-relative. ${el.divergence.citation}`)
          continue
        }
        if (el.divergence.kind === "reference-condition") {
          // Not a bound, so there is nothing to check directionally — the claim is that the deck
          // reproduces a NAMED external condition, and the citation is what makes it auditable
          // rather than a blanket exemption (the schema requires one).
          declaredDivergences++
          add("soft", deckFile, dev.name, "reference-condition",
            `${label}: deck ${formatValue(deckVal)} vs board ${formatValue(boardVal)} — deck deliberately replicates an external reference condition, NOT the board. ${el.divergence.citation}`)
          continue
        }
        // deliberate-envelope: the DIRECTION is the checkable claim.
        const dir = el.divergence.direction ?? "any"
        const ok = dir === "any" || (dir === "higher" ? deckVal > boardVal : deckVal < boardVal)
        if (ok) {
          declaredDivergences++
          add("soft", deckFile, dev.name, "declared-envelope",
            `${label}: deck ${formatValue(deckVal)} ${dir === "higher" ? ">" : "<"} board ${formatValue(boardVal)} — declared conservative envelope holds. ${el.divergence.citation}`)
        } else {
          add("hard", deckFile, dev.name, "envelope-violated",
            `${label}: declared a "${dir}" conservative envelope, but deck ${formatValue(deckVal)} is NOT ${dir} than board ${formatValue(boardVal)} — the deck is no longer a bound on the shipped board. Citation: ${el.divergence.citation}`)
        }
      }
    }

    // Stale manifest entries: a mapping that names an element the deck no longer has.
    for (const name of Object.keys(elements)) {
      if (seen.has(name)) continue
      // Block-provided elements legitimately go unused when a deck omits part of a block.
      if (!(decl.elements ?? {})[name]) continue
      add("hard", deckFile, name, "manifest-stale",
        `manifest maps element ${name} for this deck, but the deck no longer contains it — the mapping is stale (renamed or removed)`)
    }
  }

  // ------------------------------------------------------------ exempt citations (2026-08-09)
  // String-form exempt rows are surfaced once per ROW (at the block/deck that declares them, not
  // per consuming deck — a shared block row is one yaml edit, so it is one finding).
  for (const [blockName, b] of Object.entries(manifest.blocks)) {
    for (const [k, v] of Object.entries(b.exempt ?? {})) {
      if (typeof v === "string") {
        add("soft", `(block ${blockName})`, k, "exempt-uncited",
          `exempt row is a bare reason ("${v}") with no source citation — an uncited exemption asserts nothing checkable. Convert to {reason, source}.`)
      }
    }
  }
  for (const d of manifest.decks) {
    for (const [k, v] of Object.entries(d.exempt ?? {})) {
      if (typeof v === "string") {
        add("soft", d.file, k, "exempt-uncited",
          `exempt row is a bare reason ("${v}") with no source citation — an uncited exemption asserts nothing checkable. Convert to {reason, source}.`)
      }
    }
  }

  // ------------------------------------------------------- board omission census (2026-08-09)
  // The inverse direction of the value scan: which board R/C appear in NO deck mapping?
  let unmodelledElements = 0
  {
    // Coverage set from the manifest DECLARATIONS (not the scan) — a mapping row covers its
    // refdes even when its deck is currently missing from disk.
    const covered = new Map<string, Set<string>>()
    const cover = (board: string | undefined, el: z.infer<typeof elementSchema>) => {
      if (!board) return
      const set = covered.get(board) ?? new Set<string>()
      for (const group of el.groups) for (const refdes of group) set.add(refdes)
      covered.set(board, set)
    }
    for (const b of Object.values(manifest.blocks)) {
      for (const el of Object.values(b.elements ?? {})) cover(el.board ?? b.board, el)
    }
    for (const d of manifest.decks) {
      const blockBoards: Record<string, string> = {}
      for (const blockName of d.uses ?? []) {
        const b = manifest.blocks[blockName]
        if (!b?.board) continue
        for (const name of Object.keys(b.elements ?? {})) blockBoards[name] = b.board
      }
      for (const [name, el] of Object.entries(d.elements ?? {})) cover(el.board ?? blockBoards[name], el)
    }

    // Board set = the built boards on disk (panel is a merge artifact of the five — skip it).
    let boardDirs: string[] = []
    try {
      boardDirs = readdirSync(boardsDir, { withFileTypes: true })
        .filter((d: any) => d.isDirectory() && d.name !== "panel" && existsSync(join(boardsDir, d.name, "circuit.json")))
        .map((d: any) => d.name)
    } catch {
      boardDirs = []
    }
    const REFDES_RC = /^[RC]\d+$/
    for (const board of boardDirs) {
      const parts = boardParts(board)
      const cov = covered.get(board) ?? new Set<string>()
      const listed = manifest.unmodelled?.[board] ?? {}
      for (const [refdes, part] of parts) {
        if (!REFDES_RC.test(refdes)) continue
        if (cov.has(refdes)) continue
        if (listed[refdes] !== undefined) continue
        unmodelledElements++
        add("soft", board, refdes, "board-element-unmodelled",
          `board ${board}.${refdes}${part.value !== null ? ` (${formatValue(part.value)}${part.unit})` : ""} appears in NO deck mapping and is not classified in unmodelled: — no SPICE gate validates its electrical role`)
      }
      // Stale rows: classified refdes that no longer exists on the board.
      for (const refdes of Object.keys(listed)) {
        if (!parts.has(refdes)) {
          add("soft", board, refdes, "unmodelled-stale",
            `unmodelled: lists ${board}.${refdes} but the board no longer carries it — remove the row`)
        }
      }
    }
  }

  // Census: pinned counts must match the file, and the deck set must be fully declared.
  if (manifest.census.decks !== manifest.decks.length) {
    add("hard", "(manifest)", "(census)", "census-mismatch",
      `census.decks ${manifest.census.decks} but ${manifest.decks.length} deck entries — the census is pinned; update it with the entry`)
  }
  if (manifest.census.blocks !== Object.keys(manifest.blocks).length) {
    add("hard", "(manifest)", "(census)", "census-mismatch",
      `census.blocks ${manifest.census.blocks} but ${Object.keys(manifest.blocks).length} blocks`)
  }
  if (manifest.census.mpn_values !== Object.keys(manifest.mpn_values).length) {
    // Trimming a redundant row is a TWO-part edit. Say so at the point of failure, because the
    // half-landed state (row removed, census not decremented) is an instant hard fail whose cause
    // is otherwise unobvious. Rows carrying `permanent: true` are never trimmable at all.
    add("hard", "(manifest)", "(census)", "census-mismatch",
      `census.mpn_values ${manifest.census.mpn_values} but ${Object.keys(manifest.mpn_values).length} rows. ` +
      `If you are TRIMMING rows made redundant by a rebuild: remove the row AND decrement this count in the SAME edit — ` +
      `the two are not independently valid. Never trim a row with permanent: true (currently: ` +
      `${Object.entries(manifest.mpn_values).filter(([, v]) => (v as any).permanent).map(([k]) => k).join(", ") || "none"}).`)
  }

  // Pinned outcome counts — full runs only. A --deck subset legitimately produces fewer
  // comparisons, so enforcing there would fire on every debugging invocation.
  if (!deckFilter) {
    const outcome: [string, number | undefined, number][] = [
      ["comparisons", manifest.census.comparisons, elementsChecked],
      ["matched", manifest.census.matched, matched],
      ["declared_divergences", manifest.census.declared_divergences, declaredDivergences],
      ["skips", manifest.census.skips, skips.length],
    ]
    for (const [name, want, got] of outcome) {
      if (want !== undefined && want !== got) {
        add("hard", "(manifest)", "(census)", "census-outcome-drift",
          `census.${name} pinned at ${want} but this run produced ${got}. Element RESOLUTION changed — ` +
          `a deck gained/lost an element, a part moved between netlist and mpn_values, or a matching row ` +
          `flipped. Diff the run against the pin, decide whether the change is intended, then update the pin ` +
          `deliberately. Do NOT adjust the pin to silence this.`)
      }
    }
  }


  return {
    findings, skips, deckFiles, decksScanned, elementsChecked, matched,
    declaredDivergences, undeclaredElements, unmodelledBoardElements: unmodelledElements,
    hardFails: findings.filter((f) => f.severity === "hard").length,
    softFails: findings.filter((f) => f.severity === "soft").length,
  }
}

// --------------------------------------------------------------------- CLI
const cliArg = (flag: string): string | undefined => {
  const k = process.argv.indexOf(flag)
  return k >= 0 ? process.argv[k + 1] : undefined
}

if (import.meta.main) {
  const deckDir = abs(cliArg("--deck-dir") ?? "simulation/spice")
  const result = checkDeckValues({
    manifestPath: cliArg("--manifest"),
    acceptancePath: cliArg("--acceptance"),
    boardsDir: cliArg("--boards-dir"),
    deckDir: cliArg("--deck-dir"),
    deckFilter: cliArg("--deck"),
  })
  const { findings, skips, deckFiles, decksScanned, elementsChecked, matched, declaredDivergences, undeclaredElements, unmodelledBoardElements } = result

  const hardFails = findings.filter((f) => f.severity === "hard")
  const softFails = findings.filter((f) => f.severity === "soft")


  console.log("")
  console.log("| Stat | Value |")
  console.log("|---|---:|")
  console.log(`| Decks in acceptance.yaml | ${deckFiles.length} |`)
  console.log(`| Decks scanned | ${decksScanned} |`)
  console.log(`| Element↔board comparisons | ${elementsChecked} |`)
  console.log(`| — matched | ${matched} |`)
  console.log(`| — declared divergences (soft) | ${declaredDivergences} |`)
  console.log(`| Undeclared deck elements (soft) | ${undeclaredElements} |`)
  console.log(`| Unmodelled board R/C (soft) | ${unmodelledBoardElements} |`)
  console.log(`| Skips (no machine-readable value) | ${skips.length} |`)
  console.log(`| Hard failures | ${hardFails.length === 0 ? "0" : `**${hardFails.length}**`} |`)
  console.log(`| Soft findings | ${softFails.length} |`)
  console.log("")

  if (hardFails.length > 0) {
  console.error("Hard failures:")
  for (const f of hardFails) console.error(`  ✗ [${f.rule}] ${f.deck} ${f.element}: ${f.message}`)
  console.error("")
  }
  if (softFails.length > 0) {
  console.log("Soft findings (visible, non-blocking):")
  for (const f of softFails) console.log(`  • [${f.rule}] ${f.deck} ${f.element}: ${f.message}`)
  console.log("")
  }
  if (skips.length > 0) {
  console.log(`Skips (fail-closed reporting — never a silent pass):`)
  for (const s of skips) console.log(`  ~ ${s.deck} ${s.element}: ${s.reason}`)
  console.log("")
  }

  // --------------------------------------------------------------------- sidecar
  const sidecarSchema = z.strictObject({
  gate: z.literal("check:deck-values"),
  generatedAt: z.string(),
  overallStatus: z.enum(["pass", "fail"]),
  hardFails: z.number().int(),
  softFails: z.number().int(),
  waived: z.number().int(),
  decksDeclared: z.number().int(),
  decksScanned: z.number().int(),
  comparisons: z.number().int(),
  matched: z.number().int(),
  declaredDivergences: z.number().int(),
  undeclaredElements: z.number().int(),
  unmodelledBoardElements: z.number().int(),
  boards: z.array(
    z.strictObject({
      board: z.string(),
      path: z.string(),
      preCam: z.boolean(),
      scanned: z.number().int(),
      durationMs: z.number(),
      hardFails: z.number().int(),
      softFails: z.number().int(),
      waived: z.number().int(),
      findings: z.array(
        z.strictObject({
          gate: z.literal("check:deck-values"),
          board: z.string(),
          rule: z.string(),
          severity: z.enum(["hard", "soft"]),
          status: z.enum(["fail", "warn"]),
          message: z.string(),
        }),
      ),
      skips: z.array(z.strictObject({ gate: z.literal("check:deck-values"), board: z.string(), reason: z.string() })),
    }),
  ),
  })

  const byDeck = new Map<string, Finding[]>()
  for (const f of findings) byDeck.set(f.deck, [...(byDeck.get(f.deck) ?? []), f])

  const sidecar = sidecarSchema.parse({
  gate: "check:deck-values",
  generatedAt: new Date().toISOString(),
  overallStatus: hardFails.length > 0 ? "fail" : "pass",
  hardFails: hardFails.length,
  softFails: softFails.length,
  waived: 0,
  decksDeclared: deckFiles.length,
  decksScanned,
  comparisons: elementsChecked,
  matched,
  declaredDivergences,
  undeclaredElements,
  unmodelledBoardElements,
  boards: [...new Set([...byDeck.keys(), ...skips.map((s) => s.deck)])].map((deck) => {
    const fs_ = byDeck.get(deck) ?? []
    return {
      board: deck,
      path: relative(projectRoot, join(deckDir, deck)),
      preCam: false,
      scanned: 1,
      durationMs: 0,
      hardFails: fs_.filter((f) => f.severity === "hard").length,
      softFails: fs_.filter((f) => f.severity === "soft").length,
      waived: 0,
      findings: fs_.map((f) => ({
        gate: "check:deck-values" as const,
        board: deck,
        rule: f.rule,
        severity: f.severity,
        status: f.severity === "hard" ? ("fail" as const) : ("warn" as const),
        message: `${f.element}: ${f.message}`,
      })),
      skips: skips.filter((s) => s.deck === deck).map((s) => ({ gate: "check:deck-values" as const, board: deck, reason: `${s.element}: ${s.reason}` })),
    }
  }),
  })
  mkdirSync(dirname(sidecarPath), { recursive: true })
  writeFileSync(sidecarPath, JSON.stringify(sidecar, null, 2))
  console.log(`Sidecar: ${relative(projectRoot, sidecarPath)}`)

  if (hardFails.length > 0) {
  console.error(`FAIL: ${hardFails.length} hard finding(s) — a deck is validating values the board does not carry.`)
  process.exit(1)
  }
  console.log(`✓ deck-values: ${matched}/${elementsChecked} comparisons matched across ${decksScanned} deck(s); ${declaredDivergences} declared divergence(s), ${undeclaredElements} undeclared element(s), ${skips.length} skip(s).`)
  process.exit(0)
}
