#!/usr/bin/env bun
/**
 * check:routing — routing/placement DRC tier as a first-class gate.
 *
 * All 5 boards set `routingDisabled` (hand-routed with explicit octilinear
 * pcbPath traces), which silently disables the ENTIRE routing DRC tier at build
 * (@tscircuit/core 0.0.2491 index.js:169187,169201). So `bun run build` emits routes it
 * never checks — trace overlaps, via clearances, misaligned vias ship unseen.
 * Until now these ran only in the async Stop hook (fires on edits, not in
 * check:fab). This gate runs runAllRoutingChecks + runAllPlacementChecks against
 * each board's BUILT dist/boards/tscircuit/<board>/circuit.json.
 *
 * The tier + suppression list are shared with the hook via
 * scripts/lib/gates/routing-tier.ts, so gate and hook can never diverge.
 *
 *   bun run scripts/check-routing.ts [--board <name>]
 *
 * Exit 0 if every board is clean (post-waiver); 1 on any hard fail; 2 on harness
 * error. Sidecar: dist/check-routing-result.json.
 */

import { join } from "node:path"
import type { GateResult } from "./lib/gates/types"
import { runGateCli, type BoardInput } from "./lib/gates/run-cli"
import { runRoutingTier } from "./lib/gates/routing-tier"
import { BOARD_NAMES } from "./lib/boards.ts"


/**
 * Routing is a PRE-CAM property — it lives in the built routes, which the CAM
 * passes (pours/silk/paste/drills) never touch. So this gate reads the built
 * dist json directly, NOT fab.circuit.json. preCam is false because dist/boards
 * IS the intended, authoritative input here (no antipad-carve warning wanted).
 */
function resolveInputs(argv: string[]): BoardInput[] {
  const root = process.cwd()
  let only: string | null = null
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--board") only = argv[++i]
    else if (!argv[i].startsWith("--")) only = argv[i]
  }
  const names = only ? BOARD_NAMES.filter((b) => b === only) : [...BOARD_NAMES]
  return names.map((board) => ({
    board,
    path: join(root, "dist", "boards", "tscircuit", board, "circuit.json"),
    preCam: false,
  }))
}

async function check(cj: any[], _waivers: unknown, ctx: { board: string; gate: string }): Promise<GateResult> {
  const findings = await runRoutingTier(cj as any[], ctx.board, ctx.gate)
  // scanned = routing subjects modelled (traces + vias); informational.
  const scanned = cj.filter((e) => e.type === "pcb_trace" || e.type === "pcb_via").length
  return { findings, skips: [], scanned }
}

if (import.meta.main) {
  await runGateCli({
    gate: "check:routing",
    waiverFile: "resources/dfm/waivers.yaml",
    resolveInputs,
    check: (cj, _waivers, ctx) => check(cj, _waivers, ctx),
  })
}
