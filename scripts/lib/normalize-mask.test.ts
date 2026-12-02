import { describe, expect, test } from "bun:test"
import { expandPillMaskMargins, maskOpeningShortfalls, normalizeMask, normalizeMaskDetailed } from "./normalize-mask"

// Minimal F_Mask carrying the two Ø3.2 NPTH corner openings as the writer emits
// them for the power-supply board: aperture == drill diameter (zero pull-back).
const NPTH_MASK = `%TF.GenerationSoftware,tscircuit,circuit-json-to-gerber,0.0.125*%
%FSLAX46Y46*%
%MOMM*%
G01*
%LPD*%
G75*
G04 aperture START LIST*
%ADD38C,3.200000*%
%TD*%
G04 aperture END LIST*
D38*
X-42000000Y-32000000D03*
D38*
X-20000000Y033000000D03*
M02*`

const NPTH_CJ = [
  { type: "pcb_board", num_layers: 4 },
  { type: "pcb_hole", hole_shape: "circle", hole_diameter: 3.2, x: -42, y: -32 },
  { type: "pcb_hole", hole_shape: "circle", hole_diameter: 3.2, x: -20, y: 33 },
]

// One J_USB shield pill as writer 0.0.126 opens it with no margin: one O flash equal
// to the copper.
const PILL_MASK = (opening: string) => `%FSLAX46Y46*%
%MOMM*%
G04 aperture START LIST*
%ADD10O,${opening}*%
G04 aperture END LIST*
D10*
X-18400046Y001650110D03*
M02*`

const PILL_HOLE = {
  type: "pcb_plated_hole",
  shape: "pill",
  x: -18.400046,
  y: 1.65011,
  outer_width: 1.499997,
  outer_height: 1.1999976,
  hole_width: 0.9095994,
  hole_height: 0.6096,
  ccw_rotation: 180,
}
const PILL_CJ = [{ type: "pcb_board", num_layers: 4 }, PILL_HOLE]

describe("normalizeMask — NPTH class", () => {
  test("expands each NPTH opening to drill + 0.296 mm (JLC 0.148/side) and repoints its select", () => {
    const { gbr, stats } = normalizeMaskDetailed(NPTH_MASK, NPTH_CJ, "top")
    expect(stats.npthExpanded).toBe(2)
    // new expanded aperture defined (next free code after 38)
    expect(gbr).toContain("%ADD39C,3.496000*%")
    // injected right after the aperture list
    expect(gbr).toContain("G04 aperture END LIST*\n%ADD39C,3.496000*%")
    // both flashes now select the expanded aperture; none still select D38
    expect(gbr).toContain("D39*\nX-42000000Y-32000000D03*")
    expect(gbr).toContain("D39*\nX-20000000Y033000000D03*")
    expect(gbr).not.toContain("D38*")
    // flash coordinates themselves untouched
    expect(gbr).toContain("X-42000000Y-32000000D03*")
    // the pre-expansion D38 circle def is now orphaned by this pass → removed
    expect(stats.droppedOrphanApertures).toBe(1)
    expect(gbr).not.toContain("%ADD38C,3.200000*%")
    expect(stats.failures).toEqual([])
    expect(maskOpeningShortfalls(NPTH_MASK, NPTH_CJ)).toHaveLength(2)
  })

  test("idempotent", () => {
    const once = normalizeMask(NPTH_MASK, NPTH_CJ, "top")
    expect(normalizeMask(once, NPTH_CJ, "top")).toBe(once)
  })
})

describe("pill plated holes", () => {
  test("get a 0.06 mm soldermask margin before the writer, idempotently", () => {
    const circle = { type: "pcb_plated_hole", shape: "circle", outer_diameter: 1.6, hole_diameter: 1 }
    const once = expandPillMaskMargins([...PILL_CJ, circle])
    expect(once.pillsExpanded).toBe(1)
    expect(once.circuitJson[1].soldermask_margin).toBe(0.06)
    expect(once.circuitJson[2]).toBe(circle)
    expect(expandPillMaskMargins(once.circuitJson).circuitJson).toEqual(once.circuitJson)
  })

  test("an opening equal to the copper is a shortfall; 1.62 x 1.32 mm passes", () => {
    expect(maskOpeningShortfalls(PILL_MASK("1.499997X1.199998"), PILL_CJ)).toHaveLength(1)
    expect(maskOpeningShortfalls(PILL_MASK("1.619997X1.319998"), PILL_CJ)).toEqual([])
  })

  test("a pill with no opening at its centre is a shortfall", () => {
    const moved = [{ type: "pcb_board" }, { ...PILL_HOLE, x: 0 }]
    expect(maskOpeningShortfalls(PILL_MASK("1.619997X1.319998"), moved)[0]).toContain("no opening")
  })

  test("normalizeMaskDetailed fails a copper-sized pill opening", () => {
    const { stats } = normalizeMaskDetailed(PILL_MASK("1.499997X1.199998"), PILL_CJ, "top")
    expect(stats.failures).toHaveLength(1)
  })
})

describe("normalizeMask — no-op", () => {
  test("board with no NPTH → byte-identical", () => {
    const cj = [{ type: "pcb_board", num_layers: 4 }]
    expect(normalizeMask(NPTH_MASK, cj, "top")).toBe(NPTH_MASK)
    expect(normalizeMask(PILL_MASK("1.619997X1.319998"), PILL_CJ, "top")).toBe(PILL_MASK("1.619997X1.319998"))
  })

  test("bottom layer treated identically to top (through-holes)", () => {
    const top = normalizeMask(NPTH_MASK, NPTH_CJ, "top")
    const bottom = normalizeMask(NPTH_MASK, NPTH_CJ, "bottom")
    expect(bottom).toBe(top)
  })
})
