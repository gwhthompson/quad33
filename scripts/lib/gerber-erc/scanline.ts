/**
 * scanline.ts — rebuild copper islands from parsed gerber primitives.
 *
 * WHY A SCANLINE SWEEP and not a polygon-boolean union: the question this gate
 * asks is CONNECTIVITY ("is this copper one piece?"), not area. A sweep answers
 * it exactly in x (interval arithmetic on real coordinates, no polygon
 * intersection, no numerical robustness cliff) and samples only in y, at a
 * pitch an order of magnitude finer than the smallest gap the process can hold
 * (0.09 mm JLC floor / 0.1101 mm smallest fleet pair vs a 0.005 mm pitch → ≥18
 * samples across the narrowest real gap). It also makes polarity trivially
 * correct: LPD/LPC becomes union/subtract on one scanline's interval set,
 * applied strictly in FILE ORDER, which is what the fab's raster does.
 *
 * The sampling is fail-closed in the direction that matters: a y-gap thinner
 * than the pitch could merge two islands (reported as a short — visible), but
 * cannot split a connected one into a false open.
 *
 * Contains no code from, and no dependency on, the emission/CAM path.
 */

import type { Prim, Poly } from "./rs274x"

/** Copper touching within this distance is one piece (1 nm — the 4.6 gerber
 *  coordinate quantum is 1 nm, so this is "exactly abutting"). */
const EPS = 1e-6

export const DEFAULT_PITCH = 0.005 // mm

/** Union-find over globally-unique island labels (shared across layers so a
 *  plated barrel can merge islands on different layers). */
export class UnionFind {
  private parent: number[] = []
  make(): number {
    this.parent.push(this.parent.length)
    return this.parent.length - 1
  }
  find(x: number): number {
    let r = x
    while (this.parent[r] !== r) r = this.parent[r]!
    while (this.parent[x] !== r) { const n = this.parent[x]!; this.parent[x] = r; x = n }
    return r
  }
  union(a: number, b: number): void {
    const ra = this.find(a), rb = this.find(b)
    if (ra !== rb) this.parent[ra] = rb
  }
  get size(): number { return this.parent.length }
}

export interface PointQuery { x: number; y: number }
/** A plated barrel: the stadium swept by radius r along a→b. */
export interface AreaQuery { ax: number; ay: number; bx: number; by: number; r: number }

export interface SweepResult {
  /** label (union-find id) of the island containing each point query; -1 = no copper. */
  pointLabels: Int32Array
  /** every island label the barrel's wall touches, per area query. */
  areaLabels: Array<number[]>
  scanlines: number
  runs: number
  labelsCreated: number
}

// ───────────────────────────────────────────────── interval-set primitives
// Interval sets are flat, sorted, disjoint [x0,x1,x0,x1,…].

function mergeRaw(iv: number[]): number[] {
  const n = iv.length / 2
  if (n <= 1) return iv
  const idx = Array.from({ length: n }, (_, i) => i).sort((a, b) => iv[2 * a]! - iv[2 * b]!)
  const out: number[] = []
  let cx0 = iv[2 * idx[0]!]!, cx1 = iv[2 * idx[0]! + 1]!
  for (let k = 1; k < n; k++) {
    const a = iv[2 * idx[k]!]!, b = iv[2 * idx[k]! + 1]!
    if (a <= cx1 + EPS) { if (b > cx1) cx1 = b }
    else { out.push(cx0, cx1); cx0 = a; cx1 = b }
  }
  out.push(cx0, cx1)
  return out
}

function unionSets(a: number[], b: number[]): number[] {
  if (!a.length) return b.slice()
  if (!b.length) return a.slice()
  const out: number[] = []
  let i = 0, j = 0
  let cx0 = NaN, cx1 = NaN
  while (i < a.length || j < b.length) {
    let s: number, e: number
    if (j >= b.length || (i < a.length && a[i]! <= b[j]!)) { s = a[i]!; e = a[i + 1]!; i += 2 }
    else { s = b[j]!; e = b[j + 1]!; j += 2 }
    if (Number.isNaN(cx0)) { cx0 = s; cx1 = e }
    else if (s <= cx1 + EPS) { if (e > cx1) cx1 = e }
    else { out.push(cx0, cx1); cx0 = s; cx1 = e }
  }
  if (!Number.isNaN(cx0)) out.push(cx0, cx1)
  return out
}

function subtractSets(a: number[], b: number[]): number[] {
  if (!a.length || !b.length) return a.slice()
  const out: number[] = []
  let j = 0
  for (let i = 0; i < a.length; i += 2) {
    let s = a[i]!
    const e = a[i + 1]!
    // b is sorted+disjoint and a is too, so j only ever moves forward.
    while (j + 1 < b.length && b[j + 1]! <= s + EPS) j += 2
    let k = j
    while (k < b.length && b[k]! < e - EPS) {
      const bs = b[k]!, be = b[k + 1]!
      if (be <= s + EPS) { k += 2; continue }
      if (bs > s + EPS) out.push(s, Math.min(bs, e))
      if (be > s) s = be
      if (s >= e - EPS) break
      k += 2
    }
    if (s < e - EPS) out.push(s, e)
  }
  return out
}

// ─────────────────────────────────────────── per-primitive scanline extents

function discSpan(cx: number, cy: number, r: number, y: number, out: number[]): void {
  const dy = y - cy
  if (dy < -r || dy > r) return
  const hw = Math.sqrt(Math.max(0, r * r - dy * dy))
  out.push(cx - hw, cx + hw)
}

function capSpan(
  ax: number, ay: number, bx: number, by: number, r: number, y: number, out: number[],
): void {
  // A capsule is convex, so its intersection with a horizontal line is the
  // [min,max] of every boundary crossing: the two end discs and the two
  // offset flanks.
  let lo = Infinity, hi = -Infinity
  const add = (x: number) => { if (x < lo) lo = x; if (x > hi) hi = x }
  for (const [cx, cy] of [[ax, ay], [bx, by]] as const) {
    const dy = y - cy
    if (dy >= -r && dy <= r) {
      const hw = Math.sqrt(Math.max(0, r * r - dy * dy))
      add(cx - hw); add(cx + hw)
    }
  }
  const dx = bx - ax, dy2 = by - ay
  const len = Math.hypot(dx, dy2)
  if (len > 0) {
    const nx = (-dy2 / len) * r, ny = (dx / len) * r
    for (const s of [1, -1]) {
      const p0x = ax + s * nx, p0y = ay + s * ny
      const p1x = bx + s * nx, p1y = by + s * ny
      if (p0y === p1y) continue
      const t = (y - p0y) / (p1y - p0y)
      if (t >= 0 && t <= 1) add(p0x + t * (p1x - p0x))
    }
  }
  if (lo <= hi) out.push(lo, hi)
}

/** Even-odd crossings of one closed contour, using only the edges bucketed
 *  into the scanline's y-bin. */
function polySpan(pts: number[], edges: number[], y: number, out: number[]): void {
  const xs: number[] = []
  for (const e of edges) {
    const x1 = pts[2 * e]!, y1 = pts[2 * e + 1]!
    const n = (e + 1) % (pts.length / 2)
    const x2 = pts[2 * n]!, y2 = pts[2 * n + 1]!
    if ((y1 <= y) === (y2 <= y)) continue
    xs.push(x1 + ((y - y1) / (y2 - y1)) * (x2 - x1))
  }
  if (xs.length < 2) return
  xs.sort((a, b) => a - b)
  for (let i = 0; i + 1 < xs.length; i += 2) out.push(xs[i]!, xs[i + 1]!)
}

// ───────────────────────────────────────────────────────────────── sweep

const BIN = 0.5 // mm — y-bucket for primitive and polygon-edge activation

export function sweepLayer(
  prims: Prim[],
  blockDark: boolean[],
  pointQueries: PointQuery[],
  areaQueries: AreaQuery[],
  uf: UnionFind,
  pitch: number = DEFAULT_PITCH,
): SweepResult {
  const pointLabels = new Int32Array(pointQueries.length).fill(-1)
  const areaLabels: Array<number[]> = areaQueries.map(() => [])
  if (!prims.length) return { pointLabels, areaLabels, scanlines: 0, runs: 0, labelsCreated: 0 }

  let yMin = Infinity, yMax = -Infinity
  for (const p of prims) { if (p.y0 < yMin) yMin = p.y0; if (p.y1 > yMax) yMax = p.y1 }

  // ---- scanline ladder: uniform grid ∪ exact query ys (so a pad centre is
  // resolved at its true y, never at a snapped neighbour). ----
  const ySet: number[] = []
  for (let y = yMin; y <= yMax + pitch; y += pitch) ySet.push(y)
  for (const q of pointQueries) if (q.y >= yMin && q.y <= yMax) ySet.push(q.y)
  for (const q of areaQueries) {
    for (const y of [q.ay, q.by, (q.ay + q.by) / 2]) if (y >= yMin && y <= yMax) ySet.push(y)
  }
  ySet.sort((a, b) => a - b)
  const ys: number[] = []
  for (const y of ySet) if (!ys.length || y - ys[ys.length - 1]! > 1e-9) ys.push(y)

  const nBins = Math.max(1, Math.ceil((yMax - yMin) / BIN) + 1)
  const binOf = (y: number) => Math.max(0, Math.min(nBins - 1, Math.floor((y - yMin) / BIN)))

  // ---- primitive activation bins ----
  const bins: number[][] = Array.from({ length: nBins }, () => [])
  for (let i = 0; i < prims.length; i++) {
    const p = prims[i]!
    for (let b = binOf(p.y0); b <= binOf(p.y1); b++) bins[b]!.push(i)
  }

  // ---- polygon edge bins, allocated only over each polygon's own y-span
  // (a plane outline spans the board; an antipad spans one bin). ----
  const polyEdgeBins = new Map<number, { b0: number; eb: number[][] }>()
  for (let i = 0; i < prims.length; i++) {
    const p = prims[i]!
    if (p.s.k !== "poly") continue
    const pts = (p.s as Poly).pts
    const nv = pts.length / 2
    const b0 = binOf(p.y0)
    const eb: number[][] = Array.from({ length: binOf(p.y1) - b0 + 1 }, () => [])
    for (let e = 0; e < nv; e++) {
      const y1 = pts[2 * e + 1]!, y2 = pts[2 * ((e + 1) % nv) + 1]!
      for (let b = binOf(Math.min(y1, y2)); b <= binOf(Math.max(y1, y2)); b++) eb[b - b0]!.push(e)
    }
    polyEdgeBins.set(i, { b0, eb })
  }

  // ---- query buckets by scanline index ----
  const idxOfY = (y: number): number => {
    let lo = 0, hi = ys.length - 1
    while (lo < hi) { const mid = (lo + hi) >> 1; if (ys[mid]! < y - 1e-9) lo = mid + 1; else hi = mid }
    return lo
  }
  const pointAt = new Map<number, number[]>()
  for (let q = 0; q < pointQueries.length; q++) {
    const { y } = pointQueries[q]!
    if (y < yMin || y > yMax) continue
    const i = idxOfY(y)
    const l = pointAt.get(i) ?? []
    l.push(q)
    pointAt.set(i, l)
  }
  const areaFrom = new Map<number, number[]>()
  const areaTo = new Int32Array(areaQueries.length)
  for (let q = 0; q < areaQueries.length; q++) {
    const a = areaQueries[q]!
    const lo = Math.min(a.ay, a.by) - a.r
    const hi = Math.max(a.ay, a.by) + a.r
    if (hi < yMin || lo > yMax) { areaTo[q] = -1; continue }
    const i0 = idxOfY(Math.max(lo, yMin))
    areaTo[q] = idxOfY(Math.min(hi, yMax))
    const l = areaFrom.get(i0) ?? []
    l.push(q)
    areaFrom.set(i0, l)
  }
  const liveAreas = new Set<number>()

  // ---- sweep ----
  const nBlocks = blockDark.length
  let prevX0: number[] = [], prevX1: number[] = [], prevLab: number[] = []
  let runCount = 0, labelsCreated = 0

  for (let si = 0; si < ys.length; si++) {
    const y = ys[si]!
    const b = binOf(y)
    const perBlock: number[][] = Array.from({ length: nBlocks }, () => [])
    for (const pi of bins[b]!) {
      const p = prims[pi]!
      if (y < p.y0 || y > p.y1) continue
      const out = perBlock[p.block]!
      const s = p.s
      if (s.k === "disc") discSpan(s.x, s.y, s.r, y, out)
      else if (s.k === "rect") { if (y >= p.y0 && y <= p.y1) out.push(s.x - s.w / 2, s.x + s.w / 2) }
      else if (s.k === "cap") capSpan(s.ax, s.ay, s.bx, s.by, s.r, y, out)
      else {
        const pb = polyEdgeBins.get(pi)!
        polySpan(s.pts, pb.eb[b - pb.b0] ?? [], y, out)
      }
    }
    let cov: number[] = []
    for (let bl = 0; bl < nBlocks; bl++) {
      const raw = perBlock[bl]!
      if (!raw.length) continue
      const merged = mergeRaw(raw)
      cov = blockDark[bl] ? unionSets(cov, merged) : subtractSets(cov, merged)
    }

    // ---- label runs against the previous scanline ----
    const nRuns = cov.length / 2
    runCount += nRuns
    const curLab: number[] = new Array(nRuns)
    let j = 0
    for (let k = 0; k < nRuns; k++) {
      const x0 = cov[2 * k]!, x1 = cov[2 * k + 1]!
      while (j < prevX1.length && prevX1[j]! < x0 - EPS) j++
      let lab = -1
      let jj = j
      while (jj < prevX0.length && prevX0[jj]! <= x1 + EPS) {
        if (prevX1[jj]! >= x0 - EPS) {
          if (lab < 0) lab = uf.find(prevLab[jj]!)
          else uf.union(lab, prevLab[jj]!)
        }
        jj++
      }
      if (lab < 0) { lab = uf.make(); labelsCreated++ }
      curLab[k] = lab
    }

    // ---- answer queries on this scanline ----
    const pq = pointAt.get(si)
    if (pq) for (const q of pq) {
      const x = pointQueries[q]!.x
      for (let k = 0; k < nRuns; k++)
        if (x >= cov[2 * k]! - EPS && x <= cov[2 * k + 1]! + EPS) { pointLabels[q] = curLab[k]!; break }
    }
    for (const q of areaFrom.get(si) ?? []) liveAreas.add(q)
    if (liveAreas.size) {
      for (const q of liveAreas) {
        const a = areaQueries[q]!
        const span: number[] = []
        capSpan(a.ax, a.ay, a.bx, a.by, a.r, y, span)
        if (span.length) {
          const [sx0, sx1] = [span[0]!, span[1]!]
          for (let k = 0; k < nRuns; k++)
            if (cov[2 * k + 1]! >= sx0 - EPS && cov[2 * k]! <= sx1 + EPS) areaLabels[q]!.push(curLab[k]!)
        }
        if (si >= areaTo[q]!) liveAreas.delete(q)
      }
    }

    prevX0 = new Array(nRuns); prevX1 = new Array(nRuns)
    for (let k = 0; k < nRuns; k++) { prevX0[k] = cov[2 * k]!; prevX1[k] = cov[2 * k + 1]! }
    prevLab = curLab
  }

  for (let q = 0; q < areaLabels.length; q++)
    areaLabels[q] = [...new Set(areaLabels[q]!.map((l) => uf.find(l)))]
  for (let q = 0; q < pointLabels.length; q++)
    if (pointLabels[q]! >= 0) pointLabels[q] = uf.find(pointLabels[q]!)

  return { pointLabels, areaLabels, scanlines: ys.length, runs: runCount, labelsCreated }
}
