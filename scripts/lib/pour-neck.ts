/**
 * pour-neck.ts — minimum local copper width inside a poured region.
 *
 * WHY a separate property from clearance and islands. check:copper's island ERC
 * is NET-blind but TOPOLOGY-ideal: it reasons about the polygon as drawn, so a
 * pour that necks to 0.02 mm between two antipads is still ONE island and still
 * "connected". The fab does not see it that way — below the process minimum
 * copper width the etchant undercuts the neck and the strip lifts or opens, and
 * a plane that opens re-routes return current the whole grounding design assumed
 * (a single continuous GND). Two real instances of the
 * class shipped past every gate before this one existed:
 *   • amp leading-edge pour ribbons — 0.080 mm-wide GND strips 0.20 mm from
 *     every edge-finger tip, both faces (2026-07-26 review §3 major 3);
 *   • the incidental 0.2 mm floating micro-island between the amp U1 pads
 *     (review §8) — same geometry family, caught only by eye.
 *
 * METHOD — opposite-edge pinch with an inside midpoint. Every pour boundary
 * (outer ring + antipad rings) is resampled at a fixed step; for each sample p
 * we look for a sample q within the floor such that the midpoint of pq lies on
 * pour COPPER (inside outer, outside every hole). |pq| is then a local copper
 * width: two boundaries facing each other across filled copper. Samples on the
 * SAME ring are skipped when their along-ring path is < NECK_ARC_RATIO × |pq|,
 * which is what separates a convex corner (path/chord = 1/sin(θ/2): 1.41 at 90°,
 * 2.0 at 60°) from a genuine fold-back ribbon (path ≈ the ribbon's length, ≫ its
 * width). Known limit of that criterion: a copper spike with an apex sharper
 * than ~39° reads as a corner, not a neck — a spike is the sliver class, not the
 * neck class.
 *
 * Findings are clustered so one physical pinch reports once, at its minimum.
 *
 * BOUNDARY-CROSSING EXCLUSION (2026-07-27). Where two boundary rings CROSS, the
 * copper between them vanishes to a point, so a width threshold finds an
 * arbitrarily small "width" arbitrarily close to the crossing — a tapering tip,
 * not a constriction. Measured case: tape `pour_1` inner2, where the pour outer
 * ring and antipad ring 89 intersect at exactly 2 points, (39.164, −5.656) and
 * (39.764, −5.715); the gate reported 0.0131 mm "necks" 0.06 and 0.03 mm away
 * from them. A 6 µm containment map shows a solid copper mass whose boundary
 * bulges and tapers — no bridge, no sliver, nothing that can detach. So any
 * pinch with a ring-crossing within NECK_SOFT of it is dropped.
 *
 * The exclusion is LAYER-INDEPENDENT by design. An earlier proposal excused
 * these as benign because inner layers "are laminated so nothing can peel" —
 * that is wrong about process order: inner cores are imaged, etched, rinsed and
 * AOI'd on BARE laminate BEFORE lamination, and a detached hair then becomes a
 * buried inclusion (which is why inner-layer AOI exists). A genuine
 * parallel-sided constriction is therefore just as reportable on inner2 as on
 * top, and `fixtures/dfm/pour-neck` proves exactly that.
 *
 * SHORTCUTS TESTED AND REJECTED — do not re-attempt:
 *   • Aspect ratio (run/width). Does not separate: the tape cusps score 6.9 and
 *     `pour_7`'s genuine corridor wedge scores 7.4. Any band killing the cusps
 *     kills a finding the corridor replan must keep.
 *   • "Cross-ring pairs are always cusps." Every cross-ring finding in the fleet
 *     census happened to be one of these two, but outer-ring-vs-antipad is a
 *     REAL neck class when an antipad sits near the pour edge with copper
 *     continuing past on both sides. Excluding by ring identity would blind the
 *     gate to that class on an n=2 correlation.
 *   • Tangent anti-parallelism (dot of the two boundary tangents). Confounded by
 *     winding: outer rings and hole rings wind oppositely, so a cross-ring pair
 *     reads differently from a same-ring pair for reasons unrelated to cuspness
 *     (measured −0.383 cusp vs −0.882/−0.634 genuine, but both genuine samples
 *     were same-ring, so the split is not attributable to the property).
 *   • Axial persistence (how far copper continues along the strip). Right idea,
 *     but the separation is not robust: cusps measured 0.000 mm and `pour_7`
 *     measured 0.012 mm — a 12 µm gap, under three sampling steps.
 */

import { pourContains, segSeg, type Pour, type Pt } from "./geometry"

/** resample step along every ring (mm) — half the hard floor, so a neck cannot
 * hide between two samples. */
export const NECK_SAMPLE_STEP = 0.045
/** same-ring pairs closer than this multiple along the ring are corners. */
export const NECK_ARC_RATIO = 3
/** link radius (mm): pinch midpoints nearer than this belong to ONE neck.
 * A necked strip yields a dense chain of midpoints one sample apart, so linking
 * at a few sample steps collapses a whole ribbon into a single finding whose
 * `lengthMm` is the ribbon's run — the number that separates a point pinch from
 * a 10 mm peel-prone ribbon. */
export const NECK_LINK_MM = NECK_SAMPLE_STEP * 4

export interface Neck {
  /** narrowest local copper width (mm) in this neck. */
  widthMm: number
  /** midpoint of the narrowest pinch — the copper strip's centre. */
  at: Pt
  /** run length (mm) of the necked strip: extent of the linked pinch chain. */
  lengthMm: number
  /** ring indices of the two facing boundaries (0 = outer ring, 1+ = antipads). */
  rings: [number, number]
  /** true when both sides are the same ring (a fold-back ribbon / peninsula). */
  sameRing: boolean
}

interface Sample {
  p: Pt
  ring: number
  /** arc-length position along its ring (mm). */
  s: number
}

/**
 * Every point where two boundary rings of a pour cross (or a ring crosses
 * itself), indexed on a NECK_SOFT grid so the per-pinch test is O(1).
 *
 * A valid pour has no crossings at all; they appear when the CAM antipad carve
 * writes a ring that pokes out through the pour boundary (or through another
 * antipad). Adjacent edges of the same ring share an endpoint and are skipped —
 * they "intersect" trivially.
 *
 * `cell` is the caller's own floor, so the locality radius is the same scale the
 * gate measures at rather than a new invented constant.
 */
function crossingIndex(rings: Pt[][], cell: number): Map<string, Pt[]> {
  const idx = new Map<string, Pt[]>()
  const add = (p: Pt) => {
    const k = `${Math.floor(p.x / cell)},${Math.floor(p.y / cell)}`
    let c = idx.get(k)
    if (!c) idx.set(k, (c = []))
    c.push(p)
  }
  // Bucket every edge once, then only compare edges sharing a bucket.
  type E = { a: Pt; b: Pt; ring: number; i: number }
  const buckets = new Map<string, E[]>()
  for (let r = 0; r < rings.length; r++) {
    const ring = rings[r]!
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!, b = ring[(i + 1) % ring.length]!
      const x0 = Math.floor(Math.min(a.x, b.x) / cell), x1 = Math.floor(Math.max(a.x, b.x) / cell)
      const y0 = Math.floor(Math.min(a.y, b.y) / cell), y1 = Math.floor(Math.max(a.y, b.y) / cell)
      for (let gx = x0; gx <= x1; gx++)
        for (let gy = y0; gy <= y1; gy++) {
          const k = `${gx},${gy}`
          let c = buckets.get(k)
          if (!c) buckets.set(k, (c = []))
          c.push({ a, b, ring: r, i })
        }
    }
  }
  const seen = new Set<string>()
  for (const list of buckets.values())
    for (let m = 0; m < list.length; m++)
      for (let n = m + 1; n < list.length; n++) {
        const e = list[m]!, f = list[n]!
        if (e.ring === f.ring) {
          const d = Math.abs(e.i - f.i)
          const len = rings[e.ring]!.length
          if (d <= 1 || d >= len - 1) continue // adjacent edges share an endpoint
        }
        const key = `${e.ring}:${e.i}|${f.ring}:${f.i}`
        if (seen.has(key)) continue
        seen.add(key)
        if (segSeg(e.a, e.b, f.a, f.b) !== 0) continue
        // Crossing located well enough for a NECK_SOFT-radius test.
        add({ x: (e.a.x + e.b.x + f.a.x + f.b.x) / 4, y: (e.a.y + e.b.y + f.a.y + f.b.y) / 4 })
      }
  return idx
}

/** True when a ring crossing lies within `radius` of `at`. */
function crossingNear(idx: Map<string, Pt[]>, at: Pt, radius: number): boolean {
  if (idx.size === 0) return false
  const gx = Math.floor(at.x / radius), gy = Math.floor(at.y / radius)
  for (let dx = -1; dx <= 1; dx++)
    for (let dy = -1; dy <= 1; dy++)
      for (const p of idx.get(`${gx + dx},${gy + dy}`) ?? [])
        if (Math.hypot(p.x - at.x, p.y - at.y) <= radius) return true
  return false
}

/** Resample a closed ring at ~step, carrying arc position. Returns the samples
 * and the ring's total perimeter (needed for the wrap-around arc distance). */
function resampleRing(ring: Pt[], idx: number, step: number): { pts: Sample[]; perim: number } {
  const pts: Sample[] = []
  let s = 0
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!
    const b = ring[(i + 1) % ring.length]!
    const len = Math.hypot(b.x - a.x, b.y - a.y)
    const n = Math.max(1, Math.ceil(len / step))
    for (let k = 0; k < n; k++) {
      const t = k / n
      pts.push({ p: { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, ring: idx, s: s + len * t })
    }
    s += len
  }
  return { pts, perim: s }
}

/**
 * Minimum local copper widths in one pour, below `floor`.
 *
 * Cost is O(samples) with a uniform grid at cell = floor, so only same/adjacent
 * cells are compared. `floor` should be the SOFT floor — the caller decides
 * severity from each returned width.
 */
export function pourNecks(pour: Pour, floor: number): Neck[] {
  const rings = [pour.outer, ...pour.holes]
  const all: Sample[] = []
  const perims: number[] = []
  for (let i = 0; i < rings.length; i++) {
    const { pts, perim } = resampleRing(rings[i]!, i, NECK_SAMPLE_STEP)
    all.push(...pts)
    perims.push(perim)
  }

  const cell = Math.max(floor, 1e-3)
  const grid = new Map<string, Sample[]>()
  const key = (x: number, y: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)}`
  for (const s of all) {
    const k = key(s.p.x, s.p.y)
    let c = grid.get(k)
    if (!c) grid.set(k, (c = []))
    c.push(s)
  }

  const raw: Array<Omit<Neck, "lengthMm">> = []
  for (const a of all) {
    const gx = Math.floor(a.p.x / cell)
    const gy = Math.floor(a.p.y / cell)
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const b of grid.get(`${gx + dx},${gy + dy}`) ?? []) {
          // Order the pair so each is visited once (ring, then arc position).
          if (b.ring < a.ring || (b.ring === a.ring && b.s <= a.s)) continue
          const w = Math.hypot(a.p.x - b.p.x, a.p.y - b.p.y)
          if (w >= floor || w <= 1e-9) continue
          if (a.ring === b.ring) {
            const d = Math.abs(a.s - b.s)
            const arc = Math.min(d, perims[a.ring]! - d)
            if (arc < NECK_ARC_RATIO * w) continue // convex corner, not a neck
          }
          const mid = { x: (a.p.x + b.p.x) / 2, y: (a.p.y + b.p.y) / 2 }
          if (!pourContains(pour, mid)) continue // the gap is bare laminate
          raw.push({ widthMm: w, at: mid, rings: [a.ring, b.ring], sameRing: a.ring === b.ring })
        }
  }
  if (raw.length === 0) return []

  // Two boundaries meeting at a crossing: the copper vanishes to a point, so
  // that "width" is a tapering tip, not a constriction (see the header). Built
  // LAZILY — a pour with no sub-floor pinch at all never pays for the index,
  // which is the overwhelming majority of pours. Filtered per RAW pinch, not per
  // cluster, so a genuine ribbon that merely ENDS near a crossing keeps every
  // pinch along its run and still reports.
  const crossings = crossingIndex(rings, cell)
  const kept = crossings.size === 0 ? raw : raw.filter((n) => !crossingNear(crossings, n.at, cell))

  return clusterNecks(kept)
}

/** Link pinches into connected chains (grid-neighbour union-find over midpoints)
 * and emit one Neck per chain: narrowest width, its location, and the chain's
 * run length. */
function clusterNecks(raw: Array<Omit<Neck, "lengthMm">>): Neck[] {
  const parent = raw.map((_, i) => i)
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)))
  const cell = NECK_LINK_MM
  const buckets = new Map<string, number[]>()
  raw.forEach((n, i) => {
    const k = `${Math.floor(n.at.x / cell)},${Math.floor(n.at.y / cell)}`
    let c = buckets.get(k)
    if (!c) buckets.set(k, (c = []))
    c.push(i)
  })
  raw.forEach((n, i) => {
    const gx = Math.floor(n.at.x / cell)
    const gy = Math.floor(n.at.y / cell)
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const j of buckets.get(`${gx + dx},${gy + dy}`) ?? [])
          if (Math.hypot(raw[j]!.at.x - n.at.x, raw[j]!.at.y - n.at.y) <= NECK_LINK_MM) {
            const a = find(i), b = find(j)
            if (a !== b) parent[a] = b
          }
  })
  const groups = new Map<number, Array<Omit<Neck, "lengthMm">>>()
  raw.forEach((n, i) => {
    const r = find(i)
    let g = groups.get(r)
    if (!g) groups.set(r, (g = []))
    g.push(n)
  })
  const out: Neck[] = []
  for (const g of groups.values()) {
    const best = g.reduce((a, b) => (b.widthMm < a.widthMm ? b : a))
    const xs = g.map((n) => n.at.x), ys = g.map((n) => n.at.y)
    const len = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys))
    out.push({ ...best, lengthMm: len })
  }
  return out.sort((a, b) => a.widthMm - b.widthMm)
}
