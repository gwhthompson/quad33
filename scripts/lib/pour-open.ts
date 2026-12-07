/**
 * pour-open.ts: drop floating sub-fab-floor copper islands and trim sub-floor free-edge necks (CAM pass).
 *
 * WHY here and not in board source. The pour solver has no minimum copper
 * width: it drops islands only below DEFAULT_MIN_ISLAND_AREA = 1e-8 mm²
 * (copper-pour-solver 0.0.74 dist/index.js:123). `padMargin` moves the residue between
 * corridors rather than removing it (preamplifier: 7 sub-floor findings at
 * 0.20 mm, 23 at 0.24, 2 at 0.28, 3 at 0.32), and a `pcb_keepout`, which the
 * solver honours, would have to be placed by hand at every corridor and moved
 * with every layout change. So the fab floor is enforced on the solver's output.
 *
 * WHAT THIS PASS DOES. It removes the **whole floating micro-island**: a
 * `pcb_copper_pour` element that is everywhere narrower than the fab floor and
 * carries nothing, such as copper trapped in a ~0.41 mm corridor between an
 * op-amp's WSON pad column and the neighbouring 0402 column. Such an island is
 * unconnected metal with a peel and debris risk and no electrical function, so
 * deleting it costs nothing.
 *
 * WHAT IT DELIBERATELY DOES NOT DO — a general morphological OPEN (erode then
 * dilate the pour outline, to trim sub-floor necks out of otherwise-good fill)
 * was built, measured and REJECTED. Do not re-attempt it without reading this.
 * On the tape-adapter an open at the 0.127 mm floor severed the main top plane
 * into **30 islands**, because that plane is legitimately joined through many
 * narrow antipad-to-antipad saddles — which are explicitly NOT defects (if one
 * etches through, the two voids merge and no copper is released; the pour-neck
 * gate excludes interior saddles for exactly this reason). Worse, dilation
 * cannot always restore an antipad that merged with a neighbouring void during
 * erosion, so the open re-flooded plated holes normalize-pours had correctly
 * carved: `short/hard` went from 0 back to 5 on the tape-adapter. Trimming a
 * neck out of real fill needs a LOCAL cut at the neck, not a global offset.
 *
 * SAFETY of what remains. Dropping an island is a pure deletion of a connected
 * component: it cannot alter another feature's geometry, disturb an antipad, or
 * sever a plane. Two guards keep it conservative:
 *   1. the thinness test erodes the island's OUTER RING ONLY. Holes only ever
 *      remove copper, so outer-ring-erodes-to-nothing ⇒ the true region is
 *      empty too — and it sidesteps winding/fill-rule ambiguity in multi-ring
 *      breps (an EvenOdd reading of those wrongly measured the preamplifier's
 *      main top plane as empty during development).
 *   2. an island is never dropped if any pad, via or hole centre lies inside
 *      it, so anything a feature actually lands on is retained.
 */

import Module from "manifold-3d"
import { pourNecks } from "./pour-neck"
import type { Pour, Pt } from "./geometry"

/** Fab floor to enforce (mm). JLC 4-layer preferred minimum copper width — the
 *  same constant the pour-neck gate uses as its soft floor
 *  (`JLC.traceSpacingPreferredMm`), so CAM and gate cannot drift apart. */
export const POUR_OPEN_FLOOR_MM = 0.127

/** Offset round-off along a trim box edge leaves zero-width slivers in the opened
 *  copper (measured 6e-9 mm²); subtracting them would cut zero-width slits. */
const SEAM_SLIVER_AREA_MM2 = 1e-6

/** Max local-trim rounds per pour before giving up and leaving the neck reported. */
export const TRIM_MAX_ROUNDS = 4

type Vertex = { x: number; y: number; bulge?: number }

export interface PourOpenStats {
  /** pours examined (brep, non-degenerate) */
  scanned: number
  /** whole `pcb_copper_pour` elements removed */
  islandsDropped: number
  /** dropped islands: id, layer, bbox extents (mm) */
  dropped: { id: string; layer: string; widthMm: number; heightMm: number; reason: "sub-floor" | "unoccupied" }[]
  /** islands that measured sub-floor but were RETAINED by the occupancy guard */
  retainedOccupied: string[]
  /** free-edge sub-floor necks cut out of surviving pours */
  necksTrimmed: number
  /** necks left alone because trimming them would have severed the pour */
  necksSkippedWouldSplit: number
  /** per-pour trim record */
  trimmed: { id: string; layer: string; necks: number; areaLostMm2: number; splitInto: number }[]
  notes: string[]
}

let manifoldPromise: Promise<any> | null = null
/** Manifold is WASM; init once per process. */
async function getCrossSection(): Promise<any> {
  if (!manifoldPromise) {
    manifoldPromise = Module().then((m: any) => {
      m.setup()
      return m.CrossSection
    })
  }
  return manifoldPromise
}

const ringToPath = (v: Vertex[]): [number, number][] =>
  v.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y)).map((p) => [p.x, p.y] as [number, number])

/**
 * The copper the gerber writer draws for a brep pour: the outer ring dark, then
 * every inner ring clear. Inner rings may overlap (a copper-mark window over the
 * solver's own letter clearances), so they are unioned, never read EvenOdd.
 */
function fabricatedPour(CrossSection: any, outer: Vertex[], holes: Vertex[][]): any {
  const body = new CrossSection([ringToPath(outer)], "NonZero")
  const clears = holes.map(ringToPath).filter((p) => p.length >= 3)
  if (!clears.length) return body
  return body.subtract(CrossSection.union(clears.map((p) => new CrossSection([p], "NonZero"))))
}

/**
 * True when the island is nowhere as wide as the fab floor — i.e. eroding it by
 * floor/2 leaves nothing. That is the exact geometric statement of "this can
 * never be etched as reliable copper".
 */
export function isSubFloorIsland(CrossSection: any, outer: Vertex[], floorMm: number): boolean {
  const path = ringToPath(outer)
  if (path.length < 3) return false
  const cs = new CrossSection([path], "NonZero")
  if (Math.abs(cs.area()) <= 0) return false
  return Math.abs(cs.offset(-floorMm / 2, "Miter", 4, 0).area()) <= 0
}

/**
 * LOCAL trim of one sub-floor neck: open the pour inside a small box around the
 * neck and leave every other part of the pour bit-identical.
 *
 *   local   = pour ∩ box
 *   removed = local − open(local)      ← just the sub-floor copper in the box
 *   result  = pour − removed
 *
 * The box is why this is safe where a global open was not (see the header): the
 * offset can only bite within ~1 mm of a neck the gate actually reported, so it
 * cannot sever the distant antipad-to-antipad saddles that legitimately carry a
 * plane.
 *
 * Formulating it as a pure SUBTRACTION is the second thing that matters, and it
 * is not cosmetic. The obvious form — `(pour − box) ∪ open(pour ∩ box)` — rebuilds
 * the pour by unioning two pieces that only TOUCH along the box edge, and whether
 * the boolean re-merges them is numerically luck: with halfBox 1.1140 a test plane
 * came back as one island, with 1.1141 the same plane came back as two, which then
 * tripped the split guard and silently reverted a correct fix. Subtracting keeps
 * every untouched part of the pour bit-identical, so no seam exists to re-merge.
 * It also makes antipad re-flooding impossible by construction — copper is only
 * ever removed — which is the exact failure that killed the global version.
 *
 * Removing copper that is thinner than the fab floor is never a loss: it cannot
 * be etched as reliable copper in the first place.
 */
export function trimNeckLocally(CrossSection: any, cs: any, at: Pt, halfBox: number, floorMm: number): any {
  const box = new CrossSection(
    [[
      [at.x - halfBox, at.y - halfBox],
      [at.x + halfBox, at.y - halfBox],
      [at.x + halfBox, at.y + halfBox],
      [at.x - halfBox, at.y + halfBox],
    ]],
    "NonZero",
  )
  const r = floorMm / 2
  const local = cs.intersect(box)
  if (Math.abs(local.area()) <= 0) return cs
  const pieces = local
    .subtract(local.offset(-r, "Miter", 4, 0).offset(r, "Miter", 4, 0))
    .decompose()
    .filter((piece: any) => Math.abs(piece.area()) > SEAM_SLIVER_AREA_MM2)
  if (!pieces.length) return cs
  return cs.subtract(CrossSection.compose(pieces))
}

/**
 * Drop duplicate and collinear vertices.
 *
 * Load-bearing, not cosmetic: a boolean leaves the cut-away feature's base as
 * two collinear points on what is now a straight edge, and the neck kernel reads
 * that pair as a 0.08 mm "neck" lying exactly ON the boundary. The trim loop then
 * cuts the same straight edge again every round until it severs real copper and
 * the split guard reverts the whole pour — i.e. a clean fix silently became a
 * no-op. Collapsing collinear runs removes the phantom.
 */
export function simplifyRing(v: Vertex[], tol = 1e-9): Vertex[] {
  const pts = v.filter((p, i) => {
    const q = v[(i + v.length - 1) % v.length]!
    return Math.abs(p.x - q.x) > tol || Math.abs(p.y - q.y) > tol
  })
  if (pts.length < 3) return pts
  const out: Vertex[] = []
  for (let i = 0; i < pts.length; i++) {
    const a = pts[(i + pts.length - 1) % pts.length]!
    const b = pts[i]!
    const c = pts[(i + 1) % pts.length]!
    // twice the triangle area — zero when b sits on segment ac
    const cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
    // RELATIVE collinearity, not absolute: |cross| = |ab|·|bc|·sin θ, and the
    // floating-point error in `cross` scales with the ring's absolute coordinate
    // magnitude — so an absolute epsilon is FRAME-DEPENDENT. Caught live
    // 2026-07-27: the identical tip-cut on tape pour_15 kept 36 vertices at
    // panel coordinates vs 35 board-local (boolean-op vertices carry larger
    // representation error after translation), failing panel equiv-geometry.
    // sin θ < 1e-6 (sub-µrad ⇒ sub-nm lateral deviation on mm-scale segments,
    // below the gerber 1 nm coordinate quantisation) is translation- and
    // scale-invariant; `tol` stays as the degenerate-triple floor.
    const scale = Math.hypot(b.x - a.x, b.y - a.y) * Math.hypot(c.x - b.x, c.y - b.y)
    if (Math.abs(cross) > Math.max(tol, 1e-6 * scale)) out.push(b)
  }
  return out.length >= 3 ? out : pts
}

/** |signed area| of a ring (mm²). */
export function ringArea(v: Vertex[]): number {
  let a = 0
  for (let i = 0; i < v.length; i++) {
    const p = v[i]!, q = v[(i + 1) % v.length]!
    a += p.x * q.y - q.x * p.y
  }
  return Math.abs(a / 2)
}

/** Decompose a CrossSection into connected islands (largest ring = outer). */
export function crossSectionToIslands(cs: any): { outer: Vertex[]; holes: Vertex[][] }[] {
  const signed = (p: [number, number][]) => {
    let a = 0
    for (let i = 0; i < p.length; i++) {
      const q = p[i]!, t = p[(i + 1) % p.length]!
      a += q[0] * t[1] - t[0] * q[1]
    }
    return a / 2
  }
  const toRing = (p: [number, number][]): Vertex[] => p.map(([x, y]) => ({ x, y }))
  const out: { outer: Vertex[]; holes: Vertex[][] }[] = []
  for (const piece of cs.decompose()) {
    const rings = (piece.toPolygons() as [number, number][][]).filter((p) => p.length >= 3)
    if (!rings.length) continue
    let best = 0
    for (let i = 1; i < rings.length; i++) if (Math.abs(signed(rings[i]!)) > Math.abs(signed(rings[best]!))) best = i
    out.push({ outer: toRing(rings[best]!), holes: rings.filter((_, i) => i !== best).map(toRing) })
  }
  return out
}


/** Axis-aligned copper bbox of a pad / via / hole, or null if it has no size. */
export function elemBox(e: any): { x0: number; y0: number; x1: number; y1: number } | null {
  const d = e.outer_diameter ?? e.hole_diameter
  let w: number, h: number
  if (Number.isFinite(d)) { w = d; h = d } else {
    w = e.width ?? e.outer_width ?? 0
    h = e.height ?? e.outer_height ?? 0
  }
  if (!(w > 0) || !(h > 0)) return null
  return { x0: e.x - w / 2, y0: e.y - h / 2, x1: e.x + w / 2, y1: e.y + h / 2 }
}

const segCross = (p1: Pt, p2: Pt, p3: Pt, p4: Pt): boolean => {
  const d = (a: Pt, b: Pt, c: Pt) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
  const d1 = d(p3, p4, p1), d2 = d(p3, p4, p2), d3 = d(p1, p2, p3), d4 = d(p1, p2, p4)
  return d1 > 0 !== d2 > 0 && d3 > 0 !== d4 > 0
}

/**
 * Does this element's copper actually TOUCH the ring?
 *
 * Deliberately geometric, not a proximity radius. A half-diagonal test is
 * useless here: a 2 × 10 mm edge finger has a 5.1 mm half-diagonal, so it would
 * "touch" every fragment within half a centimetre and the occupancy rule below
 * would never fire.
 */
export function overlapsRing(e: any, ring: Vertex[]): boolean {
  const b = elemBox(e)
  if (!b) return pointInRing(e.x, e.y, ring)
  const corners: Pt[] = [
    { x: b.x0, y: b.y0 }, { x: b.x1, y: b.y0 }, { x: b.x1, y: b.y1 }, { x: b.x0, y: b.y1 }, { x: e.x, y: e.y },
  ]
  for (const c of corners) if (pointInRing(c.x, c.y, ring)) return true
  for (const v of ring) if (v.x >= b.x0 && v.x <= b.x1 && v.y >= b.y0 && v.y <= b.y1) return true
  const edges: [Pt, Pt][] = [
    [corners[0]!, corners[1]!], [corners[1]!, corners[2]!], [corners[2]!, corners[3]!], [corners[3]!, corners[0]!],
  ]
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, z = ring[(i + 1) % ring.length]!
    for (const [p, q] of edges) if (segCross(a, z, p, q)) return true
  }
  return false
}

/**
 * True when NOTHING lands on this ring — no pad, via, hole, or trace.
 *
 * Traces are tested SEGMENT-wise, not vertex-wise. Sampling only route points
 * misses the common case entirely: a trace that crosses a narrow fragment
 * between two of its vertices has no vertex inside it, so a vertex-only test
 * reports the fragment as floating and the occupancy rule deletes bonded copper.
 */
export function isUnoccupied(ring: Vertex[], occupants: any[], traces: any[]): boolean {
  for (const o of occupants) if (overlapsRing(o, ring)) return false
  for (const t of traces) {
    const route = (t.route ?? []).filter((r: any) => Number.isFinite(r.x) && Number.isFinite(r.y))
    for (let i = 0; i < route.length; i++) {
      const a = route[i]!
      const w = a.width ?? 0.15
      if (overlapsRing({ x: a.x, y: a.y, width: w, height: w }, ring)) return false
      const b = route[i + 1]
      if (!b) continue
      // segment a→b vs every ring edge, plus either endpoint inside the ring
      if (pointInRing(a.x, a.y, ring) || pointInRing(b.x, b.y, ring)) return false
      for (let j = 0; j < ring.length; j++) {
        if (segCross(a, b, ring[j]!, ring[(j + 1) % ring.length]!)) return false
      }
    }
  }
  return true
}

/** Ray-cast point-in-ring (same convention as normalize-pours' pointInRing). */
export function pointInRing(x: number, y: number, v: Vertex[]): boolean {
  let inside = false
  for (let i = 0, j = v.length - 1; i < v.length; j = i++) {
    const a = v[i]!
    const b = v[j]!
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

/**
 * Remove every `pcb_copper_pour` element that is entirely narrower than the fab
 * floor and carries no pad/via/hole. Returns a NEW array; nothing is mutated.
 */
export async function openPours(
  circuitJson: Record<string, any>[],
  floorMm: number = POUR_OPEN_FLOOR_MM,
): Promise<{ circuitJson: Record<string, any>[]; stats: PourOpenStats }> {
  const stats: PourOpenStats = {
    scanned: 0, islandsDropped: 0, dropped: [], retainedOccupied: [],
    necksTrimmed: 0, necksSkippedWouldSplit: 0, trimmed: [], notes: [],
  }
  const extra: Record<string, any>[] = []
  const CrossSection = await getCrossSection()

  const occupants = circuitJson.filter(
    (e) =>
      (e.type === "pcb_via" || e.type === "pcb_smtpad" || e.type === "pcb_plated_hole" || e.type === "pcb_hole") &&
      Number.isFinite(e.x) &&
      Number.isFinite(e.y),
  )
  const traces = circuitJson.filter((e) => e.type === "pcb_trace")
  const drop = new Set<Record<string, any>>()

  for (const e of circuitJson) {
    if (e.type !== "pcb_copper_pour" || e.shape !== "brep" || !e.brep_shape) continue
    const outer: Vertex[] = e.brep_shape.outer_ring?.vertices ?? []
    if (outer.length < 3) {
      stats.notes.push(`${e.pcb_copper_pour_id}: missing/degenerate outer ring — left untouched`)
      continue
    }
    stats.scanned++
    const subFloor = isSubFloorIsland(CrossSection, outer, floorMm)
    // RULE B — zero-occupancy, at ANY width. A pour nothing lands on is not fill,
    // it is residue: unbonded metal that floats at whatever the surrounding field
    // induces. The disc-adapter ships two 0.140 × 5.500 mm strips of it on both
    // top faces, which clear the width floor and so are invisible to Rule A.
    // Occupancy, not width, is what separates residue from a functional fragment
    // (c6's 0.140-ribbon census, adopted 2026-07-27) — and it is already this
    // pass's own criterion with the width test removed.
    //
    // The occupancy test here is STRICTER than Rule A's below, on purpose. Rule A
    // deletes copper that is unmanufacturable anyway, so a loose test costs
    // nothing; Rule B can delete several mm of real, wide copper, so a false
    // "unoccupied" would be destructive. It therefore tests actual geometric
    // overlap and counts TRACES as well as pads/vias/holes — a same-net trace
    // crossing a fragment bonds it, and such a fragment is not floating.
    const unoccupied = isUnoccupied(outer, occupants, traces)
    // RULE A — everywhere narrower than the fab floor. Occupancy is only a
    // belt-and-braces retention check: anything overlapping a sub-floor sliver
    // carries its own copper there, so nothing can be relying on the sliver.
    if (!subFloor && !unoccupied) continue
    if (subFloor && !unoccupied && occupants.some((o) => pointInRing(o.x, o.y, outer))) {
      stats.retainedOccupied.push(e.pcb_copper_pour_id)
      continue
    }
    const xs = outer.map((p) => p.x)
    const ys = outer.map((p) => p.y)
    drop.add(e)
    stats.islandsDropped++
    stats.dropped.push({
      id: e.pcb_copper_pour_id,
      layer: e.layer,
      widthMm: Math.max(...xs) - Math.min(...xs),
      heightMm: Math.max(...ys) - Math.min(...ys),
      reason: subFloor ? "sub-floor" : "unoccupied",
    })
  }

  // ---- pass 2: locally trim sub-floor necks out of the pours that survive ----
  // Driven by the GATE'S OWN kernel, so CAM removes exactly what check:copper
  // reports and the two can never disagree about what a neck is.
  for (const e of circuitJson) {
    if (drop.has(e)) continue
    if (e.type !== "pcb_copper_pour" || e.shape !== "brep" || !e.brep_shape) continue
    const outer: Vertex[] = e.brep_shape.outer_ring?.vertices ?? []
    if (outer.length < 3) continue
    const holes: Vertex[][] = (e.brep_shape.inner_rings ?? []).map((r: any) => r.vertices ?? [])
    const pour: Pour = { kind: "pour", outer: outer as Pt[], holes: holes as Pt[][] }
    // Free-edge necks only — the same scope the gate reports. Interior
    // antipad-to-antipad saddles are excluded there (if one etches through the
    // two voids merge and no copper is released), so CAM must not cut them either.
    const necks = pourNecks(pour, floorMm).filter((n) => n.rings.includes(0))
    if (!necks.length) continue

    let cs = fabricatedPour(CrossSection, outer, holes)
    const areaBefore = Math.abs(cs.area())
    // Iterate: one open can leave a thinner residue where a fold-back ribbon is
    // wider than the box's own opening kernel. Re-measuring against the gate
    // kernel each round converges (or gives up, leaving the neck reported).
    let rounds = 0
    let live = necks
    while (live.length && rounds < TRIM_MAX_ROUNDS) {
      for (const n of live) {
        cs = trimNeckLocally(CrossSection, cs, n.at, Math.max(0.8, n.lengthMm + 0.5), floorMm)
      }
      rounds++
      const isl = crossSectionToIslands(cs)
      if (isl.length < 1) break
      const biggest = isl.reduce((a, b) => (ringArea(b.outer) > ringArea(a.outer) ? b : a))
      live = pourNecks(
        { kind: "pour", outer: simplifyRing(biggest.outer) as Pt[], holes: biggest.holes.map((h) => simplifyRing(h)) as Pt[][] },
        floorMm,
      ).filter((n) => n.rings.includes(0))
    }
    const areaAfter = Math.abs(cs.area())
    const islands = crossSectionToIslands(cs)
    if (!islands.length) {
      stats.notes.push(`${e.pcb_copper_pour_id}: neck trim emptied the pour — left untouched`)
      continue
    }
    // SPLIT GUARD. A trim box opens ALL copper inside it, including interior
    // antipad-to-antipad saddles that happen to sit near the reported neck — on
    // the tape-adapter's main top plane that severed the fill. Plane integrity is
    // the whole point of ADR-021, so CAM must never sever real copper.
    //
    // But a split is exactly the RIGHT outcome for a whisker or an acute tip:
    // cutting its sub-floor neck detaches it, and the detached piece is itself
    // sub-floor. So discriminate by what the split produces — keep the largest
    // island, and allow the cut only when every OTHER piece is sub-floor (i.e.
    // was never manufacturable copper). If any severed piece is real copper, the
    // trim would be destroying something, so revert the pour untouched and leave
    // the neck standing as a visible gate finding for a human to route out of.
    islands.sort((a, b) => ringArea(b.outer) - ringArea(a.outer))
    const severed = islands.slice(1)
    const realSevered = severed.filter((isl) => !isSubFloorIsland(CrossSection, isl.outer, floorMm))
    if (realSevered.length) {
      stats.notes.push(
        `${e.pcb_copper_pour_id} (${e.layer}): trimming ${necks.length} neck(s) would sever ` +
          `${realSevered.length} piece(s) of real copper — REVERTED, necks left reported`,
      )
      stats.necksSkippedWouldSplit += necks.length
      continue
    }
    if (severed.length) {
      stats.notes.push(
        `${e.pcb_copper_pour_id} (${e.layer}): cut free ${severed.length} sub-floor whisker/tip(s), dropped`,
      )
      stats.islandsDropped += severed.length
    }
    const [first] = islands
    e.brep_shape.outer_ring = { vertices: simplifyRing(first!.outer) }
    e.brep_shape.inner_rings = first!.holes.map((h) => ({ vertices: simplifyRing(h) }))
    stats.necksTrimmed += necks.length
    stats.trimmed.push({
      id: e.pcb_copper_pour_id,
      layer: e.layer,
      necks: necks.length,
      areaLostMm2: areaBefore - areaAfter,
      splitInto: islands.length,
    })
  }

  const kept = drop.size ? circuitJson.filter((x) => !drop.has(x)) : circuitJson
  return { circuitJson: extra.length ? [...kept, ...extra] : kept, stats }
}
