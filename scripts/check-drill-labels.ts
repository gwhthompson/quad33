#!/usr/bin/env bun
/**
 * check:drill-labels — every emitted drill tool's `.AperFunction` must match
 * circuit-json element truth.
 *
 * The Excellon writer used to derive that attribute from a single `is_plated`
 * boolean and hardcode `ComponentDrill`, so all 379 vias across the fleet
 * were labelled as component lead holes. Upstream fixed it in
 * circuit-json-to-gerber 0.0.113 (#195); this gate keeps it fixed and goes red
 * if a writer change brings the old labels back.
 *
 * It asserts and never rewrites: the CAM pipeline emits, this reads back the
 * shipped bytes in dist/fab/<board>/ and grades them against
 * fab.circuit.json. See scripts/lib/drill-labels.ts for the rules and the
 * spec citations.
 *
 *   bun run scripts/check-drill-labels.ts [--board <name>]
 *
 * exit 0 = pass · 1 = hard finding · 2 = harness error (incl. no board resolved,
 * or a drill file that is present but unreadable — it never skips silently).
 */

import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { checkDrillLabels, type DrillFileInput } from "./lib/drill-labels.ts"
import { runGateCli, type BoardInput } from "./lib/gates/run-cli.ts"
import { assertFreshExports } from "./lib/gates/export-freshness.ts"
import { FAB_ARTEFACTS } from "./lib/boards.ts"


/** Every emitted Excellon file for a board, by the two filename forms the
 *  exporter uses (`-drill-<span>.drl` and `-drill_<span>.drl`). Discovered from
 *  disk rather than whitelisted, so a drill file this gate has never heard of
 *  still gets graded instead of being skipped. */
export function loadDrillFiles(dir: string, board: string): DrillFileInput[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter((f) => f.startsWith(`${board}-drill`) && f.endsWith(".drl"))
    .sort()
    .map((name) => ({ name, text: readFileSync(join(dir, name), "utf8") }))
}

function resolveInputs(argv: string[]): BoardInput[] {
  const root = process.cwd()
  let only: string | null = null
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--board") only = argv[++i]!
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
  // This gate reads dist/fab bytes, so its verdict is only about the current
  // design if those bytes came from the current build (same rationale as
  // check:gerber-erc).
  const staleSkips = assertFreshExports(
    "check:drill-labels",
    process.cwd(),
    resolveInputs(argv).map((i) => i.board),
    argv,
  )

  try {
    await runGateCli({
      gate: "check:drill-labels",
      waiverFile: "resources/dfm/waivers.yaml",
      resolveInputs,
      extraSkips: staleSkips,
      check: (cj, _waivers, ctx) => {
        const dir = join(process.cwd(), "dist", "fab", ctx.board)
        const files = loadDrillFiles(dir, ctx.board)
        if (files.length === 0) {
          throw new Error(`${ctx.board}: no drill files in ${dir} — run bun run export:gerbers first`)
        }
        const r = checkDrillLabels(cj, files, { board: ctx.board, gate: ctx.gate })
        console.log(
          `  ${ctx.board}: ${r.scanned} drill tools across ${files.length} file(s) — ` +
            files.map((f) => f.name).join(", "),
        )
        return r
      },
    })
  } catch (e) {
    console.error(`\n✗ check:drill-labels HARNESS ERROR: ${e instanceof Error ? e.stack ?? e.message : String(e)}`)
    process.exit(2)
  }
}
