/**
 * Lettering glyph-data and text-oracle invariants.
 *
 * Guards the three things a silent regression here would cost us: a glyph set
 * that no longer covers the charset boards actually use, contours that stopped
 * being closed rings (the even-odd fill would then leak ink across the page),
 * and an extent oracle that drifts from the strokes it claims to measure — that
 * last one is how a title line ends up printed off the board or inside a badge
 * (see .claude/rules/tscircuit-design.md § "Silkscreen: emitted width").
 *
 * The emitted geometry is the exact closed contour set, and the shipped ink is
 * the filled region CAM writes into the gerber, so the fill and the preview are
 * pinned to each other here too.
 */
import { describe, expect, test } from "bun:test"
import { LETTERING } from "./lettering-glyphs.gen"
import { evenOdd, pointInRing, ringArea } from "./copper-mark-geometry"
import {
  LETTERING_STROKE_MM,
  encodeLetteringManifest,
  letteringExtent,
  letteringStrokes,
} from "./lettering-text"
import {
  letteringFillPieces,
  letteringLayout,
  letteringOutlineRings,
} from "./lettering-geometry"
import { SILK } from "./sizes"

const ASCII = Array.from({ length: 0x7f - 0x20 }, (_, i) => String.fromCharCode(0x20 + i))

describe("lettering glyph data", () => {
  test("covers printable ASCII 0x20-0x7E", () => {
    expect(ASCII.filter((c) => !LETTERING.glyphs[c])).toEqual([])
    expect(LETTERING.unitsPerEm).toBe(1114)
    expect(LETTERING.capHeight).toBe(770)
    expect(LETTERING.sourceSha256).toHaveLength(64)
  })

  test("every contour is a closed, non-degenerate ring", () => {
    const bad: string[] = []
    for (const [ch, g] of Object.entries(LETTERING.glyphs)) {
      for (const c of g.contours) {
        const a = c[0]!
        const z = c[c.length - 1]!
        let area2 = 0
        for (let i = 0; i + 1 < c.length; i++)
          area2 += c[i]![0] * c[i + 1]![1] - c[i + 1]![0] * c[i]![1]
        if (c.length < 4 || a[0] !== z[0] || a[1] !== z[1] || Math.abs(area2) < 2)
          bad.push(`${JSON.stringify(ch)} (${c.length} pts, area ${(area2 / 2).toFixed(1)})`)
      }
    }
    expect(bad).toEqual([])
  })

  test("ink stays in the advance box, except j's tail, 43 units left", () => {
    const over: string[] = []
    for (const [ch, g] of Object.entries(LETTERING.glyphs)) {
      const xs = g.contours.flatMap((c) => c.map(([x]) => x))
      if (xs.length === 0) continue
      const left = Math.max(0, -Math.min(...xs))
      const right = Math.max(0, Math.max(...xs) - g.advance)
      if (left > 0 || right > 0) over.push(`${JSON.stringify(ch)} left ${left} right ${right}`)
    }
    expect(over).toEqual(['"j" left 43 right 0'])
  })
})

const sumAdvancesMm = (t: string, cap: number) =>
  ([...t].reduce(
    (s, ch) => s + (ch === " " ? 0.5 * LETTERING.unitsPerEm : LETTERING.glyphs[ch]!.advance),
    0,
  ) *
    cap) /
  LETTERING.capHeight

const CASES: [string, number][] = [
  ["M12021 GT ISS.1 2026", 3.4],
  ["disc adaptor", SILK.name],
  ["QUAD 33", 3.0],
  ["1", SILK.pinNumber],
]

describe("lettering text oracle", () => {
  test("extent.w is the advance sum; the emitted contours fill it exactly", () => {
    for (const [t, cap] of CASES) {
      const e = letteringExtent(t, cap)
      expect(e.w).toBeCloseTo(sumAdvancesMm(t, cap), 3)
      const pts = letteringStrokes(t, cap).flatMap((p) => p.points)
      const inkW = Math.max(...pts.map((p) => p.x)) - Math.min(...pts.map((p) => p.x))
      const inkH = Math.max(...pts.map((p) => p.y)) - Math.min(...pts.map((p) => p.y))
      expect(inkW).toBeLessThanOrEqual(e.w) // painted <= advance box
      // The emitted paths ARE the outline, so ink height is the reported height —
      // to 2 dp, because extent rounds the span while the paths round each
      // endpoint, which can disagree by the 1 µm quantum.
      expect(inkH).toBeCloseTo(e.h, 2)
    }
  })

  test("every emitted path is a CLOSED contour at the 0.20 stroke", () => {
    for (const p of letteringStrokes("QUAD 33 disc adaptor", 1.2)) {
      expect(p.points.length).toBeGreaterThanOrEqual(4)
      expect(p.strokeWidth).toBe(LETTERING_STROKE_MM)
      const a = p.points[0]!
      const z = p.points[p.points.length - 1]!
      expect([z.x, z.y]).toEqual([a.x, a.y])
    }
  })

  test("space is 0.5 em, not the font's own 0.235 em", () => {
    const one = letteringExtent("QUAD33", 3.0).w
    const two = letteringExtent("QUAD 33", 3.0).w
    // 2 dp: extents are reported rounded to 1 µm, so a difference carries 2 µm
    expect(two - one).toBeCloseTo((0.5 * LETTERING.unitsPerEm * 3.0) / LETTERING.capHeight, 2)
  })

  test("unknown characters fail loudly", () => {
    expect(() => letteringExtent("47 Ω", 1.6)).toThrow(/no glyph/)
  })
})

describe("lettering fill == the letterform region", () => {
  test("filled area equals the even-odd region, counters included", () => {
    for (const [text, cap] of CASES) {
      const l = letteringLayout(text, cap)
      let want = 0
      for (const poly of evenOdd(l.contours))
        for (let i = 0; i < poly.length; i++) want += (i === 0 ? 1 : -1) * Math.abs(ringArea(poly[i]!))
      let got = 0
      for (const p of letteringFillPieces({ text, cap, x: 0, y: 0 }))
        got += Math.abs(ringArea(p.outer)) - p.holes.reduce((s, h) => s + Math.abs(ringArea(h)), 0)
      // the placed rings are quantized to 1 µm, so allow 0.01 mm² of rounding
      expect(got).toBeCloseTo(want, 2)
      expect(got).toBeGreaterThan(0)
    }
  })

  test("counter-bearing glyphs really do carry holes (the polarity path is exercised)", () => {
    const holes = letteringFillPieces({ text: "disc adaptor", cap: 2.2, x: 0, y: 0 }).reduce(
      (n, p) => n + p.holes.length,
      0,
    )
    expect(holes).toBeGreaterThanOrEqual(5) // d a a p o and the 'o' of adaptor
  })

  test("pieces come back largest-first, and NO glyph in the charset nests", () => {
    const areas = letteringFillPieces({ text: "QUAD 33 disc adaptor!%;", cap: 3.0, x: 0, y: 0 }).map(
      (p) => Math.abs(ringArea(p.outer)),
    )
    expect(areas.length).toBeGreaterThan(1)
    for (let i = 1; i < areas.length; i++) expect(areas[i]!).toBeLessThanOrEqual(areas[i - 1]!)
    // Census: the largest-first order exists to keep an ink island that sits
    // INSIDE a counter from being erased by that counter's %LPC*% clear. No
    // lettering glyph does that today — this pins the fact, so if a future
    // font revision introduces one the ordering is already load-bearing rather
    // than newly required.
    const nesting: string[] = []
    for (let c = 0x20; c < 0x7f; c++) {
      const ch = String.fromCharCode(c)
      const pieces = letteringFillPieces({ text: ch, cap: 3.0, x: 0, y: 0 })
      for (const a of pieces)
        for (const b of pieces)
          if (a !== b)
            for (const h of b.holes)
              if (pointInRing(a.outer[0]![0], a.outer[0]![1], h)) nesting.push(ch)
    }
    expect(nesting).toEqual([])
  })

  test("fill and preview outline occupy the same ink box", () => {
    const spec = { text: "disc adaptor", cap: 2.2, x: 3, y: -4, rotation: 90 as const }
    const box = (rings: [number, number][][]) => {
      const xs = rings.flatMap((r) => r.map((p) => p[0]))
      const ys = rings.flatMap((r) => r.map((p) => p[1]))
      return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
    }
    const o = box(letteringOutlineRings(spec))
    const f = box(letteringFillPieces(spec).flatMap((p) => [p.outer, ...p.holes]))
    for (let i = 0; i < 4; i++) expect(f[i]!).toBeCloseTo(o[i]!, 3)
  })
})

describe("lettering manifest", () => {
  test("round-trips the payload and carries no position", () => {
    const s = encodeLetteringManifest({
      text: "disc adaptor",
      cap: 2.2,
      layer: "top",
      anchor: "center",
      rotation: 90,
    })
    expect(s.startsWith("LETTERING-FILL ")).toBe(true)
    const m = JSON.parse(s.slice("LETTERING-FILL ".length))
    expect(m).toEqual({ text: "disc adaptor", cap: 2.2, layer: "top", anchor: "center", rotation: 90 })
    expect(Object.keys(m)).not.toContain("x")
  })

  test("a backslash in board text fails loudly (core rewrites the \\n sequence)", () => {
    expect(() =>
      encodeLetteringManifest({ text: "a\\nb", cap: 1.2, layer: "top", anchor: "center", rotation: 0 }),
    ).toThrow(/backslash/)
  })
})
