import { describe, expect, test } from "bun:test"
import { MARK_NAME_PREFIX, markPcbComponentIds, normalizePaste, pasteCoverageGaps } from "./normalize-paste"

// Copper identity marks:
// <CopperMark> emits the drawing number + QUAD 33 knockout plate as polygon
// smtpads on a chip named MARK<n>. They are etch artwork — no part is placed on
// them — so they must be exempt from the `pad-no-paste` hard census that
// consumes pasteCoverageGaps.
//
// The fixture keeps one ordinary polygon land (a TPSM82913-style B0QFN corner
// land) alongside the mark, so every assertion below
// proves the exemption is KEYED, not a blanket polygon-pad amnesty.

const square = (cx: number, cy: number, s: number) => [
  { x: cx - s / 2, y: cy - s / 2 },
  { x: cx + s / 2, y: cy - s / 2 },
  { x: cx + s / 2, y: cy + s / 2 },
  { x: cx - s / 2, y: cy + s / 2 },
]

const fixture = () => [
  { type: "source_component", source_component_id: "sc_mark", name: "MARK1" },
  { type: "pcb_component", pcb_component_id: "pc_mark", source_component_id: "sc_mark" },
  // one letter stroke + one knockout-plate slab
  { type: "pcb_smtpad", pcb_smtpad_id: "pad_mark_a", pcb_component_id: "pc_mark", layer: "top", shape: "polygon", points: square(0, 0, 1.2) },
  { type: "pcb_smtpad", pcb_smtpad_id: "pad_mark_b", pcb_component_id: "pc_mark", layer: "top", shape: "polygon", points: square(3, 0, 2.0) },
  // ordinary polygon land that MUST still be pasted + censused
  { type: "source_component", source_component_id: "sc_u1", name: "U1" },
  { type: "pcb_component", pcb_component_id: "pc_u1", source_component_id: "sc_u1" },
  { type: "pcb_smtpad", pcb_smtpad_id: "pad_u1_1", pcb_component_id: "pc_u1", layer: "top", shape: "polygon", points: square(10, 0, 1.15) },
]

describe("MARK* copper identity marks", () => {
  test("markPcbComponentIds keys on the component-name prefix", () => {
    const ids = markPcbComponentIds(fixture())
    expect([...ids]).toEqual(["pc_mark"])
    expect(MARK_NAME_PREFIX).toBe("MARK")
  })

  test("stray paste on a mark pad fails the pass (rule 3b)", () => {
    const cj: any[] = fixture()
    cj.push({
      type: "pcb_solder_paste",
      pcb_solder_paste_id: "ps_stray",
      shape: "rect",
      layer: "top",
      x: 0,
      y: 0,
      width: 1.2,
      height: 1.2,
      pcb_component_id: "pc_mark",
      pcb_smtpad_id: "pad_mark_a",
    })
    const { stats } = normalizePaste(cj)
    expect(stats.failures.filter((f) => f.includes("copper-mark pad pad_mark_a"))).toHaveLength(1)
  })

  test("pad-no-paste census passes mark pads and still catches an unpasted land", () => {
    const gaps = pasteCoverageGaps(fixture())
    expect(gaps.map((g) => g.padId)).toEqual(["pad_u1_1"])
  })
})

const rectPadWithPaste = (padId: string, pcbComponentId: string) => [
  { type: "pcb_smtpad", pcb_smtpad_id: padId, pcb_component_id: pcbComponentId, layer: "top", shape: "rect", x: 0, y: 0, width: 1, height: 2 },
  { type: "pcb_solder_paste", pcb_solder_paste_id: "ps_stray", pcb_smtpad_id: padId, pcb_component_id: pcbComponentId,
    layer: "top", shape: "rect", x: 0, y: 0, width: 1, height: 2 },
]

describe("pads that never take paste", () => {
  test("paste on a gold-finger pad fails the pass (rule 3)", () => {
    const { stats } = normalizePaste([
      { type: "source_component", source_component_id: "sc_j1", name: "J1" },
      { type: "pcb_component", pcb_component_id: "pc_j1", source_component_id: "sc_j1" },
      ...rectPadWithPaste("pad_j1_a1", "pc_j1"),
    ])
    expect(stats.failures.filter((f) => f.includes("gold-finger pad pad_j1_a1"))).toHaveLength(1)
  })

  test("paste on a test-point pad fails the pass (R6.0)", () => {
    const { stats } = normalizePaste([
      { type: "source_component", source_component_id: "sc_tp1", name: "TP1", ftype: "simple_test_point" },
      { type: "pcb_component", pcb_component_id: "pc_tp1", source_component_id: "sc_tp1" },
      ...rectPadWithPaste("pad_tp1", "pc_tp1"),
    ])
    expect(stats.failures.filter((f) => f.includes("test-point pad pad_tp1"))).toHaveLength(1)
  })
})

// K52 (CPC1117N, IXYS's 0.60 × 1.54 mm obround land, turned 90°) at core's default carries a
// 0.42 × 1.078 mm pill, 49 % of the land.
const pillFixture = () => [
  { type: "source_component", source_component_id: "sc_k52", name: "K52" },
  { type: "pcb_component", pcb_component_id: "pc_k52", source_component_id: "sc_k52" },
  { type: "pcb_smtpad", pcb_smtpad_id: "pad_k52_1", pcb_component_id: "pc_k52", layer: "top",
    shape: "rotated_pill", x: 1, y: 2, width: 0.6, height: 1.54, radius: 0.3, ccw_rotation: 90 },
  { type: "pcb_solder_paste", pcb_solder_paste_id: "ps_core_k52_1", pcb_component_id: "pc_k52", pcb_smtpad_id: "pad_k52_1",
    layer: "top", shape: "rotated_pill", x: 1, y: 2, width: 0.42, height: 1.078, radius: 0.21, ccw_rotation: 90 },
]

describe("polygon and rotated-pill lands keep core's paste", () => {
  const withPolygonPaste = (scale: number) => [
    ...fixture(),
    { type: "pcb_solder_paste", pcb_solder_paste_id: "ps_core_u1", pcb_component_id: "pc_u1", pcb_smtpad_id: "pad_u1_1",
      layer: "top", shape: "polygon", points: square(10, 0, 1.15 * scale) },
  ]

  test("a polygon land pasted at solderPasteMargin={0} ships its paste unchanged", () => {
    const { circuitJson, stats } = normalizePaste(withPolygonPaste(1))
    expect(stats.failures).toEqual([])
    expect(circuitJson.filter((e: any) => e.type === "pcb_solder_paste")).toEqual(
      withPolygonPaste(1).filter((e: any) => e.type === "pcb_solder_paste"),
    )
  })

  test("a polygon land at core's default inset fails the coverage floor", () => {
    const { stats } = normalizePaste(withPolygonPaste(0.7))
    expect(stats.failures).toHaveLength(1)
    expect(stats.failures[0]).toContain("U1 pad pad_u1_1")
  })

  test("a rotated pill at core's default fails the coverage floor", () => {
    expect(pasteCoverageGaps(pillFixture()).map((g) => g.coverage.toFixed(2))).toEqual(["0.49"])
    const { stats } = normalizePaste(pillFixture())
    expect(stats.failures).toHaveLength(1)
    expect(stats.failures[0]).toContain("K52")
  })
})
