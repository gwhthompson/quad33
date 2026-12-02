/**
 * JLCPCB production-panel specification: one panel is one full Quad 33 board set,
 * 2× amplifier + 1× preamplifier + 1× tape-adapter + 1× disc-adapter + 1× power-supply
 * (6 instances, 5 unique designs).
 *
 * This file is the single source of truth for panel geometry. Consumers:
 *   - scripts/build-panel.ts              board placement (merges the per-board builds)
 *   - scripts/lib/panelize.ts             CAM pass: Edge_Cuts channels and tabs, mouse-bite
 *                                         and tooling drills, fiducials, rail silkscreen
 *   - scripts/export-assembly.ts          instance to designator-prefix mapping for BOM and CPL
 *   - scripts/check-panel.ts              the gate that re-verifies every constraint below
 *
 * JLCPCB constraints encoded here:
 *   - Assembly panel max 250×250 mm (Standard PCBA; rails and fiducials required).
 *   - Tab-routing + mouse bites (V-cut impossible: T-shaped amp outline, keying
 *     slits, rounded corners; Economic assembly only accepts mouse bites anyway).
 *   - Mouse bites: 5 holes Ø0.6 mm, pitch 0.95 mm (hole-edge gap 0.35 mm), on the
 *     board outline line at the tab centre.
 *   - Rails ≥5 mm (7 mm here to host fiducials ≥3.85 mm from the panel edge with a
 *     3 mm copper/silk keepout) + Ø2 mm NPTH tooling holes in the rail corners.
 *   - Edge fingers: ENIG, no chamfer and no gold-finger service, to match the
 *     setback fingers of edge-connector.tsx. Card insertion edges get neither
 *     tabs nor mouse bites, because residue on an edge that slides into the
 *     original dual-wipe socket would obstruct insertion.
 *
 * Coordinates: panel center = (0,0), +X right, +Y up (same convention as boards).
 * Instance `center` is the board's local (0,0) in panel coordinates.
 *
 * Layout (3 rows, bottoms aligned per row; 2 mm channels; ≈76 % utilization):
 *
 *   ┌────────────────────── 193.7 ──────────────────────┐
 *   │ rail 7                                            │
 *   │  ┌─────────────┐┌────────────┐         ▲          │
 *   │  │ TA tape 96×54││ A1 amp     │         │          │
 *   │  │   fingers →  ││ 77.7×56.5  │         │          │
 *   │  └─────────────┘└────────────┘                     │
 *   │  ┌──────────────┐┌────────────┐       215.5        │
 *   │  │ PR pre 88.9×57││ A2 amp    │                     │
 *   │  └──────────────┘└────────────┘        │           │
 *   │  ┌──────────┐┌───────────────┐         │           │
 *   │  │ DA disc  ││ PS psu 90×60  │         ▼           │
 *   │  │  80×80   │└───────────────┘                     │
 *   │  └──────────┘                                      │
 *   │ rail 7                                             │
 *   └────────────────────────────────────────────────────┘
 */

import {
  amplifierWidth,
  amplifierHeight,
  amplifierOutline,
  preamplifierWidth,
  preamplifierHeight,
  preamplifierOutline,
  tapeAdapterWidth,
  tapeAdapterHeight,
  tapeAdapterOutline,
  discAdapterWidth,
  discAdapterHeight,
  discAdapterOutline,
  powerSupplyWidth,
  powerSupplyHeight,
} from "./outlines"

export type Point = { x: number; y: number }
export type PanelEdge = "top" | "bottom" | "left" | "right"

// ── Process constants ────────────────────────────────────────

/** Rail (process edge) width on all four sides, mm. */
export const RAIL_WIDTH = 7
/** Routed channel between board outlines and between boards and rails, mm. */
export const CHANNEL_WIDTH = 2
/** Tab width along the board edge, mm. */
export const TAB_WIDTH = 5
/** Mouse-bite drill diameter, mm (JLC: Ø0.6). */
export const BITE_DIAMETER = 0.6
/** Mouse-bite hole count per tab side. */
export const BITE_COUNT = 5
/** Mouse-bite hole pitch, mm (edge-to-edge gap 0.35 — JLC band 0.3–0.4). */
export const BITE_PITCH = 0.95
/** Fiducial copper diameter / mask opening diameter, mm. */
export const FIDUCIAL_COPPER = 1
export const FIDUCIAL_MASK = 2
/** Tooling (positioning) hole diameter, mm — NPTH. */
export const TOOLING_DIAMETER = 2

// ── Derived interior frame ───────────────────────────────────
// Interior = the region board outlines may touch; rails + rail channels wrap it.

const INTERIOR_HALF_W = 87.85 // max row width 175.7 (TA+A1) / 2
const INTERIOR_HALF_H = 98.75 // rows 56.5 + 2 + 57 + 2 + 80 = 197.5 → /2

export const PANEL_WIDTH = 2 * (INTERIOR_HALF_W + CHANNEL_WIDTH + RAIL_WIDTH) // 193.7
export const PANEL_HEIGHT = 2 * (INTERIOR_HALF_H + CHANNEL_WIDTH + RAIL_WIDTH) // 215.5

/** Rail inner boundary rectangle (material boundary between rails and channels). */
export const RAIL_INNER = {
  left: -(INTERIOR_HALF_W + CHANNEL_WIDTH),
  right: INTERIOR_HALF_W + CHANNEL_WIDTH,
  bottom: -(INTERIOR_HALF_H + CHANNEL_WIDTH),
  top: INTERIOR_HALF_H + CHANNEL_WIDTH,
}

// ── Instances ────────────────────────────────────────────────

export interface PanelInstance {
  /** Designator prefix for BOM/CPL uniquification (A1R5, PRC12, …). */
  id: string
  /** Board name as used in dist/boards + dist/fab. */
  board: string
  /** Board local origin (= board center) in panel coordinates. */
  center: Point
  width: number
  height: number
  /** Board-local outline polygon (world = local + center). */
  outline: Point[]
  /** Card-edge insertion edges: NO tabs, NO mouse bites on these. */
  insertionEdges: PanelEdge[]
}

/** Rounded-rect outline for boards that declare borderRadius instead of an
 *  explicit outline polygon (PSU). Faceted like makeOutlineWithSlit's arc(). */
function roundedRectOutline(width: number, height: number, r: number): Point[] {
  const hw = width / 2
  const hh = height / 2
  const arc = (cx: number, cy: number, s: number, e: number): Point[] => {
    const pts: Point[] = []
    for (let i = 1; i <= 8; i++) {
      const a = ((s + ((e - s) * i) / 8) * Math.PI) / 180
      pts.push({
        x: Math.round((cx + r * Math.cos(a)) * 100) / 100,
        y: Math.round((cy + r * Math.sin(a)) * 100) / 100,
      })
    }
    return pts
  }
  return [
    { x: -hw, y: hh - r },
    ...arc(-hw + r, hh - r, 180, 90),
    { x: hw - r, y: hh },
    ...arc(hw - r, hh - r, 90, 0),
    { x: hw, y: -hh + r },
    ...arc(hw - r, -hh + r, 0, -90),
    { x: -hw + r, y: -hh },
    ...arc(-hw + r, -hh + r, -90, -180),
    { x: -hw, y: hh - r },
  ]
}

// Row bottoms: row1 (top) +42.25, row2 −16.75, row3 −98.75. See header sketch.
export const PANEL_INSTANCES: PanelInstance[] = [
  {
    id: "TA",
    board: "tape-adapter",
    center: { x: -39.85, y: 69.25 },
    width: tapeAdapterWidth,
    height: tapeAdapterHeight,
    outline: tapeAdapterOutline,
    insertionEdges: ["right"],
  },
  {
    id: "A1",
    board: "amplifier",
    center: { x: 49.0, y: 70.5 },
    width: amplifierWidth,
    height: amplifierHeight,
    outline: amplifierOutline,
    insertionEdges: ["bottom"],
  },
  {
    id: "PR",
    board: "preamplifier",
    center: { x: -39.85, y: 11.75 },
    width: preamplifierWidth,
    height: preamplifierHeight,
    outline: preamplifierOutline,
    insertionEdges: ["bottom"],
  },
  {
    id: "A2",
    board: "amplifier",
    center: { x: 45.45, y: 11.5 },
    width: amplifierWidth,
    height: amplifierHeight,
    outline: amplifierOutline,
    insertionEdges: ["bottom"],
  },
  {
    id: "DA",
    board: "disc-adapter",
    center: { x: -47.85, y: -58.75 },
    width: discAdapterWidth,
    height: discAdapterHeight,
    outline: discAdapterOutline,
    insertionEdges: ["bottom"],
  },
  {
    id: "PS",
    board: "power-supply",
    // MOVED 5 mm SOUTH 2026-08-25 (was y −63.75) for the 90×70 → 90×60 shrink.
    // The bottom row's height is set by DA (80 mm, bottom flush with the interior
    // boundary at −98.75), NOT by PS — so the panel stays 193.7 × 215.5 and only
    // PS re-seats. Left where it was, PS's bottom edge would have sat at −93.75,
    // making the channel its two rail tabs bridge 7 mm instead of the 2 mm they
    // are designed for. Bottom-flush restores it: PS now spans y[−98.75, −38.75],
    // a 2.000 mm bottom channel and a 2.000 mm DA channel on x, unchanged.
    center: { x: 39.15, y: -68.75 },
    width: powerSupplyWidth,
    height: powerSupplyHeight,
    outline: roundedRectOutline(powerSupplyWidth, powerSupplyHeight, 2),
    insertionEdges: [],
  },
]

// ── Tabs ─────────────────────────────────────────────────────
// A tab is a TAB_WIDTH-wide material bridge across a channel. `at` is the tab
// centre along the edge axis (x for top/bottom edges, y for left/right), in
// PANEL coordinates. `to` = "rail" or the neighbour instance across the channel.
// Mouse bites are drilled on the board-outline line of `from` — and of `to`
// when `to` is another instance (both boards must depanel cleanly). Rail-side
// tab stubs stay on the rail (scrap).

export interface PanelTab {
  from: string
  edge: PanelEdge
  at: number
  to: "rail" | string
}

export const PANEL_TABS: PanelTab[] = [
  // tape-adapter — fingers on RIGHT edge (no tabs there)
  { from: "TA", edge: "top", at: -75, to: "rail" },
  { from: "TA", edge: "top", at: -8, to: "rail" },
  { from: "TA", edge: "left", at: 55, to: "rail" },
  { from: "TA", edge: "left", at: 84, to: "rail" },
  { from: "TA", edge: "bottom", at: -70, to: "PR" },
  { from: "TA", edge: "bottom", at: -8, to: "PR" },
  // amplifier #1 — fingers on BOTTOM (T-tab band; no tabs bottom).
  // NB the amp's side edges only exist ABOVE the T-step (bodyBottom, world
  // y = center.y − 28.25 + 13.0): A1 right edge spans y ∈ [55.25, 98.75].
  // (slitDepth is 13.0 in outlines.ts — was 12.8 pre-V5.9.)
  { from: "A1", edge: "top", at: 22, to: "rail" },
  { from: "A1", edge: "top", at: 76, to: "rail" },
  { from: "A1", edge: "right", at: 62, to: "rail" },
  { from: "A1", edge: "right", at: 90, to: "rail" },
  // preamplifier — fingers on BOTTOM. PR→A2 tabs must land on A2's left edge,
  // which only exists above A2's T-step (y ≥ −3.75).
  { from: "PR", edge: "left", at: -5, to: "rail" },
  { from: "PR", edge: "left", at: 32, to: "rail" },
  { from: "PR", edge: "right", at: 5, to: "A2" },
  { from: "PR", edge: "right", at: 32, to: "A2" },
  // amplifier #2 — fingers on BOTTOM; right edge spans y ∈ [−3.75, 39.75]
  { from: "A2", edge: "right", at: 5, to: "rail" },
  { from: "A2", edge: "right", at: 32, to: "rail" },
  // disc-adapter — fingers on BOTTOM
  { from: "DA", edge: "left", at: -85, to: "rail" },
  { from: "DA", edge: "left", at: -32, to: "rail" },
  { from: "DA", edge: "right", at: -85, to: "PS" },
  // −40 → −50 with the PS south move: PS's top edge is now −38.75, so a 5 mm-wide
  // tab centred at −40 would overhang the end of its host segment.
  { from: "DA", edge: "right", at: -50, to: "PS" },
  // power-supply — no fingers
  { from: "PS", edge: "bottom", at: 10, to: "rail" },
  { from: "PS", edge: "bottom", at: 70, to: "rail" },
]

// ── Rail furniture ───────────────────────────────────────────

/** Panel (global) fiducials, top copper — 3, asymmetric (BR corner omitted).
 *  Centres ≥3.85 mm from the panel edge; 3 mm copper/silk keepout radius. */
export const PANEL_FIDUCIALS: Point[] = [
  { x: -80, y: 103.75 },
  { x: 80, y: 103.75 },
  { x: -80, y: -103.75 },
]

/** Ø2 mm NPTH tooling holes, one per rail corner. */
export const PANEL_TOOLING_HOLES: Point[] = [
  { x: -93.35, y: 104.25 },
  { x: 93.35, y: 104.25 },
  { x: -93.35, y: -104.25 },
  { x: 93.35, y: -104.25 },
]

/** Rail silkscreen (top). JLCJLCJLCJLC = JLC order-number placement marker
 *  (select "Order Number: Specify a location" in the order form). */
export const PANEL_SILK: { text: string; at: Point; heightMm: number }[] = [
  { text: "QUAD33 V5 SET PANEL 2026-07 (2xAMP PRE TAPE DISC PSU)", at: { x: 0, y: 104.25 }, heightMm: 1.5 },
  { text: "JLCJLCJLCJLC", at: { x: 20, y: -104.25 }, heightMm: 1.5 },
]

// ── Helpers shared by consumers ──────────────────────────────

/** World-coordinate bbox edges of an instance. */
export function instanceEdges(inst: PanelInstance) {
  return {
    left: inst.center.x - inst.width / 2,
    right: inst.center.x + inst.width / 2,
    bottom: inst.center.y - inst.height / 2,
    top: inst.center.y + inst.height / 2,
  }
}

export function getInstance(id: string): PanelInstance {
  const inst = PANEL_INSTANCES.find((i) => i.id === id)
  if (!inst) throw new Error(`panel-spec: unknown instance "${id}"`)
  return inst
}
