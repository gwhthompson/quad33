#!/usr/bin/env bun
/**
 * check:gerber-erc — R3 round-trip ERC on the SHIPPED fab bytes.
 *
 * Every other gate in the suite reasons about the DESIGN: circuit-json in,
 * findings out. Even the gerber-aware ones (check:fabdfm, gerber-antipads)
 * look at one emitted layer through the design's eyes. That leaves one
 * consistency-only cell in the order-artefact field-truth matrix: nothing ever
 * reads the zip we upload and asks, independently, "what does this board
 * actually connect?".
 *
 * This gate closes it. It re-parses dist/fab/<board>/*.gbr and *.drl with a
 * reader that shares no code with the emission/CAM path, rebuilds the copper
 * islands (LPD/LPC polarity in file order, PTH barrels joining layers, NPTH
 * removing copper), assigns nets from pad positions in fab.circuit.json, and
 * re-derives the netlist. A disagreement with the design netlist is a
 * manufactured short or open in the artefact that ships.
 *
 * The F0 class — inner-plane pours flooding plated-hole barrels, a GND×HT
 * short that passed JLCDFM twice and every gate of the day — is not a special
 * case here: it is the connectivity model. Delete an antipad and the plane's
 * island joins the barrel, which is a two-net island, which is a hard fail.
 *
 * A second phase rides the same load of the same bytes: every shipped file must
 * declare the CORRECT Gerber X2 `%TF.FileFunction` (and `%TF.FilePolarity`).
 * JLC's own help centre says those attributes "take precedence over the
 * filename", so they — not our naming — are what decides that In1_Cu is
 * fabricated as L2. See scripts/lib/gerber-file-function.ts.
 *
 *   bun run scripts/check-gerber-erc.ts [--board <name>] [--pitch <mm>]
 *
 * exit 0 = pass · 1 = hard finding · 2 = harness error (incl. any gerber or
 * Excellon construct the reader does not understand — it never skips silently).
 */

import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { checkGerberErc, LAYER_FILES, type GerberSet, type LayerKey } from "./lib/gerber-erc/erc.ts"
import { checkGerberFileFunctions, type FileFunctionInput } from "./lib/gerber-file-function.ts"
import { GerberParseError } from "./lib/gerber-erc/rs274x.ts"
import { ExcellonParseError } from "./lib/gerber-erc/excellon.ts"
import { runGateCli, type BoardInput } from "./lib/gates/run-cli.ts"
import { assertFreshExports } from "./lib/gates/export-freshness.ts"
import { FAB_ARTEFACTS } from "./lib/boards.ts"


/** Collect a board's shipped copper + drill bytes from dist/fab/<board>/. */
export function loadFabGerbers(dir: string, board: string): GerberSet {
  const layers: GerberSet["layers"] = {}
  for (const file of Object.keys(LAYER_FILES) as LayerKey[]) {
    const p = join(dir, `${board}-${file}.gbr`)
    if (existsSync(p)) layers[file] = readFileSync(p, "utf8")
  }
  const drills: GerberSet["drills"] = []
  for (const name of [`${board}-drill-L1-L4.drl`, `${board}-drill_npth.drl`]) {
    const p = join(dir, name)
    if (existsSync(p)) drills.push({ name, text: readFileSync(p, "utf8") })
  }
  return { layers, drills }
}

/**
 * EVERY shipped `.gbr`/`.drl` in the directory, for the X2 FileFunction phase.
 *
 * Discovered from disk, never whitelisted: the phase's whole point is that a file
 * the expected table has never heard of is a hard finding, and a whitelisting
 * loader would hide exactly that. The `<board>-` prefix is NOT used to filter
 * either — a stray file without it must surface as unexpected, not vanish.
 *
 * `cached` re-uses the bytes loadFabGerbers already read (the four copper layers
 * plus the drills are the bulk of a board's artefact volume).
 */
export function loadFabArtefactFiles(dir: string, board: string, cached?: GerberSet): FileFunctionInput[] {
  if (!existsSync(dir)) return []
  const have = new Map<string, string>()
  for (const [file, text] of Object.entries(cached?.layers ?? {})) have.set(`${board}-${file}.gbr`, text as string)
  for (const d of cached?.drills ?? []) have.set(d.name, d.text)
  return readdirSync(dir)
    .filter((f) => f.endsWith(".gbr") || f.endsWith(".drl"))
    .sort()
    .map((name) => ({ name, text: have.get(name) ?? readFileSync(join(dir, name), "utf8") }))
}

function resolveInputs(argv: string[]): BoardInput[] {
  const root = process.cwd()
  let only: string | null = null
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--board") only = argv[++i]!
    else if (argv[i] === "--pitch") i++
    else if (!argv[i]!.startsWith("--")) only = argv[i]!
  }
  const names = only ? FAB_ARTEFACTS.filter((b) => b === only) : [...FAB_ARTEFACTS]
  if (only && names.length === 0) {
    console.error(`unknown board "${only}" — expected one of ${FAB_ARTEFACTS.join(", ")}`)
    process.exit(2)
  }
  return names.map((board) => ({
    board,
    path: join(root, "dist", "fab", board, "fab.circuit.json"),
    preCam: false,
  }))
}

if (import.meta.main) {
  const argv = process.argv.slice(2)
  const pi = argv.indexOf("--pitch")
  const pitch = pi >= 0 ? Number(argv[pi + 1]) : undefined
  if (pi >= 0 && !(Number.isFinite(pitch) && pitch! > 0)) {
    console.error(`--pitch expects a positive number of mm`)
    process.exit(2)
  }
  // This gate reads dist/fab bytes, so its verdict is only about the design if
  // those bytes came from the current build. Refuse otherwise (exit 2) — proven
  // necessary 2026-07-27, when a single-board export left the panel holding a
  // pre-fix merge and this gate faithfully reported the OLD defect.
  const staleSkips = assertFreshExports("check:gerber-erc", process.cwd(), resolveInputs(argv).map((i) => i.board), argv)

  try {
    await runGateCli({
      gate: "check:gerber-erc",
      waiverFile: "resources/dfm/waivers.yaml",
      resolveInputs,
      extraSkips: staleSkips,
      check: (cj, _waivers, ctx) => {
        const dir = join(process.cwd(), "dist", "fab", ctx.board)
        const gerbers = loadFabGerbers(dir, ctx.board)
        const present = Object.keys(gerbers.layers).length
        if (present === 0) throw new Error(`${ctx.board}: no copper gerbers in ${dir} — run bun run export:gerbers first`)
        if (gerbers.drills.length === 0) throw new Error(`${ctx.board}: no drill file in ${dir}`)
        const r = checkGerberErc(cj, gerbers, { board: ctx.board, gate: ctx.gate, pitch })
        console.log(
          `  ${ctx.board}: ${present} copper layers, ${r.stats.prims} primitives, ` +
            `${r.stats.pthBarrels} PTH + ${r.stats.npthHoles} NPTH, ${r.stats.anchors} pad anchors, ` +
            `${r.stats.islands} net-bearing islands (${r.stats.scanlines} scanlines, ${r.stats.runs} runs)`,
        )

        // Phase 2 — X2 layer identity. Same shipped bytes, different question:
        // the ERC asks what the copper CONNECTS, this asks what each file SAYS IT
        // IS. JLC acts on `%TF.FileFunction`, not the filename (help art.
        // "Misidentified Layers"), so this is the control point for the
        // In1→L2 / In2→L3 mapping and it was previously unasserted.
        const artefacts = loadFabArtefactFiles(dir, ctx.board, gerbers)
        const layerCount = cj.find((e: any) => e.type === "pcb_board")?.num_layers
        const ff = checkGerberFileFunctions(artefacts, {
          board: ctx.board, gate: ctx.gate,
          layerCount: typeof layerCount === "number" ? layerCount : undefined,
        })
        console.log(`  ${ctx.board}: ${artefacts.length} shipped files graded for TF.FileFunction / TF.FilePolarity`)

        return {
          findings: [...r.findings, ...ff.findings],
          skips: [...r.skips, ...ff.skips],
          scanned: r.scanned + ff.scanned,
        }
      },
    })
  } catch (e) {
    if (e instanceof GerberParseError || e instanceof ExcellonParseError) {
      console.error(`\n✗ check:gerber-erc HARNESS ERROR — unreadable fab artefact.`)
      console.error(`  ${e.message}`)
      console.error(
        `  The reader is deliberately fail-closed: an unrecognised construct is never skipped,\n` +
          `  because a gate that skips what it cannot read certifies its own blind spots.\n` +
          `  Extend scripts/lib/gerber-erc/${e instanceof GerberParseError ? "rs274x.ts" : "excellon.ts"} to model it.`,
      )
      process.exit(2)
    }
    console.error(`\n✗ check:gerber-erc HARNESS ERROR: ${e instanceof Error ? e.stack ?? e.message : String(e)}`)
    process.exit(2)
  }
}
