/**
 * Single source of truth for per-board stitch-via generation parameters.
 *
 * Both the plane-net list and the component skip-list are DERIVED from the
 * board's own source, never hardcoded in callers:
 *
 *  - planeNets: "GND" plus the `powerNet="X"` prop of the board's
 *    <PourStackUp4Layer> (amp/preamp/tape: HT, PSU: HT_RAW, disc: HT_DISC).
 *    Syncing with the wrong key silently writes an empty list for the power
 *    net and the inner-plane bonding loses its author vias (2026-06-10, PSU).
 *
 *  - skipComponents: every <Quad33EdgeConnector name="..."> instance. The
 *    edge connector bonds its own fingers to the planes via its
 *    powerPins/groundPins plane-via mechanism (edge-connector.tsx), and its
 *    finger pads must stay clear of generated stitch vias — the Painton
 *    socket springs wipe across them (2026-07-06: new core emits finger
 *    copper as regular pcb_smtpads, so without this exclusion the sync tool
 *    plants vias in the wipe zone).
 *
 * Used by scripts/sync-stitch-vias.ts (as its default) and scripts/build-board.ts,
 * so the two agree by construction.
 */
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"

export interface StitchPlaneConfig {
  planeNets: string[]
  skipComponents: string[]
}

export const deriveStitchConfig = (projectRoot: string, board: string): StitchPlaneConfig => {
  const tsxPath = join(projectRoot, "boards", "tscircuit", `${board}.circuit.tsx`)
  const source = existsSync(tsxPath) ? readFileSync(tsxPath, "utf8") : ""

  const powerNetMatch = source.match(/<PourStackUp4Layer[^>]*\bpowerNet="([A-Za-z0-9_]+)"/s)
  const planeNets = ["GND", powerNetMatch?.[1] ?? "HT"]

  const skipComponents: string[] = []
  for (const m of source.matchAll(/<Quad33EdgeConnector[\s\S]*?\bname="([^"]+)"/g)) {
    skipComponents.push(m[1])
  }

  return { planeNets, skipComponents }
}
