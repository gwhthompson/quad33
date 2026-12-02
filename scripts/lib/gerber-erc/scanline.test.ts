/**
 * scanline.test.ts — checked-in proof of the copper-island rebuild.
 *
 * These cases were proven ad-hoc during the C3 build (2026-07-27) and existed
 * only as a transcript. The engine answers one question — "is this copper one
 * piece?" — and every structural finding the gate makes rests on it, so the
 * cases that matter are the ones where the answer must be NO: an antipad that
 * isolates a barrel, an LPC block that severs a bridge, a polygon hole.
 *
 * The F0 pair (antipad present vs deleted) is the reduced form of the defect
 * that shipped through JLCDFM twice.
 */
import { describe, expect, test } from "bun:test"
import { primBounds, type Prim, type Shape } from "./rs274x"
import { sweepLayer, UnionFind, DEFAULT_PITCH } from "./scanline"

/** Build a Prim the way the parser would, so bounds stay consistent. */
const mk = (s: Shape, dark = true, block = 0): Prim => {
  const [x0, y0, x1, y1] = primBounds(s)
  return { s, dark, block, x0, y0, x1, y1 }
}
const disc = (x: number, y: number, r: number): Shape => ({ k: "disc", x, y, r })
const rect = (x: number, y: number, w: number, h: number): Shape => ({ k: "rect", x, y, w, h })
const cap = (ax: number, ay: number, bx: number, by: number, r: number): Shape =>
  ({ k: "cap", ax, ay, bx, by, r })
const poly = (pts: number[]): Shape => ({ k: "poly", pts })

const sweep = (
  prims: Prim[],
  blockDark: boolean[],
  points: Array<{ x: number; y: number }>,
  areas: Array<{ ax: number; ay: number; bx: number; by: number; r: number }> = [],
) => sweepLayer(prims, blockDark, points, areas, new UnionFind(), DEFAULT_PITCH)

describe("island connectivity", () => {
  test("two separated discs are two islands", () => {
    const r = sweep([mk(disc(0, 0, 1)), mk(disc(5, 0, 1))], [true], [{ x: 0, y: 0 }, { x: 5, y: 0 }])
    expect(r.pointLabels[0]).toBeGreaterThanOrEqual(0)
    expect(r.pointLabels[1]).toBeGreaterThanOrEqual(0)
    expect(r.pointLabels[0]).not.toBe(r.pointLabels[1])
  })

  test("overlapping discs are one island", () => {
    const r = sweep([mk(disc(0, 0, 1)), mk(disc(1.5, 0, 1))], [true], [{ x: 0, y: 0 }, { x: 1.5, y: 0 }])
    expect(r.pointLabels[0]).toBe(r.pointLabels[1]!)
    expect(r.pointLabels[0]).toBeGreaterThanOrEqual(0)
  })

  test("a capsule bridges two discs into one island", () => {
    const r = sweep(
      [mk(disc(0, 0, 1)), mk(disc(5, 0, 1)), mk(cap(0, 0, 5, 0, 0.075))],
      [true], [{ x: 0, y: 0 }, { x: 5, y: 0 }],
    )
    expect(r.pointLabels[0]).toBe(r.pointLabels[1]!)
  })

  test("a point off copper resolves to -1, never to a neighbour", () => {
    const r = sweep([mk(disc(0, 0, 1))], [true], [{ x: 9, y: 0 }])
    expect(r.pointLabels[0]).toBe(-1)
  })

  test("touching-but-not-overlapping copper still counts as one piece (fail-closed)", () => {
    // Exactly abutting discs: the fab plates them as continuous copper, and a
    // short must never be missed because two features merely kiss.
    const r = sweep([mk(disc(0, 0, 1)), mk(disc(2, 0, 1))], [true], [{ x: -0.5, y: 0 }, { x: 2.5, y: 0 }])
    expect(r.pointLabels[0]).toBe(r.pointLabels[1]!)
  })
})

describe("LPD/LPC polarity in file order", () => {
  const base = [mk(disc(0, 0, 1), true, 0), mk(disc(5, 0, 1), true, 0), mk(cap(0, 0, 5, 0, 0.075), true, 0)]

  test("an LPC block severs a bridge", () => {
    const r = sweep(
      [...base, mk(rect(2.5, 0, 0.5, 5), false, 1)],
      [true, false], [{ x: 0, y: 0 }, { x: 5, y: 0 }],
    )
    expect(r.pointLabels[0]).toBeGreaterThanOrEqual(0)
    expect(r.pointLabels[1]).toBeGreaterThanOrEqual(0)
    expect(r.pointLabels[0]).not.toBe(r.pointLabels[1])
  })

  test("an LPD block AFTER an LPC re-adds the copper", () => {
    const r = sweep(
      [...base, mk(rect(2.5, 0, 0.5, 5), false, 1), mk(cap(1, 0, 4, 0, 0.1), true, 2)],
      [true, false, true], [{ x: 0, y: 0 }, { x: 5, y: 0 }],
    )
    expect(r.pointLabels[0]).toBe(r.pointLabels[1]!)
  })

  test("order matters: the same two blocks swapped do NOT sever", () => {
    // Clear first, then fill — the fill wins. This is the panel hazard: an LPC
    // block from one instance must not clear copper a later LPD re-adds.
    const r = sweep(
      [mk(rect(2.5, 0, 0.5, 5), false, 0), ...base.map((p) => ({ ...p, block: 1, dark: true }))],
      [false, true], [{ x: 0, y: 0 }, { x: 5, y: 0 }],
    )
    expect(r.pointLabels[0]).toBe(r.pointLabels[1]!)
  })
})

describe("F0: inner-plane antipad vs plated barrel", () => {
  const plane = mk(poly([-10, -10, 10, -10, 10, 10, -10, 10]), true, 0)
  const barrel = { ax: 0, ay: 0, bx: 0, by: 0, r: 0.1 }

  test("antipad present → the barrel touches NO plane copper", () => {
    const r = sweep([plane, mk(disc(0, 0, 0.5), false, 1)], [true, false], [{ x: -9, y: -9 }], [barrel])
    expect(r.areaLabels[0]).toEqual([])
  })

  test("antipad DELETED → the barrel lands in the plane island (the shipped defect)", () => {
    const r = sweep([plane], [true], [{ x: -9, y: -9 }], [barrel])
    expect(r.areaLabels[0]).toHaveLength(1)
    expect(r.areaLabels[0]![0]).toBe(r.pointLabels[0]!)
  })

  test("a slot barrel is swept along its whole length", () => {
    // G85 routed slot: copper anywhere along the stadium must be found, not
    // just at the start point.
    const r = sweep(
      [mk(disc(3, 0, 0.4), true, 0)], [true], [{ x: 3, y: 0 }],
      [{ ax: -3, ay: 0, bx: 3, by: 0, r: 0.1 }],
    )
    expect(r.areaLabels[0]).toHaveLength(1)
    expect(r.areaLabels[0]![0]).toBe(r.pointLabels[0]!)
  })
})

describe("polygon fill (even-odd)", () => {
  // A U-shape: two arms joined by a base, with an open interior.
  const U = mk(poly([0, 0, 10, 0, 10, 1, 6, 1, 6, 10, 4, 10, 4, 1, 0, 1]), true, 0)

  test("the two arms are connected through the base", () => {
    const r = sweep([U], [true], [{ x: 5, y: 5 }, { x: 9.5, y: 0.5 }])
    expect(r.pointLabels[0]).toBe(r.pointLabels[1]!)
    expect(r.pointLabels[0]).toBeGreaterThanOrEqual(0)
  })

  test("the interior notch is empty, not filled", () => {
    const r = sweep([U], [true], [{ x: 0.5, y: 5 }])
    expect(r.pointLabels[0]).toBe(-1)
  })
})

describe("sampling behaviour", () => {
  test("a query at an exact pad centre resolves regardless of grid alignment", () => {
    // The ladder inserts every query's exact y, so a pad centre between grid
    // lines is still answered at its true y.
    const y = 0.0037291
    const r = sweep([mk(rect(0, y, 1, 0.3))], [true], [{ x: 0, y }])
    expect(r.pointLabels[0]).toBeGreaterThanOrEqual(0)
  })

  test("a gap far wider than the pitch is never bridged", () => {
    // 0.09 mm is the JLC hard floor; at the 0.005 mm default pitch that is 18
    // samples across the gap.
    const r = sweep(
      [mk(rect(0, 0, 2, 1)), mk(rect(0, 1.09, 2, 1))], [true],
      [{ x: 0, y: 0 }, { x: 0, y: 1.09 }],
    )
    expect(r.pointLabels[0]).not.toBe(r.pointLabels[1])
  })

  test("empty input yields no islands and no crash", () => {
    const r = sweep([], [true], [{ x: 0, y: 0 }])
    expect(r.pointLabels[0]).toBe(-1)
    expect(r.scanlines).toBe(0)
  })
})

describe("UnionFind", () => {
  test("union is transitive and find is stable", () => {
    const uf = new UnionFind()
    const a = uf.make(), b = uf.make(), c = uf.make(), d = uf.make()
    uf.union(a, b)
    uf.union(b, c)
    expect(uf.find(a)).toBe(uf.find(c))
    expect(uf.find(a)).not.toBe(uf.find(d))
    expect(uf.size).toBe(4)
  })
})
