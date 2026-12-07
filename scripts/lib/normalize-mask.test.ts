import { describe, expect, test } from "bun:test"
import { maskOpeningShortfalls } from "./normalize-mask"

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

describe("NPTH openings", () => {
  test("an opening at the drill diameter is a shortfall; drill + 0.296 mm passes", () => {
    expect(maskOpeningShortfalls(NPTH_MASK, NPTH_CJ)).toHaveLength(2)
    const expanded = NPTH_MASK.replace("%ADD38C,3.200000*%", "%ADD38C,3.496000*%")
    expect(maskOpeningShortfalls(expanded, NPTH_CJ)).toEqual([])
  })
})

describe("pill plated holes", () => {
  test("an opening equal to the copper is a shortfall; 1.62 x 1.32 mm passes", () => {
    expect(maskOpeningShortfalls(PILL_MASK("1.499997X1.199998"), PILL_CJ)).toHaveLength(1)
    expect(maskOpeningShortfalls(PILL_MASK("1.619997X1.319998"), PILL_CJ)).toEqual([])
  })

  test("a pill with no opening at its centre is a shortfall", () => {
    const moved = [{ type: "pcb_board" }, { ...PILL_HOLE, x: 0 }]
    expect(maskOpeningShortfalls(PILL_MASK("1.619997X1.319998"), moved)[0]).toContain("no opening")
  })

})

test("a board with no through-hole mask rule has no shortfall", () => {
  expect(maskOpeningShortfalls(NPTH_MASK, [{ type: "pcb_board", num_layers: 4 }])).toEqual([])
})
