/**
 * geometry.ts — 2-D copper-geometry kernels for the structural ERC gates.
 *
 * Self-contained: no dependencies, no boolean-subtraction. Pour membership is
 * decided by point-containment (winding-rule pointInPolygon), never by carving
 * the netlist out of the pour.
 *
 * Shapes:
 *   Circle   — vias, round pads, round plated holes
 *   Capsule  — trace segments (width/2), stadium (pill) plated holes
 *   Poly     — rectangular / polygonal pads, square-ish holes
 *   Pour     — filled region = outer ring minus inner (antipad) rings
 *
 * minDist(A, B) returns the signed separation between two shapes: a positive
 * gap when they are apart, ≤ 0 when they overlap or touch. It is exact for the
 * circle/capsule cases and conservative (0 on overlap) for poly cases — enough
 * to drive both overlap-union (gap ≤ ε) and clearance (0 < gap < threshold).
 */

export interface Pt {
  x: number
  y: number
}
export interface Circle {
  kind: "circle"
  c: Pt
  r: number
}
export interface Capsule {
  kind: "capsule"
  a: Pt
  b: Pt
  r: number
}
export interface Poly {
  kind: "poly"
  pts: Pt[]
}
export interface Pour {
  kind: "pour"
  outer: Pt[]
  holes: Pt[][]
}
export type Shape = Circle | Capsule | Poly | Pour

// ------------------------------------------------------------------ kernels

/** Distance from point p to segment ab. */
export function ptSeg(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const l2 = dx * dx + dy * dy
  let t = l2 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2 : 0
  t = Math.max(0, Math.min(1, t))
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}

/** Distance between segments ab and cd; 0 when they intersect. */
export function segSeg(a: Pt, b: Pt, c: Pt, d: Pt): number {
  const o = (p: Pt, q: Pt, r: Pt) =>
    Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x))
  if (o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b)) return 0
  return Math.min(ptSeg(a, c, d), ptSeg(b, c, d), ptSeg(c, a, b), ptSeg(d, a, b))
}

/** Even-odd point-in-polygon (ray cast). Boundary result is unspecified. */
export function pointInPolygon(p: Pt, poly: Pt[]): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const hit =
      poly[i].y > p.y !== poly[j].y > p.y &&
      p.x <
        ((poly[j].x - poly[i].x) * (p.y - poly[i].y)) /
          (poly[j].y - poly[i].y || 1e-12) +
          poly[i].x
    if (hit) inside = !inside
  }
  return inside
}

/**
 * Loose-coordinate form of `pointInPolygon`, for callers that hold bare x/y
 * (gerber parsing works in flat numbers, not `Pt` objects).
 *
 * C7-K1, 2026-07-27: `gerber-antipads.ts` carried a byte-for-byte independent
 * copy of the ray cast. Before merging, the two were differential-tested over
 * **82 400 samples across 206 polygons** — squares, L-notches, 32-gon antipads,
 * star concavities, thin horizontal bands, self-touching and collinear rings,
 * plus points sampled at exact vertex x/y values (the cases a ray cast gets
 * wrong) — with **zero disagreements**. The only textual difference was this
 * file's `|| 1e-12` divide guard, which is unreachable: the `yi > y !== yj > y`
 * test is already false for any horizontal edge. So this is a true
 * de-duplication, not a behaviour change.
 */
export const pointInPolygonXY = (x: number, y: number, poly: Pt[]): boolean =>
  pointInPolygon({ x, y }, poly)

/** Distance point→polygon boundary; 0 when the point is inside. */
function ptPoly(p: Pt, poly: Pt[]): number {
  if (pointInPolygon(p, poly)) return 0
  let m = Infinity
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++)
    m = Math.min(m, ptSeg(p, poly[j], poly[i]))
  return m
}

/** Distance between two polygons; 0 when they overlap. */
function polyPoly(P: Pt[], Q: Pt[]): number {
  if (P.some((p) => pointInPolygon(p, Q)) || Q.some((q) => pointInPolygon(q, P)))
    return 0
  let m = Infinity
  for (let i = 0, j = P.length - 1; i < P.length; j = i++)
    for (let k = 0, l = Q.length - 1; k < Q.length; l = k++)
      m = Math.min(m, segSeg(P[j], P[i], Q[l], Q[k]))
  return m
}

// ------------------------------------------------------------------ pour

/** True when p lies in the pour copper: inside outer ring, outside every hole. */
export function pourContains(pour: Pour, p: Pt): boolean {
  if (!pointInPolygon(p, pour.outer)) return false
  for (const h of pour.holes) if (pointInPolygon(p, h)) return false
  return true
}

/** Distance from p to the nearest pour boundary edge (outer or any hole). */
export function pourEdgeDist(pour: Pour, p: Pt): number {
  let m = Infinity
  const rings = [pour.outer, ...pour.holes]
  for (const ring of rings)
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++)
      m = Math.min(m, ptSeg(p, ring[j], ring[i]))
  return m
}

/** Distance from p to the nearest edge of a single ring. */
function ringDist(p: Pt, ring: Pt[]): number {
  let m = Infinity
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++)
    m = Math.min(m, ptSeg(p, ring[j], ring[i]))
  return m
}

export interface Bounds {
  x0: number
  y0: number
  x1: number
  y1: number
}
function ringBounds(ring: Pt[]): Bounds {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const q of ring) { x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y) }
  return { x0, y0, x1, y1 }
}
export function pourBounds(pour: Pour): Bounds {
  return ringBounds(pour.outer)
}
export function shapeBounds(s: Circle | Capsule | Poly): Bounds {
  if (s.kind === "circle") return { x0: s.c.x - s.r, y0: s.c.y - s.r, x1: s.c.x + s.r, y1: s.c.y + s.r }
  if (s.kind === "capsule")
    return {
      x0: Math.min(s.a.x, s.b.x) - s.r, y0: Math.min(s.a.y, s.b.y) - s.r,
      x1: Math.max(s.a.x, s.b.x) + s.r, y1: Math.max(s.a.y, s.b.y) + s.r,
    }
  return ringBounds(s.pts)
}
const boundsDisjoint = (a: Bounds, b: Bounds, m = 0): boolean =>
  a.x1 < b.x0 - m || a.x0 > b.x1 + m || a.y1 < b.y0 - m || a.y0 > b.y1 + m

/** Outline polygon of any copper shape (circle/capsule faceted for edge tests). */
function polygonize(s: Circle | Capsule | Poly, seg = 0.08): Pt[] {
  if (s.kind === "poly") return s.pts
  if (s.kind === "circle") {
    const n = Math.max(16, Math.ceil((2 * Math.PI * s.r) / seg))
    return Array.from({ length: n }, (_, i) => {
      const a = (2 * Math.PI * i) / n
      return { x: s.c.x + s.r * Math.cos(a), y: s.c.y + s.r * Math.sin(a) }
    })
  }
  const ang = Math.atan2(s.b.y - s.a.y, s.b.x - s.a.x)
  const n = 8
  const pts: Pt[] = []
  for (let i = 0; i <= n; i++) { const a = ang - Math.PI / 2 + (Math.PI * i) / n; pts.push({ x: s.b.x + s.r * Math.cos(a), y: s.b.y + s.r * Math.sin(a) }) }
  for (let i = 0; i <= n; i++) { const a = ang + Math.PI / 2 + (Math.PI * i) / n; pts.push({ x: s.a.x + s.r * Math.cos(a), y: s.a.y + s.r * Math.sin(a) }) }
  return pts
}

/** Dense samples along a shape's outline (its copper boundary). Fine step so a
 * point lands inside a thin exposed-copper strip left by a misregistered antipad
 * (the U_BUCK VIN_FILT strip ≈ 0.001 mm²). Interior is NOT sampled — an exposed
 * strip always touches the pad edge, so the perimeter suffices and the cost is
 * O(perimeter), not O(area) (edge-connector fingers stay cheap). */
function perimeterSamples(s: Circle | Capsule | Poly, step = 0.02): Pt[] {
  const poly = polygonize(s, step)
  const out: Pt[] = []
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length]
    out.push(a)
    const n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step)
    for (let k = 1; k < n; k++) out.push({ x: a.x + (b.x - a.x) * (k / n), y: a.y + (b.y - a.y) * (k / n) })
  }
  return out
}

/**
 * BODY overlap test: does the shape's copper body touch the pour copper region
 * (inside the outer ring, outside every antipad hole)? This is the fix for the
 * centroid-only blind spot — a pad whose centroid sits inside a misregistered
 * carve hole (or beyond the boundary) while its body straddles onto plane copper
 * is a manufactured short the point test never saw (the F16 U_BUCK class).
 *
 * A point is on copper iff inside outer, outside every nearby hole, and > tol
 * from each hole edge (so a margin-0 *registered* antipad — pad edge on hole
 * edge — does not false-fire, while a real shifted strip ≥ tol does). Holes are
 * tested first so a properly cleared pad (every sample inside its antipad)
 * returns false without ever paying the big outer-ring test; a one-shot
 * far-reject skips pads wholly outside the outer ring.
 */
export function pourBodyContact(pour: Pour, s: Circle | Capsule | Poly, tol = 0.01): boolean {
  const bb = shapeBounds(s)
  if (boundsDisjoint(bb, pourBounds(pour), tol)) return false
  const cen = centroidOf(s)
  const radius = Math.hypot(bb.x1 - bb.x0, bb.y1 - bb.y0) / 2
  if (!pointInPolygon(cen, pour.outer) && ringDist(cen, pour.outer) > radius + tol) return false
  const cand = pour.holes.filter((h) => !boundsDisjoint(ringBounds(h), bb, tol))
  const onCopper = (p: Pt): boolean => {
    for (const h of cand) if (pointInPolygon(p, h)) return false // in a hole → cleared (cheap first)
    if (!pointInPolygon(p, pour.outer)) return false
    if (tol > 0) for (const h of cand) if (ringDist(p, h) <= tol) return false
    return true
  }
  if (onCopper(cen)) return true
  for (const p of perimeterSamples(s)) if (onCopper(p)) return true
  return false
}

/**
 * Two pours share copper on the same layer: different-net plane-to-plane short.
 * Finds a point inside BOTH copper regions via outer-vertex containment (thin
 * overlaps) plus a coarse grid over the intersecting bbox. Cheap because the
 * intersection bbox is small unless the pours genuinely overlap.
 */
export function poursOverlap(A: Pour, B: Pour, grid = 0.4): boolean {
  const ba = pourBounds(A), bb = pourBounds(B)
  const x0 = Math.max(ba.x0, bb.x0), y0 = Math.max(ba.y0, bb.y0)
  const x1 = Math.min(ba.x1, bb.x1), y1 = Math.min(ba.y1, bb.y1)
  if (x0 > x1 || y0 > y1) return false
  const inBox = (p: Pt) => p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1
  const both = (p: Pt) => pourContains(A, p) && pourContains(B, p)
  for (const p of A.outer) if (inBox(p) && both(p)) return true
  for (const p of B.outer) if (inBox(p) && both(p)) return true
  for (let x = x0; x <= x1; x += grid)
    for (let y = y0; y <= y1; y += grid)
      if (both({ x, y })) return true
  return false
}

// ------------------------------------------------------------------ minDist

function reprPoints(s: Circle | Capsule | Poly): Pt[] {
  if (s.kind === "circle") return [s.c]
  if (s.kind === "capsule")
    return [s.a, s.b, { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 }]
  return s.pts
}

/** Signed min distance between any two shapes (≤ 0 = overlap/touch). */
export function minDist(A: Shape, B: Shape): number {
  // Pour vs non-pour: negative when a representative point is contained.
  if (A.kind === "pour" || B.kind === "pour") {
    const pour = (A.kind === "pour" ? A : B) as Pour
    const other = A.kind === "pour" ? B : A
    if (other.kind === "pour") return 0
    const r = other.kind === "poly" ? 0 : other.r
    const pts = reprPoints(other)
    if (pts.some((p) => pourContains(pour, p))) return -r || -1e-9
    let m = Infinity
    for (const p of pts) m = Math.min(m, pourEdgeDist(pour, p))
    return m - r
  }
  if (A.kind === "circle" && B.kind === "circle")
    return Math.hypot(A.c.x - B.c.x, A.c.y - B.c.y) - A.r - B.r
  if (A.kind === "circle" && B.kind === "capsule")
    return ptSeg(A.c, B.a, B.b) - A.r - B.r
  if (A.kind === "capsule" && B.kind === "circle") return minDist(B, A)
  if (A.kind === "circle" && B.kind === "poly") return ptPoly(A.c, B.pts) - A.r
  if (A.kind === "poly" && B.kind === "circle") return minDist(B, A)
  if (A.kind === "capsule" && B.kind === "capsule")
    return segSeg(A.a, A.b, B.a, B.b) - A.r - B.r
  if (A.kind === "capsule" && B.kind === "poly") {
    let m = Math.min(ptPoly(A.a, B.pts), ptPoly(A.b, B.pts))
    for (let i = 0, j = B.pts.length - 1; i < B.pts.length; j = i++) {
      m = Math.min(m, ptSeg(B.pts[j], A.a, A.b))
      m = Math.min(m, segSeg(A.a, A.b, B.pts[j], B.pts[i]))
    }
    return m - A.r
  }
  if (A.kind === "poly" && B.kind === "capsule") return minDist(B, A)
  if (A.kind === "poly" && B.kind === "poly") return polyPoly(A.pts, B.pts)
  return Infinity
}

// ------------------------------------------------------------------ builders

/** Axis-aligned (or ccw-rotated) rectangle → polygon, centred at (x, y). */
export function rectPoly(
  x: number,
  y: number,
  w: number,
  h: number,
  rotDeg = 0,
): Poly {
  const r = (rotDeg * Math.PI) / 180
  const c = Math.cos(r)
  const s = Math.sin(r)
  const pts = (
    [
      [-w / 2, -h / 2],
      [w / 2, -h / 2],
      [w / 2, h / 2],
      [-w / 2, h / 2],
    ] as const
  ).map(([px, py]) => ({ x: x + px * c - py * s, y: y + px * s + py * c }))
  return { kind: "poly", pts }
}

/** Stadium (pill) plated hole → capsule; degenerates to circle when w == h. */
export function pillCapsule(
  x: number,
  y: number,
  w: number,
  h: number,
  rotDeg = 0,
): Circle | Capsule {
  const long = Math.max(w, h)
  const short = Math.min(w, h)
  const rr = short / 2
  const half = (long - short) / 2
  if (half < 1e-9) return { kind: "circle", c: { x, y }, r: rr }
  const r = (rotDeg * Math.PI) / 180
  const c = Math.cos(r)
  const s = Math.sin(r)
  const [ax, ay, bx, by] =
    w >= h ? [-half, 0, half, 0] : [0, -half, 0, half]
  return {
    kind: "capsule",
    a: { x: x + ax * c - ay * s, y: y + ax * s + ay * c },
    b: { x: x + bx * c - by * s, y: y + bx * s + by * c },
    r: rr,
  }
}

/** Centroid of a non-pour shape (representative point for pour containment). */
export function centroidOf(s: Circle | Capsule | Poly): Pt {
  if (s.kind === "circle") return s.c
  if (s.kind === "capsule")
    return { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 }
  let x = 0
  let y = 0
  for (const p of s.pts) {
    x += p.x
    y += p.y
  }
  return { x: x / s.pts.length, y: y / s.pts.length }
}
