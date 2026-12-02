/**
 * Copper identity-mark GEOMETRY — pure TypeScript, no JSX, no tscircuit imports.
 *
 * Why a separate module from `copper-mark.tsx`: the CAM window carve in
 * `scripts/lib/normalize-pours.ts` needs the mark's extent to derive its pour
 * window, and a gate must not have to import a `.tsx` (JSX runtime, tscircuit
 * types) to learn a rectangle. Board component ⇄ CAM pass therefore share THIS
 * file as the single source of truth for where the copper lands.
 *
 * What it produces:
 *   • drawing-number lettering, copper-POSITIVE (letters are metal)
 *   • a QUAD 33 knockout PLATE — solid slab with the letters etched out; the
 *     letter counters (Q/A/D/3 bowls) survive as deliberately floating copper
 *     islands, exactly as the serial-6264 originals ship them.
 *
 * Everything is emitted as SIMPLE polygons — no self-intersection, no interior
 * rings — because `PolygonSmtPadProps.points` is a flat point list with no hole
 * channel. Holes are eliminated by recursive half-plane slicing (see
 * `decomposeToSimple`), which is exact: no polygon is approximated, the union of
 * the pieces is the original region, and adjacent pieces share an edge so the
 * copper is physically continuous.
 */
import polygonClipping from "polygon-clipping"
// Take all four operations off the DEFAULT export, never as named imports.
// Bun resolves `import { union } from "polygon-clipping"` fine, but tscircuit's
// eval container — which check:bom and check:layout use to BUILD the boards —
// re-derives named exports from the CJS entry and finds none of them, so the
// first one it evaluates throws "X is not exported by polygon-clipping" and
// both gates return harness-error 2: unverifiable, on every board, from the
// moment the copper marks landed (2026-08-12; the error names one function at a
// time, which is why it first looked xor-specific). The default export carries
// all four — `Object.keys(polygonClipping)` = union, intersection, xor,
// difference.
const { difference, intersection, union, xor } = polygonClipping
import type { MultiPolygon, Polygon, Ring } from "polygon-clipping"
import { LETTERING } from "./lettering-glyphs.gen"

/** Word space, in em — MUST match `SPACE_EM` in ./lettering-text.tsx (spec §2).
 *  Pinned by `copper-mark-geometry.test.ts` against the silk oracle. */
const SPACE_EM = 0.5
/** Areas below this (mm²) are boolean-op slivers, not artwork. */
const SLIVER_AREA_MM2 = 1e-5
/** Duplicate-vertex collapse tolerance (mm). */
const DEDUPE_TOL_MM = 1e-7

export interface Pt {
  x: number
  y: number
}
export interface Box {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

/** mm per font unit at a given cap height (LETTERING.capHeight = 770). */
const unitScale = (cap: number) => cap / LETTERING.capHeight

/** Advance of one character in FONT UNITS. Space is overridden to SPACE_EM. */
export function advanceUnits(ch: string): number {
  if (ch === " ") return SPACE_EM * LETTERING.unitsPerEm
  const g = LETTERING.glyphs[ch]
  // Message says "Lettering", not "CopperMark": this thrower is shared with the
  // silk path (lettering-geometry.ts) since 2026-08-11, and naming the copper
  // mark would misdirect anyone who trips it while typing a board legend.
  if (!g)
    throw new Error(
      `Lettering: no glyph for ${JSON.stringify(ch)} (U+${ch
        .codePointAt(0)!
        .toString(16)
        .toUpperCase()
        .padStart(4, "0")}). Charset is printable ASCII 0x20-0x7E.`,
    )
  return g.advance
}

/** Advance-box width of `text` at cap height `cap`, mm. */
export function textAdvanceWidth(text: string, cap: number): number {
  const s = unitScale(cap)
  let w = 0
  for (const ch of text) w += advanceUnits(ch) * s
  return w
}

/**
 * Glyph OUTLINES of `text` at cap height `cap`, as raw contours in mm.
 * Local frame: x = 0 at the advance-box left edge, y = 0 on the baseline, +y up
 * — the same frame `letteringStrokes` uses, so the two are directly comparable
 * (asserted in ./copper-mark-geometry.test.ts).
 *
 * Contours carry the font's own even-odd nesting; feed them through `evenOdd`
 * to get a filled region with proper outer/hole structure.
 */
export function textContours(text: string, cap: number): Ring[] {
  const s = unitScale(cap)
  const out: Ring[] = []
  let pen = 0
  for (const ch of text) {
    const g = LETTERING.glyphs[ch]
    if (g) for (const c of g.contours) out.push(c.map(([x, y]) => [pen + x * s, y * s] as [number, number]))
    pen += advanceUnits(ch) * s
  }
  return out
}

/** Even-odd fill of a contour set → a MultiPolygon with correct hole structure. */
export function evenOdd(contours: Ring[]): MultiPolygon {
  if (contours.length === 0) return []
  return xor(...(contours.map((c) => [[c]]) as [MultiPolygon, ...MultiPolygon[]]))
}

// ─────────────────────────── ring utilities ───────────────────────────

/** Signed area (shoelace); + is CCW. */
export function ringArea(r: Ring): number {
  let a = 0
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j]![0] * r[i]![1] - r[i]![0] * r[j]![1]
  return a / 2
}

/** Drop the closing duplicate and any coincident consecutive vertices. */
export function dedupeRing(r: Ring): Ring {
  const out: Ring = []
  for (const p of r) {
    const last = out[out.length - 1]
    if (last && Math.abs(last[0] - p[0]) < DEDUPE_TOL_MM && Math.abs(last[1] - p[1]) < DEDUPE_TOL_MM) continue
    out.push([p[0], p[1]])
  }
  while (
    out.length > 1 &&
    Math.abs(out[0]![0] - out[out.length - 1]![0]) < DEDUPE_TOL_MM &&
    Math.abs(out[0]![1] - out[out.length - 1]![1]) < DEDUPE_TOL_MM
  )
    out.pop()
  return out
}

export function ringBox(r: Ring): Box {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const [x, y] of r) {
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  return { minX, minY, maxX, maxY }
}

export function boxUnion(a: Box, b: Box): Box {
  return {
    minX: Math.min(a.minX, b.minX),
    minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX),
    maxY: Math.max(a.maxY, b.maxY),
  }
}

/** Ray-cast point-in-ring (same convention as scripts/lib/geometry.ts). */
export function pointInRing(x: number, y: number, r: Ring): boolean {
  let inside = false
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i]!
    const [xj, yj] = r[j]!
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

/** Point inside a polygon-with-holes (outer ring first). */
export function pointInPoly(x: number, y: number, p: Polygon): boolean {
  if (!pointInRing(x, y, p[0]!)) return false
  for (let i = 1; i < p.length; i++) if (pointInRing(x, y, p[i]!)) return false
  return true
}

export function pointInMulti(x: number, y: number, mp: MultiPolygon): boolean {
  return mp.some((p) => pointInPoly(x, y, p))
}

// ─────────────────── hole elimination (spec §4 contract) ───────────────────

/** Axis-aligned rectangle as a Polygon. */
const rect = (minX: number, minY: number, maxX: number, maxY: number): Polygon => [
  [
    [minX, minY],
    [maxX, minY],
    [maxX, maxY],
    [minX, maxY],
  ],
]

const holeCount = (mp: MultiPolygon) => mp.reduce((n, p) => n + p.length - 1, 0)

/** Discard boolean-op slivers and normalise vertex lists. */
function cleanMulti(mp: MultiPolygon): MultiPolygon {
  const out: MultiPolygon = []
  for (const p of mp) {
    const rings = p.map(dedupeRing).filter((r) => r.length >= 3 && Math.abs(ringArea(r)) > SLIVER_AREA_MM2)
    if (rings.length > 0) out.push(rings)
  }
  return out
}

/**
 * Slice `mp` with the axis-aligned line `x = v` (or `y = v` when `axis` is "y")
 * and return the two halves, cleaned. A hole the line passes through stops being
 * an interior ring in BOTH halves — it becomes a notch in the outer boundary,
 * which is precisely how a hole is eliminated without approximating anything.
 */
function sliceAt(mp: MultiPolygon, axis: "x" | "y", v: number, box: Box): MultiPolygon {
  const pad = 1
  const lo =
    axis === "x"
      ? rect(box.minX - pad, box.minY - pad, v, box.maxY + pad)
      : rect(box.minX - pad, box.minY - pad, box.maxX + pad, v)
  const hi =
    axis === "x"
      ? rect(v, box.minY - pad, box.maxX + pad, box.maxY + pad)
      : rect(box.minX - pad, v, box.maxX + pad, box.maxY + pad)
  return [...cleanMulti(intersection(mp, lo)), ...cleanMulti(intersection(mp, hi))]
}

/**
 * Decompose a MultiPolygon into SIMPLE polygons (single ring, no holes).
 *
 * Each pass takes the first remaining hole and cuts the piece it belongs to
 * with a half-plane through that hole's interior. Candidate cut lines are tried
 * in order (hole bbox mid-x, mid-y, then the hole's own vertex abscissae) and a
 * cut is accepted only if it strictly REDUCES the total hole count — which both
 * proves progress and guards the pathological hole (a "U" whose bbox centre
 * lies outside it). No candidate reducing the count is a hard error, never a
 * silent hole: a polygon smtpad cannot express one.
 */
export function decomposeToSimple(input: MultiPolygon, label = "mark"): Ring[] {
  let work = cleanMulti(input)
  let guard = 0
  while (holeCount(work) > 0) {
    if (++guard > 256) throw new Error(`CopperMark(${label}): hole elimination did not converge in 256 slices`)
    const idx = work.findIndex((p) => p.length > 1)
    const piece = work[idx]!
    const hole = piece[1]!
    const hb = ringBox(hole)
    const pb = ringBox(piece[0]!)
    const before = holeCount([piece])
    const candidates: ["x" | "y", number][] = [
      ["x", (hb.minX + hb.maxX) / 2],
      ["y", (hb.minY + hb.maxY) / 2],
      ...hole.map((p) => ["x", p[0]] as ["x", number]),
    ]
    let replacement: MultiPolygon | null = null
    for (const [axis, v] of candidates) {
      if (axis === "x" ? v <= pb.minX || v >= pb.maxX : v <= pb.minY || v >= pb.maxY) continue
      const halves = sliceAt([piece], axis, v, pb)
      if (holeCount(halves) < before) {
        replacement = halves
        break
      }
    }
    if (!replacement)
      throw new Error(
        `CopperMark(${label}): no half-plane cut reduces the hole count at hole bbox ` +
          `(${hb.minX.toFixed(3)},${hb.minY.toFixed(3)})-(${hb.maxX.toFixed(3)},${hb.maxY.toFixed(3)})`,
      )
    work = [...work.slice(0, idx), ...replacement, ...work.slice(idx + 1)]
  }
  return work.map((p) => p[0]!)
}

/** Min distance from a point to any edge of any ring of `p`. */
export function distToPolyBoundary(x: number, y: number, p: Polygon): number {
  let best = Infinity
  for (const r of p)
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [ax, ay] = r[j]!
      const [bx, by] = r[i]!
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
 * Up to `n` interior points of `p`, each at least `minDepth` mm from every
 * boundary (outer ring AND holes) and `sep` mm apart — the via sites. Grid
 * search then local refinement; a "pole of inaccessibility" good enough for
 * siting a 0.55 mm annulus inside a letter stem or a slab end-cap.
 */
function gridStep(p: Polygon): number {
  const b = ringBox(p[0]!)
  return Math.max(0.05, Math.min(b.maxX - b.minX, b.maxY - b.minY) / 24)
}

/** Every interior grid point of `p`, tagged with its distance to the boundary. */
function gridCandidates(p: Polygon, step: number): (Pt & { depth: number })[] {
  const b = ringBox(p[0]!)
  const cands: (Pt & { depth: number })[] = []
  for (let x = b.minX + step / 2; x < b.maxX; x += step)
    for (let y = b.minY + step / 2; y < b.maxY; y += step) {
      if (!pointInPoly(x, y, p)) continue
      cands.push({ x, y, depth: distToPolyBoundary(x, y, p) })
    }
  return cands
}

export function interiorPoints(p: Polygon, n: number, minDepth: number, sep: number): (Pt & { depth: number })[] {
  const picked: (Pt & { depth: number })[] = []
  const step = gridStep(p)
  const cands = gridCandidates(p, step)
  cands.sort((a, c) => c.depth - a.depth)
  for (const c of cands) {
    if (picked.length >= n) break
    if (picked.some((q) => Math.hypot(q.x - c.x, q.y - c.y) < sep)) continue
    const best = refineDeepest(c, p, step / 2)
    if (best.depth >= minDepth) picked.push(best)
  }
  return picked
}

/**
 * `n` via sites spread across `p` by splitting its bbox into n vertical bands
 * and taking the deepest qualifying point in each. Deliberately not the plain
 * greedy `interiorPoints`: on the plate the greedy pick lands one via in an
 * end-cap and the next in the word gap between letters, which reads as an
 * accident. Banded siting puts them in the end caps, symmetrically.
 */
export function bandedInteriorPoints(p: Polygon, n: number, minDepth: number): (Pt & { depth: number })[] {
  if (n <= 1) return interiorPoints(p, 1, minDepth, 0)
  const b = ringBox(p[0]!)
  const cx = (b.minX + b.maxX) / 2
  const step = Math.min(gridStep(p), (b.maxX - b.minX) / (12 * n))
  const bands: (Pt & { depth: number })[][] = Array.from({ length: n }, () => [])
  for (const c of gridCandidates(p, step)) {
    if (c.depth < minDepth) continue
    bands[Math.min(n - 1, Math.floor(((c.x - b.minX) / (b.maxX - b.minX)) * n))]!.push(c)
  }
  const out: (Pt & { depth: number })[] = []
  for (const band of bands) {
    if (band.length === 0) continue
    // "deep enough, then as far OUT as possible": without the outward tie-break
    // the second via lands in the word gap between QUAD and 33 (depth 1.06)
    // rather than the end cap (1.05), which reads as an accident on the badge.
    const floor = Math.max(minDepth, 0.85 * Math.max(...band.map((c) => c.depth)))
    const pick = band
      .filter((c) => c.depth >= floor)
      .reduce((a, c) => (Math.abs(c.x - cx) > Math.abs(a.x - cx) ? c : a))
    out.push(refineDeepest(pick, p, step / 2))
  }
  return out
}

/** 3 halving passes of hill-climbing on distance-to-boundary. */
function refineDeepest(seed: Pt & { depth: number }, p: Polygon, h0: number): Pt & { depth: number } {
  let best = seed
  let h = h0
  for (let it = 0; it < 3; it++) {
    for (const [dx, dy] of NEIGHBOURS) {
      const x = best.x + dx * h
      const y = best.y + dy * h
      if (!pointInPoly(x, y, p)) continue
      const d = distToPolyBoundary(x, y, p)
      if (d > best.depth) best = { x, y, depth: d }
    }
    h /= 2
  }
  return best
}

const NEIGHBOURS: [number, number][] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [-1, 1],
  [1, -1],
  [-1, -1],
]

// ───────────────────────────── the mark itself ─────────────────────────────

/**
 * Slab proportions, measured off the serial-6264 original
 * (a photograph of the disc adaptor, 1098 px ≈ 80 mm → 72.9 µm/px): the QUAD33 plate is
 * 18.7 × 4.7 mm around a ≈2.9 mm cap, i.e. padX ≈ 0.70 cap, padY ≈ 0.31 cap.
 * Reproduced here rather than invented.
 *
 * CORNER (re-measured 2026-08-11, the first corners being too soft): the first pass
 * recorded 0.25 × slab height, which is a stadium, not a plate. Sub-pixel
 * measurement says otherwise. The plate's RIGHT end is the only corner pair the
 * photo isolates — the left end merges into surrounding copper — so the right
 * edge was traced at the 50 % grey crossing (plate 249, laminate 81, mid 165)
 * for every row of the plate. It sits at x = 442.4…442.8 px from y = 766 to
 * y = 830 and only breaks in the last two or three rows at each end: insets of
 * 2.54 / 1.39 / 1.05 / 0.77 px going up into the corner, against a 0.3 px
 * baseline of JPEG blur. Fitting a quarter-circle to those gives r ≈ 1–3 px =
 * 0.07…0.22 mm on a 69 px = 5.03 mm plate — r/H ≈ 0.02–0.045, i.e. a corner
 * BREAK, not a radius. A 0.25 setting was 8–15× the original.
 * 0.04 puts our 5.008 mm slab at r = 0.200 mm, inside the measured band.
 */
const PLATE_PAD_X = 0.7
const PLATE_PAD_Y = 0.31
const PLATE_CORNER = 0.04
/** Baseline pitch of a multi-line number block, in caps. */
const LINE_PITCH = 1.45
/** Ink gap between the number block and the plate, in number-caps. */
const BLOCK_GAP = 0.6

export interface CopperMarkSpec {
  /** Drawing-number lettering, copper-POSITIVE. Array = stacked lines. */
  numberLine: string | string[]
  /** Knockout-plate wordmark (letters etched out of a solid slab). */
  plateText: string
  /** Mark centre, board mm. */
  pcbX: number
  pcbY: number
  /** Cap height of the number lettering, mm (spec default 3.4). */
  capNumber?: number
  /** Cap height of the plate wordmark, mm (spec default 3.0). */
  plateCap?: number
  layer?: "top" | "bottom"
  /** GND vias to sink into the plate slab (spec §4: 2–3). */
  plateVias?: number
  /**
   * Also drop a via into any NUMBER-LINE letter thick enough to host one.
   * Default FALSE and it should stay false at fleet cap heights: the lettering's
   * stem is 130/770 of the cap, so a letter needs cap ≥ 5.6 mm before 0.55 mm of
   * annulus + 2 × 0.2 mm clearance fits inside a stem. At cap 3.4 exactly ONE
   * glyph of "M12021 GT ISS.1 2026" (the M's apex junction) qualifies, and a
   * single tied letter among sixteen floating ones reads as a blemish and
   * complicates the floating-copper disposition, which is otherwise one uniform
   * geometric statement. Turn it on only if a cap large enough to tie EVERY
   * letter is ever used.
   */
  letterVias?: boolean
  /** Via outer/hole diameter, mm — the fleet pcbStyle. */
  viaPad?: number
  viaHole?: number
}

export interface CopperMarkPolygon {
  /** Ring in BOARD mm, already translated to (pcbX, pcbY). */
  ring: Ring
  /**
   * What this piece of copper IS:
   *   "slab"   knockout-plate body — one contiguous piece, carries the vias
   *   "letter" a positive drawing-number glyph — isolated copper
   *   "island" a counter stranded inside a knocked-out letter — isolated copper
   */
  role: CopperMarkRole
  /**
   * Port hint for this ring — ALWAYS set, and UNIQUE per ring.
   *
   * One pad per port is mandatory: a port matching several non-overlapping pads
   * emits `source_ambiguous_port_reference` and then creates NO pcb_port at all
   * (@tscircuit/core Port.doInitialPcbPortRender, dist/index.js:9826). The edge
   * connector shares one hint across three elements only because they are
   * coincident; disjoint slices never are.
   *
   * And a port per ring is also mandatory in the other direction: an un-hinted
   * pad joins no connectivity component, so `checkPadPadClearance`
   * (@tscircuit/checks, exempts a pair ONLY via `connMap.areIdsConnected`) reads
   * the 0 mm abutment between two slices of one glyph as a hard
   * `pcb_pad_pad_clearance_error`. Measured 2026-08-11: 14 of them on the disc
   * prototype. `group` below is what supplies the exemption.
   */
  port: string
  /**
   * Index of the PHYSICAL connected component this ring belongs to. Rings that
   * share a group are one contiguous piece of copper (the decomposition cut
   * them apart, the etch does not), so the component declares one
   * `internallyConnectedPins` group per index — never one blanket group, which
   * would claim continuity the copper does not have.
   */
  group: number
}

export type CopperMarkRole = "slab" | "letter" | "island"

/** One contiguous piece of mark copper. */
export interface CopperMarkGroup {
  index: number
  role: CopperMarkRole
  /** Port hints of every ring in this piece, in ring order. */
  ports: string[]
  /**
   * True when a GND via lands inside this piece — i.e. the piece is REALLY tied
   * to the plane and may declare `net.GND`. False pieces stay netless: claiming
   * a net on copper nothing bonds is the F-A class (PSU C5.pin1) self-inflicted.
   */
  gndBonded: boolean
}

export interface CopperMarkGeometry {
  polygons: CopperMarkPolygon[]
  /** One entry per contiguous piece of copper, in polygon order. */
  groups: CopperMarkGroup[]
  /** GND via sites, board mm. */
  vias: Pt[]
  /** Ink extent of the whole mark, board mm. */
  extent: Box
  /** Connected GND copper components that got no via (floating artwork). */
  floatingGndComponents: number
  /** Knockout counter islands (deliberately floating). */
  islandCount: number
}

/** Rounded-rectangle ring, `seg` segments per corner, CCW. */
export function roundedRect(cx: number, cy: number, w: number, h: number, r: number, seg = 8): Ring {
  const rr = Math.max(0, Math.min(r, Math.min(w, h) / 2))
  const x0 = cx - w / 2
  const x1 = cx + w / 2
  const y0 = cy - h / 2
  const y1 = cy + h / 2
  const out: Ring = []
  const arc = (ax: number, ay: number, a0: number, a1: number) => {
    for (let i = 0; i <= seg; i++) {
      const a = a0 + ((a1 - a0) * i) / seg
      out.push([ax + rr * Math.cos(a), ay + rr * Math.sin(a)])
    }
  }
  if (rr <= 0) return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]
  arc(x1 - rr, y0 + rr, -Math.PI / 2, 0)
  arc(x1 - rr, y1 - rr, 0, Math.PI / 2)
  arc(x0 + rr, y1 - rr, Math.PI / 2, Math.PI)
  arc(x0 + rr, y0 + rr, Math.PI, (3 * Math.PI) / 2)
  return dedupeRing(out)
}

const multiBox = (mp: MultiPolygon): Box =>
  mp.map((p) => ringBox(p[0]!)).reduce(boxUnion, { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity })

const shiftMulti = (mp: MultiPolygon, dx: number, dy: number): MultiPolygon =>
  mp.map((p) => p.map((r) => r.map(([x, y]) => [x + dx, y + dy] as [number, number])))

/**
 * Build the mark: number lettering stacked above a knockout plate, the whole
 * ink bounding box centred on (pcbX, pcbY).
 *
 * Copper roles, and why they differ:
 *   • positive lettering — the glyph ink IS the metal. Isolated by construction
 *     (the pour window removes the surrounding fill), exactly like the original
 *     card's etched drawing number.
 *   • plate — the slab minus the wordmark ink. One connected copper body, so it
 *     takes the GND vias; the letter counters left behind inside it are
 *     separate, deliberately floating islands (faithful default, spec §4).
 */
export function buildCopperMark(spec: CopperMarkSpec): CopperMarkGeometry {
  const capN = spec.capNumber ?? 3.4
  const capP = spec.plateCap ?? 3.0
  const viaPad = spec.viaPad ?? 0.55
  const minDepth = viaPad / 2 + 0.2 // annulus + the pour/pad clearance the fleet uses
  const lines = (Array.isArray(spec.numberLine) ? spec.numberLine : [spec.numberLine]).filter((t) => t.length > 0)

  // ---- number block: each line centred on x=0, stacked downward ----
  let numberInk: MultiPolygon = []
  let baseline = 0
  for (const t of lines) {
    const w = textAdvanceWidth(t, capN)
    const mp = evenOdd(textContours(t, capN).map((r) => r.map(([x, y]) => [x - w / 2, y + baseline] as [number, number])))
    numberInk = numberInk.length === 0 ? mp : cleanMulti(union(numberInk, mp))
    baseline -= LINE_PITCH * capN
  }
  const numBox = numberInk.length > 0 ? multiBox(numberInk) : { minX: 0, maxX: 0, minY: 0, maxY: 0 }

  // ---- knockout plate, hung below the number block ----
  const plateW = textAdvanceWidth(spec.plateText, capP)
  let plateInk = evenOdd(textContours(spec.plateText, capP).map((r) => r.map(([x, y]) => [x - plateW / 2, y] as [number, number])))
  const pInk = plateInk.length > 0 ? multiBox(plateInk) : { minX: 0, maxX: 0, minY: 0, maxY: 0 }
  const slabW = plateW + 2 * PLATE_PAD_X * capP
  const slabH = pInk.maxY - pInk.minY + 2 * PLATE_PAD_Y * capP
  // move the plate so its slab TOP sits BLOCK_GAP below the number block's ink
  const slabTop = numberInk.length > 0 ? numBox.minY - BLOCK_GAP * capN : (pInk.maxY + pInk.minY) / 2 + slabH / 2
  const dy = slabTop - slabH / 2 - (pInk.maxY + pInk.minY) / 2
  plateInk = shiftMulti(plateInk, 0, dy)
  const slabCy = (pInk.maxY + pInk.minY) / 2 + dy
  const slab: Polygon = [roundedRect(0, slabCy, slabW, slabH, PLATE_CORNER * slabH)]

  // slab MINUS the wordmark ink. Counters (Q/A/D/3 bowls) survive as separate
  // components INSIDE the letters — that is the island class.
  const knock = plateInk.length === 0 ? [] : cleanMulti(difference(slab, plateInk))
  const lettersSolid =
    plateInk.length === 0 ? [] : cleanMulti(union(...(plateInk.map((p) => [p[0]!]) as [Polygon, ...Polygon[]])))
  const plateBody: MultiPolygon = []
  const islands: MultiPolygon = []
  for (const p of knock) {
    const rep = interiorPoints(p, 1, 0, 0)[0]
    if (!rep) continue
    ;(pointInMulti(rep.x, rep.y, lettersSolid) ? islands : plateBody).push(p)
  }

  // ---- centre the whole mark on (pcbX, pcbY) ----
  const boxes = [numberInk, knock].filter((m) => m.length > 0).map(multiBox)
  if (boxes.length === 0) throw new Error("CopperMark: both numberLine and plateText are empty — nothing to draw")
  const ink = boxes.reduce(boxUnion)
  const ox = spec.pcbX - (ink.minX + ink.maxX) / 2
  const oy = spec.pcbY - (ink.minY + ink.maxY) / 2

  // ---- vias: one attempt per connected GND copper component ----
  const vias: Pt[] = []
  let floating = 0
  const plateSites = plateBody.flatMap((p) => bandedInteriorPoints(p, Math.max(1, spec.plateVias ?? 2), minDepth))
  vias.push(...plateSites.map((s) => ({ x: s.x + ox, y: s.y + oy })))
  if (plateBody.length > 0 && plateSites.length === 0) floating++
  for (const p of numberInk) {
    const s = spec.letterVias ? interiorPoints(p, 1, minDepth, 0)[0] : undefined
    if (s) vias.push({ x: s.x + ox, y: s.y + oy })
    else floating++
  }

  // ---- rings, grouped by PHYSICAL connected component ----
  // Each Polygon of a MultiPolygon is one contiguous piece (outer ring + its
  // holes); decomposeToSimple then cuts that piece into hole-free slices. The
  // slices of one piece ABUT, so they must share an internallyConnectedPins
  // group or checkPadPadClearance reads the 0 mm seam as a short-clearance
  // error; slices of DIFFERENT pieces are ≥0.49 mm apart and must NOT share a
  // group, because the etch does not join them.
  const polygons: CopperMarkPolygon[] = []
  const groups: CopperMarkGroup[] = []
  const PREFIX: Record<CopperMarkRole, string> = { slab: "SLAB", letter: "LTR", island: "ISL" }
  const push = (mp: MultiPolygon, role: CopperMarkRole) => {
    for (const piece of mp) {
      const rings = decomposeToSimple([piece], role)
      if (rings.length === 0) continue
      const index = groups.length
      const ports: string[] = []
      for (const r of rings) {
        const ring = r.map(([x, y]) => [x + ox, y + oy] as [number, number])
        const port = `${PREFIX[role]}${polygons.length + 1}`
        ports.push(port)
        polygons.push({ ring, role, port, group: index })
      }
      // A piece may declare GND only if a via actually lands in it.
      const gndBonded = vias.some((v) => rings.some((r) => pointInRing(v.x - ox, v.y - oy, r)))
      groups.push({ index, role, ports, gndBonded })
    }
  }
  push(numberInk, "letter")
  push(plateBody, "slab")
  push(islands, "island")

  return {
    polygons,
    groups,
    vias,
    extent: { minX: ink.minX + ox, maxX: ink.maxX + ox, minY: ink.minY + oy, maxY: ink.maxY + oy },
    floatingGndComponents: floating,
    islandCount: islands.length,
  }
}

/** Window rect (board mm) the TOP pour must be cleared of for this mark. */
export function copperMarkWindow(spec: CopperMarkSpec, margin: number): Box {
  const e = buildCopperMark(spec).extent
  return { minX: e.minX - margin, minY: e.minY - margin, maxX: e.maxX + margin, maxY: e.maxY + margin }
}
