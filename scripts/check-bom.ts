#!/usr/bin/env bun
/**
 * Gap I — BOM verification gate.
 *
 * Walks every board's evaluated circuit.json, extracts each source_component's
 * `supplier_part_numbers.jlcpcb[0]`, and verifies via the local JLC SQLite cache:
 *  - PN exists in cache
 *  - stock > 0
 *  - has_easyeda_footprint === 1
 *  - designed resistance/capacitance matches the catalogue part's typed value
 *    (±1%, both sides present) — catches value↔C-number mismatches. Added
 *    2026-07-09 after streamer r7k5_0402 shipped C25765 (a 20 kΩ part) for a
 *    7.5 kΩ TPSM82913 S-CONF position through a green check:bom.
 *  - a PN the cache lacks is looked up once per run on jlcpcb.com's live API;
 *    an exact match runs the same checks and its rows carry `source: "live"`,
 *    and no match keeps the hard not-in-cache row.
 *
 * Evaluates each board with CircuitRunner + fsMap + executeWithFsMap, as
 * `scripts/check-layout.ts` does. Reuses the JlcDb data layer at
 * `scripts/lib/jlc/db.ts` — same backend the JLC MCP
 * tools use.
 *
 *   bun run check:bom               # all 5 boards
 *   bun run check:bom amplifier     # one board
 *
 * Exits 0 iff every component on every board passes; exits 1 on the first
 * failure mode hit; exits 2 on harness error.
 *
 * Side effects:
 *  - writes Zod-validated JSON sidecar to `dist/check-bom-result.json`
 *    (FailureRowSchema-typed; consumed by Gap U dashboard + Gap GG hook).
 *  - prints a markdown table to stdout.
 *  - prints freshness hint if cache is stale (>14 days).
 *
 * Determinism: sets JLC_NO_AUTO_REFRESH=1 in the script's env to suppress the
 * MCP server's auto-refresh side-effect (see `refresh-trigger.ts`). The CLI
 * gate must be deterministic; auto-refresh would spawn a detached child.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs"
import { dirname, join, relative } from "node:path"
import { CircuitRunner } from "@tscircuit/eval"
import { z } from "zod"
import { parse as parseYaml } from "yaml"
import { JlcDb, cacheExists, parseLcsc, CACHE_PATH } from "./lib/jlc/db.ts"
import { checkFootprintIou, checkPackageVsLand } from "./lib/package-land.ts"
import { applyWaivers, loadWaivers } from "./lib/gates/waivers.ts"
import { parseSpiceValue } from "./lib/spice-value.ts"
import { parseSi } from "./lib/jlc/rescue-parser.ts"

// --------------------------------------------------------------------- env
process.env.JLC_NO_AUTO_REFRESH = "1"

/**
 * LCSC parts where the local import file (`imports/<MPN>.tsx`) carries a
 * complete, JLC-orderable footprint that was extracted at import time but
 * the live JLC cache reports `not-in-cache` or `has_easyeda_footprint=false`.
 *
 * These are NOT silent fab risks — JLCPCB PCBA submission only needs the
 * gerbers (which tscircuit emits from the import file) plus the LCSC number
 * for line-item ordering. The EasyEDA footprint flag in the cache is only a
 * preview-rendering signal and can flip false transiently when the live
 * EasyEDA endpoint is unreachable, even for parts that are perfectly orderable.
 *
 * Add a part here only after:
 *   1. Confirming the LCSC is on the JLC partdetail page (browser).
 *   2. Confirming `imports/<MPN>.tsx` has a populated <footprint> block.
 *   3. Confirming the gerber export emits the footprint correctly.
 *
 * Each entry needs a one-line justification recording the manual verification.
 */
const LCSC_OVERRIDES: Record<string, string> = {
  "C42414591": "TAD5242IRGER VQFN-24 — yaqwsx feed missed it; LCSC partdetail live (re-verified 2026-07-28: jlcOnSale=1, stock 48, presale 45; earlier: 93 units 2026-07-09 live-API audit); imports/TAD5242IRGER.tsx footprint complete (verified 2026-05-09). SOLE-SOURCE + THIN STOCK: re-match at order time (added 2026-07-28).",
  "C3852727":  "GCM1555C1H621FA16D 620 pF C0G 1% 0402 (preamp C2_trim_L/R) — cache says has_easyeda_footprint=false but the part is stocked (28.9k, jlc_get_part 2026-07-06) and the board declares tscircuit's standard 0402 footprint (`footprint=\"0402\"`), which the verified gerber export emits; same class as the C3905874 precedent (Murata C0G, preview-footprint flag only).",
  "C2076789":  "CRCW0402768RFKED 768 Ω 1% 0402 (preamp R8/R58, V5.8-THT HF shelf) — no EasyEDA footprint at JLC (known since the 2026-07-10 surgery; documented at the part decl in preamplifier.circuit.tsx); part live + stocked (3,201, jlc_get_part 2026-07-10); board declares standard 0402 pads which the round-verified gerber export emits (preamp passed check:copper + check:fabdfm on the emitted artifact 2026-07-10). Same class as C3852727.",
  "C843837":   "CRCW040210K0FKEE 10 kΩ 1% 0402 (tape R54/R55) — no EasyEDA preview component: easyeda.com/api/products/C843837/components returns 404 (verified 2026-07-18); part live + stocked (50,026, jlc_get_part 2026-07-18); board declares tscircuit's standard 0402 footprint, emitted in the 2026-07-18 gerber export which passed check:copper + check:fabdfm. Same Vishay-CRCW0402 class as the C2076789 precedent. (Row surfaced 2026-07-18 when the post-rebuild lazy cache first queried it — previously an unqueried soft warning, not a regression.)",
  "C22456640": "TPSM82912RDUR TI 2 A buck module, RDU B0QFN-28 (tape U2 / panel TAU2) — NOT in the yaqwsx cache (2026-08-22 snapshot predates the swap). Live JLC API 2026-08-23 11:06 UTC (selectSmtComponentList): stock 13, minPurchaseNum 1, presale 13, componentLibraryType expand; partdetail jlcpcb.com/partdetail/C22456640. imports/TPSM82912RDUR.tsx carries the 82913 footprint verbatim — EasyEDA C22456640 package B0QFN-28_L5.5-W4.5-P0.50-TL has a byte-identical 28-pad table + same 3D uuid (checked 2026-08-23). Swapped in because C5987117 (82913) hit 0 stock / presale −3 (ADR-028 Amendment 1). Re-match at order time; 13 units is thin — re-verify live ≤24 h before ordering.",
  "C865603":   "RT0805BRD0764K9L YAGEO 64.9 kΩ ±0.1 % ±25 ppm THIN FILM 0805 (preamp R5/R55, RIAA R1 — 2026-08-09 Stage-1 thin-film bundle, ADR-034 Amendment) — no EasyEDA preview footprint (has_easyeda_footprint=false, jlc_get_part 2026-08-09); part live + stocked (3,521 same day); board declares tscircuit's standard 0805 footprint, emitted in the 2026-08-09 gerber export which passed check:copper + check:fabdfm + check:gerber-erc in the same run. Same class as the C2076789/C843837 precedents. Re-verify stock at order time.",
  "C2233314":  "C0805C473F3GECAUTO KEMET 47 nF C0G 1% 0805 (preamp C4/C54, RIAA network) — DROPPED by the yaqwsx cache refresh of 2026-08-02/03 (was in-cache through the 2026-07-28 green runs; not-in-cache ×2 surfaced 2026-08-03). Part is LIVE on JLC's assembly surface: the 2026-08-03 BOM re-match (panel-bom-JLCPCB Assembly Order-4.xls, real-time header 2026-08-03 16:36 CST) matched it by exact MPN and allocated 4/4 units at $4.05/line; product page jlcpcb.com/partdetail/KEMET-C0805C473F3GECAUTO/C2233314. Board declares standard 0805 pads, emitted in every round-3/round-4-verified gerber set. Re-match at order time: re-verify live ≤24 h before ordering like TAD5242.",
  "C22450636": "TLV1822DGKR TI dual comparator, VSSOP-8 (amp v2-lite U51, the mute's droop detector): no EasyEDA footprint at JLC (the build reports 'Component not found' when fetching it). Live JLC API 2026-10-06 (selectSmtComponentList): stock 93, presale 92, componentLibraryType expand. imports/TLV1822DGKR.tsx carries TI's DGK0008A land (SNOSDC8E PDF p.61-62: 1.4 × 0.45 pads at 0.65 mm pitch, 4.4 mm span), and normalize-paste prints it 1:1 per TI's stencil drawing. Re-verify live ≤24 h before ordering.",
}

const projectRoot = process.cwd()
const boardsDir = join(projectRoot, "boards/tscircuit")
const distDir = join(projectRoot, "dist")
const sidecarPath = join(distDir, "check-bom-result.json")

// --------------------------------------------------------------------- schema
/**
 * Hard failures = confirmed bad states the gate must block on.
 * Soft warnings = unconfirmed states (e.g. EasyEDA footprint cache never
 *   queried for this PN). User resolves via `/check-manufacturing` or
 *   `tscircuit_jlc_get_part` MCP tool, both of which trigger the lazy
 *   `getOrFetchFootprint` and populate the cache.
 *
 * The `severity` field lets the dashboard (Gap U) and the aggregator (Gap P)
 * downgrade soft warnings to non-blocking while still surfacing them.
 */
const failureReasonSchema = z.discriminatedUnion("reason", [
  z.strictObject({ reason: z.literal("invalid-lcsc"), value: z.string() }),
  z.strictObject({ reason: z.literal("not-in-cache") }),
  // LCSC_OVERRIDES member absent from the cache: manually verified, but the
  // automated checks CANNOT run — surfaced as a visible soft row instead of
  // the former silent `continue`.
  z.strictObject({ reason: z.literal("catalogue-exempt"), note: z.string() }),
  z.strictObject({ reason: z.literal("out-of-stock"), stock: z.number() }),
  z.strictObject({ reason: z.literal("no-footprint") }),
  z.strictObject({ reason: z.literal("footprint-not-queried") }),
  z.strictObject({
    reason: z.literal("value-mismatch"),
    kind: z.enum(["resistance", "capacitance"]),
    designed: z.number(),
    catalogue: z.number(),
    /** where the DESIGNED value came from: the board source, or the MPN→value
     *  table in deck-board-map.yaml when the board declares none. */
    via: z.enum(["board", "mpn_values"]).default("board"),
  }),
  // A part the CATALOGUE types with an R/C value, but whose board source declares
  // none and which no MPN→value row covers. The comparison cannot run, so this is
  // surfaced as a soft finding rather than skipped — a value we cannot check is
  // exactly the silent-pass class this gate exists to prevent. `catalogue` is
  // null when a live JLC row gives no clean value.
  z.strictObject({
    reason: z.literal("value-uncheckable"),
    kind: z.enum(["resistance", "capacitance"]),
    catalogue: z.number().nullable(),
  }),
  // ---- F2 package-vs-land (see scripts/lib/package-land.ts) ----
  // Ground truth: OUR measured land geometry vs JLC's catalogue package string.
  z.strictObject({
    reason: z.literal("package-mismatch"),
    landPackage: z.string(),
    cataloguePackage: z.string(),
    landWidth: z.number(),
    landHeight: z.number(),
  }),
  // Catch-all for everything with no size token on either side: the build's own
  // bounding-box copper IoU vs the supplier footprint.
  z.strictObject({ reason: z.literal("footprint-iou"), iou: z.number() }),
])

const failureRowSchema = z.strictObject({
  board: z.string(),
  name: z.string(),
  lcsc: z.string(),
  severity: z.enum(["hard", "soft"]),
  /** `waived` = matched a reviewed record in resources/dfm/waivers.yaml; kept in
   *  the sidecar as a visible exception but never counted as a hard failure. */
  status: z.enum(["fail", "waived"]).default("fail"),
  /** `live` = the part data came from jlcpcb.com's live API, not the cache. */
  source: z.enum(["cache", "live"]).default("cache"),
  detail: failureReasonSchema,
})

const resultSchema = z.strictObject({
  generatedAt: z.string(),
  cacheLastUpdate: z.string().nullable(),
  cacheBuiltAt: z.string().nullable(),
  freshnessHint: z.string().nullable(),
  boards: z.array(z.strictObject({
    name: z.string(),
    componentsTotal: z.number().int(),
    componentsWithJlcPn: z.number().int(),
    componentsLive: z.number().int(),
    failures: z.array(failureRowSchema),
  })),
})

/** input side of the schema — `status` defaults to "fail" at parse time, so the
 *  pre-existing rows below never have to spell it out. */
type FailureRow = z.input<typeof failureRowSchema>

/** Reviewed exceptions (resources/dfm/waivers.yaml) for the F2 rules. */
const waivers = loadWaivers(join(projectRoot, "resources/dfm/waivers.yaml"))

/** MPN → designed value, read (never written) from the deck-board map's
 *  `mpn_values` table. Those rows are the declared designed value for parts whose
 *  board source carries no `resistance`/`capacitance` prop — each row cites its
 *  authority in a `source` field. Without this the value check
 *  silently skipped every such part: 15 capacitor lines across 5 boards.
 *
 *  This is a READ of the deck-values file; the structurally-correct fix
 *  is declaring `capacitance=` on the <chip>s themselves, at which point these
 *  entries become redundant rather than wrong. */
function loadMpnValues(path: string): Map<string, { kind: "resistance" | "capacitance"; value: number }> {
  const out = new Map<string, { kind: "resistance" | "capacitance"; value: number }>()
  if (!existsSync(path)) return out
  const doc = parseYaml(readFileSync(path, "utf8")) as any
  for (const [mpn, row] of Object.entries<any>(doc?.mpn_values ?? {})) {
    for (const kind of ["resistance", "capacitance"] as const) {
      if (row?.[kind] === undefined) continue
      // rows are SI strings ("470n", "1000u"); tolerate a bare number too
      const v = typeof row[kind] === "number" ? row[kind] : parseSpiceValue(String(row[kind]))
      if (typeof v === "number" && Number.isFinite(v) && v > 0) out.set(mpn, { kind, value: v })
    }
  }
  return out
}
const mpnValues = loadMpnValues(join(projectRoot, "simulation/spice/deck-board-map.yaml"))

/** Catalogue categories whose R/C column is the part's FUNCTION rather than an
 *  incidental parasitic. A varistor's row carries "110pF@1kHz" and a Schottky's
 *  carries junction figures — comparing those to a designed value is meaningless
 *  and demanding one would be a false alarm. (Fleet census 2026-07-27: Capacitors
 *  65 catalogue values / 50 board-declared / 15 no-value; Resistors 57 / 57 / 0;
 *  every other category 0 board-declared.) */
const VALUE_TYPED_CATEGORIES = new Set(["Capacitors", "Resistors"])

type ValueVerdict =
  | { reason: "value-mismatch"; kind: "resistance" | "capacitance"; designed: number; catalogue: number; via: "board" | "mpn_values" }
  | { reason: "value-uncheckable"; kind: "resistance" | "capacitance"; catalogue: number | null }

/**
 * The designed-vs-catalogue value decision for ONE component — pure, so it is
 * testable without a board build or a JLC cache.
 *
 * Both sides are NOMINALS, so a correct part matches exactly; the ±1% band only
 * admits deliberate nearest-E96-for-round-value declarations (e.g. a 4.99k part
 * on a declared "5k", 0.2%). The smallest real wrong-part error is an
 * adjacent-E96 pick and the tightest adjacent-E96 gap is 113→115 = 1.77% — above
 * the band, so every adjacent-E96 confusion fails.
 *
 * C14 — the no-value blind spot this closes: a component declaring no
 * resistance/capacitance used to fall straight through a `typeof designed !==
 * "number"` guard with no finding and no record — a silent pass, the class that
 * once put a 20 kΩ part into a 7.5 kΩ position behind a green gate. The designed
 * value is now resolved in two steps: the board source first, then the MPN→value
 * row in deck-board-map.yaml. If neither exists but
 * the catalogue types the part, that is reported as `value-uncheckable` rather
 * than skipped. Parts outside VALUE_TYPED_CATEGORIES stay silent by design.
 */
export function classifyComponentValue(args: {
  designedResistance?: unknown
  designedCapacitance?: unknown
  mpn?: string | null
  catalogue: { resistance: number | null; capacitance: number | null; category: string | null } | null
  mpnValues: Map<string, { kind: "resistance" | "capacitance"; value: number }>
}): ValueVerdict[] {
  const { catalogue } = args
  if (!catalogue || !VALUE_TYPED_CATEGORIES.has(catalogue.category ?? "")) return []

  const mapped = args.mpn ? args.mpnValues.get(args.mpn) : undefined
  const resolve = (kind: "resistance" | "capacitance", own: unknown) => {
    if (typeof own === "number" && own > 0) return { value: own, via: "board" as const }
    if (mapped && mapped.kind === kind) return { value: mapped.value, via: "mpn_values" as const }
    return null
  }

  const out: ValueVerdict[] = []
  for (const kind of ["resistance", "capacitance"] as const) {
    const cat = catalogue[kind]
    if (Number.isNaN(cat)) { out.push({ reason: "value-uncheckable", kind, catalogue: null }); continue }
    if (typeof cat !== "number" || cat <= 0) continue
    const designed = resolve(kind, kind === "resistance" ? args.designedResistance : args.designedCapacitance)
    if (!designed) {
      out.push({ reason: "value-uncheckable", kind, catalogue: cat })
      continue
    }
    if (Math.max(designed.value, cat) / Math.min(designed.value, cat) > 1.01)
      out.push({ reason: "value-mismatch", kind, designed: designed.value, catalogue: cat, via: designed.via })
  }
  return out
}

/** A part as jlcpcb.com's live API reports it. A resistor or capacitor whose
 *  value attribute does not parse carries NaN, which the value check reports
 *  as uncheckable. */
export type LivePart = { stock: number; package: string | null; category: string | null; resistance: number | null; capacitance: number | null }

/** The row of a selectSmtComponentList response whose componentCode is `pn`, or null. */
export function parseLiveRow(body: any, pn: string): LivePart | null {
  const row = body?.data?.componentPageInfo?.list?.find((r: any) => r?.componentCode === pn)
  if (!row || typeof row.stockCount !== "number") return null
  const kind = ({ Resistors: "resistance", Capacitors: "capacitance" } as Record<string, "resistance" | "capacitance">)[row.secondSortName]
  const raw = row.attributes?.find((a: any) => a?.attribute_name_en?.toLowerCase() === kind)?.attribute_value_name
  const value = kind ? (parseSi(String(raw ?? ""), kind) ?? Number.NaN) : null
  return {
    stock: row.stockCount, package: row.componentSpecificationEn || null, category: row.secondSortName ?? null,
    resistance: kind === "resistance" ? value : null, capacitance: kind === "capacitance" ? value : null,
  }
}

const LIVE_API = "https://jlcpcb.com/api/overseas-pcb-order/v1/shoppingCart/smtGood/selectSmtComponentList"
const liveParts = new Map<string, LivePart | null>()

/** One paced live lookup per PN per run; null when the API fails or has no exact match. */
export async function fetchLivePart(pn: string): Promise<LivePart | null> {
  if (!liveParts.has(pn)) {
    await Bun.sleep(250)
    const body = await fetch(LIVE_API, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ keyword: pn, currentPage: 1, pageSize: 5 }),
      signal: AbortSignal.timeout(15_000),
    }).then(r => (r.ok ? r.json() : null)).catch(() => null)
    liveParts.set(pn, parseLiveRow(body, pn))
  }
  return liveParts.get(pn) ?? null
}

const isLiveHard = (f: FailureRow) => f.severity === "hard" && (f.status ?? "fail") === "fail"
const isLiveSoft = (f: FailureRow) => f.severity === "soft" && (f.status ?? "fail") === "fail"

// --------------------------------------------------------------------- fsMap walk
const fsMap: Record<string, string> = {}
const walk = (dir: string) => {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    const st = statSync(full)
    if (st.isDirectory()) { walk(full); continue }
    // Include source (.tsx?), data (.json), and 3D-model assets (.obj/.step)
    // referenced by imports — `imports/<MPN>/<MPN>.tsx` does
    // `import objPath from "./<MPN>.obj"` so the .obj must be in fsMap.
    if (!/\.(tsx?|json|obj|step)$/.test(name)) continue
    fsMap[relative(projectRoot, full)] = readFileSync(full, "utf8")
  }
}
for (const r of ["boards", "imports", "simulation"]) {
  try { walk(join(projectRoot, r)) } catch {}
}

// --------------------------------------------------------------------- main
const argBoard = process.argv[2]
const allBoards = readdirSync(boardsDir)
  .filter(n => n.endsWith(".circuit.tsx"))
  .map(n => n.replace(".circuit.tsx", ""))
  .sort()
const boardsToCheck = argBoard ? [argBoard] : allBoards

// --------------------------------------------------------------------- per-board check
async function checkBoard(boardName: string, db: JlcDb): Promise<{ name: string; componentsTotal: number; componentsWithJlcPn: number; componentsLive: number; failures: FailureRow[] }> {
  const entrypoint = `boards/tscircuit/${boardName}.circuit.tsx`
  if (!fsMap[entrypoint]) {
    return {
      name: boardName,
      componentsTotal: 0,
      componentsWithJlcPn: 0,
      componentsLive: 0,
      failures: [{ board: boardName, name: "<entrypoint>", lcsc: "", severity: "hard", detail: { reason: "not-in-cache" } }],
    }
  }

  const runner = new CircuitRunner()
  let cj: any[] = []
  try {
    await runner.executeWithFsMap({ mainComponentPath: entrypoint, fsMap })
    await runner.renderUntilSettled()
    cj = (await runner.getCircuitJson()) as any[]
  } finally {
    await runner.kill()
  }

  const sourceComponents = cj.filter(e => e.type === "source_component")
  const failures: FailureRow[] = []
  let componentsWithJlcPn = 0
  let componentsLive = 0

  for (const c of sourceComponents) {
    const pn: string | undefined = c.supplier_part_numbers?.jlcpcb?.[0]
    if (!pn) continue   // J1 connectors, custom footprints, etc — no JLC line item, skip
    componentsWithJlcPn++

    const lcscNum = parseLcsc(pn)
    if (lcscNum === null) {
      failures.push({ board: boardName, name: c.name ?? "?", lcsc: pn, severity: "hard", detail: { reason: "invalid-lcsc", value: pn } })
      continue
    }

    const isOverride = pn in LCSC_OVERRIDES

    const cached = db.getPartByLcsc(lcscNum)
    const live = cached ? null : await fetchLivePart(pn)
    const part = cached ?? live
    if (live) componentsLive++
    if (!part) {
      if (isOverride) {
        // VISIBLE exemption: a silent `continue` meant the one
        // sole-source line the cache can't see produced no sidecar row at all —
        // the gate's green claimed coverage it didn't have. Soft, never hard:
        // the override table entry IS the manually-verified evidence.
        failures.push({
          board: boardName, name: c.name ?? "?", lcsc: pn, severity: "soft",
          detail: { reason: "catalogue-exempt", note: LCSC_OVERRIDES[pn].slice(0, 160) },
        })
        continue
      }
      failures.push({ board: boardName, name: c.name ?? "?", lcsc: pn, severity: "hard", detail: { reason: "not-in-cache" } })
      continue
    }

    if (part.stock <= 0) {
      failures.push({ board: boardName, name: c.name ?? "?", lcsc: pn, severity: "hard", detail: { reason: "out-of-stock", stock: part.stock } })
      continue
    }

    // Value consistency: the designed R/C value must equal the catalogue
    // part's typed value. Only checked when both sides carry a number —
    // ICs/diodes/beads and cache rows with unparsed values are skipped.
    // Both sides are NOMINALS, so a correct part matches exactly; the ±1%
    // band only admits deliberate nearest-E96-for-round-value declarations
    // (e.g. a 4.99k part on a declared "5k", 0.2%). The smallest real
    // wrong-part error is an adjacent-E96 pick, and the tightest adjacent
    // E96 gap is 113→115 = 1.77% — above the band, so every adjacent-E96
    // confusion fails. (Adjacent E192 can be 1.0% and would pass; no E192
    // parts on these boards, and a 1% value error sits at the ±1% part-
    // tolerance floor anyway.)
    // The catalogue category decides whether an R/C figure is the part's FUNCTION
    // or an incidental parasitic. A varistor's row carries "110pF@1kHz" and a
    // Schottky's carries junction figures — comparing those against a designed
    // value is meaningless, and demanding one would be a false alarm. Only
    // Capacitors and Resistors are value-typed parts. (Fleet census 2026-07-27:
    // Capacitors 65 catalogue values / 50 board-declared / 15 no-value;
    // Resistors 57 / 57 / 0; every other category 0 board-declared.)
    const catalogueValues = live ?? db.db.query<{ resistance: number | null; capacitance: number | null; category: string | null }, [number]>(
      "SELECT p.resistance, p.capacitance, c.category FROM parts p LEFT JOIN categories c ON c.id = p.category_id WHERE p.lcsc = ?",
    ).get(lcscNum)

    const valueVerdicts = classifyComponentValue({
      designedResistance: c.resistance,
      designedCapacitance: c.capacitance,
      mpn: c.manufacturer_part_number,
      catalogue: catalogueValues ?? null,
      mpnValues,
    })
    let valueMismatch = false
    for (const v of valueVerdicts) {
      if (v.reason === "value-uncheckable") {
        failures.push({ board: boardName, name: c.name ?? "?", lcsc: pn, severity: "soft", detail: v })
      } else {
        failures.push({ board: boardName, name: c.name ?? "?", lcsc: pn, severity: "hard", detail: v })
        valueMismatch = true
      }
    }
    if (valueMismatch) continue

    const fp = db.getFootprint(lcscNum)
    if (!fp) {
      if (isOverride) continue
      // Lazy footprint cache never queried for this PN. Not necessarily a
      // missing footprint — just unconfirmed. Soft warning so the gate
      // surfaces it without blocking; resolved by /check-manufacturing
      // (existing slash command) or the tscircuit_jlc_get_part MCP tool.
      failures.push({ board: boardName, name: c.name ?? "?", lcsc: pn, severity: "soft", detail: { reason: "footprint-not-queried" } })
      continue
    }
    if (fp.has_footprint !== 1) {
      if (isOverride) continue
      failures.push({ board: boardName, name: c.name ?? "?", lcsc: pn, severity: "hard", detail: { reason: "no-footprint" } })
      continue
    }
  }

  // ---- F2: package-vs-land ----
  // Rule 1 compares OUR measured land geometry against JLC's catalogue package
  // string — two independent truths, no threshold. Rule 2 consumes the build's
  // own supplier-footprint bounding-box IoU for everything rule 1 is silent on
  // (custom footprints, THT cans, QFN). Both are hard; the reviewed
  // land-style-difference set is waived in resources/dfm/waivers.yaml, whose
  // `gapFloor` reads as an IoU floor for rule 2 (void if the IoU drops below).
  const ctx = { board: boardName, gate: "check:bom" }
  const packageOf = (lcsc: string) => {
    const n = parseLcsc(lcsc)
    return n === null ? undefined : db.getPartByLcsc(n)?.package ?? liveParts.get(lcsc)?.package ?? undefined
  }
  const pkg = checkPackageVsLand(cj, packageOf, ctx)
  const iou = checkFootprintIou(cj, ctx)
  for (const f of applyWaivers([...pkg.findings, ...iou.findings], waivers)) {
    const detail: z.infer<typeof failureReasonSchema> =
      f.rule === "footprint-iou"
        ? { reason: "footprint-iou", iou: f.gapMm ?? Number.NaN }
        : {
            reason: "package-mismatch",
            landPackage: /on a (\S+) land/.exec(f.message)?.[1] ?? "?",
            cataloguePackage: /is a (\S+) part/.exec(f.message)?.[1] ?? "?",
            landWidth: Number(/bbox ([\d.]+) ×/.exec(f.message)?.[1] ?? 0),
            landHeight: Number(/× ([\d.]+) mm/.exec(f.message)?.[1] ?? 0),
          }
    failures.push({
      board: boardName, name: f.netA ?? "?", lcsc: f.netB ?? "",
      severity: "hard", status: f.status, detail,
    })
  }
  // A supplier footprint that could not be fetched means the IoU comparison did
  // not run — surfaced as a soft row so a network failure never reads as clean.
  for (const _unfetched of iou.skips)
    failures.push({
      board: boardName, name: "<supplier-fetch>", lcsc: "",
      severity: "soft", status: "fail", detail: { reason: "footprint-not-queried" },
    })
  for (const f of failures) if (f.detail.reason !== "footprint-iou" && liveParts.get(f.lcsc)) f.source = "live"

  return {
    name: boardName,
    componentsTotal: sourceComponents.length,
    componentsWithJlcPn,
    componentsLive,
    failures,
  }
}

// --------------------------------------------------------------------- entry
// Guarded so the pure checkers above (classifyComponentValue) can be imported by
// the gates-selftest without running the whole gate — the same pattern
// check-fabdfm.ts and check-panel.ts already use.
if (import.meta.main) {
if (argBoard && !allBoards.includes(argBoard)) {
  console.error(`unknown board: ${argBoard}`)
  console.error(`known: ${allBoards.join(", ")}`)
  process.exit(2)
}

if (!cacheExists()) {
  console.error("FAIL: JLC cache not built. Run:")
  console.error("  cd tools/board-query && bun run jlc-refresh")
  console.error(`Expected at: ${CACHE_PATH}`)
  process.exit(2)
}

;(async () => {
  const db = new JlcDb()
  let totalHard = 0
  let totalSoft = 0
  let cacheMeta: { cache_last_update: string | null; cache_built_at: string | null; cache_schema_version: string | null }
  let freshnessHint: string | null = null

  try {
    cacheMeta = db.cacheMeta()
    freshnessHint = db.freshnessHint(cacheMeta.cache_built_at)

    // Sequential per-board to keep CircuitRunner stable; Promise.all here
    // would race the eval workers and isn't actually faster for I/O-bound DB lookups.
    const boardResults: Awaited<ReturnType<typeof checkBoard>>[] = []
    for (const b of boardsToCheck) {
      const r = await checkBoard(b, db)
      boardResults.push(r)
      totalHard += r.failures.filter(isLiveHard).length
      totalSoft += r.failures.filter(isLiveSoft).length
    }

    // ----- markdown table -----
    console.log("")
    console.log(`| Board | Components | with JLC PN | via live JLC | Hard fails | Soft warns |`)
    console.log(`|---|---:|---:|---:|---:|---:|`)
    for (const r of boardResults) {
      const hard = r.failures.filter(isLiveHard).length
      const soft = r.failures.filter(isLiveSoft).length
      const hardCell = hard === 0 ? "0" : `**${hard}**`
      console.log(`| ${r.name} | ${r.componentsTotal} | ${r.componentsWithJlcPn} | ${r.componentsLive} | ${hardCell} | ${soft} |`)
    }
    console.log("")

    // ----- failure detail -----
    const hardRows = boardResults.flatMap(r => r.failures.filter(isLiveHard))
    const softRows = boardResults.flatMap(r => r.failures.filter(isLiveSoft))
    const waivedRows = boardResults.flatMap(r => r.failures.filter(f => f.status === "waived"))
    const si = (v: number, unit: string) => {
      const prefixes: Array<[number, string]> = [[1e6, "M"], [1e3, "k"], [1, ""], [1e-3, "m"], [1e-6, "µ"], [1e-9, "n"], [1e-12, "p"]]
      const [scale, prefix] = prefixes.find(([s]) => v >= s) ?? [1e-12, "p"]
      return `${Number((v / scale).toPrecision(4))}${prefix}${unit}`
    }
    const explain = (f: FailureRow) =>
      f.detail.reason === "not-in-cache" ? "PN not in JLC cache and no exact match on live JLC" :
      f.detail.reason === "catalogue-exempt" ? `cache-invisible, LCSC_OVERRIDES-exempt (manual verification only): ${f.detail.note}` :
      f.detail.reason === "invalid-lcsc" ? `invalid LCSC code "${f.detail.value}"` :
      f.detail.reason === "out-of-stock" ? `out of stock (${f.detail.stock})` :
      f.detail.reason === "no-footprint" ? "no EasyEDA footprint" :
      f.detail.reason === "value-mismatch" ? ((u) => `designed ${si(f.detail.designed, u)}${f.detail.via === "mpn_values" ? " (per deck-board-map mpn_values)" : ""} but catalogue part is ${si(f.detail.catalogue, u)}`)(f.detail.kind === "resistance" ? "Ω" : "F") :
      f.detail.reason === "value-uncheckable" ? ((u, cat) => cat === null ? `value uncheckable: the live JLC row gives no clean ${f.detail.kind}` : `value uncheckable: catalogue part is ${si(cat, u)} but no designed ${f.detail.kind} is declared (add ${f.detail.kind}= on the board, or an mpn_values row)`)(f.detail.kind === "resistance" ? "Ω" : "F", f.detail.catalogue) :
      f.detail.reason === "package-mismatch" ? `${f.detail.cataloguePackage} part on a ${f.detail.landPackage} land (copper bbox ${f.detail.landWidth} × ${f.detail.landHeight} mm)` :
      f.detail.reason === "footprint-iou" ? `land vs supplier footprint copper bbox IoU ${f.detail.iou.toFixed(4)} < 0.8` :
      "EasyEDA footprint cache not yet queried"
    const via = (f: FailureRow) => (f.source === "live" ? " [live JLC]" : "")

    if (hardRows.length > 0) {
      console.log("Hard failures (block fab):")
      for (const f of hardRows) console.log(`  ✗ ${f.board}: ${f.name} (${f.lcsc})${via(f)} — ${explain(f)}`)
      console.log("")
    }
    if (waivedRows.length > 0) {
      console.log(`Waived (resources/dfm/waivers.yaml): ${waivedRows.length}`)
      for (const f of waivedRows) console.log(`  · ${f.board}: ${f.name} (${f.lcsc})${via(f)} — ${explain(f)}`)
      console.log("")
    }
    if (softRows.length > 0) {
      const lcscs = Array.from(new Set(softRows.map(f => f.lcsc)))
      console.log(`Soft warnings: ${softRows.length} component(s) across ${lcscs.length} unique PN(s) need EasyEDA footprint cache populated.`)
      console.log(`  Resolve via: /check-manufacturing  (or tscircuit_jlc_get_part MCP for each PN)`)
      console.log(`  Affected PNs: ${lcscs.join(", ")}`)
      console.log("")
    }

    // ----- freshness hint -----
    if (cacheMeta.cache_last_update) {
      console.log(`JLC cache: yaqwsx feed ${cacheMeta.cache_last_update}, built locally ${cacheMeta.cache_built_at ?? "?"}.`)
    }
    if (freshnessHint) console.log(freshnessHint)
    const liveHits = [...liveParts.values()].filter(Boolean).length
    if (liveParts.size > 0) console.log(`Live JLC: ${liveParts.size} PN(s) missing from the cache looked up on jlcpcb.com, ${liveHits} matched exactly.`)

    // ----- sidecar JSON (Zod-validated) -----
    const result = resultSchema.parse({
      generatedAt: new Date().toISOString(),
      cacheLastUpdate: cacheMeta.cache_last_update,
      cacheBuiltAt: cacheMeta.cache_built_at,
      freshnessHint,
      boards: boardResults,
    })
    mkdirSync(dirname(sidecarPath), { recursive: true })
    writeFileSync(sidecarPath, JSON.stringify(result, null, 2))
    console.log(`Sidecar: ${relative(projectRoot, sidecarPath)}`)
  } finally {
    db.close()
  }

  if (totalHard === 0) {
    console.log("")
    if (totalSoft === 0) {
      console.log(`OK: all components verified across ${boardsToCheck.length} board(s).`)
    } else {
      console.log(`OK: zero hard failures across ${boardsToCheck.length} board(s); ${totalSoft} soft warning(s) above.`)
    }
    process.exit(0)
  }
  console.error(`FAIL: ${totalHard} hard failure(s) across ${boardsToCheck.length} board(s).`)
  process.exit(1)
})().catch((err) => {
  console.error("check:bom harness error:", err)
  process.exit(2)
})
}
