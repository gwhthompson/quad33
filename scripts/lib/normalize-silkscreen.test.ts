import { describe, expect, test } from "bun:test"
import { convertCircuitJsonToGerberCommands, stringifyGerberCommandLayers } from "circuit-json-to-gerber"
import { JLC } from "./jlc-capabilities"
import {
  LETTERING_MANIFEST_PREFIX,
  SILK_TEXT_FLOOR_FS,
  boardSilkFontSize,
  boardSilkOutside,
  fillLetteringSilk,
  normalizeSilkscreen,
  silkTextExtent,
} from "./normalize-silkscreen"
import {
  LETTERING_MANIFEST_PREFIX as COMPONENT_MANIFEST_PREFIX,
  encodeLetteringManifest,
} from "../../boards/tscircuit/silk/lettering-text"
import {
  letteringFillPieces,
  letteringOutlineRings,
} from "../../boards/tscircuit/silk/lettering-geometry"
import { prefixIds } from "../build-panel"

// RC2 pin: silkTextExtent must equal the TRUE ink bounding box that
// circuit-json-to-gerber's renderVectorText actually draws, within 0.01mm, on
// both axes, across sizes / rotations / alignments / layers. We render each
// label through the installed converter, read the real glyph-stroke coordinates
// and the aperture it declared off the silk gerber commands, inflate by half that
// aperture, and compare edges to silkTextExtent. This is a pin against the
// renderer itself, not a copy of the extent math.

const ANCHOR = { x: 5, y: 3 }

/** Render one silkscreen text and return its true ink AABB (edges relative to the anchor). */
function realInkBox(spec: {
  text: string
  font_size: number
  ccw_rotation?: number
  layer?: "top" | "bottom"
  anchor_alignment?: string
}): { stroke: number; minx: number; maxx: number; miny: number; maxy: number } {
  const layer = spec.layer ?? "top"
  const cj = [
    { type: "pcb_board", width: 60, height: 60, center: { x: 0, y: 0 }, num_layers: 2, thickness: 1.6 },
    {
      type: "pcb_silkscreen_text",
      pcb_silkscreen_text_id: "t1",
      layer,
      font_size: spec.font_size,
      text: spec.text,
      anchor_position: { ...ANCHOR },
      anchor_alignment: spec.anchor_alignment ?? "center",
      ccw_rotation: spec.ccw_rotation ?? 0,
    },
  ]
  const layers = convertCircuitJsonToGerberCommands(cj as any)
  const key = layer === "bottom" ? "B_SilkScreen" : "F_SilkScreen"
  const cmds = layers[key]
  if (!cmds) throw new Error(`no ${key} layer emitted`)
  // renderVectorText emits every glyph stroke as move_operation (D02) + plot (D01)
  const xs: number[] = []
  const ys: number[] = []
  for (const c of cmds as any[]) {
    if ((c.command_code === "D01" || c.command_code === "D02") && typeof c.x === "number" && typeof c.y === "number") {
      xs.push(c.x)
      ys.push(c.y)
    }
  }
  if (xs.length === 0) throw new Error(`no glyph strokes for "${spec.text}"`)
  const apertures = (cmds as any[]).filter((c) => c.command_code === "ADD")
  if (apertures.length !== 1) throw new Error(`expected one text aperture, found ${apertures.length}`)
  const strokeHalf = apertures[0].diameter / 2
  return {
    stroke: apertures[0].diameter,
    minx: Math.min(...xs) - strokeHalf - ANCHOR.x,
    maxx: Math.max(...xs) + strokeHalf - ANCHOR.x,
    miny: Math.min(...ys) - strokeHalf - ANCHOR.y,
    maxy: Math.max(...ys) + strokeHalf - ANCHOR.y,
  }
}

/** silkTextExtent edges relative to the anchor. */
function extentBox(spec: {
  text: string
  font_size: number
  ccw_rotation?: number
  layer?: "top" | "bottom"
  anchor_alignment?: string
}) {
  const ext = silkTextExtent({
    text: spec.text,
    font_size: spec.font_size,
    ccw_rotation: spec.ccw_rotation ?? 0,
    layer: spec.layer ?? "top",
    anchor_alignment: spec.anchor_alignment ?? "center",
  })
  return {
    minx: ext.dx - ext.hw,
    maxx: ext.dx + ext.hw,
    miny: ext.dy - ext.hh,
    maxy: ext.dy + ext.hh,
  }
}

const TOL = 0.01

const LABELS = [
  "R_S_L", // underscore descender (the RC2 DANGER case)
  "C_SOC_BYP",
  "C_LOAD_L",
  "R_EN",
  "R1",
  "U3",
  "IC10",
  "Q1",
  "J_USB",
  "C0G",
  "M12",
  "W", // widest glyph
  "1", // narrowest glyph
  "0",
  // LOWERCASE TRIPWIRE (2026-08-04). The writer draws real lowercase glyphs,
  // whose tails reach 0.207·fontSize below the cap floor; a writer that folded
  // case again would make these labels shorter than the model.
  "pre-amplifier",
  "disc adaptor",
  "power supply",
  "py", // both descender glyphs, nothing else
]
const SIZES = [1.0, 1.1, 1.2, 1.5]
const ROTATIONS = [0, 90, 45, 180, 270]

describe("silkTextExtent pins circuit-json-to-gerber renderVectorText within 0.01mm", () => {
  for (const text of LABELS) {
    for (const font_size of SIZES) {
      for (const ccw_rotation of ROTATIONS) {
        test(`"${text}" fs=${font_size} rot=${ccw_rotation}`, () => {
          const real = realInkBox({ text, font_size, ccw_rotation })
          const ext = extentBox({ text, font_size, ccw_rotation })
          expect(Math.abs(ext.minx - real.minx)).toBeLessThanOrEqual(TOL)
          expect(Math.abs(ext.maxx - real.maxx)).toBeLessThanOrEqual(TOL)
          expect(Math.abs(ext.miny - real.miny)).toBeLessThanOrEqual(TOL)
          expect(Math.abs(ext.maxy - real.maxy)).toBeLessThanOrEqual(TOL)
        })
      }
    }
  }
})

describe("silkTextExtent matches renderer for bottom-layer (mirrored) text", () => {
  for (const text of ["R_S_L", "C_LOAD_L", "IC10"]) {
    for (const ccw_rotation of [0, 90]) {
      test(`bottom "${text}" rot=${ccw_rotation}`, () => {
        const real = realInkBox({ text, font_size: 1.2, ccw_rotation, layer: "bottom" })
        const ext = extentBox({ text, font_size: 1.2, ccw_rotation, layer: "bottom" })
        expect(Math.abs(ext.minx - real.minx)).toBeLessThanOrEqual(TOL)
        expect(Math.abs(ext.maxx - real.maxx)).toBeLessThanOrEqual(TOL)
        expect(Math.abs(ext.miny - real.miny)).toBeLessThanOrEqual(TOL)
        expect(Math.abs(ext.maxy - real.maxy)).toBeLessThanOrEqual(TOL)
      })
    }
  }
})

describe("silkTextExtent matches renderer for non-center alignments", () => {
  for (const anchor_alignment of ["top_left", "bottom_center", "center_left", "top_right", "bottom_right"]) {
    test(`"C_SOC_BYP" align=${anchor_alignment}`, () => {
      const real = realInkBox({ text: "C_SOC_BYP", font_size: 1.2, anchor_alignment })
      const ext = extentBox({ text: "C_SOC_BYP", font_size: 1.2, anchor_alignment })
      expect(Math.abs(ext.minx - real.minx)).toBeLessThanOrEqual(TOL)
      expect(Math.abs(ext.maxx - real.maxx)).toBeLessThanOrEqual(TOL)
      expect(Math.abs(ext.miny - real.miny)).toBeLessThanOrEqual(TOL)
      expect(Math.abs(ext.maxy - real.maxy)).toBeLessThanOrEqual(TOL)
    })
  }
})

describe("RC1: plated-hole copper geometry drives clipping (no phantom r=0.25)", () => {
  // A pill plated hole 1.5×1.2mm (the J_USB shield hole). A silk path skims
  // 0.15mm above its real copper top edge (y=+0.6) — well OUTSIDE the old
  // phantom r=0.25 circle, so the pre-fix code left it; the real stadium now
  // clips it.
  const pillCj = () => [
    { type: "pcb_board", width: 20, height: 20, center: { x: 0, y: 0 }, num_layers: 2 },
    { type: "pcb_plated_hole", pcb_plated_hole_id: "ph1", shape: "pill", x: 0, y: 0, outer_width: 1.5, outer_height: 1.2, hole_width: 0.9, hole_height: 0.6, ccw_rotation: 0 },
    { type: "pcb_silkscreen_path", pcb_silkscreen_path_id: "sp1", layer: "top", stroke_width: 0.2, route: [{ x: -0.5, y: 0.75 }, { x: 0.5, y: 0.75 }] },
  ]
  test("pill copper (1.5×1.2) clips a silk path the phantom would have passed", () => {
    const { stats } = normalizeSilkscreen(pillCj())
    expect(stats.pathsClipped + stats.pathsDropped).toBeGreaterThanOrEqual(1)
  })
  test("rotated pill swaps extents (ccw_rotation=90 → 1.2 wide × 1.5 tall)", () => {
    // rotate the same pill 90°: its tall extent is now 1.5 (top edge at y≈0.75).
    // A path at y=0.9 sits 0.15mm above the rotated copper and must clip, where
    // the un-rotated 1.2-tall pill (top y=0.6) would have left 0.3mm clear.
    const cj = [
      { type: "pcb_board", width: 20, height: 20, center: { x: 0, y: 0 }, num_layers: 2 },
      { type: "pcb_plated_hole", pcb_plated_hole_id: "ph1", shape: "pill", x: 0, y: 0, outer_width: 1.5, outer_height: 1.2, hole_width: 0.9, hole_height: 0.6, ccw_rotation: 90 },
      { type: "pcb_silkscreen_path", pcb_silkscreen_path_id: "sp1", layer: "top", stroke_width: 0.2, route: [{ x: -0.4, y: 0.9 }, { x: 0.4, y: 0.9 }] },
    ]
    const { stats } = normalizeSilkscreen(cj)
    expect(stats.pathsClipped + stats.pathsDropped).toBeGreaterThanOrEqual(1)
  })
})

describe("RC1: unknown hole shape FAILS CLOSED (note + conservative block, never silent pass)", () => {
  test("mystery-shape plated hole records a fail-closed note and blocks nearby silk", () => {
    const cj = [
      { type: "pcb_board", width: 20, height: 20, center: { x: 0, y: 0 }, num_layers: 2 },
      // no outer_diameter / outer_width / rect_pad_* — only a drill hint
      { type: "pcb_plated_hole", pcb_plated_hole_id: "phX", shape: "some_future_shape", x: 0, y: 0, hole_diameter: 0.8 },
      { type: "pcb_silkscreen_path", pcb_silkscreen_path_id: "sp1", layer: "top", stroke_width: 0.2, route: [{ x: -0.6, y: 0.5 }, { x: 0.6, y: 0.5 }] },
    ]
    const { stats } = normalizeSilkscreen(cj)
    expect(stats.notes.some((n) => n.includes("fail-closed") && n.includes("phX"))).toBe(true)
    // the conservative block (≥1.0mm half-extent) must clip the skimming path
    expect(stats.pathsClipped + stats.pathsDropped).toBeGreaterThanOrEqual(1)
  })
})

describe("RC2 regression: underscore descender is captured (not the old symmetric box)", () => {
  test('"R_S_L" @ fs=1.2 center reaches ~0.61mm below the anchor, not 0.495', () => {
    const ext = silkTextExtent({ text: "R_S_L", font_size: 1.2, anchor_alignment: "center", ccw_rotation: 0, layer: "top" })
    const bottom = ext.dy - ext.hh // most-negative edge relative to the anchor
    // real underscore floor = -0.5*fontSize + (-0.160601)*fontSize - strokeHalf
    //   = (-0.660601)*0.84 - 0.054 = -0.609mm
    expect(bottom).toBeLessThan(-0.6) // deep enough to see the descender
    expect(bottom).toBeGreaterThan(-0.66)
    // the OLD symmetric model returned -0.495; make sure we are well past it
    expect(bottom).toBeLessThan(-0.55)
  })
})

describe("silk-text floor (stroke ≥ 0.15, capitals ≥ 1.0 mm) + extent interplay", () => {
  const CAPITALS_AND_DIGITS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789".split("")
  const meetsJlc = (font_size: number) =>
    CAPITALS_AND_DIGITS.every((text) => {
      const ink = realInkBox({ text, font_size })
      return ink.stroke >= JLC.silkStrokeFloorMm && ink.maxy - ink.miny >= JLC.silkTextHeightFloorMm
    })

  test("at the floor every capital and digit the writer draws meets JLC's stroke and height; 0.05 mm below, one does not", () => {
    expect(meetsJlc(SILK_TEXT_FLOOR_FS)).toBe(true)
    expect(meetsJlc(SILK_TEXT_FLOOR_FS - 0.05)).toBe(false)
  })
  test("a FIXED label below the floor is raised to it", () => {
    const cj = [
      { type: "pcb_board", width: 40, height: 40, center: { x: 0, y: 0 }, num_layers: 4 },
      // fixed label (no source_component of this name) authored at font 1.1
      { type: "pcb_silkscreen_text", pcb_silkscreen_text_id: "t1", layer: "top", font_size: 1.1, text: "DIGITAL OFF< >ON", anchor_position: { x: 0, y: 15 }, anchor_alignment: "center", ccw_rotation: 0 },
    ]
    const { circuitJson, stats } = normalizeSilkscreen(cj)
    const label = circuitJson.find((e: any) => e.pcb_silkscreen_text_id === "t1")!
    expect(label.font_size).toBe(SILK_TEXT_FLOOR_FS)
    expect(stats.textStrokesClamped).toBe(1)
  })
  test("labels already at or above the floor are untouched (no over-clamp)", () => {
    const cj = [
      { type: "pcb_board", width: 40, height: 40, center: { x: 0, y: 0 }, num_layers: 4 },
      { type: "pcb_silkscreen_text", pcb_silkscreen_text_id: "t1", layer: "top", font_size: 2.0, text: "PRI", anchor_position: { x: 0, y: 15 }, anchor_alignment: "center" },
    ]
    const { circuitJson, stats } = normalizeSilkscreen(cj)
    expect(circuitJson.find((e: any) => e.pcb_silkscreen_text_id === "t1")!.font_size).toBe(2.0)
    expect(stats.textStrokesClamped).toBe(0)
  })
  test("INTERPLAY: after the raise, silkTextExtent tracks the larger glyph: it matches the renderer at the floor, and is strictly larger than at 1.1", () => {
    const text = "DIGITAL OFF< >ON"
    const cj = [
      { type: "pcb_board", width: 40, height: 40, center: { x: 0, y: 0 }, num_layers: 4 },
      { type: "pcb_silkscreen_text", pcb_silkscreen_text_id: "t1", layer: "top", font_size: 1.1, text, anchor_position: { x: 0, y: 15 }, anchor_alignment: "center", ccw_rotation: 0 },
    ]
    const label = normalizeSilkscreen(cj).circuitJson.find((e: any) => e.pcb_silkscreen_text_id === "t1")!
    expect(label.font_size).toBe(SILK_TEXT_FLOOR_FS)
    const ext = silkTextExtent(label)
    const real = realInkBox({ text, font_size: SILK_TEXT_FLOOR_FS, anchor_alignment: "center" })
    expect(Math.abs(ext.dx - ext.hw - real.minx)).toBeLessThanOrEqual(TOL)
    expect(Math.abs(ext.dx + ext.hw - real.maxx)).toBeLessThanOrEqual(TOL)
    expect(Math.abs(ext.dy - ext.hh - real.miny)).toBeLessThanOrEqual(TOL)
    expect(Math.abs(ext.dy + ext.hh - real.maxy)).toBeLessThanOrEqual(TOL)
    const ext11 = silkTextExtent({ text, font_size: 1.1, anchor_alignment: "center", layer: "top", ccw_rotation: 0 })
    expect(ext.hh).toBeGreaterThan(ext11.hh)
    expect(ext.hw).toBeGreaterThan(ext11.hw)
  })
})

// ---------------------------------------------------------------------------
// 2026-08-04: fixed-label clearance audit. The third silk class. Paths are
// clipped and refdes are re-placed/dropped, but a FIXED label was only ever
// stroke-clamped — nothing measured it against copper, so a board-geometry change
// that walked C60 pin2's barrel under the static "pre-amplifier" title reached
// the gerber and only check:fabdfm (post-export, gerber-side, coordinates-only)
// saw it. The audit reports at JLC's own lines and export-gerbers fails
// on it; it deliberately does NOT clip or move, because clipping would destroy
// a polarity / pin-1 mark and moving would slide a mark off what it names.
// ---------------------------------------------------------------------------
describe("fixed-label clearance audit fails closed (never clips, never moves)", () => {
  const withLabel = (extra: any[], anchor = { x: 0, y: 0 }) => [
    { type: "pcb_board", width: 40, height: 40, center: { x: 0, y: 0 }, num_layers: 4 },
    { type: "pcb_silkscreen_text", pcb_silkscreen_text_id: "t1", layer: "top", font_size: 1.8, text: "DANGER 230V", anchor_position: anchor, anchor_alignment: "center", ccw_rotation: 0 },
    ...extra,
  ]

  test("a label ON a plated hole is reported as HARD, and is NOT clipped or moved", () => {
    const cj = withLabel([
      { type: "pcb_plated_hole", pcb_plated_hole_id: "ph1", shape: "circle", x: 0, y: 0, outer_diameter: 1.8, hole_diameter: 1.2 },
    ])
    const { circuitJson, stats } = normalizeSilkscreen(cj)
    expect(stats.fixedLabelConflicts.some((c) => c.includes('"DANGER 230V"') && c.includes("exposed copper"))).toBe(true)
    expect(stats.fixedLabelConflicts.some((c) => c.includes("DRILL BARREL"))).toBe(true)
    // untouched: same element, same anchor, still present (no clip, no drop)
    const label: any = circuitJson.find((e: any) => e.pcb_silkscreen_text_id === "t1")
    expect(label).toBeDefined()
    expect(label.anchor_position).toEqual({ x: 0, y: 0 })
    expect(stats.textDropped).toBe(0)
  })

  test("a clear label produces no finding", () => {
    const cj = withLabel(
      [{ type: "pcb_plated_hole", pcb_plated_hole_id: "ph1", shape: "circle", x: 0, y: 0, outer_diameter: 1.8, hole_diameter: 1.2 }],
      { x: 0, y: 12 },
    )
    const { stats } = normalizeSilkscreen(cj)
    expect(stats.fixedLabelConflicts).toEqual([])
    expect(stats.fixedLabelWarnings).toEqual([])
  })

  test("bands are JLC's: [removal line, Good) warns, ≥ Good is silent", () => {
    // "I" at fs 1.8 is a single vertical stroke; place a pad edge a known gap
    // below the glyph floor. Ink floor = anchor_y - 0.7536*1.8/2 ... measured
    // directly off silkTextExtent so the test tracks the renderer, not a guess.
    const ext = silkTextExtent({ text: "I", font_size: 1.8, anchor_alignment: "center", ccw_rotation: 0, layer: "top" })
    const inkFloor = ext.dy - ext.hh
    const padAt = (gap: number) => [
      { type: "pcb_board", width: 40, height: 40, center: { x: 0, y: 0 }, num_layers: 4 },
      { type: "pcb_silkscreen_text", pcb_silkscreen_text_id: "t1", layer: "top", font_size: 1.8, text: "I", anchor_position: { x: 0, y: 0 }, anchor_alignment: "center", ccw_rotation: 0 },
      { type: "pcb_smtpad", pcb_smtpad_id: "p1", layer: "top", shape: "rect", x: 0, y: inkFloor - gap - 0.5, width: 2, height: 1 },
    ]
    expect(normalizeSilkscreen(padAt(0.30)).stats.fixedLabelWarnings).toEqual([])
    expect(normalizeSilkscreen(padAt(0.30)).stats.fixedLabelConflicts).toEqual([])
    expect(normalizeSilkscreen(padAt(0.17)).stats.fixedLabelWarnings.length).toBe(1)
    expect(normalizeSilkscreen(padAt(0.17)).stats.fixedLabelConflicts).toEqual([])
    expect(normalizeSilkscreen(padAt(0.05)).stats.fixedLabelConflicts.length).toBeGreaterThanOrEqual(1)
  })

  test('a "+" whose ink is 0.14 mm from a pad fails: JLC deletes silk within 0.15', () => {
    const plus = { type: "pcb_silkscreen_text", pcb_silkscreen_text_id: "t1", layer: "top", font_size: 1.5, text: "+", anchor_position: { x: 0, y: 0 }, anchor_alignment: "center", ccw_rotation: 0 }
    const ext = silkTextExtent(plus)
    const pad = { type: "pcb_smtpad", pcb_smtpad_id: "p1", layer: "top", shape: "rect", x: 0, y: ext.dy - ext.hh - 0.14 - 0.5, width: 2, height: 1 }
    expect(normalizeSilkscreen([plus, pad]).stats.fixedLabelConflicts).toHaveLength(1)
  })

  test("via ANNULI are excluded (tented) but via BARRELS are not — matches check:fabdfm", () => {
    // A via whose annulus reaches the ink but whose barrel does not: copper
    // silent, barrel silent. Then shrink the gap so the barrel is hit.
    const near = (viaY: number) => [
      { type: "pcb_board", width: 40, height: 40, center: { x: 0, y: 0 }, num_layers: 4 },
      { type: "pcb_silkscreen_text", pcb_silkscreen_text_id: "t1", layer: "top", font_size: 1.8, text: "I", anchor_position: { x: 0, y: 0 }, anchor_alignment: "center", ccw_rotation: 0 },
      { type: "pcb_via", pcb_via_id: "v1", x: 0, y: viaY, outer_diameter: 0.55, hole_diameter: 0.2 },
    ]
    const ext = silkTextExtent({ text: "I", font_size: 1.8, anchor_alignment: "center", ccw_rotation: 0, layer: "top" })
    const inkFloor = ext.dy - ext.hh
    // annulus edge 0.02mm from the ink (Danger if annuli counted), barrel 0.195mm away (clear)
    const s1 = normalizeSilkscreen(near(inkFloor - 0.02 - 0.275)).stats
    expect(s1.fixedLabelConflicts).toEqual([])
    // barrel edge 0.02mm from the ink → hard
    const s2 = normalizeSilkscreen(near(inkFloor - 0.02 - 0.1)).stats
    expect(s2.fixedLabelConflicts.some((c) => c.includes("DRILL BARREL"))).toBe(true)
  })

  test("refdes are NOT audited here (they have their own placer)", () => {
    const cj = [
      { type: "pcb_board", width: 40, height: 40, center: { x: 0, y: 0 }, num_layers: 4 },
      { type: "source_component", source_component_id: "sc1", name: "C60" },
      { type: "pcb_component", pcb_component_id: "pc1", source_component_id: "sc1", center: { x: 0, y: 0 } },
      { type: "pcb_silkscreen_text", pcb_silkscreen_text_id: "t1", layer: "top", font_size: 1.2, text: "C60", pcb_component_id: "pc1", anchor_position: { x: 0, y: 0 }, anchor_alignment: "center", ccw_rotation: 0 },
      { type: "pcb_plated_hole", pcb_plated_hole_id: "ph1", shape: "circle", x: 0, y: 0, outer_diameter: 1.8, hole_diameter: 1.2 },
    ]
    const { stats } = normalizeSilkscreen(cj)
    expect(stats.fixedLabelConflicts).toEqual([])
    expect(stats.textMoved + stats.textDropped).toBe(1) // the placer handled it
  })
})

// ─────────────────────── Lettering G36 fill (spec Amendment 2) ────────────────
// The class this guards: the preview outline strokes and the regenerated fill
// are two paintings of the same letters, and shipping BOTH bloats every glyph
// by half a 0.20 stroke all round. So the drop and the fill are pinned to each
// other here — including the fail-closed path where they disagree.
describe("lettering fill stage", () => {
  const PLACEMENT = { text: "disc adaptor", cap: 2.2, x: 0, y: 9.5, layer: "top" as const }

  /** What <LetteringText> puts in the circuit json: outline paths + manifest. */
  const authored = (
    p: Omit<typeof PLACEMENT, "layer"> & { layer: "top" | "bottom" } = PLACEMENT,
    extra: any[] = [],
  ) => [
    { type: "pcb_board", width: 80, height: 80, center: { x: 0, y: 0 }, num_layers: 4 },
    ...letteringOutlineRings(p).map((r, i) => ({
      type: "pcb_silkscreen_path",
      pcb_silkscreen_path_id: `ps${i}`,
      layer: p.layer ?? "top",
      stroke_width: 0.2,
      route: r.map(([x, y]) => ({ x, y })),
    })),
    {
      type: "pcb_fabrication_note_text",
      pcb_fabrication_note_text_id: "fn1",
      layer: "top",
      font_size: 0.4,
      anchor_alignment: "center",
      anchor_position: { x: p.x, y: p.y },
      text: encodeLetteringManifest({
        text: p.text, cap: p.cap, layer: p.layer ?? "top", anchor: "center", rotation: 0,
      }),
    },
    ...extra,
  ]

  const silkGerber = (cj: any[]) =>
    stringifyGerberCommandLayers(convertCircuitJsonToGerberCommands(cj as any)).F_SilkScreen ?? ""

  test("the manifest marker is the same string in the component and in CAM", () => {
    expect(LETTERING_MANIFEST_PREFIX).toBe(COMPONENT_MANIFEST_PREFIX)
  })

  test("every preview stroke is dropped, and nothing else is", () => {
    const cj = authored()
    const before = cj.filter((e) => e.type === "pcb_silkscreen_path").length
    const { circuitJson, stats } = normalizeSilkscreen(cj)
    expect(before).toBeGreaterThan(10)
    expect(stats.letteringTexts).toBe(1)
    expect(stats.letteringStrokesDropped).toBe(before)
    expect(stats.letteringFailures).toEqual([])
    expect(circuitJson.filter((e) => e.type === "pcb_silkscreen_path")).toEqual([])
  })

  test("a stroke that does not match the manifest FAILS CLOSED (no silent stacking)", () => {
    const cj = authored()
    const victim = cj.find((e) => e.type === "pcb_silkscreen_path") as any
    victim.route[0].x += 0.05 // as if the source and the oracle had drifted
    const { stats } = normalizeSilkscreen(cj)
    expect(stats.letteringFailures.length).toBeGreaterThanOrEqual(1)
    expect(stats.letteringFailures[0]).toMatch(/had no matching silkscreenpath/)
  })

  test("fill writes G36 regions with %LPC*% counters, at the letterform coordinates", () => {
    const { circuitJson } = normalizeSilkscreen(authored())
    const { gbr, stats } = fillLetteringSilk(silkGerber(circuitJson), circuitJson, "top")
    expect(stats.failures).toEqual([])
    expect(stats.texts).toBe(1)
    const pieces = letteringFillPieces(PLACEMENT)
    expect(stats.regions).toBe(pieces.length + pieces.reduce((n, p) => n + p.holes.length, 0))
    expect((gbr.match(/^G36\*$/gm) ?? []).length).toBe(stats.regions)
    expect((gbr.match(/^G37\*$/gm) ?? []).length).toBe(stats.regions)
    expect(gbr).toContain("%LPC*%") // counters ride polarity, as the pours do
    expect(gbr.trimEnd().endsWith("M02*")).toBe(true)
    // the first vertex of the largest piece must appear as a D02 move, in µm
    const [x0, y0] = pieces[0]!.outer[0]!
    // gcoord, verbatim: pad to 9 chars, keeping the sign leading (a value that
    // is already 9 chars long, e.g. -53258000, is NOT padded further).
    const um = (v: number) => {
      let s = Math.round(v * 1e6).toString()
      while (s.length < 9) s = v < 0 ? `-0${s.slice(1)}` : `0${s}`
      return s
    }
    expect(gbr).toContain(`X${um(x0)}Y${um(y0)}D02*`)
  })

  test("the region aperture is defined and clears the 0.15mm silk floor", () => {
    const { circuitJson } = normalizeSilkscreen(authored())
    const { gbr } = fillLetteringSilk(silkGerber(circuitJson), circuitJson, "top")
    const sel = gbr.match(/^D(\d+)\*$/m)
    const codes = [...gbr.matchAll(/^%ADD(\d+)C,([0-9.]+)\*%$/gm)].map((m) => [m[1], Number(m[2])] as const)
    const used = [...gbr.matchAll(/G04 lettering-fill[^]*?^D(\d+)\*$/gm)]
    expect(sel).not.toBeNull()
    expect(used.length).toBeGreaterThan(0)
    const w = codes.find(([c]) => c === used[0]![1])?.[1]
    expect(w).toBe(0.2)
  })

  test("a bottom-layer text does not paint the top side", () => {
    const cj = authored({ ...PLACEMENT, layer: "bottom" })
    const { circuitJson } = normalizeSilkscreen(cj)
    expect(fillLetteringSilk(silkGerber(circuitJson), circuitJson, "top").stats.texts).toBe(0)
    const b = stringifyGerberCommandLayers(convertCircuitJsonToGerberCommands(circuitJson as any)).B_SilkScreen ?? ""
    expect(fillLetteringSilk(b, circuitJson, "bottom").stats.texts).toBe(1)
  })

  test("foreign silk inside a counter is DECOMPOSED, never a silent erase", () => {
    // put a stray path through the bowl of the leading 'd' (counter centre,
    // measured off the shipped geometry rather than guessed)
    const bowl = letteringFillPieces(PLACEMENT).flatMap((p) => p.holes)[0]!
    const cx = bowl.reduce((s, p) => s + p[0], 0) / bowl.length
    const cy = bowl.reduce((s, p) => s + p[1], 0) / bowl.length
    const cj = authored(PLACEMENT, [
      {
        type: "pcb_silkscreen_path", pcb_silkscreen_path_id: "stray", layer: "top", stroke_width: 0.2,
        route: [{ x: cx - 0.01, y: cy }, { x: cx + 0.01, y: cy }],
      },
    ])
    const { circuitJson } = normalizeSilkscreen(cj)
    const { gbr, stats } = fillLetteringSilk(silkGerber(circuitJson), circuitJson, "top")
    // The invariant is "never a silent erase", and the way it is honoured
    // changed on 2026-08-12: the text is repainted as HOLE-FREE simple rings
    // instead of being refused. Same ink, but no %LPC*% counter, so the stray
    // path underneath survives — which is what the old hard failure was
    // protecting and what a real board (tape-adapter C1/C2 body rules through
    // four pin names) needs in order to ship any silk at all.
    expect(stats.failures.length).toBe(0)
    expect(stats.decomposed).toBe(1)
    expect(stats.texts).toBe(1)
    expect(stats.notes.some((n) => /DECOMPOSED/.test(n))).toBe(true)
    expect(gbr).toContain("G36*") // the ink IS emitted
    // the decisive assertion: no clear region is emitted for this text, so
    // nothing already drawn beneath it can be erased.
    const begin = gbr.indexOf("lettering-fill")
    expect(gbr.slice(begin)).not.toContain("%LPC*%")
  })

  test("a text with counters and NO foreign ink keeps polarity (bytes unchanged)", () => {
    // The decomposition above is an escape hatch, not the new default: every
    // other text on every other board must still ship outer + %LPC*% counters,
    // which is what keeps the approved disc-adapter silk byte-for-byte stable.
    const cj = authored(PLACEMENT, [])
    const { circuitJson } = normalizeSilkscreen(cj)
    const { gbr, stats } = fillLetteringSilk(silkGerber(circuitJson), circuitJson, "top")
    expect(stats.failures.length).toBe(0)
    expect(stats.decomposed).toBe(0)
    expect(gbr.slice(gbr.indexOf("lettering-fill"))).toContain("%LPC*%")
  })
})

// Panel-awareness, pinned without building a panel. build-panel.ts merges the
// per-board POST-CAM fab.circuit.json and translates every {x,y} inside a pcb_*
// element by the instance centre — including the manifest's anchor_position.
// That, and only that, is what places the fill on a panel: the payload carries
// no coordinate, so there is nothing left to go stale.
describe("lettering fill is panel-aware by construction", () => {
  /** build-panel.ts:107-119, verbatim in behaviour. */
  const translate = (node: any, dx: number, dy: number): any => {
    if (Array.isArray(node)) return node.map((n) => translate(n, dx, dy))
    if (node === null || typeof node !== "object") return node
    const out: any = { ...node }
    if (typeof out.x === "number" && typeof out.y === "number") { out.x += dx; out.y += dy }
    for (const [k, v] of Object.entries(out)) { if (k !== "x" && k !== "y") out[k] = translate(v, dx, dy) }
    return out
  }

  test("a merged instance's fill follows its translated anchor exactly", () => {
    const P = { text: "disc adaptor", cap: 2.2, x: 0, y: 9.5, layer: "top" as const }
    const authored: any[] = [
      { type: "pcb_board", width: 80, height: 80, center: { x: 0, y: 0 }, num_layers: 4 },
      ...letteringOutlineRings(P).map((r, i) => ({
        type: "pcb_silkscreen_path", pcb_silkscreen_path_id: `ps${i}`, layer: "top",
        stroke_width: 0.2, route: r.map(([x, y]) => ({ x, y })),
      })),
      {
        type: "pcb_fabrication_note_text", pcb_fabrication_note_text_id: "fn1", layer: "top",
        font_size: 0.4, anchor_alignment: "center", anchor_position: { x: P.x, y: P.y },
        text: encodeLetteringManifest({ text: P.text, cap: P.cap, layer: "top", anchor: "center", rotation: 0 }),
      },
    ]
    const [dx, dy] = [48.3, -62.75]
    const merged = authored.map((e) => (String(e.type).startsWith("pcb_") ? translate(e, dx, dy) : e))
    const n = normalizeSilkscreen(merged)
    // the translated strokes still match their translated manifest — no drift
    expect(n.stats.letteringFailures).toEqual([])
    expect(n.stats.letteringStrokesDropped).toBe(authored.filter((e) => e.type === "pcb_silkscreen_path").length)
    const want = letteringFillPieces({ ...P, x: P.x + dx, y: P.y + dy })
    const gbr = stringifyGerberCommandLayers(convertCircuitJsonToGerberCommands(n.circuitJson as any)).F_SilkScreen ?? ""
    const { gbr: filled, stats } = fillLetteringSilk(gbr, n.circuitJson, "top")
    expect(stats.failures).toEqual([])
    // gcoord, verbatim: pad to 9 chars, keeping the sign leading (a value that
    // is already 9 chars long, e.g. -53258000, is NOT padded further).
    const um = (v: number) => {
      let s = Math.round(v * 1e6).toString()
      while (s.length < 9) s = v < 0 ? `-0${s.slice(1)}` : `0${s}`
      return s
    }
    const [x0, y0] = want[0]!.outer[0]!
    expect(filled).toContain(`X${um(x0)}Y${um(y0)}D02*`)
  })

  test("a POST-CAM merge (no preview strokes left) is exempt from stroke accounting", () => {
    // The real panel is merged from the boards' fab.circuit.json, where this
    // pass has ALREADY dropped every preview stroke. Manifests survive, strokes
    // do not — so demanding a match would fail every text on the panel (live
    // 2026-08-12: 122 manifests, 0 strokes, 122 spurious hard failures). The
    // fill must still regenerate from the manifests alone.
    const P = { text: "disc adaptor", cap: 2.2, x: 0, y: 9.5, layer: "top" as const }
    const postCam: any[] = [
      { type: "pcb_board", width: 80, height: 80, center: { x: 0, y: 0 }, num_layers: 4 },
      {
        type: "pcb_fabrication_note_text", pcb_fabrication_note_text_id: "fn1", layer: "top",
        font_size: 0.4, anchor_alignment: "center", anchor_position: { x: P.x, y: P.y },
        text: encodeLetteringManifest({ text: P.text, cap: P.cap, layer: "top", anchor: "center", rotation: 0 }),
      },
    ]
    const n = normalizeSilkscreen(postCam)
    expect(n.stats.letteringTexts).toBe(1)
    expect(n.stats.letteringStrokesDropped).toBe(0)
    expect(n.stats.letteringFailures).toEqual([])
    expect(n.stats.notes.some((s) => /already CAM-normalized/.test(s))).toBe(true)
    const gbr = stringifyGerberCommandLayers(convertCircuitJsonToGerberCommands(n.circuitJson as any)).F_SilkScreen ?? ""
    const { stats } = fillLetteringSilk(gbr, n.circuitJson, "top")
    expect(stats.failures).toEqual([])
    expect(stats.texts).toBe(1)
  })

  test("a PARTIAL stroke miss still fails — the exemption is all-or-nothing", () => {
    // The discriminator must not become a blanket amnesty: a genuine geometry
    // disagreement leaves SOME strokes matched and some not, and that case is
    // exactly what the accounting guard exists to catch.
    const P = { text: "disc adaptor", cap: 2.2, x: 0, y: 9.5, layer: "top" as const }
    const rings = letteringOutlineRings(P)
    const partial: any[] = [
      { type: "pcb_board", width: 80, height: 80, center: { x: 0, y: 0 }, num_layers: 4 },
      // only the FIRST contour is present; the rest "disagree with the manifest"
      {
        type: "pcb_silkscreen_path", pcb_silkscreen_path_id: "ps0", layer: "top",
        stroke_width: 0.2, route: rings[0]!.map(([x, y]) => ({ x, y })),
      },
      {
        type: "pcb_fabrication_note_text", pcb_fabrication_note_text_id: "fn1", layer: "top",
        font_size: 0.4, anchor_alignment: "center", anchor_position: { x: P.x, y: P.y },
        text: encodeLetteringManifest({ text: P.text, cap: P.cap, layer: "top", anchor: "center", rotation: 0 }),
      },
    ]
    const n = normalizeSilkscreen(partial)
    expect(n.stats.letteringStrokesDropped).toBe(1)
    expect(n.stats.letteringFailures.length).toBeGreaterThan(0)
    expect(n.stats.letteringFailures[0]).toMatch(/no matching silkscreenpath/)
  })
})

// ───────────── refdes placer vs lettering ink (2026-08-12 regression) ─────────
// The class this guards: lettering ink is invisible to every obstacle set the
// placer used to build. Its preview strokes are dropped in stage 0 (so they are
// not `pcb_silkscreen_path`) and the shipped fill is painted later from a
// `pcb_fabrication_note_text` manifest (so it is not `pcb_silkscreen_text`).
// Before the outline-lettering conversion these labels WERE silkscreen_text and so
// were hard obstacles; the conversion silently handed the placer the whole
// authored layer as free space, and it printed refdes across 9 of them
// fleet-wide — including 5 of the preamplifier's 8 edge-finger pin numerals.
describe("refdes placer treats lettering ink and pin-1 dots as hard obstacles", () => {
  const PART = () => [
    { type: "pcb_board", width: 60, height: 60, center: { x: 0, y: 0 }, num_layers: 4 },
    { type: "source_component", source_component_id: "sc1", name: "C60" },
    { type: "pcb_component", pcb_component_id: "pc1", source_component_id: "sc1", center: { x: 0, y: 0 } },
    { type: "pcb_smtpad", pcb_smtpad_id: "p1", pcb_component_id: "pc1", layer: "top", shape: "rect", x: 0, y: 0, width: 1.2, height: 1.2 },
    { type: "pcb_silkscreen_text", pcb_silkscreen_text_id: "t1", layer: "top", font_size: 1.2, text: "C60", pcb_component_id: "pc1", anchor_position: { x: 0, y: 0 }, anchor_alignment: "center", ccw_rotation: 0 },
  ]

  /** A `<LetteringText>` as it reaches CAM: preview strokes + manifest. */
  const lettering = (p: { text: string; cap: number; x: number; y: number }) => [
    ...letteringOutlineRings({ ...p, layer: "top" }).map((r, i) => ({
      type: "pcb_silkscreen_path", pcb_silkscreen_path_id: `ps${i}`, layer: "top",
      stroke_width: 0.2, route: r.map(([x, y]) => ({ x, y })),
    })),
    {
      type: "pcb_fabrication_note_text", pcb_fabrication_note_text_id: "fn1", layer: "top",
      font_size: 0.4, anchor_alignment: "center", anchor_position: { x: p.x, y: p.y },
      text: encodeLetteringManifest({ text: p.text, cap: p.cap, layer: "top", anchor: "center", rotation: 0 }),
    },
  ]

  /** Where the placer actually left the refdes: its ink box. */
  const landed = (cj: any[]) => {
    const e = cj.find((x) => x.type === "pcb_silkscreen_text" && x.text === "C60")
    if (!e) return null
    const ext = silkTextExtent(e)
    const a = e.anchor_position
    return { minx: a.x + ext.dx - ext.hw, maxx: a.x + ext.dx + ext.hw, miny: a.y + ext.dy - ext.hh, maxy: a.y + ext.dy + ext.hh }
  }
  const inkBox = (p: { text: string; cap: number; x: number; y: number }) => {
    let b = { minx: Infinity, maxx: -Infinity, miny: Infinity, maxy: -Infinity }
    for (const piece of letteringFillPieces({ ...p, layer: "top" })) {
      const xs = piece.outer.map(([x]) => x)
      const ys = piece.outer.map(([, y]) => y)
      b = { minx: Math.min(b.minx, ...xs), maxx: Math.max(b.maxx, ...xs), miny: Math.min(b.miny, ...ys), maxy: Math.max(b.maxy, ...ys) }
    }
    return b
  }
  const overlaps = (a: any, b: any) => a.minx < b.maxx && b.minx < a.maxx && a.miny < b.maxy && b.miny < a.maxy

  // Self-calibrating: ask the placer where it goes with nothing in the way,
  // then put the ink exactly there. No placer internals are hardcoded.
  const bare = normalizeSilkscreen(PART())
  const bareBox = landed(bare.circuitJson)!

  test("ink laid on the free landing spot moves the refdes off it", () => {
    // Centred on the landing box's TOP edge, not its middle: the ink still
    // covers the box's upper half, but its own lower edge stays clear of the
    // pad, so this fixture exercises the placer alone and not stage 1's
    // letterform clip guard (which fails closed at 0.25 mm from copper).
    const ink = { text: "GND", cap: 1.4, x: (bareBox.minx + bareBox.maxx) / 2, y: bareBox.maxy }
    expect(overlaps(bareBox, inkBox(ink))).toBe(true) // the defect, reproduced

    const { circuitJson, stats } = normalizeSilkscreen([...PART(), ...lettering(ink)])
    const box = landed(circuitJson)!
    expect(overlaps(box, inkBox(ink))).toBe(false)
    expect(stats.textDropped).toBe(0) // never dropped — the fallback chain still runs
    expect(stats.textMoved).toBe(1)
    expect(stats.letteringFailures).toEqual([])
  })

  test("ink elsewhere leaves the refdes where a manifest-free board puts it", () => {
    const far = { text: "GND", cap: 1.4, x: 20, y: -20 }
    const { circuitJson, stats } = normalizeSilkscreen([...PART(), ...lettering(far)])
    expect(landed(circuitJson)).toEqual(bareBox) // identical to the no-manifest run
    expect(stats.textDropped).toBe(0)
  })

  test("a pin-1 dot moves the refdes even where only the relaxed pass can place it", () => {
    // Hatch under every candidate fails the strict pass; the relaxed pass ignores
    // paths, so only a hard obstacle keeps the refdes off a dot on its landing spot.
    const hatch = Array.from({ length: 40 }, (_, k) => ({
      type: "pcb_silkscreen_path", pcb_silkscreen_path_id: `h${k}`, layer: "top", stroke_width: 0.2,
      route: [{ x: -8, y: -6 + 0.3 * k }, { x: 8, y: -6 + 0.3 * k }],
    }))
    const b = landed(normalizeSilkscreen([...PART(), ...hatch]).circuitJson)!
    const at = { x: (b.minx + b.maxx) / 2, y: (b.miny + b.maxy) / 2 }
    const dot = { type: "pcb_silkscreen_circle", pcb_silkscreen_circle_id: "d1", layer: "top", center: at, radius: 0.075, stroke_width: 0.3 }
    const { circuitJson, stats } = normalizeSilkscreen([...PART(), ...hatch, dot])
    expect(overlaps(landed(circuitJson), { minx: at.x - 0.225, maxx: at.x + 0.225, miny: at.y - 0.225, maxy: at.y + 0.225 })).toBe(false)
    expect(stats.textDropped).toBe(0)
  })
})

// ───────── refdes size is UNIFORM at the JLC floor ───────
// Every refdes ships at the minimum JLC-compliant size, so the
// fleet reads as one typographic voice. Section 2 ASSIGNS `e.font_size =
// REFDES_FS` before it measures anything, so a footprint-inherited 0.4 or 1.0 is
// replaced, not merely raised. The fixed-label rule (section 1b) is bump-up-ONLY
// and must never SHRINK a polarity mark or an authored import label.
describe("refdes ship at one size per board, and only refdes do", () => {
  const board = { type: "pcb_board", width: 80, height: 80, center: { x: 0, y: 0 }, num_layers: 4 }
  const part = (n: number, fs: number, x: number) => [
    { type: "source_component", source_component_id: `sc${n}`, name: `C${n}` },
    { type: "pcb_component", pcb_component_id: `pc${n}`, source_component_id: `sc${n}`, center: { x, y: 0 } },
    { type: "pcb_smtpad", pcb_smtpad_id: `p${n}`, pcb_component_id: `pc${n}`, layer: "top", shape: "rect", x, y: 0, width: 1.2, height: 1.2 },
    { type: "pcb_silkscreen_text", pcb_silkscreen_text_id: `t${n}`, layer: "top", font_size: fs, text: `C${n}`, pcb_component_id: `pc${n}`, anchor_position: { x, y: 0 }, anchor_alignment: "center", ccw_rotation: 0 },
  ]
  const fixed = (id: string, text: string, fs: number, x: number) => ({
    type: "pcb_silkscreen_text", pcb_silkscreen_text_id: id, layer: "top", font_size: fs, text,
    anchor_position: { x, y: 20 }, anchor_alignment: "center", ccw_rotation: 0,
  })
  const sizeOf = (cj: any[], text: string) =>
    cj.find((e) => e.type === "pcb_silkscreen_text" && e.text === text)?.font_size

  test("footprint-inherited refdes sizes are REPLACED by the floor, both up and down", () => {
    // 0.4 and 1.0 are the sizes the fleet's footprints actually author (measured
    // 2026-08-12 in dist/boards/tscircuit/*/circuit.json); 2.5 proves the rule
    // sizes DOWN as well, which a bump-up-only rule would not.
    const cj = [board, ...part(1, 0.4, -20), ...part(2, 1.0, 0), ...part(3, 2.5, 20)]
    const { circuitJson, stats } = normalizeSilkscreen(cj)
    expect(stats.textDropped).toBe(0)
    for (const n of [1, 2, 3]) expect(sizeOf(circuitJson, `C${n}`)).toBe(SILK_TEXT_FLOOR_FS)
  })

  test("polarity marks and authored import labels above the floor KEEP their size", () => {
    // Talema's SEC/PRI are authored at 2.0. Section 1b is a floor, not a target:
    // shrinking a mark would be the PSC5 "+" class of damage (a deliberate mark
    // quietly re-styled by CAM).
    const cj = [board, ...part(1, 0.4, -20), fixed("f1", "+", 2.2, -10), fixed("f2", "SEC", 2.0, 5), fixed("f3", "PRI", 2.0, 20)]
    const { circuitJson } = normalizeSilkscreen(cj)
    expect(sizeOf(circuitJson, "C1")).toBe(SILK_TEXT_FLOOR_FS) // the refdes still normalizes
    expect(sizeOf(circuitJson, "+")).toBe(2.2)
    expect(sizeOf(circuitJson, "SEC")).toBe(2.0)
    expect(sizeOf(circuitJson, "PRI")).toBe(2.0)
  })

  test("a board-level size above the floor reaches every refdes, an import's authored 1.0 included; one below it gives the floor", () => {
    const src = `<board width="30mm" pcbStyle={{ viaPadDiameter: "0.55mm", silkscreenFontSize: "2mm" }}>`
    expect(boardSilkFontSize(src)).toBe(2)
    expect(boardSilkFontSize(`<board pcbStyle={{ silkscreenFontSize: 1.4 }}>`)).toBe(1.4)
    expect(boardSilkFontSize(`<board width="30mm">`)).toBeUndefined()
    expect(() => boardSilkFontSize(`${src}<group pcbStyle={{ silkscreenFontSize: 2 }}>`)).toThrow()
    const sizes = (refdesFontSize: number | undefined) => {
      const { circuitJson } = normalizeSilkscreen([board, ...part(1, 0.4, -10), ...part(2, 1.0, 10)], { refdesFontSize })
      return [sizeOf(circuitJson, "C1"), sizeOf(circuitJson, "C2")]
    }
    expect(sizes(boardSilkFontSize(src))).toEqual([2, 2])
    expect(sizes(1.4)).toEqual([SILK_TEXT_FLOOR_FS, SILK_TEXT_FLOOR_FS])
  })

  test("the panel pass keeps a larger refdes beside a floor-sized one", () => {
    const { circuitJson } = normalizeSilkscreen([board, ...part(1, 2.0, -10), ...part(2, SILK_TEXT_FLOOR_FS, 10)], { keepRefdesSize: true })
    expect([sizeOf(circuitJson, "C1"), sizeOf(circuitJson, "C2")]).toEqual([2.0, SILK_TEXT_FLOOR_FS])
  })
})

describe("refdes placement does not depend on where the board sits", () => {
  // Four parts whose labels meet exact clearance ties on the 0.1 mm candidate lattice: with exact
  // comparisons, floating-point noise from the panel offset decided them, and the panel's preamplifier
  // instance placed R55, R56 and R6 differently from the standalone board.
  const fixture = (dx: number, dy: number) => [
    { type: "pcb_board", width: 40, height: 40, center: { x: dx, y: dy }, num_layers: 4 },
    ...[[1.55, 1.7], [0.15, 6.7], [6.1, 1.75], [3.35, 2.15]].flatMap(([x, y], i) => {
      const n = `R${i + 1}`
      return [
        { type: "source_component", source_component_id: `s${n}`, name: n },
        { type: "pcb_component", pcb_component_id: `p${n}`, source_component_id: `s${n}`, center: { x: x! + dx, y: y! + dy } },
        { type: "pcb_smtpad", pcb_smtpad_id: `pad${n}`, pcb_component_id: `p${n}`, layer: "top", shape: "rect", x: x! + dx, y: y! + dy, width: 1.2, height: 1.2 },
        { type: "pcb_silkscreen_text", pcb_silkscreen_text_id: `t${n}`, layer: "top", font_size: 1.8, text: n, pcb_component_id: `p${n}`, anchor_position: { x: x! + dx, y: y! + dy }, anchor_alignment: "center", ccw_rotation: 0 },
      ]
    }),
  ]
  const placed = (dx: number, dy: number) =>
    normalizeSilkscreen(fixture(dx, dy)).circuitJson
      .filter((e: any) => e.type === "pcb_silkscreen_text")
      .map((e: any) => [e.text, (e.anchor_position.x - dx).toFixed(6), (e.anchor_position.y - dy).toFixed(6), e.ccw_rotation])

  test("the same board at three panel offsets places every refdes identically", () => {
    for (const [dx, dy] of [[-39.85, 11.75], [48.3, -62.75], [13.37, -7.77]]) expect(placed(dx!, dy!)).toEqual(placed(0, 0))
  })
})

// ─────────────────────────────── silk circles ────────────────────────────────
// The writer prints a dot as a circle by itself, so the dot's path form is not
// for drawing: it is what puts the dot in the clearance audit and makes it a hard
// placer obstacle (with the circle left in place, the dot tests here and the
// relaxed-pass dot test above fail). Neither form is ever clipped.
describe("pin-1 dots become 48-gon paths, never clipped, never covered", () => {
  const board = { type: "pcb_board", width: 40, height: 40, center: { x: 0, y: 0 }, num_layers: 4 }
  const pad = (x: number) => ({ type: "pcb_smtpad", pcb_smtpad_id: "p1", layer: "top", shape: "rect", x, y: 0, width: 1, height: 0.3 })
  const dot = (x: number, y: number) => ({
    type: "pcb_silkscreen_circle", pcb_silkscreen_circle_id: "d1", layer: "top", center: { x, y }, radius: 0.075, stroke_width: 0.3,
  })
  const DOT_INK = 0.075 + 0.3 / 2
  const dotAtGap = (gap: number) => dot(-0.5 - gap - DOT_INK, 0) // left of a pad whose left edge is x = -0.5
  const silkDraws = (cj: any[]) => {
    const g: string = stringifyGerberCommandLayers(convertCircuitJsonToGerberCommands(cj as any)).F_SilkScreen
    return { apertures: [...g.matchAll(/%ADD\d+C,([\d.]+)\*%/g)].map((m) => m[1]), draws: [...g.matchAll(/X-?\d+Y-?\d+D0[12]/g)].map((m) => m[0]) }
  }

  test("a dot converts to a 48-gon path and is not clipped on either run", () => {
    // gap 0.20: inside the 0.25 clip clearance, so an ordinary path here would be cut
    const first = normalizeSilkscreen([board, pad(0), dotAtGap(0.2)])
    const second = normalizeSilkscreen(prefixIds(first.circuitJson, "A1__")) // the panel's re-run
    for (const { circuitJson, stats } of [first, second]) {
      const path: any = circuitJson.find((e: any) => e.type === "pcb_silkscreen_path")
      expect(path.route).toHaveLength(49)
      expect(path.stroke_width).toBe(0.3)
      expect(stats.pathsClipped + stats.pathsDropped).toBe(0)
      expect(stats.fixedLabelWarnings.filter((w) => w.includes("pin-1 dot"))).toHaveLength(1)
      expect(circuitJson.filter((e: any) => e.type === "pcb_silkscreen_circle")).toHaveLength(0)
    }
  })

  test("the writer draws the converted dot exactly as it draws the circle", () => {
    const circle = [board, pad(0), dotAtGap(0.2)]
    const converted = normalizeSilkscreen(structuredClone(circle)).circuitJson
    expect(silkDraws(converted)).toEqual(silkDraws(circle))
    expect(silkDraws(circle).apertures).toEqual(["0.300000"])
    expect(silkDraws(circle).draws).toHaveLength(49)
  })

  test("a dot 0.14 mm from a pad fails the export; 0.16 mm warns", () => {
    const hard = normalizeSilkscreen([board, pad(0), dotAtGap(0.14)]).stats
    expect(hard.fixedLabelConflicts).toHaveLength(1)
    expect(hard.fixedLabelConflicts[0]).toContain("JLC deletes silk")
    const soft = normalizeSilkscreen([board, pad(0), dotAtGap(0.16)]).stats
    expect(soft.fixedLabelConflicts).toEqual([])
    expect(soft.fixedLabelWarnings.filter((w) => w.includes("pin-1 dot"))).toHaveLength(1)
  })
})

describe("open silk rings are clamped, clipped and kept clear of the refdes", () => {
  // The EEUFR1E470B can (amplifier C31): Ø1.7 pads 5 mm apart, ring r 3.55 at the
  // writer's default stroke, which prints 0.150 mm from the pads' copper.
  const can = () => [
    { type: "pcb_board", width: 40, height: 40, center: { x: 0, y: 0 }, num_layers: 4 },
    { type: "source_component", source_component_id: "sc1", name: "C31" },
    { type: "pcb_component", pcb_component_id: "pc1", source_component_id: "sc1", center: { x: 0, y: 0 } },
    ...[-2.5, 2.5].map((x, i) => ({ type: "pcb_plated_hole", pcb_plated_hole_id: `ph${i}`, pcb_component_id: "pc1", shape: "circle", x, y: 0, outer_diameter: 1.7, hole_diameter: 0.9 })),
    { type: "pcb_silkscreen_circle", pcb_silkscreen_circle_id: "ring1", pcb_component_id: "pc1", layer: "top", center: { x: 0, y: 0 }, radius: 3.55 },
    { type: "pcb_silkscreen_text", pcb_silkscreen_text_id: "t1", pcb_component_id: "pc1", layer: "top", font_size: 1, text: "C31", anchor_position: { x: 0, y: 3 }, anchor_alignment: "center", ccw_rotation: 0 },
  ]

  test("the ring becomes paths at the stroke floor, cut at both lead exits, clear of the pads", () => {
    const { circuitJson, stats } = normalizeSilkscreen(can())
    const pieces = circuitJson.filter((e: any) => e.type === "pcb_silkscreen_path")
    expect(circuitJson.filter((e: any) => e.type === "pcb_silkscreen_circle")).toHaveLength(0)
    expect(pieces).toHaveLength(2)
    expect(stats.notes.some((n) => n.includes("silk ring on C31 (r 3.55, stroke 0.1)"))).toBe(true)
    for (const p of pieces) {
      expect(p.stroke_width).toBe(0.2)
      for (const q of p.route) expect(Math.min(Math.hypot(q.x + 2.5, q.y), Math.hypot(q.x - 2.5, q.y)) - 0.85 - 0.1).toBeGreaterThanOrEqual(0.25 - 1e-9)
    }
  })

  test("the can's refdes lands outside the ring's ink", () => {
    const { circuitJson } = normalizeSilkscreen(can())
    const e: any = circuitJson.find((x: any) => x.type === "pcb_silkscreen_text")
    const t = silkTextExtent(e), a = e.anchor_position
    const box = { minx: a.x + t.dx - t.hw, maxx: a.x + t.dx + t.hw, miny: a.y + t.dy - t.hh, maxy: a.y + t.dy + t.hh }
    expect(Math.hypot(Math.max(box.minx, 0, -box.maxx), Math.max(box.miny, 0, -box.maxy))).toBeGreaterThan(3.55 + 0.1)
  })
})

// ───────── v3: courtyards, ownership and specks, behind the board's switch ─────────
describe("v3 rules (silkscreenTextPosition: outside)", () => {
  const part = (n: string, x: number, y: number, yard?: number) => [
    { type: "source_component", source_component_id: `s${n}`, name: n },
    { type: "pcb_component", pcb_component_id: `p${n}`, source_component_id: `s${n}`, center: { x, y } },
    { type: "pcb_smtpad", pcb_smtpad_id: `pad${n}`, pcb_component_id: `p${n}`, layer: "top", shape: "rect", x, y, width: 1.2, height: 1.2 },
    { type: "pcb_silkscreen_text", pcb_silkscreen_text_id: `t${n}`, layer: "top", font_size: 1.2, text: n, pcb_component_id: `p${n}`, anchor_position: { x, y }, anchor_alignment: "center", ccw_rotation: 0 },
    ...(yard ? [{ type: "pcb_courtyard_rect", pcb_component_id: `p${n}`, layer: "top", center: { x, y }, width: yard, height: yard, ccw_rotation: 0 }] : []),
  ]
  const board = { type: "pcb_board", width: 60, height: 60, center: { x: 0, y: 0 }, num_layers: 4 }
  const box = (cj: any[], n: string) => {
    const e = cj.find((x) => x.type === "pcb_silkscreen_text" && x.text === n)
    const t = silkTextExtent(e), a = e.anchor_position
    return { minx: a.x + t.dx - t.hw, maxx: a.x + t.dx + t.hw, miny: a.y + t.dy - t.hh, maxy: a.y + t.dy + t.hh }
  }
  const gapTo = (b: any, x: number, y: number, h: number) =>
    Math.hypot(Math.max(x - h - b.maxx, b.minx - x - h, 0), Math.max(y - h - b.maxy, b.miny - y - h, 0))
  const inSquare = (b: any, x: number, y: number, h: number) => b.minx < x + h && b.maxx > x - h && b.miny < y + h && b.maxy > y - h

  test("every courtyard, the label's own included, is a hard obstacle", () => {
    // R1's long courtyard lies over the first spot outside C60's own; R1's copper is far away
    const r1Yard = { type: "pcb_courtyard_rect", pcb_component_id: "pR1", layer: "top", center: { x: 4, y: 4 }, width: 10, height: 1.2, ccw_rotation: 0 }
    const cj = () => [board, ...part("C60", 0, 0, 6), ...part("R1", 8, 4), r1Yard]
    expect(inSquare(box(normalizeSilkscreen(cj()).circuitJson, "C60"), 0, 0, 3)).toBe(true) // off: inside its own body
    const { circuitJson, stats } = normalizeSilkscreen(cj(), { outside: true })
    const b = box(circuitJson, "C60")
    expect([inSquare(b, 0, 0, 3), b.minx < 9 && b.maxx > -1 && b.miny < 4.6 && b.maxy > 3.4]).toEqual([false, false])
    expect(stats.textDropped).toBe(0)
  })

  test("a label lands only where its own part's copper is the nearest", () => {
    // R1's pad sits 0.3 mm beside the spot the old placer picks for C60, inside C60's 0.5 mm
    const alone = box(normalizeSilkscreen([board, ...part("C60", 0, 0)]).circuitJson, "C60")
    const r1 = { x: alone.maxx + 0.3 + 0.6, y: (alone.miny + alone.maxy) / 2 }
    const cj = () => [board, ...part("C60", 0, 0), ...part("R1", r1.x, r1.y)]
    const off = box(normalizeSilkscreen(cj()).circuitJson, "C60")
    expect(gapTo(off, r1.x, r1.y, 0.6)).toBeLessThan(gapTo(off, 0, 0, 0.6))
    const on = box(normalizeSilkscreen(cj(), { outside: true }).circuitJson, "C60")
    expect(gapTo(on, 0, 0, 0.6)).toBeLessThan(gapTo(on, r1.x, r1.y, 0.6))
  })

  test("clipped silk runs under 0.5 mm are dropped, longer runs kept", () => {
    const cj = () => [board, { type: "pcb_smtpad", pcb_smtpad_id: "p", layer: "top", shape: "rect", x: 0, y: 0, width: 1, height: 1 },
      { type: "pcb_silkscreen_path", pcb_silkscreen_path_id: "s", layer: "top", stroke_width: 0.2, route: [{ x: -1.2, y: 0 }, { x: 4, y: 0 }] }]
    const runs = (o: any) => normalizeSilkscreen(cj(), o).circuitJson.filter((e: any) => e.type === "pcb_silkscreen_path").length
    expect([runs({}), runs({ outside: true })]).toEqual([2, 1])
  })

  test("off, per panel instance, the output is the board's own", () => {
    expect([`<board pcbStyle={{ silkscreenTextPosition: "outside" }}>`, `<board width="3mm">`].map(boardSilkOutside)).toEqual([true, false])
    const fixture = (dx: number) => [board, ...part("C60", dx, 0, 6), ...part("R1", dx + 2.35, 1.47)]
    const plain = normalizeSilkscreen(prefixIds(fixture(20), "PR__")).circuitJson
    const panel = normalizeSilkscreen([...prefixIds(fixture(-20), "A1__"), ...prefixIds(fixture(20), "PR__")], {
      outside: (id) => id.startsWith("A1__"),
    }).circuitJson
    const pr = (cj: any[]) => cj.filter((e) => e.type === "pcb_silkscreen_text" && e.pcb_component_id?.startsWith("PR__"))
    expect(pr(panel)).toEqual(pr(plain))
    expect(inSquare(box(panel.filter((e) => e.pcb_component_id?.startsWith("A1__")), "C60"), -20, 0, 3)).toBe(false)
  })
})
