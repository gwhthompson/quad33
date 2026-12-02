import { describe, expect, test } from "bun:test"
import { MARK_NAME_PREFIX, markPcbComponentIds, normalizePaste, pasteCoverageGaps } from "./normalize-paste"

// Copper identity marks:
// <CopperMark> emits the drawing number + QUAD 33 knockout plate as polygon
// smtpads on a chip named MARK<n>. They are etch artwork — no part is placed on
// them — so they must be exempt from BOTH the rule-5 polygon-paste synthesis and
// the `pad-no-paste` hard census that consumes pasteCoverageGaps.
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

  test("rule 5 synthesizes no paste for mark pads, but still pastes real lands", () => {
    const { circuitJson, stats } = normalizePaste(fixture())
    const pasteFor = (padId: string) =>
      circuitJson.filter((e: any) => e.type === "pcb_solder_paste" && e.pcb_smtpad_id === padId)
    expect(pasteFor("pad_mark_a")).toHaveLength(0)
    expect(pasteFor("pad_mark_b")).toHaveLength(0)
    expect(pasteFor("pad_u1_1").length).toBeGreaterThan(0)
    expect(stats.exemptMarkPads).toBe(2)
  })

  test("stray paste on a mark pad is removed (defensive rule 3b)", () => {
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
    const { circuitJson, stats } = normalizePaste(cj)
    expect(stats.droppedMark).toBe(1)
    expect(circuitJson.some((e: any) => e.pcb_solder_paste_id === "ps_stray")).toBe(false)
  })

  test("pad-no-paste census passes mark pads and still catches an unpasted land", () => {
    const gaps = pasteCoverageGaps(fixture())
    expect(gaps.map((g) => g.padId)).toEqual(["pad_u1_1"])
    // …and after the corrector runs, the census is clean.
    const { circuitJson } = normalizePaste(fixture())
    expect(pasteCoverageGaps(circuitJson)).toHaveLength(0)
  })

  test("exemption is idempotent across a second CAM pass (panel's re-run)", () => {
    const once = normalizePaste(fixture()).circuitJson
    const twice = normalizePaste(once)
    const paste = (cj: any[]) =>
      JSON.stringify(
        cj
          .filter((e: any) => e.type === "pcb_solder_paste")
          .sort((a: any, b: any) => String(a.pcb_solder_paste_id).localeCompare(String(b.pcb_solder_paste_id))),
      )
    expect(paste(twice.circuitJson)).toBe(paste(once))
    expect(twice.stats.droppedMark).toBe(0)
    expect(twice.stats.exemptMarkPads).toBe(2)
  })
})

// Rules 5 and 5b own polygon and rotated-pill lands: core pastes both at its 0.7 default, and the
// pass must replace that aperture. K52 (CPC1117N, IXYS's 0.60 × 1.54 mm obround land, turned 90°)
// carries core's 0.42 × 1.078 mm pill, 49 % of the land.
const pillFixture = () => [
  { type: "source_component", source_component_id: "sc_k52", name: "K52" },
  { type: "pcb_component", pcb_component_id: "pc_k52", source_component_id: "sc_k52" },
  { type: "pcb_smtpad", pcb_smtpad_id: "pad_k52_1", pcb_component_id: "pc_k52", layer: "top",
    shape: "rotated_pill", x: 1, y: 2, width: 0.6, height: 1.54, radius: 0.3, ccw_rotation: 90 },
  { type: "pcb_solder_paste", pcb_solder_paste_id: "ps_core_k52_1", pcb_component_id: "pc_k52", pcb_smtpad_id: "pad_k52_1",
    layer: "top", shape: "rotated_pill", x: 1, y: 2, width: 0.42, height: 1.078, radius: 0.21, ccw_rotation: 90 },
]

describe("rotated-pill lands (rule 5b)", () => {
  test("core's aperture is replaced by one rect, long axis along the turned pill, corners inside its round ends", () => {
    expect(pasteCoverageGaps(pillFixture()).map((g) => g.coverage.toFixed(2))).toEqual(["0.49"])
    const { circuitJson, stats } = normalizePaste(pillFixture())
    const paste = circuitJson.filter((e: any) => e.type === "pcb_solder_paste")
    expect(stats.replacedCore).toBe(1)
    expect(stats.synthesizedPill).toBe(1)
    expect(stats.failures).toEqual([])
    expect(paste).toHaveLength(1)
    const p: any = paste[0]
    expect(p.shape).toBe("rect")
    expect([p.x, p.y]).toEqual([1, 2])
    expect(p.height).toBeCloseTo(0.54, 6) // 0.90 × the 0.6 mm pill width
    // corner (len/2, 0.27) must lie inside the 0.3 mm end radius centred 0.47 mm out
    expect(Math.hypot(p.width / 2 - 0.47, p.height / 2)).toBeLessThanOrEqual(0.3 + 1e-9)
    expect(p.width).toBeGreaterThan(1.2)
    expect(pasteCoverageGaps(circuitJson)).toHaveLength(0)
  })

  test("are regenerated identically on a second CAM pass (the panel's re-run)", () => {
    const once = normalizePaste(pillFixture()).circuitJson
    const twice = normalizePaste(once)
    const paste = (cj: any[]) => JSON.stringify(cj.filter((e: any) => e.type === "pcb_solder_paste"))
    expect(paste(twice.circuitJson)).toBe(paste(once))
    expect(twice.stats.replacedCore).toBe(0)
  })
})

describe("polygon lands (rule 5)", () => {
  test("core's inset polygon aperture is replaced by slabs that re-form the land", () => {
    const cj: any[] = fixture()
    cj.push({ type: "pcb_solder_paste", pcb_solder_paste_id: "ps_core_u1", pcb_component_id: "pc_u1", pcb_smtpad_id: "pad_u1_1",
      layer: "top", shape: "polygon", points: square(10, 0, 1.15 * 0.7) })
    expect(pasteCoverageGaps(cj).map((g) => g.padId)).toEqual(["pad_u1_1"])
    const { circuitJson, stats } = normalizePaste(cj)
    expect(stats.replacedCore).toBe(1)
    const paste = circuitJson.filter((e: any) => e.type === "pcb_solder_paste" && e.pcb_smtpad_id === "pad_u1_1")
    expect(paste.every((e: any) => String(e.pcb_solder_paste_id).startsWith("paste_synth_polygon"))).toBe(true)
    expect(pasteCoverageGaps(circuitJson)).toHaveLength(0)
  })
})

describe("stats.failures", () => {
  test("names a pad the policy leaves under the coverage floor", () => {
    const tilted = pillFixture().map((e: any) => (e.type === "pcb_smtpad" ? { ...e, ccw_rotation: 45 } : e))
    const { stats } = normalizePaste(tilted)
    expect(stats.failures).toHaveLength(1)
    expect(stats.failures[0]).toContain("K52")
  })
})
