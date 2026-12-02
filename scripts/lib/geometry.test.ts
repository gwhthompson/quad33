/**
 * geometry.test.ts — unit cover for the most-depended-on module in the repo.
 *
 * `geometry.ts` sits under `copper-model.ts`, which sits under check:copper,
 * normalize-pours, pour-neck, pour-sole-bond and gerber-antipads. Until now it
 * had ZERO tests: every structural copper finding the project makes rests on
 * these ~15 functions and nothing checked them directly.
 *
 * These tests are written to PIN CURRENT BEHAVIOUR ahead of the C7 K1 merge
 * (consolidating the duplicated point-in-polygon). A refactor that changes any
 * assertion below is a behaviour change, not a cleanup — which is exactly what
 * a "pure tidy-up" of shared geometry must be forced to prove it isn't.
 *
 * Deliberately NOT tested: `pointInPolygon` exactly on a boundary. The
 * docstring says the boundary result is unspecified, so asserting it would
 * invent a contract the callers do not rely on.
 */
import { describe, expect, test } from "bun:test"
import {
  centroidOf, minDist, pointInPolygon, pourBodyContact, pourBounds,
  pourContains, pourEdgeDist, poursOverlap, ptSeg, rectPoly, pillCapsule,
  segSeg, shapeBounds,
  type Capsule, type Circle, type Poly, type Pour, type Pt,
} from "./geometry"

const p = (x: number, y: number): Pt => ({ x, y })
const circle = (x: number, y: number, r: number): Circle => ({ kind: "circle", c: p(x, y), r })
const capsule = (ax: number, ay: number, bx: number, by: number, r: number): Capsule =>
  ({ kind: "capsule", a: p(ax, ay), b: p(bx, by), r })
const box = (x0: number, y0: number, x1: number, y1: number): Pt[] =>
  [p(x0, y0), p(x1, y0), p(x1, y1), p(x0, y1)]
const poly = (pts: Pt[]): Poly => ({ kind: "poly", pts })
const pour = (outer: Pt[], holes: Pt[][] = []): Pour => ({ kind: "pour", outer, holes })

describe("ptSeg", () => {
  test("perpendicular distance when the foot falls inside the segment", () => {
    expect(ptSeg(p(1, 3), p(0, 0), p(10, 0))).toBeCloseTo(3, 12)
  })
  test("clamps to the endpoints when the foot falls outside", () => {
    expect(ptSeg(p(-4, 0), p(0, 0), p(10, 0))).toBeCloseTo(4, 12)
    expect(ptSeg(p(14, 0), p(0, 0), p(10, 0))).toBeCloseTo(4, 12)
  })
  test("degenerate (zero-length) segment behaves as a point", () => {
    expect(ptSeg(p(3, 4), p(0, 0), p(0, 0))).toBeCloseTo(5, 12)
  })
})

describe("segSeg", () => {
  test("crossing segments are distance 0", () => {
    expect(segSeg(p(-1, 0), p(1, 0), p(0, -1), p(0, 1))).toBe(0)
  })
  test("parallel segments return the perpendicular gap", () => {
    expect(segSeg(p(0, 0), p(10, 0), p(0, 2), p(10, 2))).toBeCloseTo(2, 12)
  })
  test("collinear, non-overlapping segments return the end gap", () => {
    expect(segSeg(p(0, 0), p(1, 0), p(3, 0), p(4, 0))).toBeCloseTo(2, 12)
  })
  test("touching at a single endpoint is 0", () => {
    expect(segSeg(p(0, 0), p(1, 0), p(1, 0), p(2, 0))).toBeCloseTo(0, 12)
  })
})

describe("pointInPolygon", () => {
  const sq = box(0, 0, 10, 10)
  test("inside / outside", () => {
    expect(pointInPolygon(p(5, 5), sq)).toBe(true)
    expect(pointInPolygon(p(-1, 5), sq)).toBe(false)
    expect(pointInPolygon(p(11, 5), sq)).toBe(false)
    expect(pointInPolygon(p(5, 11), sq)).toBe(false)
  })
  test("a concave (L-shaped) polygon excludes the notch", () => {
    const L = [p(0, 0), p(10, 0), p(10, 4), p(4, 4), p(4, 10), p(0, 10)]
    expect(pointInPolygon(p(2, 2), L)).toBe(true)   // in the foot
    expect(pointInPolygon(p(2, 8), L)).toBe(true)   // in the upright
    expect(pointInPolygon(p(8, 8), L)).toBe(false)  // in the notch
  })
  test("horizontal edges do not divide by zero (the 1e-12 guard)", () => {
    // A ray cast at exactly a horizontal edge's y is the classic blow-up.
    const sq2 = box(0, 0, 10, 10)
    expect(() => pointInPolygon(p(5, 0), sq2)).not.toThrow()
    expect(Number.isNaN(Number(pointInPolygon(p(5, 0), sq2)))).toBe(false)
  })
})

describe("pour containment and edges", () => {
  const ring = pour(box(0, 0, 10, 10), [box(4, 4, 6, 6)])
  test("inside outer and outside every hole", () => {
    expect(pourContains(ring, p(1, 1))).toBe(true)
  })
  test("inside a hole is NOT copper", () => {
    expect(pourContains(ring, p(5, 5))).toBe(false)
  })
  test("outside the outer ring is not copper", () => {
    expect(pourContains(ring, p(-1, -1))).toBe(false)
  })
  test("pourEdgeDist measures to outer OR hole, whichever is nearer", () => {
    expect(pourEdgeDist(ring, p(1, 5))).toBeCloseTo(1, 12)   // outer edge at x=0
    expect(pourEdgeDist(ring, p(3.5, 5))).toBeCloseTo(0.5, 12) // hole edge at x=4
  })
  test("pourBounds is the outer ring's bbox, ignoring holes", () => {
    expect(pourBounds(ring)).toEqual({ x0: 0, y0: 0, x1: 10, y1: 10 })
  })
})

describe("pourBodyContact — the F16 body-vs-centroid distinction", () => {
  // A pad whose CENTROID sits in an antipad hole but whose BODY straddles onto
  // plane copper is still shorted. Centroid-only testing missed this live
  // (the tape-adapter buck pads); this is the regression pin.
  const plane = pour(box(-20, -20, 20, 20), [box(-1, -1, 1, 1)])

  test("a pad entirely inside its antipad is cleared", () => {
    expect(pourBodyContact(plane, circle(0, 0, 0.4))).toBe(false)
  })
  test("a pad whose centroid is in the hole but whose body straddles → CONTACT", () => {
    expect(pourBodyContact(plane, circle(0, 0, 3))).toBe(true)
  })
  test("a pad well away from any hole sits on copper", () => {
    expect(pourBodyContact(plane, circle(10, 10, 0.5))).toBe(true)
  })
  test("a pad wholly outside the pour is rejected by the far-reject", () => {
    expect(pourBodyContact(plane, circle(100, 100, 0.5))).toBe(false)
  })
  test("tol keeps a margin-0 REGISTERED antipad from false-firing", () => {
    // Pad edge exactly on hole edge: with tol>0 that is a clean carve, not contact.
    const exact = pour(box(-20, -20, 20, 20), [box(-1, -1, 1, 1)])
    expect(pourBodyContact(exact, circle(0, 0, 1), 0.01)).toBe(false)
    // With tol disabled the same geometry reads as touching — documents that
    // the tolerance, not the geometry, is what suppresses the registered case.
    expect(pourBodyContact(exact, circle(0, 0, 1), 0)).toBe(true)
  })
})

describe("poursOverlap", () => {
  test("disjoint bboxes short-circuit to false", () => {
    expect(poursOverlap(pour(box(0, 0, 5, 5)), pour(box(10, 10, 15, 15)))).toBe(false)
  })
  test("genuinely overlapping pours are detected", () => {
    expect(poursOverlap(pour(box(0, 0, 10, 10)), pour(box(5, 5, 15, 15)))).toBe(true)
  })
  test("bboxes overlap but copper does not (hole-punched) → false", () => {
    // B lies entirely within A's hole.
    const A = pour(box(0, 0, 10, 10), [box(3, 3, 7, 7)])
    const B = pour(box(4, 4, 6, 6))
    expect(poursOverlap(A, B)).toBe(false)
  })
})

describe("minDist — every dispatch branch", () => {
  test("circle × circle", () => {
    expect(minDist(circle(0, 0, 1), circle(5, 0, 1))).toBeCloseTo(3, 12)
    expect(minDist(circle(0, 0, 1), circle(1.5, 0, 1))).toBeCloseTo(-0.5, 12)
  })
  test("circle × capsule, both orders", () => {
    const c = circle(0, 5, 1), k = capsule(-10, 0, 10, 0, 0.5)
    expect(minDist(c, k)).toBeCloseTo(3.5, 12)
    expect(minDist(k, c)).toBeCloseTo(3.5, 12)
  })
  test("circle × poly, both orders", () => {
    const c = circle(0, 0, 1), q = poly(box(3, -1, 5, 1))
    expect(minDist(c, q)).toBeCloseTo(2, 12)
    expect(minDist(q, c)).toBeCloseTo(2, 12)
  })
  test("capsule × capsule", () => {
    expect(minDist(capsule(0, 0, 10, 0, 0.25), capsule(0, 3, 10, 3, 0.25))).toBeCloseTo(2.5, 12)
  })
  test("capsule × poly, both orders", () => {
    const k = capsule(0, 0, 10, 0, 0.5), q = poly(box(0, 3, 10, 4))
    expect(minDist(k, q)).toBeCloseTo(2.5, 12)
    expect(minDist(q, k)).toBeCloseTo(2.5, 12)
  })
  test("poly × poly", () => {
    expect(minDist(poly(box(0, 0, 1, 1)), poly(box(3, 0, 4, 1)))).toBeCloseTo(2, 12)
    expect(minDist(poly(box(0, 0, 2, 2)), poly(box(1, 1, 3, 3)))).toBe(0)
  })
  test("pour × circle: contained returns negative, outside returns the edge gap", () => {
    const pr = pour(box(0, 0, 10, 10))
    expect(minDist(pr, circle(5, 5, 0.5))).toBeCloseTo(-0.5, 12)
    expect(minDist(pr, circle(13, 5, 0.5))).toBeCloseTo(2.5, 12)
  })
  test("pour × poly contained returns -1e-9, not 0 (the `-0 || -1e-9` fallback)", () => {
    // A poly has no radius, so `-r` is -0, which is FALSY — the || kicks in.
    // Pinning this because a well-meaning simplification to `-r` would return
    // -0 and silently change every downstream `< 0` overlap test's sign story.
    const pr = pour(box(0, 0, 10, 10))
    expect(minDist(pr, poly(box(4, 4, 6, 6)))).toBe(-1e-9)
  })
  test("pour × pour returns 0 (delegated to poursOverlap elsewhere)", () => {
    expect(minDist(pour(box(0, 0, 1, 1)), pour(box(5, 5, 6, 6)))).toBe(0)
  })
})

describe("builders", () => {
  test("rectPoly is centred and ccw-rotatable", () => {
    expect(rectPoly(0, 0, 2, 4).pts).toEqual([p(-1, -2), p(1, -2), p(1, 2), p(-1, 2)])
    const r90 = rectPoly(0, 0, 2, 4, 90).pts
    // +90° CCW maps (x,y) → (-y,x): the 2×4 becomes 4×2.
    expect(r90[0]!.x).toBeCloseTo(2, 9)
    expect(r90[0]!.y).toBeCloseTo(-1, 9)
    const b = shapeBounds({ kind: "poly", pts: r90 })
    expect(b.x1 - b.x0).toBeCloseTo(4, 9)
    expect(b.y1 - b.y0).toBeCloseTo(2, 9)
  })
  test("pillCapsule degenerates to a circle when w == h", () => {
    const s = pillCapsule(1, 2, 3, 3)
    expect(s.kind).toBe("circle")
    expect((s as Circle).r).toBeCloseTo(1.5, 12)
  })
  test("pillCapsule is horizontal when w > h and vertical when h > w", () => {
    const h = pillCapsule(0, 0, 5, 1) as Capsule
    expect(h.kind).toBe("capsule")
    expect(h.r).toBeCloseTo(0.5, 12)
    expect(h.a).toEqual(p(-2, 0))
    expect(h.b).toEqual(p(2, 0))
    const v = pillCapsule(0, 0, 1, 5) as Capsule
    expect(v.a.x).toBeCloseTo(0, 12)
    expect(v.a.y).toBeCloseTo(-2, 12)
  })
  test("shapeBounds covers circle, capsule and poly", () => {
    expect(shapeBounds(circle(1, 2, 0.5))).toEqual({ x0: 0.5, y0: 1.5, x1: 1.5, y1: 2.5 })
    expect(shapeBounds(capsule(0, 0, 3, 0, 0.25))).toEqual({ x0: -0.25, y0: -0.25, x1: 3.25, y1: 0.25 })
    expect(shapeBounds(poly(box(0, 0, 2, 1)))).toEqual({ x0: 0, y0: 0, x1: 2, y1: 1 })
  })
  test("centroidOf for each shape kind", () => {
    expect(centroidOf(circle(3, 4, 1))).toEqual(p(3, 4))
    expect(centroidOf(capsule(0, 0, 4, 2, 1))).toEqual(p(2, 1))
    expect(centroidOf(poly(box(0, 0, 4, 2)))).toEqual(p(2, 1))
  })
})
