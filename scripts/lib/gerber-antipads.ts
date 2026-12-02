/**
 * Emitted-gerber antipad verification for inner copper planes.
 *
 * The F0 guard (see normalize-pours.ts): after CAM, EVERY plated hole that sits
 * inside an inner-plane pour must be cleared in that plane's gerber, or the plane
 * copper floods over the barrel and shorts. tscircuit DRC and the circuit-json
 * gates cannot see this — it is only observable in the rendered gerber. This
 * parses the emitted In*_Cu gerber, extracts the LPC (clear) regions, and asserts
 * a clear region encloses each such hole.
 *
 * FSLAX46 fixed-point
 * (÷1e6 → mm), G36/G37 region statements, %LPC*%/%LPD*% polarity. flip_y_axis is
 * false for our export (chunk-UPPCW5VE.js:2447 `mfy = y => flip ? -y : y`), so
 * gerber coordinates equal circuit.json coordinates — no mirror.
 */

import { buildCopperModel } from "./copper-model"
import {
  minDist,
  pillCapsule,
  pointInPolygon as pointInRing,
  pointInPolygonXY,
  pourBodyContact,
  shapeBounds,
  type Bounds,
  type Capsule,
  type Circle,
  type Poly,
  type Pt,
} from "./geometry"
import { JLC } from "./jlc-capabilities"
import { resolveMarkWindows, windowSamples } from "./normalize-pours"
import { markPcbComponentIds } from "./normalize-paste"

type Cj = Record<string, any>
type CopperShape = Circle | Capsule | Poly

export interface ClearRegion {
  vertices: Pt[]
}

/** Extract all LPC (clear-polarity) G36/G37 regions from a gerber layer, in mm. */
export function parseClearRegions(gerber: string): ClearRegion[] {
  const regions: ClearRegion[] = []
  let clear = false // %LPC*% active
  let inRegion = false
  let cur: Pt[] = []
  for (const raw of gerber.split("\n")) {
    const line = raw.trim()
    if (line.includes("%LPC*%")) {
      clear = true
      continue
    }
    if (line.includes("%LPD*%")) {
      clear = false
      continue
    }
    if (line.startsWith("G36")) {
      inRegion = true
      cur = []
      continue
    }
    if (line.startsWith("G37")) {
      if (clear && cur.length >= 3) regions.push({ vertices: cur })
      inRegion = false
      cur = []
      continue
    }
    if (inRegion) {
      const mx = line.match(/X(-?\d+)/)
      const my = line.match(/Y(-?\d+)/)
      if (mx && my) cur.push({ x: Number(mx[1]) / 1e6, y: Number(my[1]) / 1e6 })
    }
  }
  return regions
}

/** Ray-cast point-in-polygon.
 *  C7-K1 (2026-07-27): the local copy was deleted in favour of the shared
 *  kernel in geometry.ts, after differential-testing the two over 82 400
 *  samples / 206 polygons with zero disagreements. Re-exported under the old
 *  name so external callers and the emitted-gerber tests are unaffected. */
export const pointInPolygon = pointInPolygonXY

/** pcb layer name → emitted gerber layer key (inner1 → In1_Cu, inner2 → In2_Cu). */
export function innerLayerToGerberKey(layer: string): string | null {
  const m = layer.match(/^inner(\d+)$/)
  return m ? `In${m[1]}_Cu` : null
}

/** pcb layer → emitted copper gerber key, inner AND outer (top → F_Cu, bottom → B_Cu). */
export function layerToGerberKey(layer: string): string | null {
  if (layer === "top") return "F_Cu"
  if (layer === "bottom") return "B_Cu"
  return innerLayerToGerberKey(layer)
}

/** The drill-edge clearance less the thinnest annulus a plated hole may carry, so a pad that keeps
 *  this gap keeps JLC's inner-layer hole clearance too. */
export const INNER_PLANE_PAD_GAP_FLOOR_MM = JLC.innerLayerPthHoleToCopperMm - JLC.pthAnnularFloorMm
export const OUTER_PAD_GAP_FLOOR_MM = JLC.traceSpacingPreferredMm
const GAP_SAMPLE_STEP_MM = 0.005
const GAP_REACH_MM = 1

const expandBounds = (b: Bounds, by: number): Bounds => ({ x0: b.x0 - by, y0: b.y0 - by, x1: b.x1 + by, y1: b.y1 + by })
const boundsOverlap = (a: Bounds, b: Bounds): boolean => a.x0 <= b.x1 && a.x1 >= b.x0 && a.y0 <= b.y1 && a.y1 >= b.y0
const ringBounds = (ring: Pt[]): Bounds => shapeBounds({ kind: "poly", pts: ring })

/** Points every GAP_SAMPLE_STEP_MM along the part of each ring edge inside `box` (Liang-Barsky clip). */
function ringSamplesWithin(ring: Pt[], box: Bounds): Pt[] {
  const samples: Pt[] = []
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!
    const b = ring[(i + 1) % ring.length]!
    const dx = b.x - a.x
    const dy = b.y - a.y
    let t0 = 0
    let t1 = 1
    for (const [p, q] of [[-dx, a.x - box.x0], [dx, box.x1 - a.x], [-dy, a.y - box.y0], [dy, box.y1 - a.y]] as const) {
      if (p === 0) {
        if (q < 0) t1 = -1
        continue
      }
      const t = q / p
      if (p < 0) t0 = Math.max(t0, t)
      else t1 = Math.min(t1, t)
    }
    if (t0 > t1) continue
    const length = Math.hypot(dx, dy) * (t1 - t0)
    const steps = Math.max(1, Math.ceil(length / GAP_SAMPLE_STEP_MM))
    for (let k = 0; k <= steps; k++) {
      const t = t0 + ((t1 - t0) * k) / steps
      samples.push({ x: a.x + dx * t, y: a.y + dy * t })
    }
  }
  return samples
}

/** Edge-to-edge distance in mm from a copper shape to the pour copper around it: the pour outline less
 *  every emitted clear region. 0 when they touch; Infinity when no pour copper lies within GAP_REACH_MM.
 *  Sampled, so the figure is lowered by half a sample step to stay a lower bound. */
export function pourCopperGapMm(shape: CopperShape, outline: Pt[], clears: ClearRegion[]): number {
  const holes = clears.map((c) => c.vertices)
  if (pourBodyContact({ kind: "pour", outer: outline, holes }, shape, 0)) return 0
  const box = expandBounds(shapeBounds(shape), GAP_REACH_MM)
  const nearbyHoles = holes.filter((h) => boundsOverlap(ringBounds(h), box))
  let gap = Number.POSITIVE_INFINITY
  for (const ring of [outline, ...nearbyHoles]) {
    for (const q of ringSamplesWithin(ring, box)) {
      if (ring !== outline && !pointInRing(q, outline)) continue
      if (nearbyHoles.some((h) => h !== ring && pointInRing(q, h))) continue
      gap = Math.min(gap, Math.max(0, minDist({ kind: "circle", c: q, r: 0 }, shape)))
    }
  }
  return gap === Number.POSITIVE_INFINITY ? gap : Math.max(0, gap - GAP_SAMPLE_STEP_MM / 2)
}

const smtpadCopper = (pad: Cj, modelled: CopperShape): CopperShape =>
  pad.shape === "pill" || pad.shape === "rotated_pill"
    ? pillCapsule(pad.x, pad.y, pad.width, pad.height, pad.ccw_rotation ?? 0)
    : modelled

const platedHoleCopper = (h: Cj): CopperShape =>
  h.shape === "circle" || h.outer_width == null
    ? { kind: "circle", c: { x: h.x, y: h.y }, r: (h.outer_diameter ?? 0) / 2 }
    : pillCapsule(h.x, h.y, h.outer_width, h.outer_height, h.ccw_rotation ?? 0)

export interface AntipadCheckResult {
  ok: boolean
  /** per inner-plane layer: holes measured against the plane, and holes clear by at least the floor */
  perPlane: Record<string, { inside: number; cleared: number }>
  /** smallest hole-copper-to-plane-copper gap measured, mm */
  minGapMm: number
  /** human-readable failures (hole coordinate + plane) */
  failures: string[]
}

/**
 * Assert every plated hole's copper keeps at least INNER_PLANE_PAD_GAP_FLOOR_MM from inner-plane
 * copper of any net, measured on that plane's emitted gerber. `gerberByLayer` is
 * circuit-json-to-gerber's output, gerber text keyed by layer name (In1_Cu, In2_Cu and so on).
 */
export function checkPlatedHoleAntipads(
  circuitJson: Cj[],
  gerberByLayer: Record<string, string>,
): AntipadCheckResult {
  const result: AntipadCheckResult = { ok: true, perPlane: {}, minGapMm: Number.POSITIVE_INFINITY, failures: [] }

  const innerPours = circuitJson.filter(
    (e) =>
      e.type === "pcb_copper_pour" &&
      e.shape === "brep" &&
      e.brep_shape?.outer_ring?.vertices?.length >= 3 &&
      typeof e.layer === "string" &&
      e.layer !== "top" &&
      e.layer !== "bottom",
  )
  const platedHoles = circuitJson.filter(
    (e) => e.type === "pcb_plated_hole" && Number.isFinite(e.x) && Number.isFinite(e.y),
  )

  // parse each involved gerber layer once
  const clearsByKey = new Map<string, ClearRegion[]>()
  for (const pour of innerPours) {
    const key = innerLayerToGerberKey(pour.layer)
    if (!key || clearsByKey.has(key)) continue
    const g = gerberByLayer[key]
    clearsByKey.set(key, g ? parseClearRegions(g) : [])
  }

  for (const pour of innerPours) {
    const layer = pour.layer as string
    const key = innerLayerToGerberKey(layer)
    if (!key) continue
    const outer = pour.brep_shape.outer_ring.vertices as Pt[]
    const clears = clearsByKey.get(key) ?? []
    const bucket = (result.perPlane[layer] ??= { inside: 0, cleared: 0 })
    for (const h of platedHoles) {
      const gap = pourCopperGapMm(platedHoleCopper(h), outer, clears)
      if (gap === Number.POSITIVE_INFINITY) continue
      bucket.inside++
      result.minGapMm = Math.min(result.minGapMm, gap)
      if (gap >= INNER_PLANE_PAD_GAP_FLOOR_MM) {
        bucket.cleared++
        continue
      }
      result.ok = false
      result.failures.push(
        gap === 0
          ? `${layer} (${key}): plated hole at (${h.x.toFixed(3)}, ${h.y.toFixed(3)}) floods plane copper with no clear region`
          : `${layer} (${key}): plated hole at (${h.x.toFixed(3)}, ${h.y.toFixed(3)}) clears plane copper by ${gap.toFixed(3)} mm, under the ${INNER_PLANE_PAD_GAP_FLOOR_MM} mm floor`,
      )
    }
  }

  return result
}

export interface OuterPadCheckResult {
  ok: boolean
  /** per outer layer: different-net pads near a pour, and pads clear by at least the floor */
  perLayer: Record<string, { over: number; cleared: number }>
  /** smallest different-net pad-to-pour-copper gap measured, mm */
  minGapMm: number
  failures: string[]
}

/**
 * F16 guard: assert every DIFFERENT-net smtpad keeps at least OUTER_PAD_GAP_FLOOR_MM from
 * outer-pour copper, measured on the emitted gerber (pour outline less its LPC clear regions).
 * Net identity is schematic, via buildCopperModel, never geometric, which would hide a live short.
 */
export function checkOuterPadAntipads(
  circuitJson: Cj[],
  gerberByLayer: Record<string, string>,
): OuterPadCheckResult {
  const result: OuterPadCheckResult = { ok: true, perLayer: {}, minGapMm: Number.POSITIVE_INFINITY, failures: [] }
  const model = buildCopperModel(circuitJson, "check-antipads", "")
  const rawPourById = new Map<string, Cj>(
    circuitJson.filter((e) => e.type === "pcb_copper_pour").map((e) => [e.pcb_copper_pour_id, e]),
  )
  const rawPadById = new Map<string, Cj>(
    circuitJson.filter((e) => e.type === "pcb_smtpad").map((e) => [e.pcb_smtpad_id, e]),
  )
  const smtpads = model.elements.filter((e) => e.kind === "smtpad")
  const outerPours = model.pours.filter((p) => p.layer === "top" || p.layer === "bottom")

  const clearsByKey = new Map<string, ClearRegion[]>()
  for (const p of outerPours) {
    const key = layerToGerberKey(p.layer)
    if (!key || clearsByKey.has(key)) continue
    const g = gerberByLayer[key]
    clearsByKey.set(key, g ? parseClearRegions(g) : [])
  }

  for (const pour of outerPours) {
    if (pour.netRoot == null) continue
    const raw = rawPourById.get(pour.id)
    const outer = raw?.brep_shape?.outer_ring?.vertices as Pt[] | undefined
    if (!outer || outer.length < 3) continue
    const key = layerToGerberKey(pour.layer)
    if (!key) continue
    const clears = clearsByKey.get(key) ?? []
    const bucket = (result.perLayer[pour.layer] ??= { over: 0, cleared: 0 })
    for (const pad of smtpads) {
      if (!pad.layers.has(pour.layer)) continue
      if (pad.netRoot == null || pad.netRoot === pour.netRoot) continue
      const gap = pourCopperGapMm(smtpadCopper(rawPadById.get(pad.id) ?? {}, pad.shapes[0]!), outer, clears)
      if (gap === Number.POSITIVE_INFINITY) continue
      bucket.over++
      result.minGapMm = Math.min(result.minGapMm, gap)
      if (gap >= OUTER_PAD_GAP_FLOOR_MM) {
        bucket.cleared++
        continue
      }
      result.ok = false
      result.failures.push(
        gap === 0
          ? `${pour.layer} (${key}): ${pad.net ?? "?"} pad ${pad.id} floods pour ${pour.id} copper with no clear region`
          : `${pour.layer} (${key}): ${pad.net ?? "?"} pad ${pad.id} clears pour ${pour.id} copper by ${gap.toFixed(3)} mm, under the ${OUTER_PAD_GAP_FLOOR_MM} mm floor`,
      )
    }
  }
  return result
}

export interface MarkWindowCheckResult {
  ok: boolean
  /** window label → { probes tested, probes found clear } */
  perWindow: Record<string, { probed: number; clear: number }>
  failures: string[]
}

/**
 * §5 guard: assert each copper-mark window really is a HOLE in the emitted top
 * copper — the pour window is the only thing that makes the mark visible
 * (same-net pads merge into a pour, they are not carved out of it), and it is
 * invisible to every circuit-json gate, exactly like the F0/F16 classes.
 *
 * Method: probe the window on a grid, drop probes that are on mark pad copper
 * (pads are flashed after the pour, so that copper is the artwork itself) or on
 * a via, and require every remaining probe that lies inside a top pour's outline
 * to sit inside an LPC clear region. A window with no surviving probe is a
 * VACUOUS pass and fails — the same rule the rest of this suite is held to.
 */
export function checkCopperMarkWindows(
  circuitJson: Cj[],
  gerberByLayer: Record<string, string>,
  board: string,
): MarkWindowCheckResult {
  const result: MarkWindowCheckResult = { ok: true, perWindow: {}, failures: [] }
  const windows = resolveMarkWindows(board)
  if (windows.length === 0) return result
  const markPcbIds = markPcbComponentIds(circuitJson)
  const markPads = circuitJson.filter(
    (e) => e.type === "pcb_smtpad" && markPcbIds.has(e.pcb_component_id) && e.layer === "top",
  )
  if (markPads.length === 0) return result // board carries no mark yet — nothing to assert

  const clears = parseClearRegions(gerberByLayer.F_Cu ?? "")
  const pourOuters = circuitJson
    .filter((e) => e.type === "pcb_copper_pour" && e.layer === "top" && e.brep_shape?.outer_ring?.vertices?.length >= 3)
    .map((e) => e.brep_shape.outer_ring.vertices as Pt[])
  const vias = circuitJson.filter((e) => e.type === "pcb_via" && Number.isFinite(e.x))
  const onMarkCopper = (q: Pt) =>
    markPads.some((p) => Array.isArray(p.points) && pointInPolygon(q.x, q.y, p.points as Pt[])) ||
    vias.some((v) => Math.hypot(v.x - q.x, v.y - q.y) <= (v.outer_diameter ?? 0.55) / 2 + 0.05)

  for (const w of windows) {
    const bucket = (result.perWindow[w.label] ??= { probed: 0, clear: 0 })
    for (const q of windowSamples(w, 41)) {
      if (onMarkCopper(q)) continue
      if (!pourOuters.some((o) => pointInPolygon(q.x, q.y, o))) continue
      bucket.probed++
      if (clears.some((r) => pointInPolygon(q.x, q.y, r.vertices))) bucket.clear++
      else if (result.failures.length < 6) {
        result.ok = false
        result.failures.push(
          `${w.label}: top copper still floods the mark window at (${q.x.toFixed(3)}, ${q.y.toFixed(3)}) — no clear region`,
        )
      } else result.ok = false
    }
    if (bucket.probed === 0) {
      result.ok = false
      result.failures.push(`${w.label}: no probe landed inside a top pour — the window assertion would pass vacuously`)
    }
  }
  return result
}
