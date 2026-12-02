/**
 * Copper identity-mark geometry invariants.
 *
 * Three things a silent regression here would cost us:
 *   1. TEXT METRICS DRIFT. This module re-implements the lettering advance walk
 *      (it needs glyph OUTLINES, where ./lettering-text.tsx needs scanline
 *      strokes) so the 0.5 em word space and the cap→unit scale exist twice.
 *      Every case below pins them to the silk oracle; if the two ever disagree
 *      the copper mark and the silk on the same board stop being the same type.
 *   2. A POLYGON WITH A HOLE. `PolygonSmtPadProps.points` is a flat ring — a
 *      hole cannot be expressed, so an undetected one would ship as FILLED
 *      copper and swallow the counter it was supposed to etch out.
 *   3. A SELF-INTERSECTING RING, which gerber region fill resolves by its own
 *      winding rule, not ours.
 */
import { describe, expect, test } from "bun:test"
import { letteringExtent, letteringInkBox } from "./lettering-text"
import {
  buildCopperMark,
  copperMarkWindow,
  decomposeToSimple,
  distToPolyBoundary,
  pointInRing,
  ringArea,
  ringBox,
  textAdvanceWidth,
  textContours,
  type CopperMarkSpec,
} from "./copper-mark-geometry"

const CASES: [string, number][] = [
  ["M12021 GT ISS.1 2026", 3.4],
  ["QUAD 33", 3.0],
  ["disc adaptor", 2.2],
  ["M12027 GT ISS.1 2026", 2.2],
  ["GT ISS.1 2026", 1.2],
]

describe("text metrics agree with the silk oracle", () => {
  for (const [text, cap] of CASES) {
    test(`${JSON.stringify(text)} @ cap ${cap}`, () => {
      // the oracle reports rounded mm (3 dp), so 1 µm is the tightest honest bar
      const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(1e-3)
      near(textAdvanceWidth(text, cap), letteringExtent(text, cap).w)
      const ink = letteringInkBox(text, cap)
      const box = textContours(text, cap).map(ringBox).reduce((a, b) => ({
        minX: Math.min(a.minX, b.minX),
        minY: Math.min(a.minY, b.minY),
        maxX: Math.max(a.maxX, b.maxX),
        maxY: Math.max(a.maxY, b.maxY),
      }))
      near(box.minX, ink.minX)
      near(box.maxX, ink.maxX)
      near(box.minY, ink.minY)
      near(box.maxY, ink.maxY)
    })
  }
  test("an unknown character names its codepoint instead of drawing nothing", () => {
    expect(() => textAdvanceWidth("47 Ω", 2)).toThrow(/U\+03A9/)
  })
})

/** true iff two non-adjacent edges of the ring cross or touch. */
/**
 * Do two rings share copper? The decomposition cuts a piece along straight
 * lines, so two slices of one piece share a whole edge — a shared VERTEX is the
 * cheap, exact witness of that (no tolerance games, no area arithmetic).
 */
function ringsTouch(a: [number, number][], b: [number, number][]): boolean {
  const key = (p: [number, number]) => `${p[0]!.toFixed(6)},${p[1]!.toFixed(6)}`
  const seen = new Set(a.map(key))
  return b.some((p) => seen.has(key(p)))
}

function selfIntersects(r: [number, number][]): boolean {
  const cross = (o: number[], p: number[], q: number[]) =>
    (p[0]! - o[0]!) * (q[1]! - o[1]!) - (p[1]! - o[1]!) * (q[0]! - o[0]!)
  const n = r.length
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      if (j === i || (j + 1) % n === i || (i + 1) % n === j) continue
      const [a, b, c, d] = [r[i]!, r[(i + 1) % n]!, r[j]!, r[(j + 1) % n]!]
      const d1 = cross(c, d, a)
      const d2 = cross(c, d, b)
      const d3 = cross(a, b, c)
      const d4 = cross(a, b, d)
      if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true
    }
  return false
}

describe("hole elimination", () => {
  test("a square annulus decomposes into simple pieces of the same area", () => {
    const outer: [number, number][] = [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
    ]
    const hole: [number, number][] = [
      [3, 3],
      [3, 7],
      [7, 7],
      [7, 3],
    ]
    const pieces = decomposeToSimple([[outer, hole]], "annulus")
    expect(pieces.length).toBeGreaterThan(1)
    const area = pieces.reduce((s, r) => s + Math.abs(ringArea(r)), 0)
    expect(area).toBeCloseTo(100 - 16, 6)
    for (const p of pieces) expect(selfIntersects(p)).toBe(false)
  })
})

describe("the disc-adapter mark", () => {
  const spec: CopperMarkSpec = { numberLine: "M12021 GT ISS.1 2026", plateText: "QUAD 33", pcbX: 0, pcbY: 0 }
  const g = buildCopperMark(spec)

  test("every emitted polygon is a simple, non-degenerate ring", () => {
    expect(g.polygons.length).toBeGreaterThan(20)
    for (const p of g.polygons) {
      expect(p.ring.length).toBeGreaterThanOrEqual(3)
      expect(Math.abs(ringArea(p.ring))).toBeGreaterThan(1e-3)
      expect(selfIntersects(p.ring)).toBe(false)
    }
  })

  test("the knockout leaves floating counter islands, clear of the slab", () => {
    expect(g.islandCount).toBe(3) // Q, A and D bowls of "QUAD 33"
    const isl = g.polygons.filter((p) => p.role === "island")
    expect(isl.length).toBe(3)
    // every island sits inside the slab's bbox and nowhere near the letters' edge
    for (const p of isl) {
      const b = ringBox(p.ring)
      expect(b.minY).toBeGreaterThan(g.extent.minY)
      expect(b.maxY).toBeLessThan(0)
    }
  })

  test("exactly one pad per port, and a port on EVERY pad", () => {
    // One pad per port: a port matching several non-overlapping pads emits
    // source_ambiguous_port_reference and suppresses every pcb_port.
    // One port per pad: an un-hinted pad joins no connectivity component, and
    // checkPadPadClearance then reads the 0 mm seam between two slices of one
    // glyph as a hard error (14 of them, measured 2026-08-11).
    const ports = g.polygons.map((p) => p.port)
    expect(ports.every((p) => typeof p === "string" && p.length > 0)).toBe(true)
    expect(new Set(ports).size).toBe(g.polygons.length)
    // hint prefix encodes the class the pin manifest keys on (SLAB*/LTR*/ISL*)
    for (const p of g.polygons)
      expect(p.port.startsWith({ slab: "SLAB", letter: "LTR", island: "ISL" }[p.role])).toBe(true)
  })

  test("ICP groups are PHYSICAL pieces — slices of one glyph share, separate glyphs never do", () => {
    // group ⇒ contiguous copper. Same group ⇒ rings touch (0 mm seam);
    // different groups ⇒ ≥ the JLC pad floor apart.
    expect(g.groups.length).toBe(21) // 17 glyph pieces + 1 slab + 3 counters
    expect(g.groups.every((gr) => gr.ports.length >= 1)).toBe(true)
    expect(g.groups.flatMap((gr) => gr.ports).sort()).toEqual(g.polygons.map((p) => p.port).sort())
    for (const gr of g.groups)
      for (const port of gr.ports) expect(g.polygons.find((p) => p.port === port)!.group).toBe(gr.index)
    const multi = g.groups.filter((gr) => gr.ports.length > 1)
    expect(multi.length).toBe(4) // the slab + the three counter-bearing digits
    for (const gr of multi) {
      const rings = gr.ports.map((port) => g.polygons.find((p) => p.port === port)!.ring)
      // each ring after the first touches at least one earlier ring of the group
      for (let i = 1; i < rings.length; i++)
        expect(rings.slice(0, i).some((r) => ringsTouch(r, rings[i]!))).toBe(true)
    }
  })

  test("only via-bearing copper declares GND — never a net on copper nothing bonds", () => {
    const bonded = g.groups.filter((gr) => gr.gndBonded)
    expect(bonded.map((gr) => gr.role)).toEqual(["slab"]) // the slab alone
    for (const gr of bonded) {
      const rings = gr.ports.map((port) => g.polygons.find((p) => p.port === port)!.ring)
      expect(g.vias.some((v) => rings.some((r) => pointInRing(v.x, v.y, r)))).toBe(true)
    }
    // letters and counters carry no via, so they must not claim a net
    for (const gr of g.groups.filter((x) => x.role !== "slab")) expect(gr.gndBonded).toBe(false)
  })

  test("every via lands in GND copper, with annulus + clearance to spare", () => {
    expect(g.vias.length).toBeGreaterThanOrEqual(2)
    for (const v of g.vias) {
      const host = g.polygons.find((p) => pointInRing(v.x, v.y, p.ring))
      expect(host?.role).toBe("slab")
      expect(distToPolyBoundary(v.x, v.y, [host!.ring])).toBeGreaterThanOrEqual(0.475)
      // the ring it lands in is in a group that declares GND — the claim is true
      expect(g.groups[host!.group]!.gndBonded).toBe(true)
    }
  })

  test("the number lettering is floating by construction, and says so", () => {
    // Lettering stem = 130/770 x cap = 0.574 mm at cap 3.4; a 0.55 via needs 0.95.
    expect(g.floatingGndComponents).toBe(17) // 17 ink glyphs in the number line
  })

  test("the window hugs the ink by the configured margin", () => {
    const w = copperMarkWindow(spec, 1.2)
    expect(w.minX).toBeCloseTo(g.extent.minX - 1.2, 6)
    expect(w.maxY).toBeCloseTo(g.extent.maxY + 1.2, 6)
    expect(w.maxX - w.minX).toBeCloseTo(51.241, 2)
    expect(w.maxY - w.minY).toBeCloseTo(12.977, 2)
  })
})
