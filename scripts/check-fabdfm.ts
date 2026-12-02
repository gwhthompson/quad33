#!/usr/bin/env bun
/**
 * check:fabdfm — critical-subset fab-DFM gate over the EMITTED fabrication set.
 *
 * Where check:copper reasons about the circuit-json copper model, this gate
 * reasons about the ARTIFACT JLC actually receives: the emitted Gerber/Excellon
 * files in dist/fab/<board>/, cross-checked against the post-CAM copper truth in
 * dist/fab/<board>/fab.circuit.json. It exists because the estimator-vs-renderer
 * class of bug (the RC2 silkTextExtent divergence) can only be caught by
 * measuring what was DRAWN, not what we predicted would be drawn.
 *
 * Five checks (thresholds + citations in scripts/lib/jlc-capabilities.ts):
 *
 *   1. SILK SCAN — independent of silkTextExtent. Parse the emitted
 *      F/B_SilkScreen gerber, measure every legend stroke edge (aperture-aware)
 *      against exposed copper (same-side SMT pads + plated-hole annuli, both
 *      sides) from fab.circuit.json. < 0.13 mm hard (JLC Danger), < 0.21 mm soft
 *      (below JLC Good). Tented vias are excluded — JLC's silk grading, which the
 *      0.13/0.21 tiers derive from, is against pads + plated holes only.
 *      SECOND, INDEPENDENT pass in the same scan: the same strokes vs DRILLED
 *      APERTURES measured to the HOLE edge (via barrel, plated-hole barrel,
 *      NPTH) at JLC's silk-to-hole floor, < 0.15 mm hard. Annuli stay excluded;
 *      barrels do not. Added 2026-08-03 after JLCDFM round 4 caught PSC5's "+"
 *      TEXT at 0.0254 mm from pcb_via_0's drill through 22/22 green gates.
 *   2. ANNULAR RINGS — (outer−hole)/2, graded against the TWO SEPARATE JLC
 *      capability rows (split 2026-08-09; the gate previously applied the PTH
 *      row to vias and never graded PTHs at all):
 *        via-annular — hard < 0.125 − 1 µm (Ø0.45 on a Ø0.2 drill, JLC's
 *          no-surcharge boundary), soft < 0.150 (JLCDFM's own warn point).
 *        pth-annular — hard < 0.15 − 1 µm (JLC absolute minimum, multilayer
 *          1 oz), soft < 0.20 (JLC recommended). Pills take the tighter axis.
 *   3. VIA-IN-SMT-PAD wicking (same-net-aware). A via barrel intersecting a
 *      solder-paste aperture wicks the joint. Cross-net ⇒ hard (short/starve);
 *      same-net ⇒ soft designed via-in-pad (tent/fill; the F7 waiver class).
 *   4. ARTIFACT-TEXT scans. Drill-span whitelist ({L1-L4, npth}; anything else
 *      hard); standalone Excellon G85 slot cycle (soft); silk aperture stroke
 *      floor via %ADDnnC,width% (< 0.15 mm hard).
 *   5. MASK EXPANSION. Every NPTH and pill plated hole has an opening in the
 *      emitted F/B_Mask at least its feature plus the project expansion
 *      (normalize-mask.ts); short ⇒ hard. Paste coverage (pad-no-paste,
 *      pad-underpasted, paste-area-ratio) runs with check 3.
 *
 * Input: dist/fab/<board>/fab.circuit.json + sibling *.gbr / *.drl. Boards
 * without a fab set are SKIPPED (this gate is meaningless pre-CAM). Waivers:
 * resources/dfm/waivers.yaml (F4/F6/F8/F11b seeded).
 *
 *   bun run scripts/check-fabdfm.ts [--board <name>]
 */

import { existsSync, readFileSync, readdirSync } from "node:fs"
import { basename, join } from "node:path"
import { getFullConnectivityMapFromCircuitJson } from "circuit-json-to-connectivity-map"
import { copperIdentityFindings } from "./lib/copper-identity"
import { JLC, CITATIONS } from "./lib/jlc-capabilities"
import { pasteCoverageGaps, pasteAreaRatioFindings, MIN_PASTE_COVERAGE, STENCIL_THICKNESS_MM } from "./lib/normalize-paste"
import { maskOpeningShortfalls } from "./lib/normalize-mask"
import { runGateCli, type BoardInput } from "./lib/gates/run-cli"
import { assertFreshExports } from "./lib/gates/export-freshness"
import type { Finding, GateResult, SkipRecord } from "./lib/gates/types"
import type { Waiver } from "./lib/gates/waivers"
import { FAB_ARTEFACTS } from "./lib/boards.ts"

// "panel" added 2026-07-28 (completeness workflow, panel-covered-by-artifact-gates
// CONFIRMED major): the artifact actually uploaded was graded only by equivalence;
// physics floors now run on the merged panel fab.circuit.json directly.

// ---------------------------------------------------------------- geometry
type Cj = Record<string, any>
type Box = { minx: number; miny: number; maxx: number; maxy: number }

/** A solid copper/paste obstacle with an exact point-to-edge distance. */
interface Shape {
  id: string
  layer?: string // "top" | "bottom" for one-sided pads; undefined = all layers (drilled)
  bbox: Box
  /** signed distance from (x,y) to the shape edge; negative inside. */
  dist(x: number, y: number): number
}

const rotHalf = (hw: number, hh: number, deg: number): [number, number] => {
  const r = (deg * Math.PI) / 180
  const c = Math.abs(Math.cos(r)), s = Math.abs(Math.sin(r))
  return [hw * c + hh * s, hw * s + hh * c]
}
function rectShape(id: string, cx: number, cy: number, hw: number, hh: number, layer?: string): Shape {
  return {
    id, layer, bbox: { minx: cx - hw, miny: cy - hh, maxx: cx + hw, maxy: cy + hh },
    dist(x, y) {
      const dx = Math.max(Math.abs(x - cx) - hw, 0), dy = Math.max(Math.abs(y - cy) - hh, 0)
      return dx === 0 && dy === 0 ? -Math.min(hw - Math.abs(x - cx), hh - Math.abs(y - cy)) : Math.hypot(dx, dy)
    },
  }
}
function circleShape(id: string, cx: number, cy: number, r: number, layer?: string): Shape {
  return { id, layer, bbox: { minx: cx - r, miny: cy - r, maxx: cx + r, maxy: cy + r }, dist: (x, y) => Math.hypot(x - cx, y - cy) - r }
}
/** stadium (pill): rectangle of half-extents (a,b) with semicircular caps, rot deg. */
function stadiumShape(id: string, cx: number, cy: number, a: number, b: number, deg: number, layer?: string): Shape {
  const [bx, by] = rotHalf(a, b, deg)
  const rad = Math.min(a, b)
  const cos = Math.cos((-deg * Math.PI) / 180), sin = Math.sin((-deg * Math.PI) / 180)
  return {
    id, layer, bbox: { minx: cx - bx, miny: cy - by, maxx: cx + bx, maxy: cy + by },
    dist(x, y) {
      const dx = x - cx, dy = y - cy
      const lx = dx * cos - dy * sin, ly = dx * sin + dy * cos
      if (a >= b) { const L = a - rad; const s = Math.max(-L, Math.min(L, lx)); return Math.hypot(lx - s, ly) - rad }
      const L = b - rad; const s = Math.max(-L, Math.min(L, ly)); return Math.hypot(lx, ly - s) - rad
    },
  }
}
function polyBboxShape(id: string, pts: { x: number; y: number }[], layer?: string): Shape {
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y)
  const minx = Math.min(...xs), maxx = Math.max(...xs), miny = Math.min(...ys), maxy = Math.max(...ys)
  const cx = (minx + maxx) / 2, cy = (miny + maxy) / 2, hw = (maxx - minx) / 2, hh = (maxy - miny) / 2
  return rectShape(id, cx, cy, hw, hh, layer)
}

/** SMT pad → shape (layer-aware). */
function padShape(p: Cj): Shape | null {
  const id = p.pcb_smtpad_id ?? "pad"
  if (p.shape === "polygon" && Array.isArray(p.points) && p.points.length >= 3) return polyBboxShape(id, p.points, p.layer)
  if (typeof p.radius === "number" && p.width == null) return circleShape(id, p.x, p.y, p.radius, p.layer)
  if (p.shape === "pill" || p.shape === "rotated_pill") {
    const a = (p.width ?? 0) / 2, b = (p.height ?? 0) / 2
    return stadiumShape(id, p.x, p.y, a, b, p.ccw_rotation ?? 0, p.layer)
  }
  if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return null
  const w = p.width ?? (p.radius ? p.radius * 2 : 0.5), h = p.height ?? (p.radius ? p.radius * 2 : 0.5)
  return rectShape(id, p.x, p.y, w / 2, h / 2, p.layer)
}
/** Plated hole → exposed-copper (outer) shape; all layers. Returns null if unsizable. */
function platedHoleShape(h: Cj): Shape | { unknown: true } | null {
  if (!Number.isFinite(h.x) || !Number.isFinite(h.y)) return null
  const id = h.pcb_plated_hole_id ?? "hole"
  if (typeof h.outer_diameter === "number") return circleShape(id, h.x, h.y, h.outer_diameter / 2)
  if (typeof h.outer_width === "number" && typeof h.outer_height === "number")
    return stadiumShape(id, h.x, h.y, h.outer_width / 2, h.outer_height / 2, h.ccw_rotation ?? 0)
  if (typeof h.rect_pad_width === "number" && typeof h.rect_pad_height === "number") {
    const [hw, hh] = rotHalf(h.rect_pad_width / 2, h.rect_pad_height / 2, h.rect_ccw_rotation ?? h.ccw_rotation ?? 0)
    return rectShape(id, h.x, h.y, hw, hh)
  }
  return { unknown: true }
}
/**
 * DRILLED APERTURE (hole edge, layer-agnostic) for a via / plated hole / NPTH.
 * Deliberately ignores every outer-copper field: this is the barrel mouth the
 * ink can fall into, which is what JLC's silk-to-hole check measures.
 */
function drillShape(id: string, h: Cj): Shape | null {
  if (!Number.isFinite(h.x) || !Number.isFinite(h.y)) return null
  const w = h.hole_width, ht = h.hole_height
  if (Number.isFinite(w) && Number.isFinite(ht) && w > 0 && ht > 0)
    return stadiumShape(id, h.x, h.y, w / 2, ht / 2, h.ccw_rotation ?? 0)
  const d = h.hole_diameter
  if (!Number.isFinite(d) || d <= 0) return null
  // pcb_hole carries hole_shape; "square"/"rect" ⇒ the diameter is the side.
  const shape = h.hole_shape ?? h.shape
  if (shape === "square" || shape === "rect") return rectShape(id, h.x, h.y, d / 2, d / 2)
  return circleShape(id, h.x, h.y, d / 2)
}

function pasteShape(p: Cj): Shape | null {
  const id = p.pcb_solder_paste_id ?? "paste"
  if (p.shape === "polygon" && Array.isArray(p.points) && p.points.length >= 3) return polyBboxShape(id, p.points)
  if (typeof p.radius === "number" && p.width == null) return circleShape(id, p.x, p.y, p.radius)
  if (p.shape === "pill" || p.shape === "rotated_pill") return stadiumShape(id, p.x, p.y, (p.width ?? 0) / 2, (p.height ?? 0) / 2, p.ccw_rotation ?? 0)
  if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return null
  return rectShape(id, p.x, p.y, (p.width ?? 0.5) / 2, (p.height ?? 0.5) / 2)
}

/** Uniform-grid spatial index over shape bboxes for near-neighbour queries. */
class Grid {
  private cell = 2 // mm
  private map = new Map<string, number[]>()
  constructor(private shapes: Shape[]) {
    shapes.forEach((s, i) => {
      const b = s.bbox
      for (let gx = Math.floor(b.minx / this.cell); gx <= Math.floor(b.maxx / this.cell); gx++)
        for (let gy = Math.floor(b.miny / this.cell); gy <= Math.floor(b.maxy / this.cell); gy++) {
          const k = `${gx},${gy}`
          const l = this.map.get(k)
          if (l) l.push(i)
          else this.map.set(k, [i])
        }
    })
  }
  near(x: number, y: number): Shape[] {
    const gx = Math.floor(x / this.cell), gy = Math.floor(y / this.cell)
    const seen = new Set<number>()
    const out: Shape[] = []
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const i of this.map.get(`${gx + dx},${gy + dy}`) ?? [])
          if (!seen.has(i)) { seen.add(i); out.push(this.shapes[i]) }
    return out
  }
}

// ---------------------------------------------------------------- gerber parse
interface SilkStroke { x1: number; y1: number; x2: number; y2: number; half: number }
interface SilkFlash { x: number; y: number; r: number }
interface SilkParse {
  strokes: SilkStroke[]
  flashes: SilkFlash[]
  circleApertures: { code: string; width: number }[]
  /** aperture D-codes actually referenced by a draw/flash (NOT merely defined —
   * circuit-json-to-gerber emits the full shared aperture table on every layer,
   * so most defs are unused per side). */
  usedCodes: Set<string>
  nonCircleUsedInDraw: boolean
}

/** Parse an emitted FSLAX46/MOMM silk gerber into stroke segments + circle apertures. */
function parseSilkGerber(gerber: string): SilkParse {
  const circleAp = new Map<string, number>() // Dnn -> diameter
  const otherAp = new Set<string>()
  const out: SilkParse = { strokes: [], flashes: [], circleApertures: [], usedCodes: new Set(), nonCircleUsedInDraw: false }
  let cur: string | null = null
  let px = 0, py = 0
  const scale = 1e6 // FSLAX46
  for (const raw of gerber.split("\n")) {
    const line = raw.trim()
    // aperture definitions
    let m = line.match(/^%ADD(\d+)C,([0-9.]+)/)
    if (m) { circleAp.set(`D${m[1]}`, Number(m[2])); out.circleApertures.push({ code: `D${m[1]}`, width: Number(m[2]) }); continue }
    m = line.match(/^%ADD(\d+)([A-Z][A-Za-z0-9_]*)/) // any non-circle aperture (R,O, macro name)
    if (m) { otherAp.add(`D${m[1]}`); continue }
    // standalone aperture select: Dnn*
    m = line.match(/^(D\d+)\*$/)
    if (m) { cur = m[1]; continue }
    // coordinate op: [Xnn][Ynn]Dnn*  (modal X/Y, leading zero omitted)
    if (/D0[123]\*$/.test(line)) {
      const mx = line.match(/X(-?\d+)/), my = line.match(/Y(-?\d+)/)
      const md = line.match(/(D0[123])\*$/)!
      const x = mx ? Number(mx[1]) / scale : px
      const y = my ? Number(my[1]) / scale : py
      const op = md[1]
      if (op === "D02") { px = x; py = y }
      else if (op === "D01") {
        if (cur) out.usedCodes.add(cur)
        if (cur && circleAp.has(cur)) out.strokes.push({ x1: px, y1: py, x2: x, y2: y, half: circleAp.get(cur)! / 2 })
        else if (cur && otherAp.has(cur)) out.nonCircleUsedInDraw = true
        px = x; py = y
      } else if (op === "D03") {
        if (cur) out.usedCodes.add(cur)
        if (cur && circleAp.has(cur)) out.flashes.push({ x, y, r: circleAp.get(cur)! / 2 })
        px = x; py = y
      }
    }
  }
  return out
}

// ---------------------------------------------------------------- checks
function nearestCopper(x: number, y: number, grid: Grid): { d: number; id: string } {
  let best = Infinity, id = ""
  for (const s of grid.near(x, y)) { const d = s.dist(x, y); if (d < best) { best = d; id = s.id } }
  return { d: best, id }
}

/** Cluster violating samples so one legend region → one finding (not per-stroke noise). */
interface Viol { x: number; y: number; gap: number; id: string }
function clusterViols(viols: Viol[], radius = 0.8): { x: number; y: number; gap: number; id: string; n: number }[] {
  const clusters: { x: number; y: number; gap: number; id: string; n: number; sx: number; sy: number }[] = []
  for (const v of viols) {
    let hit = clusters.find((c) => Math.abs(c.sx / c.n - v.x) <= radius && Math.abs(c.sy / c.n - v.y) <= radius)
    if (hit) {
      hit.n++; hit.sx += v.x; hit.sy += v.y
      if (v.gap < hit.gap) { hit.gap = v.gap; hit.id = v.id; hit.x = v.x; hit.y = v.y }
    } else clusters.push({ x: v.x, y: v.y, gap: v.gap, id: v.id, n: 1, sx: v.x, sy: v.y })
  }
  return clusters.map((c) => ({ x: c.x, y: c.y, gap: c.gap, id: c.id, n: c.n }))
}

function silkScan(cj: Cj[], fabDir: string, board: string, gate: string): { findings: Finding[]; skips: SkipRecord[]; scanned: number } {
  const findings: Finding[] = []
  const skips: SkipRecord[] = []
  // copper: same-side pads + all plated holes (exposed annuli). vias tented → excluded.
  const platedHoles: Shape[] = []
  for (const h of cj.filter((e) => e.type === "pcb_plated_hole")) {
    const s = platedHoleShape(h)
    if (s && "unknown" in s) skips.push({ gate, board, reason: `plated hole ${h.pcb_plated_hole_id} unsizable — excluded from silk copper (fail-open noted)`, elementIds: [h.pcb_plated_hole_id] })
    else if (s) platedHoles.push(s)
  }
  const topPads = cj.filter((e) => e.type === "pcb_smtpad" && (e.layer ?? "top") === "top").map(padShape).filter((s): s is Shape => !!s)
  const botPads = cj.filter((e) => e.type === "pcb_smtpad" && e.layer === "bottom").map(padShape).filter((s): s is Shape => !!s)
  const grids: Record<string, Grid> = {
    top: new Grid([...topPads, ...platedHoles]),
    bottom: new Grid([...botPads, ...platedHoles]),
  }
  // Second, INDEPENDENT obstacle set: drilled apertures measured to the HOLE
  // edge — via barrels, plated-hole barrels and NPTH — at JLC's silk-to-hole
  // floor. Tented-via ANNULI stay excluded above (ink on an annulus is fine and
  // flagging it would light the fleet up); ink over the BARREL is the defect —
  // JLCDFM r4 caught PSC5's "+" at 0.0254 mm from pcb_via_0 through 22/22 green.
  // Layer-agnostic: a drill passes through both silk sides.
  const drills: Shape[] = []
  for (const [type, idKey, tag] of [
    ["pcb_via", "pcb_via_id", "drill"],
    ["pcb_plated_hole", "pcb_plated_hole_id", "drill"],
    ["pcb_hole", "pcb_hole_id", "npth"],
  ] as const)
    for (const h of cj.filter((e) => e.type === type)) {
      const s = drillShape(`${h[idKey]}(${tag})`, h)
      if (s) drills.push(s)
      else skips.push({ gate, board, reason: `${type} ${h[idKey]} unsizable drill — excluded from silk-to-hole scan (fail-open noted)`, elementIds: [h[idKey]] })
    }
  const drillGrid = new Grid(drills)
  let scanned = 0
  for (const side of ["top", "bottom"] as const) {
    const layerKey = side === "top" ? "F" : "B"
    const gpath = join(fabDir, `${board}-${layerKey}_SilkScreen.gbr`)
    if (!existsSync(gpath)) { skips.push({ gate, board, reason: `no ${layerKey}_SilkScreen.gbr — silk side not scanned` }); continue }
    const parsed = parseSilkGerber(readFileSync(gpath, "utf8"))
    if (parsed.nonCircleUsedInDraw) skips.push({ gate, board, reason: `${layerKey}_SilkScreen uses a non-circle aperture in a draw — those strokes not measured (fail-open noted)` })
    const grid = grids[side]
    const viols: Viol[] = []
    const holeViols: Viol[] = []
    const STEP = 0.05
    /** one silk sample → both obstacle sets (copper edge, drill edge). */
    const sample = (x: number, y: number, half: number) => {
      const { d, id } = nearestCopper(x, y, grid)
      if (d - half < JLC.silkToPadGoodMm) viols.push({ x, y, gap: d - half, id })
      const h = nearestCopper(x, y, drillGrid)
      if (h.d - half < JLC.silkToHoleFloorMm) holeViols.push({ x, y, gap: h.d - half, id: h.id })
    }
    for (const s of parsed.strokes) {
      scanned++
      const n = Math.max(1, Math.ceil(Math.hypot(s.x2 - s.x1, s.y2 - s.y1) / STEP))
      for (let k = 0; k <= n; k++) {
        const t = k / n
        sample(s.x1 + (s.x2 - s.x1) * t, s.y1 + (s.y2 - s.y1) * t, s.half)
      }
    }
    for (const f of parsed.flashes) {
      scanned++
      sample(f.x, f.y, f.r)
    }
    for (const c of clusterViols(viols)) {
      const hard = c.gap < JLC.silkToPadDangerMm
      findings.push({
        gate, board, rule: "silk-clearance", severity: hard ? "hard" : "soft", status: "fail",
        message: `${layerKey}_SilkScreen legend ${c.gap.toFixed(3)}mm from copper ${c.id} (${hard ? "Danger <0.13" : "Warning <0.21"}) at (${c.x.toFixed(2)}, ${c.y.toFixed(2)}) [${c.n} sample${c.n > 1 ? "s" : ""}]`,
        gapMm: Number(c.gap.toFixed(4)), elementIds: [c.id], location: { x: c.x, y: c.y, layer: side },
        citation: CITATIONS.silkToPad,
      })
    }
    for (const c of clusterViols(holeViols)) {
      findings.push({
        gate, board, rule: "silk-to-hole", severity: "hard", status: "fail",
        message: `${layerKey}_SilkScreen legend ${c.gap.toFixed(3)}mm from drilled hole ${c.id} (Danger <${JLC.silkToHoleFloorMm}) at (${c.x.toFixed(2)}, ${c.y.toFixed(2)}) [${c.n} sample${c.n > 1 ? "s" : ""}]`,
        gapMm: Number(c.gap.toFixed(4)), elementIds: [c.id], location: { x: c.x, y: c.y, layer: side },
        citation: CITATIONS.silkToHole,
      })
    }
  }
  return { findings, skips, scanned }
}

function viaAnnular(cj: Cj[], board: string, gate: string, netOf: (id: string) => string | undefined): { findings: Finding[]; scanned: number } {
  const findings: Finding[] = []
  const vias = cj.filter((e) => e.type === "pcb_via")
  for (const v of vias) {
    if (!Number.isFinite(v.outer_diameter) || !Number.isFinite(v.hole_diameter)) continue
    const annular = (v.outer_diameter - v.hole_diameter) / 2
    // Graded against JLC's VIA row, not the component-PTH annular row (the two
    // are distinct capabilities — see jlc-capabilities.ts). 1 nm FP guard:
    // (0.5−0.2)/2 lands at 0.14999998, so a via engineered to exactly the
    // preferred 0.150 must not slip past the strict "< preferred" boundary.
    if (annular >= JLC.viaAnnularPreferredMm - 1e-9) continue
    const hard = annular < JLC.viaAnnularFloorMm - JLC.annularTolMm
    findings.push({
      gate, board, rule: "via-annular", severity: hard ? "hard" : "soft", status: "fail",
      message: `via annulus ${annular.toFixed(4)}mm (${hard ? `< ${JLC.viaAnnularFloorMm}mm project via floor (Ø0.45/Ø0.2 no-surcharge boundary)` : `< ${JLC.viaAnnularPreferredMm}mm preferred`}), pad Ø${v.outer_diameter}/drill Ø${v.hole_diameter}`,
      gapMm: Number(annular.toFixed(4)), elementIds: [v.pcb_via_id], netA: netOf(v.pcb_via_id),
      location: { x: v.x, y: v.y }, citation: CITATIONS.viaAnnular,
    })
  }
  return { findings, scanned: vias.length }
}

/**
 * COMPONENT plated-through-hole annulus — JLC's PTH capability row, which is a
 * DIFFERENT row from the via one graded above (PTH: 0.15 absolute / 0.20
 * recommended; via: 0.05 absolute). Added 2026-08-09 with the capability-model
 * split: before that the PTH row was (mis)applied to vias and PTHs themselves
 * went ungraded. Pills measure the tighter of the two axes.
 */
function pthAnnular(cj: Cj[], board: string, gate: string, netOf: (id: string) => string | undefined): { findings: Finding[]; scanned: number } {
  const findings: Finding[] = []
  let scanned = 0
  for (const h of cj.filter((e) => e.type === "pcb_plated_hole")) {
    const pairs: [number, number][] = h.shape === "pill"
      ? [[h.outer_width, h.hole_width], [h.outer_height, h.hole_height]]
      : [[h.outer_diameter, h.hole_diameter]]
    if (!pairs.every(([o, i]) => Number.isFinite(o) && Number.isFinite(i))) continue
    scanned++
    const annular = Math.min(...pairs.map(([o, i]) => (o - i) / 2))
    if (annular >= JLC.pthAnnularPreferredMm - 1e-9) continue
    const hard = annular < JLC.pthAnnularFloorMm - JLC.annularTolMm
    findings.push({
      gate, board, rule: "pth-annular", severity: hard ? "hard" : "soft", status: "fail",
      message: `plated-hole annulus ${annular.toFixed(4)}mm (${hard ? `< ${JLC.pthAnnularFloorMm}mm absolute minimum` : `< ${JLC.pthAnnularPreferredMm}mm recommended`}), ${h.shape ?? "circle"} pad/drill`,
      gapMm: Number(annular.toFixed(4)), elementIds: [h.pcb_plated_hole_id], netA: netOf(h.pcb_plated_hole_id),
      location: { x: h.x, y: h.y }, citation: CITATIONS.pthAnnular,
    })
  }
  return { findings, scanned }
}

/**
 * Any DRILLED-COPPER barrel (via OR plated through-hole) landing inside a
 * solder-paste aperture wicks the joint. Vias → rule "via-in-pad" (the F7
 * designed via-in-pad class); plated holes → rule "tht-in-pad" (the F6 tht-smd
 * class, e.g. J1 stitch holes / USB-internal posts). Cross-net ⇒ hard (short/
 * starve); same-net ⇒ soft designed pattern (tent/fill; waiver-path F6/F7).
 */
function drilledInPaste(cj: Cj[], board: string, gate: string, netOf: (id: string) => string | undefined): { findings: Finding[]; scanned: number } {
  const findings: Finding[] = []
  const pasteShapes = cj.filter((e) => e.type === "pcb_solder_paste").map((p) => ({ raw: p, s: pasteShape(p) })).filter((o): o is { raw: Cj; s: Shape } => !!o.s)
  const grid = new Grid(pasteShapes.map((o) => o.s))
  const byId = new Map(pasteShapes.map((o) => [o.s.id, o.raw]))

  const barrels: { id: string; x: number; y: number; r: number; rule: string; kind: string }[] = []
  for (const v of cj.filter((e) => e.type === "pcb_via"))
    if (Number.isFinite(v.x) && Number.isFinite(v.y))
      barrels.push({ id: v.pcb_via_id, x: v.x, y: v.y, r: (v.hole_diameter ?? 0) / 2, rule: "via-in-pad", kind: "via" })
  for (const h of cj.filter((e) => e.type === "pcb_plated_hole"))
    if (Number.isFinite(h.x) && Number.isFinite(h.y)) {
      const r = (h.hole_diameter ?? Math.min(h.hole_width ?? Infinity, h.hole_height ?? Infinity)) / 2
      if (Number.isFinite(r)) barrels.push({ id: h.pcb_plated_hole_id, x: h.x, y: h.y, r, rule: "tht-in-pad", kind: "plated-hole" })
    }

  for (const b of barrels) {
    let hitPaste: Shape | null = null
    for (const s of grid.near(b.x, b.y)) if (s.dist(b.x, b.y) < b.r) { hitPaste = s; break }
    if (!hitPaste) continue
    const pasteRaw = byId.get(hitPaste.id)!
    const barrelNet = netOf(b.id)
    const padNet = pasteRaw.pcb_smtpad_id ? netOf(pasteRaw.pcb_smtpad_id) : undefined
    const sameNet = barrelNet !== undefined && padNet !== undefined && barrelNet === padNet
    // Distinct rule for the dangerous cross-net case so a same-net designed-pattern
    // waiver (F6/F7) can never mask a real wicking short.
    const rule = sameNet ? b.rule : `${b.rule}-wicking`
    findings.push({
      gate, board, rule, severity: sameNet ? "soft" : "hard", status: "fail",
      message: sameNet
        ? `${b.kind} ${b.id} barrel inside same-net paste ${hitPaste.id} (net ${barrelNet}) — designed ${b.kind === "via" ? "via-in-pad (F7)" : "tht-in-pad (F6)"}; tent/fill to prevent wicking`
        : `${b.kind} ${b.id} barrel inside CROSS-NET paste ${hitPaste.id} (${b.kind} ${barrelNet ?? "?"} vs pad ${padNet ?? "?"}) — solder wicking short/starve`,
      elementIds: [b.id, hitPaste.id], netA: barrelNet, netB: padNet,
      location: { x: b.x, y: b.y }, citation: CITATIONS.viaInPad,
    })
  }
  return { findings, scanned: barrels.length }
}

/**
 * Structural paste-coverage census: every outer-layer smtpad must own paste
 * over at least MIN_PASTE_COVERAGE of its land (finger/wipe components exempt).
 * pad-no-paste catches a pad with no aperture (TPSM82913 VIN
 * land shipped with zero stencil aperture past JLCDFM and 21 gates);
 * pad-underpasted catches core's own 0.7-inset aperture shipping on a land the
 * stencil policy owns (TPSM82912 lands at 45 %, the amp card's K52 pills at 49 % until 30 Oct 2026).
 */
function pasteCoverage(cj: Cj[], board: string, gate: string, netOf: (id: string) => string | undefined): { findings: Finding[]; scanned: number } {
  const findings: Finding[] = []
  const gaps = pasteCoverageGaps(cj)
  for (const g of gaps) {
    const unpasted = g.coverage === 0
    findings.push({
      gate, board, rule: unpasted ? "pad-no-paste" : "pad-underpasted", severity: "hard", status: "fail",
      message: unpasted
        ? `smtpad ${g.padId} (${g.componentName}, ${g.layer}) has NO solder-paste aperture — machine-placed pad ships unpasted`
        : `smtpad ${g.padId} (${g.componentName}, ${g.layer}) has ${(g.coverage * 100).toFixed(1)} % of its land pasted, under the stencil policy's ${MIN_PASTE_COVERAGE * 100} % floor`,
      elementIds: [g.padId], netA: netOf(g.padId),
      citation: CITATIONS.viaInPad,
    })
  }
  // Sufficiency census (IPC-7525): present apertures must also RELEASE.
  for (const f of pasteAreaRatioFindings(cj, STENCIL_THICKNESS_MM)) {
    findings.push({
      gate, board, rule: "paste-area-ratio", severity: f.severity, status: "fail",
      message: `paste ${f.pasteId} on ${f.padId}: ${f.note}`,
      elementIds: [f.pasteId, f.padId], netA: netOf(f.padId),
      gapMm: f.ar, citation: CITATIONS.viaInPad,
    })
  }
  return { findings, scanned: cj.filter((e) => e.type === "pcb_smtpad").length }
}

function maskExpansion(cj: Cj[], fabDir: string, board: string, gate: string): { findings: Finding[]; skips: SkipRecord[] } {
  const findings: Finding[] = []
  const skips: SkipRecord[] = []
  for (const side of ["F", "B"] as const) {
    const gpath = join(fabDir, `${board}-${side}_Mask.gbr`)
    if (!existsSync(gpath)) { skips.push({ gate, board, reason: `no ${side}_Mask.gbr — mask side not scanned` }); continue }
    for (const shortfall of maskOpeningShortfalls(readFileSync(gpath, "utf8"), cj)) {
      findings.push({ gate, board, rule: "mask-expansion", severity: "hard", status: "fail", message: `${side}_Mask: ${shortfall}` })
    }
  }
  return { findings, skips }
}

function artifactTextScans(fabDir: string, board: string, gate: string): { findings: Finding[]; skips: SkipRecord[] } {
  const findings: Finding[] = []
  const skips: SkipRecord[] = []
  const files = existsSync(fabDir) ? readdirSync(fabDir) : []
  // -- drill-span whitelist + standalone G85 --
  for (const f of files.filter((f) => f.endsWith(".drl"))) {
    let span: string | null = null
    let m = f.match(/-drill-(.+)\.drl$/)
    if (m) span = m[1]
    else if ((m = f.match(/-drill_(.+)\.drl$/))) span = m[1]
    if (!span || !JLC.drillSpanWhitelist.includes(span)) {
      findings.push({
        gate, board, rule: "drill-span", severity: "hard", status: "fail",
        message: `drill file ${f} span "${span ?? "?"}" not in whitelist {${JLC.drillSpanWhitelist.join(", ")}}`,
        elementIds: [f], citation: CITATIONS.drillSpan,
      })
    }
    const text = readFileSync(join(fabDir, f), "utf8")
    // G85 = Excellon routed-slot canned cycle (emitted either bare `G85*` or
    // embedded in a coordinate line `X..Y..G85X..Y..`). Either form is a slot to
    // verify — flag the file once with the count.
    // match the G85 g-code embedded anywhere (`X..Y..G85X..`) but not G850+ etc.
    const g85 = text.split("\n").filter((l) => /G85(?![0-9])/.test(l)).length
    if (g85 > 0) {
      findings.push({
        gate, board, rule: "g85-slot", severity: "soft", status: "fail",
        message: `${f} contains ${g85} G85 routed-slot cycle(s) — verify slot geometry (len ≥ 2×width)`,
        elementIds: [f], citation: CITATIONS.g85,
      })
    }
  }
  // -- silk aperture stroke floor (USED apertures only: the full aperture table
  //    is emitted on every layer, so a sub-floor DEF that no draw references
  //    puts zero ink on the board and must not be flagged) --
  for (const side of ["F", "B"] as const) {
    const gpath = join(fabDir, `${board}-${side}_SilkScreen.gbr`)
    if (!existsSync(gpath)) continue
    const parsed = parseSilkGerber(readFileSync(gpath, "utf8"))
    const seen = new Set<number>()
    for (const ap of parsed.circleApertures) {
      if (!parsed.usedCodes.has(ap.code)) continue
      if (ap.width < JLC.silkStrokeFloorMm && !seen.has(ap.width)) {
        seen.add(ap.width)
        findings.push({
          gate, board, rule: "silk-stroke", severity: "hard", status: "fail",
          message: `${side}_SilkScreen aperture ${ap.code} width ${ap.width.toFixed(4)}mm < ${JLC.silkStrokeFloorMm}mm min silk line (drawn)`,
          gapMm: Number(ap.width.toFixed(4)), citation: CITATIONS.silkStroke,
        })
      }
    }
  }
  return { findings, skips }
}

// ---------------------------------------------------------------- gate entry
function checkFabDfm(cj: Cj[], _waivers: Waiver[], ctx: { board: string; gate: string; preCam: boolean }): GateResult {
  const { board, gate } = ctx
  const fabDir = join(process.cwd(), "dist", "fab", board)

  // one connectivity map for the net-aware checks
  let netOf: (id: string) => string | undefined = () => undefined
  try {
    const conn = getFullConnectivityMapFromCircuitJson(cj as any)
    netOf = (id: string) => conn.getNetConnectedToId(id) ?? undefined
  } catch (e) {
    // fail-open but visible: net-aware checks degrade to net-blind
  }

  const silk = silkScan(cj, fabDir, board, gate)
  const ann = viaAnnular(cj, board, gate, netOf)
  const pth = pthAnnular(cj, board, gate, netOf)
  const vip = drilledInPaste(cj, board, gate, netOf)
  const paste = pasteCoverage(cj, board, gate, netOf)
  const art = artifactTextScans(fabDir, board, gate)
  const mask = maskExpansion(cj, fabDir, board, gate)

  return {
    findings: [...copperIdentityFindings(cj, gate, board), ...silk.findings, ...ann.findings, ...pth.findings, ...vip.findings, ...paste.findings, ...art.findings, ...mask.findings],
    skips: [...silk.skips, ...art.skips, ...mask.skips],
    scanned: silk.scanned + ann.scanned + pth.scanned + vip.scanned + paste.scanned,
  }
}

function resolveInputs(argv: string[]): BoardInput[] {
  const root = process.cwd()
  let only: string | null = null
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--board") only = argv[++i]
    else if (!argv[i].startsWith("--")) only = argv[i]
  }
  const names = only ? FAB_ARTEFACTS.filter((b) => b === only) : [...FAB_ARTEFACTS]
  // fab-only: no pre-CAM fallback (this gate needs emitted gerbers).
  return names.map((board) => ({ board, path: join(root, "dist", "fab", board, "fab.circuit.json"), preCam: false }))
}

if (import.meta.main) {
  // Refuse to grade fab bytes a different build produced (C7 / C4 §5).
  const argv = process.argv.slice(2)
  const inputs = resolveInputs(argv)
  const staleSkips = assertFreshExports(
    "check:fabdfm", process.cwd(), inputs.filter((i) => !i.preCam).map((i) => i.board), argv,
  )
  await runGateCli({
    gate: "check:fabdfm",
    waiverFile: "resources/dfm/waivers.yaml",
    resolveInputs,
    extraSkips: staleSkips,
    check: (cj, waivers, ctx) => checkFabDfm(cj, waivers, ctx),
  })
}

export { checkFabDfm, parseSilkGerber, silkScan, viaAnnular, pthAnnular, drilledInPaste, pasteCoverage, artifactTextScans, maskExpansion }
