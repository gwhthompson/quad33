#!/usr/bin/env bun
/**
 * Build the JLCPCB production-panel circuit.json by MERGING the six instances'
 * per-board builds — NOT by evaluating a <panel> element.
 *
 *   bun run build:board panel  # writes dist/boards/tscircuit/panel/circuit.json
 *
 * Why merge instead of tscircuit's native <panel> (decided 2026-07-08 after a
 * working native prototype): the panel-context build has two upstream
 * placement bugs that corrupt REAL copper, both invisible until a per-instance
 * geometric diff against the standalone builds was run —
 *   1. edge-anchor placement (pcbBottomEdgeY / pcbRightEdgeX, used by every
 *      J1 edge connector) resolves at BOARD-LOCAL coordinates under a panel:
 *      all four card boards' finger pads landed unoffset, scattered across
 *      other instances' areas;
 *   2. pcbPack stage groups (preamplifier) re-run in panel context and apply
 *      the board's X offset twice (43 components at 2·pcbX, Y correct).
 * Fixing either at source would change how the verified boards resolve their
 * own placement frames (J1-anchored pcbPath traces are written board-absolute
 * BECAUSE of the edge-anchor mechanism) — an unacceptable re-verification cost
 * for boards that are DFM-clear (JLCDFM round 3). Merging sidesteps the whole
 * class: panel geometry is the round-3-verified per-board content BY
 * CONSTRUCTION, translated by the panel-spec offsets.
 *
 * What this does per instance (spec: boards/tscircuit/panel-spec.ts):
 *   - loads dist/fab/<board>/fab.circuit.json — the POST-CAM as-fabricated board,
 *     i.e. the exact bytes check:copper / check:fabdfm / check:gerber-erc graded
 *     (see "why post-CAM" below);
 *   - prefixes every id-valued field (recursive, keys matching *_id / *_ids)
 *     with "<instanceId>__" so 6 instances coexist (this also keeps nets
 *     per-instance: A1's GND and A2's GND stay distinct source_nets, so
 *     island-ERC style gates see no phantom cross-board splits);
 *   - translates every {x,y} coordinate object and top-level x/y field inside
 *     pcb_* and cad_* elements by the instance centre (schematic + source
 *     elements carry schematic-space coordinates — ids rewritten, geometry
 *     untouched);
 *   - drops nothing: warnings etc. ride along, tagged by their prefixed ids.
 * Then appends one pcb_panel record (193.7 × 215.5 at origin), which makes
 * circuit-json-to-gerber draw the panel rect and skip per-board outlines; the
 * panelize CAM pass draws the real tab-routing boundary from the same spec.
 *
 * WHY POST-CAM (changed 2026-07-27; was dist/boards/tscircuit/<board>/circuit.json).
 * export-gerbers re-runs the whole board-level CAM chain on whatever this merge
 * produces. Merging PRE-CAM content meant those passes computed their cuts at
 * PANEL coordinates, and at least one of them is translation-VARIANT: openPours'
 * neck trim is driven by pour-neck's absolute-grid scanline sampling, so the same
 * island can take a different (valid, gate-clean, but not identical) cut once
 * translated. Measured live on the tape-adapter's pcb_copper_pour_15 — panel bbox
 * 5.06 × 0.86 mm vs standalone 4.87 × 0.83 mm — which check:panel's equiv-geometry
 * rule failed, correctly: the panel was no longer derivable from the verified
 * boards. Merging post-CAM makes the CAM chain run over already-CAM'd content,
 * where every pass is a no-op (each is idempotent — normalize-drills / -paste /
 * -pours by explicit dedup predicate, normalize-silkscreen by recomputing the same
 * deterministic placement from unchanged pad bounds, openPours by finding no
 * remaining sub-floor island or free-edge neck to act on). A no-op has nothing to
 * compute at panel coordinates, so translation-variance inside those kernels can no
 * longer reach the panel — the equivalence is by construction rather than by luck.
 * Ordering: the five boards must be exported BEFORE the panel; export-gerbers.ts
 * enforces that (panel last), and the build manifest below hashes each
 * fab.circuit.json so a panel merged from a stale instance is caught by check:fab's
 * staleness gate and by check:panel's own assertFreshExports.
 *
 * Verification: check:panel re-diffs every instance's post-CAM pcb geometry
 * in dist/fab/panel/fab.circuit.json against the standalone
 * dist/fab/<board>/fab.circuit.json offset by the spec centre.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import {
  PANEL_HEIGHT,
  PANEL_INSTANCES,
  PANEL_WIDTH,
} from "../boards/tscircuit/panel-spec"
import { fabCircuitJsonRel, snapshotBuildInputs, writeBuildManifest } from "./lib/staleness"

const projectRoot = process.cwd()
const distBoards = join(projectRoot, "dist", "boards", "tscircuit")

type Cj = Record<string, any>

const ID_KEY = /_ids?$/

/** Prefix every id string under an *_id / *_ids key, at ANY array depth.
 *
 *  The depth matters: `source_component.internally_connected_source_port_ids`
 *  is an array of GROUPS (string[][]), and a mapper that only prefixed
 *  top-level strings left every one of those ids bare. They then resolved to
 *  nothing on the panel, so `copper-model.ts`'s ICP union — the thing that
 *  makes two decomposition slices of one etched glyph read as ONE conductor —
 *  silently did nothing there. Found 2026-08-12: 26 hard `short` findings on
 *  the panel between abutting copper-identity-mark slices that are clean on
 *  every standalone board. Nothing before the marks abutted, so nothing before
 *  the marks noticed. */
const prefixIdValue = (v: any, prefix: string): any =>
  Array.isArray(v)
    ? v.map((x) => prefixIdValue(x, prefix))
    : typeof v === "string" && v
      ? `${prefix}${v}`
      : v

export function prefixIds(node: any, prefix: string): any {
  if (Array.isArray(node)) return node.map((n) => prefixIds(n, prefix))
  if (node === null || typeof node !== "object") return node
  const out: Cj = {}
  for (const [k, v] of Object.entries(node)) {
    if (ID_KEY.test(k)) out[k] = prefixIdValue(v, prefix)
    else out[k] = prefixIds(v, prefix)
  }
  return out
}

/** Recursively translate every object carrying numeric x AND y by (dx,dy).
 *  Applied only inside pcb_* / cad_* elements — their {x,y} objects are all
 *  PCB-space positions (centers, pads, route points, brep rings, outlines,
 *  anchor positions, cad positions). Top-level scalar x/y fields (pcb_smtpad,
 *  pcb_via, pcb_hole, pcb_plated_hole, pcb_port, pcb_solder_paste) are the
 *  same rule applied to the element itself. */
function translate(node: any, dx: number, dy: number): any {
  if (Array.isArray(node)) return node.map((n) => translate(n, dx, dy))
  if (node === null || typeof node !== "object") return node
  const out: Cj = { ...node }
  if (typeof out.x === "number" && typeof out.y === "number") {
    out.x += dx
    out.y += dy
  }
  for (const [k, v] of Object.entries(out)) {
    if (k === "x" || k === "y") continue
    out[k] = translate(v, dx, dy)
  }
  return out
}

/** Merge the six instances into the panel circuit.json. Throws if any board's
 *  dist build is missing. Returns the output path. Called by the CLI below AND
 *  inline by export-gerbers.ts whenever the panel is exported, so the panel
 *  json can never go stale relative to the per-board builds. */
export function buildPanelCircuitJson(): string {
  const panelManifestArgs = {
    projectRoot,
    board: "panel",
    entryRel: join("boards", "tscircuit", "panel-spec.ts"),
    extraInputRels: [...new Set(PANEL_INSTANCES.map((i) => fabCircuitJsonRel(i.board)))],
  }
  const preInputs = snapshotBuildInputs(panelManifestArgs)
  const merged: Cj[] = []
  for (const inst of PANEL_INSTANCES) {
    const p = join(projectRoot, fabCircuitJsonRel(inst.board))
    if (!existsSync(p)) {
      throw new Error(
        `${inst.id}: ${p} not found — the panel merges POST-CAM boards, so run \`bun run export:gerbers ${inst.board}\` (or a full \`bun run export:gerbers\`) first.`,
      )
    }
    const cj = JSON.parse(readFileSync(p, "utf8")) as Cj[]
    const prefix = `${inst.id}__`
    for (const el of cj) {
      let out = prefixIds(el, prefix)
      const t: string = out.type ?? ""
      if (t.startsWith("pcb_") || t.startsWith("cad_")) out = translate(out, inst.center.x, inst.center.y)
      merged.push(out)
    }
  }

  merged.push({
    type: "pcb_panel",
    pcb_panel_id: "pcb_panel_0",
    width: PANEL_WIDTH,
    height: PANEL_HEIGHT,
    thickness: 1.6,
    center: { x: 0, y: 0 },
    covered_with_solder_mask: true,
  })

  const outDir = join(distBoards, "panel")
  mkdirSync(outDir, { recursive: true })
  const outPath = join(outDir, "circuit.json")
  writeFileSync(outPath, JSON.stringify(merged))

  // Freshness chain: the panel's inputs are panel-spec.ts (+ its import graph) and the
  // per-board POST-CAM fab.circuit.jsons merged above — recorded by content hash so the
  // staleness gate can tell a re-merged panel from a stale one. checkBuildEdge re-reads any
  // input under dist/ from the manifest's own key set, so re-exporting one board (which
  // rewrites its fab.circuit.json) marks the panel stale until it is re-merged.
  writeBuildManifest({ ...panelManifestArgs, inputs: preInputs })

  const counts = new Map<string, number>()
  for (const e of merged) counts.set(e.type, (counts.get(e.type) ?? 0) + 1)
  console.log(
    `✓ panel: merged ${PANEL_INSTANCES.length} instances (${PANEL_INSTANCES.map((i) => i.id).join(", ")}) → ${outPath.replace(projectRoot + "/", "")}`,
  )
  console.log(
    `  ${merged.length} elements: ${["pcb_component", "pcb_smtpad", "pcb_trace", "pcb_copper_pour", "pcb_via", "pcb_board"].map((t) => `${t.replace("pcb_", "")}=${counts.get(t) ?? 0}`).join(", ")}`,
  )
  return outPath
}

if (import.meta.main) {
  try {
    buildPanelCircuitJson()
  } catch (err) {
    console.error(`✗ ${(err as Error).message}`)
    process.exit(1)
  }
}
