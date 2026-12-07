/**
 * CAM pour pass, applied to circuit.json in memory just before gerber conversion
 * in `export-gerbers.ts`; the on-disk circuit.json stays as design intent.
 *
 * Project rule: no plated hole bonds to an inner plane, as on the ordered boards.
 * Planes reach through-hole parts by parallel stitch vias. The pour solver clears
 * different-net plated holes itself but bonds same-net ones solid, so this pass
 * carves a clearance round every plated hole that still touches inner-plane
 * copper. A hole the solver already cleared, by its own ring, a merged ring or a
 * notch in the outline, is skipped, which also makes the pass idempotent.
 *
 * The carve is net-blind, so it can remove a hole's only bond (PSU C5.pin1 shipped
 * floating, 2026-07-27). `findSoleBondOrphans` runs before any mutation and the
 * caller hard-fails the export; the fix belongs in the board source (a same-net
 * stitch via at the pad).
 *
 * Clearance: the hole's outer copper (circle, or stadium for a pill) grown by the
 * solver's own 0.2 mm via clearance, as a 32-vertex ring appended to
 * `inner_rings`, which the gerber writer draws as a clear region. Only inner pours
 * are touched. The pass also clears the top pour over each copper-mark window.
 *
 * Polygon geometry carries `points`/`vertices`, not x/y, so the NaN guards are
 * load-bearing.
 */

import type { Pt } from "./geometry"
import { findSoleBondOrphans, type SoleBondOrphan } from "./pour-sole-bond"
import { markPcbComponentIds } from "./normalize-paste"
import { copperMarkWindows, type CopperMarkWindowRect } from "../../boards/tscircuit/silk/copper-mark-windows"
import { PANEL_INSTANCES } from "../../boards/tscircuit/panel-spec"

type Cj = Record<string, any>
type Vertex = { x: number; y: number; bulge?: number }
type Ring = { vertices: Vertex[] }

export interface PourStats {
  /** total (plated-hole, inner-plane) antipads added */
  holesCarved: number
  /** inner-plane layer name → antipads added */
  perPlane: Record<string, number>
  /** candidate (hole, plane) pairs skipped because already carved / idempotent re-run */
  skippedAlreadyCarved: number
  innerPours: number
  platedHoles: number
  notes: string[]
  /** Plated holes whose only same-net bond is an inner plane this pass carves
   *  away; the caller hard-fails the export on a non-empty list. */
  orphans: SoleBondOrphan[]
  /** §5: TOP-pour windows cleared around a copper identity mark */
  markWindowsCarved: number
  /** windows already clear (idempotent re-run, or a panel merged post-CAM) */
  markWindowsAlreadyClear: number
  /** per-window one-liners for the export log */
  perMarkWindow: string[]
  /**
   * Mark copper with no window, or a window over no mark. Either way the
   * artwork ships wrong (fused into the fill, or a bare hole in the pour), so
   * the CALLER must hard-fail — the fix is a placement in
   * `boards/tscircuit/silk/copper-mark-windows.ts`, never a CAM edit.
   */
  markWindowFailures: string[]
}

/**
 * FACETING — read this before "fixing" a sub-0.2 mm antipad measurement (2026-08-05).
 *
 * Both constants below are NOMINAL. A regular n-gon inscribed on radius r is closest to the
 * centre at each EDGE MIDPOINT, not at a vertex, so the clearance an inspector measures off
 * the gerber is r·cos(π/n) − r_feature, i.e. short of the nominal by the sagitta r·(1−cos(π/n))
 * = 0.4815 % of r. At n=32 that is 11 µm on a Ø4.3 hole and 5 µm on a Ø1.8 THT pad. It scales
 * with radius, so the biggest hole always looks worst — which is exactly the ordering a
 * measuring pass sees, and exactly why it looks like a bug and is not one.
 *
 * Worked, against the shipped 2026-08-05 bytes (measured to 4 dp, arc-free gerbers):
 *   PSU Ø4.3 NPTH   2.35·cos(π/32) − 2.15 = 0.1887   PSU Ø3.2 NPTH  → 0.1913
 *   tape Ø1.1 NPTH                        = 0.1964   tape Ø0.6 NPTH → 0.1976
 * A 20-source JLC harvest flagged the 0.1887 as under their NPTH article's "0.2–0.3 mm copper
 * clearance". It is not a free parameter and it is not ours: NPTH rings come from
 * @tscircuit/copper-pour-solver (`pcb_hole` → pad with connectivityKey "hole:", carved at
 * `cutoutMargin ?? 0`), fed by core's `props.cutoutMargin ?? props.clearance ?? 0.2`;
 * `pour-stackup.tsx` passes neither, so the nominal is core's 0.2 exactly. The 32 is
 * the default of the solver's `circleToPolygon(center, radius, numSegments = 32)`, with no
 * prop to set it (copper-pour-solver 0.0.74). Disposition 2026-08-05: LEAVE AS IS. Mask never opens as
 * far as the copper at any NPTH (worst −0.041 mm PSU / −0.048 mm tape, so no copper is exposed
 * at any hole wall), and JLC's own NPTH drill tolerance is ±0.08 mm — 3.5× the deficit.
 */
const RADIAL_CLEARANCE = 0.2 // mm — matches the pour-solver via-antipad clearance (measured)
const CIRCLE_SEGMENTS = 32 // match the solver's via-antipad ring vertex count
const CAP_SEGMENTS = 16 // per stadium semicircle cap
const DEDUP_TOL = 0.02 // mm — an antipad pulled in by this much and still inside an existing ring is already carved

/** A layer is an inner plane iff it is neither the top nor bottom outer copper. */
function isInnerLayer(layer: unknown): boolean {
  return typeof layer === "string" && layer !== "top" && layer !== "bottom"
}

/** Regular n-gon, CCW, vertices on a circle of the given radius. */
function circleRing(cx: number, cy: number, radius: number, n: number): Ring {
  const vertices: Vertex[] = []
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n
    vertices.push({ x: cx + radius * Math.cos(a), y: cy + radius * Math.sin(a) })
  }
  return { vertices }
}

/**
 * Stadium (rounded-rectangle) ring for pill/oval holes, CCW. `ow`×`oh` is the
 * outer-copper bounding box; radius = min(ow,oh)/2 + clearance, the straight run
 * = |ow-oh| is preserved. Caps are `CAP_SEGMENTS`-segment semicircles.
 */
function stadiumRing(cx: number, cy: number, ow: number, oh: number, clearance: number): Ring {
  const r = Math.min(ow, oh) / 2 + clearance
  const vertices: Vertex[] = []
  const arc = (ccx: number, ccy: number, a0: number, a1: number) => {
    for (let i = 0; i <= CAP_SEGMENTS; i++) {
      const a = a0 + ((a1 - a0) * i) / CAP_SEGMENTS
      vertices.push({ x: ccx + r * Math.cos(a), y: ccy + r * Math.sin(a) })
    }
  }
  if (ow >= oh) {
    // horizontal pill: caps left/right, straight top/bottom
    const L = (ow - oh) / 2
    arc(cx + L, cy, -Math.PI / 2, Math.PI / 2) // right cap, sweeping through 0°
    arc(cx - L, cy, Math.PI / 2, (3 * Math.PI) / 2) // left cap, through 180°
  } else {
    // vertical pill: caps top/bottom, straight left/right
    const L = (oh - ow) / 2
    arc(cx, cy + L, 0, Math.PI) // top cap, through 90°
    arc(cx, cy - L, Math.PI, 2 * Math.PI) // bottom cap, through 270°
  }
  return { vertices }
}

/** Antipad ring for a plated hole + its bounding radius (for the overlap test). */
function holeAntipad(h: Cj): { ring: Ring; boundRadius: number } | null {
  const cx = h.x
  const cy = h.y
  if (!Number.isFinite(cx) || !Number.isFinite(cy)) return null
  const ow = h.outer_width
  const oh = h.outer_height
  if (Number.isFinite(ow) && Number.isFinite(oh) && (ow !== oh || !h.outer_diameter)) {
    return {
      ring: stadiumRing(cx, cy, ow, oh, RADIAL_CLEARANCE),
      boundRadius: Math.max(ow, oh) / 2 + RADIAL_CLEARANCE,
    }
  }
  const od = h.outer_diameter
  if (!Number.isFinite(od) || od <= 0) return null
  const radius = od / 2 + RADIAL_CLEARANCE
  return { ring: circleRing(cx, cy, radius, CIRCLE_SEGMENTS), boundRadius: radius }
}

/** The antipad's outline pulled in by `distance`, plus its centroid. */
function antipadProbe(v: Vertex[], distance: number): Vertex[] {
  const cx = v.reduce((s, p) => s + p.x, 0) / v.length
  const cy = v.reduce((s, p) => s + p.y, 0) / v.length
  const pulledIn = v.map((p) => {
    const r = Math.hypot(p.x - cx, p.y - cy)
    const k = r > distance ? (r - distance) / r : 0
    return { x: cx + (p.x - cx) * k, y: cy + (p.y - cy) * k }
  })
  return [...pulledIn, { x: cx, y: cy }]
}

/** True when no pour copper reaches the antipad: every probe point is outside the pour's
 *  outline (the solver cut the clearance into the outline) or inside a clear ring (the
 *  same ring, a larger one, or the solver's merge of this hole's ring with a neighbour's). */
function isAlreadyClear(antipad: Ring, outer: Vertex[], clearRings: Ring[]): boolean {
  return antipadProbe(antipad.vertices, DEDUP_TOL).every(
    (p) => !pointInRing(p.x, p.y, outer) || clearRings.some((ring) => pointInRing(p.x, p.y, ring.vertices)),
  )
}

/** Ray-cast point-in-polygon (ring is a closed loop of vertices). */
export function pointInRing(x: number, y: number, v: Vertex[]): boolean {
  let inside = false
  for (let i = 0, j = v.length - 1; i < v.length; j = i++) {
    const yi = v[i].y
    const yj = v[j].y
    if (yi > y !== yj > y) {
      const xInt = ((v[j].x - v[i].x) * (y - yi)) / (yj - yi) + v[i].x
      if (x < xInt) inside = !inside
    }
  }
  return inside
}

/** Min distance from a point to a closed polygon boundary. */
function distToRing(x: number, y: number, v: Vertex[]): number {
  let best = Infinity
  for (let i = 0, j = v.length - 1; i < v.length; j = i++) {
    const ax = v[j].x
    const ay = v[j].y
    const bx = v[i].x
    const by = v[i].y
    const dx = bx - ax
    const dy = by - ay
    const len2 = dx * dx + dy * dy
    let t = len2 > 0 ? ((x - ax) * dx + (y - ay) * dy) / len2 : 0
    t = Math.max(0, Math.min(1, t))
    const d = Math.hypot(x - (ax + t * dx), y - (ay + t * dy))
    if (d < best) best = d
  }
  return best
}

/**
 * Windows for `board`, panel-aware. The panel merges the boards' POST-CAM
 * fab.circuit.json, so its pours arrive with these windows already cut and
 * translated — the carve below re-checks and no-ops. Resolving them here anyway
 * keeps the panel self-checking rather than trusting the merge, and matches the
 * PANEL_INSTANCES expansion badge-relief.ts:144 uses.
 */
export function resolveMarkWindows(board: string): CopperMarkWindowRect[] {
  if (board !== "panel") return copperMarkWindows(board)
  const out: CopperMarkWindowRect[] = []
  for (const inst of PANEL_INSTANCES)
    for (const w of copperMarkWindows(inst.board))
      out.push({
        minX: w.minX + inst.center.x,
        maxX: w.maxX + inst.center.x,
        minY: w.minY + inst.center.y,
        maxY: w.maxY + inst.center.y,
        label: `${inst.id}:${w.label}`,
      })
  return out
}

/** Axis-aligned rectangle as a pour inner ring (CCW). */
function rectRing(w: CopperMarkWindowRect): Ring {
  return {
    vertices: [
      { x: w.minX, y: w.minY },
      { x: w.maxX, y: w.minY },
      { x: w.maxX, y: w.maxY },
      { x: w.minX, y: w.maxY },
    ],
  }
}

/**
 * `n`×`n` probe points across a window, at CELL CENTRES — strictly interior.
 * Not the inclusive grid: a probe sitting exactly on the carve rectangle's edge
 * is ambiguous under ray-casting, which made the pass re-carve an already-carved
 * window on every re-run (measured: the panel path would have stacked a
 * duplicate ring per export).
 */
export function windowSamples(w: CopperMarkWindowRect, n = 21): Pt[] {
  const out: Pt[] = []
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++)
      out.push({
        x: w.minX + ((w.maxX - w.minX) * (i + 0.5)) / n,
        y: w.minY + ((w.maxY - w.minY) * (j + 0.5)) / n,
      })
  return out
}

/**
 * §5: clear the TOP pour over each configured copper-mark window.
 *
 * Two fail-closed conditions, both about the mark shipping wrong rather than
 * shipping dangerous:
 *   • mark copper outside every window → the fill merges with the same-net
 *     lettering and the artwork disappears;
 *   • a window with no mark copper in it → a bare rectangle punched in the
 *     ground fill for nothing.
 * A window is skipped (not an error) when the board carries no marks at all,
 * which is how a placement can land here before the board source is edited.
 */
function carveCopperMarkWindows(circuitJson: Cj[], board: string | undefined, stats: PourStats): void {
  if (!board) return
  const windows = resolveMarkWindows(board)
  const markPcbIds = markPcbComponentIds(circuitJson)
  const markPads = circuitJson.filter(
    (e) => e.type === "pcb_smtpad" && markPcbIds.has(e.pcb_component_id) && e.layer === "top",
  )
  if (windows.length === 0 && markPads.length === 0) return
  if (windows.length === 0) {
    stats.markWindowFailures.push(
      `${board}: ${markPads.length} copper-mark pad(s) but no window configured — add the placement to ` +
        `boards/tscircuit/silk/copper-mark-windows.ts (an unwindowed mark merges into the GND fill and vanishes)`,
    )
    return
  }
  /** Pad extent — bbox of a polygon's points, else the centre ± half size. */
  const padBox = (p: Cj) => {
    if (Array.isArray(p.points) && p.points.length >= 3) {
      const xs = p.points.map((q: any) => q.x)
      const ys = p.points.map((q: any) => q.y)
      return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) }
    }
    const d = Number.isFinite(p.radius) ? p.radius * 2 : 0
    const hw = (Number.isFinite(p.width) ? p.width : d) / 2
    const hh = (Number.isFinite(p.height) ? p.height : d) / 2
    return { minX: p.x - hw, maxX: p.x + hw, minY: p.y - hh, maxY: p.y + hh }
  }
  /** FULL containment, not the centroid: a pad half outside the window has half
   *  its copper fused into the fill, which is the defect this gate exists for. */
  const inWindow = (b: ReturnType<typeof padBox>, w: CopperMarkWindowRect) =>
    b.minX >= w.minX && b.maxX <= w.maxX && b.minY >= w.minY && b.maxY <= w.maxY
  for (const p of markPads) {
    const b = padBox(p)
    if (!Number.isFinite(b.minX) || windows.some((w) => inWindow(b, w))) continue
    stats.markWindowFailures.push(
      `${board}: mark pad ${p.pcb_smtpad_id} spanning x[${b.minX.toFixed(3)}, ${b.maxX.toFixed(3)}] ` +
        `y[${b.minY.toFixed(3)}, ${b.maxY.toFixed(3)}] is not fully inside any configured window — ` +
        `widen or re-place it in copper-mark-windows.ts`,
    )
  }

  const topPours = circuitJson.filter(
    (e) => e.type === "pcb_copper_pour" && e.shape === "brep" && e.brep_shape?.outer_ring?.vertices?.length >= 3 && e.layer === "top",
  )
  for (const w of windows) {
    const pads = markPads.filter((p) => inWindow(padBox(p), w))
    if (pads.length === 0) {
      if (markPads.length === 0) {
        stats.perMarkWindow.push(`${w.label}: skipped — board carries no mark yet`)
        continue
      }
      const onBottom = circuitJson.filter(
        (e) => e.type === "pcb_smtpad" && markPcbIds.has(e.pcb_component_id) && e.layer === "bottom",
      ).length
      stats.markWindowFailures.push(
        `${board}: window ${w.label} contains no TOP mark copper — stale placement?` +
          (onBottom ? ` (${onBottom} mark pad(s) are on the BOTTOM layer; the window carve is top-only by design)` : ""),
      )
      continue
    }
    let touched = 0
    let clear = 0
    for (const pour of topPours) {
      const outer: Vertex[] = pour.brep_shape.outer_ring.vertices
      if (!Array.isArray(pour.brep_shape.inner_rings)) pour.brep_shape.inner_rings = []
      const innerRings: Ring[] = pour.brep_shape.inner_rings
      const samples = windowSamples(w)
      const onCopper = samples.some(
        (q) => pointInRing(q.x, q.y, outer) && !innerRings.some((r) => pointInRing(q.x, q.y, r.vertices)),
      )
      if (!onCopper) {
        if (samples.some((q) => pointInRing(q.x, q.y, outer))) clear++
        continue
      }
      innerRings.push(rectRing(w))
      touched++
    }
    stats.markWindowsCarved += touched
    stats.markWindowsAlreadyClear += clear
    stats.perMarkWindow.push(
      `${w.label}: ${(w.maxX - w.minX).toFixed(2)}×${(w.maxY - w.minY).toFixed(2)}mm @ ` +
        `(${((w.minX + w.maxX) / 2).toFixed(2)}, ${((w.minY + w.maxY) / 2).toFixed(2)}) — ${pads.length} pad(s), ` +
        `${touched} pour(s) carved${clear ? `, ${clear} already clear` : ""}`,
    )
    if (touched === 0 && clear === 0)
      stats.markWindowFailures.push(`${board}: window ${w.label} overlaps no top pour — is the mark on the board?`)
  }
}

export function normalizePours(circuitJson: Cj[], board?: string): { circuitJson: Cj[]; stats: PourStats } {
  const stats: PourStats = {
    holesCarved: 0,
    perPlane: {},
    skippedAlreadyCarved: 0,
    innerPours: 0,
    platedHoles: 0,
    notes: [],
    orphans: [],
    markWindowsCarved: 0,
    markWindowsAlreadyClear: 0,
    perMarkWindow: [],
    markWindowFailures: [],
  }

  // Before any mutation, so the bond about to be carved is still visible.
  stats.orphans = findSoleBondOrphans(circuitJson)

  const innerPours = circuitJson.filter(
    (e) => e.type === "pcb_copper_pour" && e.shape === "brep" && e.brep_shape && isInnerLayer(e.layer),
  )
  const platedHoles = circuitJson.filter(
    (e) => e.type === "pcb_plated_hole" && Number.isFinite(e.x) && Number.isFinite(e.y),
  )
  stats.innerPours = innerPours.length
  stats.platedHoles = platedHoles.length

  // ---- inner-plane plated-hole clearances ----
  if (innerPours.length > 0 && platedHoles.length > 0) for (const pour of innerPours) {
    const layer = pour.layer as string
    const outer: Vertex[] = pour.brep_shape.outer_ring?.vertices ?? []
    if (outer.length < 3) continue
    if (!Array.isArray(pour.brep_shape.inner_rings)) pour.brep_shape.inner_rings = []
    const innerRings: Ring[] = pour.brep_shape.inner_rings

    for (const h of platedHoles) {
      const ap = holeAntipad(h)
      if (!ap) {
        stats.notes.push(`plated hole at (${h.x?.toFixed?.(3)}, ${h.y?.toFixed?.(3)}) has no resolvable outer shape — skipped`)
        continue
      }
      // Carve only where the pour copper would otherwise touch the barrel:
      // hole centre inside the pour, or the antipad crossing the pour boundary.
      const inside = pointInRing(h.x, h.y, outer)
      if (!inside && distToRing(h.x, h.y, outer) >= ap.boundRadius) continue

      if (isAlreadyClear(ap.ring, outer, innerRings)) {
        stats.skippedAlreadyCarved++
        continue
      }

      innerRings.push(ap.ring)
      stats.holesCarved++
      stats.perPlane[layer] = (stats.perPlane[layer] ?? 0) + 1
    }
  }

  carveCopperMarkWindows(circuitJson, board, stats)

  return { circuitJson, stats }
}
