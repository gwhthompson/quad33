/**
 * rs274x.test.ts — checked-in proof that the round-trip gerber reader is
 * FAIL-CLOSED.
 *
 * These cases were proven ad-hoc during the C3 build (2026-07-27) and existed
 * only as a transcript. That is exactly the state a gate must not be left in:
 * the reader's whole value is that it refuses what it cannot model, and an
 * unrecorded proof of that property decays the first time someone "helpfully"
 * adds a catch-all branch. Every case below asserts a THROW, not a value.
 *
 * The positive cases pin the geometry the fleet actually ships (verified
 * against dist/fab bytes): circle/rect flashes, circular strokes, G36 regions,
 * LPD/LPC polarity blocks, and the HORZPILL aperture macro.
 */
import { describe, expect, test } from "bun:test"
import { GerberParseError, parseGerber, primBounds } from "./rs274x"

const HEAD = ["%FSLAX46Y46*%", "%MOMM*%", "G01*", "%LPD*%"]
const g = (lines: string[]) => parseGerber(lines.join("\n"), "t.gbr")

describe("fail-closed rejection", () => {
  // Each entry: [name, lines]. All must throw GerberParseError — never parse,
  // never silently skip. A gate that skips what it cannot read certifies its
  // own blind spots.
  const cases: Array<[string, string[]]> = [
    ["arc G03", [...HEAD, "%ADD10C,0.2*%", "D10*", "X0Y0D02*", "G03*", "X1000000Y0I500000J0D01*", "M02*"]],
    ["inch units", ["%FSLAX46Y46*%", "%MOIN*%", "G01*", "M02*"]],
    ["circle aperture with hole", [...HEAD, "%ADD10C,0.5X0.2*%", "D10*", "X0Y0D03*", "M02*"]],
    ["rect aperture with hole", [...HEAD, "%ADD10R,1X1X0.3*%", "D10*", "X0Y0D03*", "M02*"]],
    ["stroke with rect aperture", [...HEAD, "%ADD10R,1X1*%", "D10*", "X0Y0D02*", "X1000000Y0D01*", "M02*"]],
    ["regular-polygon aperture", [...HEAD, "%ADD10P,1X6*%", "D10*", "X0Y0D03*", "M02*"]],
    ["step-and-repeat", [...HEAD, "%SRX2Y1I5.0J0*%", "M02*"]],
    ["undefined aperture select", [...HEAD, "D77*", "X0Y0D03*", "M02*"]],
    ["aperture redefinition", [...HEAD, "%ADD10C,0.2*%", "%ADD10C,0.3*%", "M02*"]],
    ["missing M02", [...HEAD, "%ADD10C,0.2*%", "D10*", "X0Y0D03*"]],
    ["content after M02", [...HEAD, "M02*", "X0Y0D03*"]],
    ["file ends inside a region", [...HEAD, "%ADD10C,0.001*%", "D10*", "G36*", "X0Y0D02*", "X1000000Y0D01*", "M02*"]],
    ["nested G36", [...HEAD, "%ADD10C,0.001*%", "D10*", "G36*", "G36*", "M02*"]],
    ["G37 without G36", [...HEAD, "G37*", "M02*"]],
    ["flash inside a region", [...HEAD, "%ADD10C,0.2*%", "D10*", "G36*", "X0Y0D02*", "X1000000Y0D03*", "G37*", "M02*"]],
    ["macro exposure 0", ["%AMBAD*", "1,0,1.0,0,0*%", ...HEAD, "%ADD10BAD*%", "D10*", "X0Y0D03*", "M02*"]],
    ["macro unknown primitive code", ["%AMBAD2*", "7,1,0,0,1,1,0*%", ...HEAD, "%ADD10BAD2*%", "D10*", "X0Y0D03*", "M02*"]],
    ["macro variable assignment", ["%AMV*", "$5=$1x2*", "1,1,$5,0,0*%", ...HEAD, "%ADD10V,1.0*%", "D10*", "X0Y0D03*", "M02*"]],
    ["undefined macro reference", [...HEAD, "%ADD10NOPE*%", "D10*", "X0Y0D03*", "M02*"]],
    ["coordinate before %FS", ["%MOMM*%", "%ADD10C,0.2*%", "D10*", "X0Y0D03*", "M02*"]],
    ["no %FS at all", ["%MOMM*%", "M02*"]],
    ["no %MOMM at all", ["%FSLAX46Y46*%", "M02*"]],
    ["asymmetric coordinate format", ["%FSLAX46Y35*%", "%MOMM*%", "M02*"]],
    ["gibberish line", [...HEAD, "HELLO WORLD", "M02*"]],
    ["draw with no aperture selected", [...HEAD, "X0Y0D02*", "X1000000Y0D01*", "M02*"]],
  ]

  for (const [name, lines] of cases) {
    test(`rejects ${name}`, () => {
      expect(() => g(lines)).toThrow(GerberParseError)
    })
  }

  test("the error carries file, line and the offending text", () => {
    try {
      g([...HEAD, "HELLO WORLD", "M02*"])
      throw new Error("should have thrown")
    } catch (e) {
      expect(e).toBeInstanceOf(GerberParseError)
      const err = e as GerberParseError
      expect(err.file).toBe("t.gbr")
      expect(err.line).toBe(5)
      expect(err.text).toBe("HELLO WORLD")
      expect(err.message).toContain("unrecognised construct")
    }
  })
})

describe("primitives the fleet actually ships", () => {
  test("circle flash → disc at the flashed point", () => {
    const r = g([...HEAD, "%ADD10C,0.550000*%", "D10*", "X1500000Y-2000000D03*", "M02*"])
    expect(r.prims).toHaveLength(1)
    expect(r.prims[0]!.s).toEqual({ k: "disc", x: 1.5, y: -2, r: 0.275 })
    expect(r.prims[0]!.dark).toBe(true)
  })

  test("rect flash → axis-aligned rect", () => {
    const r = g([...HEAD, "%ADD10R,3.000000X10.000000*%", "D10*", "X0Y0D03*", "M02*"])
    expect(r.prims[0]!.s).toEqual({ k: "rect", x: 0, y: 0, w: 3, h: 10 })
  })

  test("circular stroke → capsule of half the aperture diameter", () => {
    const r = g([...HEAD, "%ADD10C,0.600000*%", "D10*", "X0Y0D02*", "X0Y2200000D01*", "M02*"])
    expect(r.prims[0]!.s).toEqual({ k: "cap", ax: 0, ay: 0, bx: 0, by: 2.2, r: 0.3 })
  })

  test("D02 moves without drawing", () => {
    const r = g([...HEAD, "%ADD10C,0.2*%", "D10*", "X0Y0D02*", "X1000000Y0D02*", "M02*"])
    expect(r.prims).toHaveLength(0)
  })

  test("G36 region → polygon, closing vertex dropped", () => {
    const r = g([...HEAD, "%ADD10C,0.001*%", "D10*", "G36*",
      "X0Y0D02*", "X2000000Y0D01*", "X2000000Y1000000D01*", "X0Y1000000D01*", "X0Y0D01*", "G37*", "M02*"])
    expect(r.prims).toHaveLength(1)
    const s = r.prims[0]!.s as { k: "poly"; pts: number[] }
    expect(s.k).toBe("poly")
    expect(s.pts).toEqual([0, 0, 2, 0, 2, 1, 0, 1])
  })

  test("HORZPILL macro expands to a centre rect plus two end discs", () => {
    // VERBATIM body from dist/fab/amplifier/amplifier-F_Cu.gbr, including the
    // emitter's (circuit-json-to-gerber 0.0.126) unterminated comment on the "$4" line. Do not "tidy" this — the
    // missing '*' is load-bearing (see the absorption test below).
    const body = [
      "%AMHORZPILL*",
      "0 Horizontal pill (stadium) shape macro*",
      "0 Parameters:*",
      "0 $1 = Total width*",
      "0 $2 = Total height*",
      "0 $3 = Circle diameter (equal to height)*",
      "0 $4 = Circle center offset", // ← no '*': the shipped emitter omits it
      "0 21 = Center Line(Exposure, Width, Height, Center X, Center Y, Rotation)*",
      "0 1 = Circle(Exposure, Diameter, Center X, Center Y, Rotation)*",
      "21,1,$1-$3,$2,0.0,0.0,0.0*",
      "1,1,$3,0.0-$4,0.0*",
      "1,1,$3,$4,0.0*%",
    ]
    const r = g([...body, ...HEAD, "%ADD19HORZPILL,1.5X1.2X1.2X0.15*%", "D19*", "X0Y0D03*", "M02*"])
    expect(r.prims).toHaveLength(3)
    expect(r.prims[0]!.s).toEqual({ k: "rect", x: 0, y: 0, w: 1.5 - 1.2, h: 1.2 })
    expect(r.prims[1]!.s).toEqual({ k: "disc", x: -0.15, y: 0, r: 0.6 })
    expect(r.prims[2]!.s).toEqual({ k: "disc", x: 0.15, y: 0, r: 0.6 })
  })

  test("an unterminated macro comment ABSORBS the next statement (spec, and a live hazard)", () => {
    // Macro bodies are '*'-terminated STATEMENTS, not lines. So a comment with
    // no terminator swallows everything up to the next '*'. In the shipped
    // HORZPILL/VERTPILL that is harmless only because ANOTHER COMMENT follows
    // it. Had a primitive followed instead, that primitive would silently
    // vanish from the aperture — so the reader fail-closes on the resulting
    // empty expansion rather than flashing a partial pad.
    expect(() =>
      g(["%AMDOT*", "0 unterminated comment", "1,1,0.5,0,0*%", ...HEAD, "%ADD10DOT*%", "D10*", "X0Y0D03*", "M02*"]),
    ).toThrow(/expanded to no shapes/)

    // The same body with the comment properly terminated keeps the circle.
    const ok = g(["%AMDOT*", "0 terminated comment*", "1,1,0.5,0,0*%", ...HEAD, "%ADD10DOT*%", "D10*", "X0Y0D03*", "M02*"])
    expect(ok.prims[0]!.s).toEqual({ k: "disc", x: 0, y: 0, r: 0.25 })
  })

  test("parameterless macro reference resolves", () => {
    const r = g(["%AMDOT*", "1,1,0.5,0,0*%", ...HEAD, "%ADD10DOT*%", "D10*", "X1000000Y0D03*", "M02*"])
    expect(r.prims[0]!.s).toEqual({ k: "disc", x: 1, y: 0, r: 0.25 })
  })

  test("attributes and comments carry no geometry", () => {
    const r = g([
      "%TF.GenerationSoftware,tscircuit,circuit-json-to-gerber,0.0.78*%",
      ...HEAD, "G04 a comment*", "G75*", "%TD*%", "M02*",
    ])
    expect(r.prims).toHaveLength(0)
  })
})

describe("polarity blocks", () => {
  test("LPD/LPC alternation is recorded in file order", () => {
    const r = g([...HEAD, "%ADD10C,1*%", "D10*", "X0Y0D03*",
      "%LPC*%", "X1000000Y0D03*",
      "%LPD*%", "X2000000Y0D03*", "M02*"])
    expect(r.blockCount).toBe(3)
    expect(r.blockDark).toEqual([true, false, true])
    expect(r.prims.map((p) => [p.block, p.dark])).toEqual([[0, true], [1, false], [2, true]])
  })

  test("a repeated polarity command does not open a new block", () => {
    const r = g([...HEAD, "%LPD*%", "%ADD10C,1*%", "D10*", "X0Y0D03*", "M02*"])
    expect(r.blockCount).toBe(1)
  })
})

describe("coordinate decoding", () => {
  test("4.6 format, leading zeros omitted, negative and padded forms", () => {
    const r = g([...HEAD, "%ADD10C,0.1*%", "D10*",
      "X-38850000Y026440000D03*", "X0Y0D03*", "M02*"])
    const a = r.prims[0]!.s as { x: number; y: number }
    expect(a.x).toBeCloseTo(-38.85, 9)
    expect(a.y).toBeCloseTo(26.44, 9)
    const b = r.prims[1]!.s as { x: number; y: number }
    expect(b.x).toBe(0)
    expect(b.y).toBe(0)
  })

  test("a coordinate wider than the declared format is rejected", () => {
    expect(() => g([...HEAD, "%ADD10C,0.1*%", "D10*", "X12345678901Y0D03*", "M02*"])).toThrow(GerberParseError)
  })
})

describe("primBounds", () => {
  test("covers every primitive kind", () => {
    expect(primBounds({ k: "disc", x: 1, y: 2, r: 0.5 })).toEqual([0.5, 1.5, 1.5, 2.5])
    expect(primBounds({ k: "rect", x: 0, y: 0, w: 2, h: 4 })).toEqual([-1, -2, 1, 2])
    expect(primBounds({ k: "cap", ax: 0, ay: 0, bx: 3, by: 0, r: 0.25 })).toEqual([-0.25, -0.25, 3.25, 0.25])
    expect(primBounds({ k: "poly", pts: [0, 0, 2, 0, 2, 1] })).toEqual([0, 0, 2, 1])
  })
})
