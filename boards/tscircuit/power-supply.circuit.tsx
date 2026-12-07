/**
 * Power supply M12032, lying flat in Quad's supply cage where the original board sat. It is the
 * only board that carries mains, and it supplies HT, 15 V, to the other cards and lights the
 * front-panel LED.
 *
 * In circuit order: J1 mains in, F1 fuse, RV1 varistor and CX1 100 nF across the fused line, T1 a
 * Talema 70013K 3.2 VA toroid, a bridge of four PMEG6030 Schottky diodes (D1 to D4) each with a
 * 150 Ω and 100 nF snubber, C5 1000 µF on HT_RAW, U1 a TPS7A4700 regulator set for 15 V, C7 47 µF
 * and C9 100 µF on HT2, and J2 to the loom, with R5 4.7 kΩ feeding the front-panel LED.
 *
 * Mains copper keeps to the west strip, as 0.6 mm top-layer traces and through-hole pads. Every pour
 * is clipped to x ≥ −15.6, so the copper planes stop 7.7 mm short of the nearest mains copper, and
 * T1's primary and secondary pin rows are 40.6 mm apart. Two 4BA nylon screws fix the board to the
 * cage's bushes at Quad's own spacing, 2⅜ by 1¼ inches, and it stands on nylon supports in the four
 * 3.2 mm holes. The pours are cut back round the east screw, by radii set per layer.
 *
 * Measured on the bench with 19.0 V fed to C5, J2 gave 14.986 V
 * (resources/build/psu-bench-test-2026-09-10.md). In simulation/spice/power-supply-regulator-headroom.cir the
 * regulator's input stays 3.4 V above its 15.1 V dropout floor at the heaviest load with the mains
 * 6 % low, against a 1 V gate. The board is hand-routed with routing disabled.
 */

import { powerSupplyWidth, powerSupplyHeight } from "./outlines"
import { TPS7A4700RGWR } from "../../imports/TPS7A4700RGWR/TPS7A4700RGWR"
import { Talema70013K } from "../../imports/Talema70013K"
import { A_0031_8201 } from "../../imports/A_0031_8201"
import { B72207S0271K101 } from "../../imports/B72207S0271K101"
import { B32921C3104M000 } from "../../imports/B32921C3104M000"
import { PMEG6030EVPX } from "../../imports/PMEG6030EVPX"
import { EEUFR1V101 } from "../../imports/EEUFR1V101"
import { EEUFR1V102 } from "../../imports/EEUFR1V102"
import { A_1_770166_0 } from "../../imports/A_1_770166_0"
import { M20_9990546 } from "../../imports/M20_9990546"
import { STITCH_VIAS as PSU_STITCH_VIAS } from "./generated/power-supply.stitch-vias"
import { PourStackUp4Layer } from "./pour-stackup"
import { LetteringText } from "./silk/lettering-text"
import { SILK } from "./silk/sizes"
import { CopperMark } from "./silk/copper-mark"
import { COPPER_MARK_PLACEMENTS } from "./silk/copper-mark-windows"

const JLC = {
  u10_1206: "C13585",   // Samsung CL31A106KBHNNNE 10 µF 50 V X5R 1206, C6
  u47_1206: "C403725",  // Murata GRM31CR61E476ME44L 47 µF 25 V X5R 1206, C7
  r4k7_0603: "C23162",  // Uni-Royal 0603WAF4701T5E 4.7 kΩ 1 % 0603, R5
  r150_0603: "C22808",  // Uni-Royal 0603WAF1500T5E 150 Ω 1 % 0603, R1 to R4
  u100n_0603: "C14663", // YAGEO CC0603KRX7R9BB104 100 nF X7R 50 V 0603, C1 to C4; keep the 50 V rating, for the snubbers' ringing
  u10_0603: "C96446",   // Samsung CL10A106MA8NRNC 10 µF 25 V X5R 0603, C8 on NR
} as const

/** The SELV pour ring. The pour is given `boardEdgeMargin="0mm"`, so this outline is exactly what is
 *  poured. */
const SELV_POUR_RECT = { west: -15.6, east: 44.0, south: -29.0, north: 29.0 }

/** The east 4BA screw, the centre of the pour relief. */
const EAST_SCREW = { x: 18, y: 26 }

/**
 * The SELV pour ring with a relief cut into its north edge round the east screw, so that no pour
 * copper lies under the screw's head or round its barrel. Each layer takes its own radius: the top
 * clears the head, the inner planes the barrel and the bottom a ⌀9 circle.
 *
 * The relief is a polygon circumscribing `radius`, so every edge midpoint is at exactly `radius` and
 * no part of the boundary comes closer; an inscribed polygon would fall short at each chord's
 * midpoint. One outline ring cannot hold an island, so the relief must break through the north
 * edge. The screw is 3.0 mm from that edge, which makes 3.0 the floor on every radius.
 */
const selvOutlineWithScrewRelief = (radius: number, facets = 32) => {
  const { west, east, south, north } = SELV_POUR_RECT
  const { x: cx, y: cy } = EAST_SCREW
  const rc = radius / Math.cos(Math.PI / facets)
  // Clockwise, so the arc runs east, south and west, in step with the ring's east-to-west run along
  // the north edge.
  const cw = Array.from({ length: facets }, (_, k) => {
    const a = (2 * Math.PI * (facets - 1 - k)) / facets
    return { x: cx + rc * Math.cos(a), y: cy + rc * Math.sin(a) }
  })
  const at = (i: number) => cw[i % cw.length]
  let entry = -1
  let exit = -1
  for (let i = 0; i < cw.length; i++) {
    if (at(i).y > north && at(i + 1).y <= north) entry = i
    if (at(i).y <= north && at(i + 1).y > north) exit = i
  }
  if (entry < 0 || exit < 0) {
    throw new Error(`screw relief r=${radius} does not breach y=${north}; a ring cannot hold an island`)
  }
  // Meet the north edge on a square shoulder: running the arc straight into the edge leaves a
  // knife-edge of copper under the etch floor, which check:copper's pour-neck rule rejects. Every
  // point of the vertical stub stays at least `radius` from the centre.
  const first = at(entry + 1)
  const last = at(exit)
  const arc = [{ x: first.x, y: north }]
  for (let i = entry + 1; ; i++) {
    arc.push(at(i))
    if (i % cw.length === exit) break
  }
  arc.push({ x: last.x, y: north })
  return [
    { x: west, y: south },
    { x: east, y: south },
    { x: east, y: north },
    ...arc,
    { x: west, y: north },
  ]
}

/**
 * Relief radii per layer, from the screw centre. δ = 0.175 mm is the screw's worst-case offset in
 * the east ⌀3.9 hole, (3.9 − 3.55) / 2.
 *   Top 3.475: the ⌀6.3 head's radius 3.15, plus δ, plus 0.15 margin.
 *   Inner 3.1: only the barrel, radius 1.95, has to clear, and 3.1 is the smallest radius above the
 *   3.0 floor.
 *   Bottom 4.825: a ⌀9 circle, radius 4.5, plus δ, plus 0.15 margin.
 * Everything here is SELV, so the 2.5 mm mains clearance does not apply.
 */
const SELV_POUR_OUTLINE_TOP = selvOutlineWithScrewRelief(3.475)
const SELV_POUR_OUTLINE_INNER = selvOutlineWithScrewRelief(3.1)
const SELV_POUR_OUTLINE_BOTTOM = selvOutlineWithScrewRelief(4.825)

export const PowerSupplyBoard = () => (
  <board
    width={powerSupplyWidth}
    height={powerSupplyHeight}
    borderRadius="2mm"
    layers={4}
    pcbStyle={{ viaPadDiameter: "0.55mm", viaHoleDiameter: "0.2mm" }}
    routingDisabled
    isViaInPadAllowed
    defaultTraceWidth="0.3mm"
    minTraceWidth="0.15mm"
  >
    {/* Every net is an explicit trace. Power and GND pads reach the inner planes through the stitch
        vias in PourStackUp4Layer and the outer GND pours. */}

    {/* The mains nets are made by their traces alone: keeping the mains pins out of `connections`
        leaves the drawn traces as their only connectivity. */}
    <net name="HT_RAW" isPowerNet />
    <net name="GND" isGroundNet />

    {/* Two A4 schematic sheets, one per functional block, read west to east.
        The first carries everything up to the unregulated HT_RAW rail; the
        second the regulator and the loom header. The only nets that cross
        between them are the HT_RAW and GND rails, which are labelled on both.
        Each sheet's net labels are nested in its <schematicsheet> below,
        because a net label takes its sheet from its parent. */}

    {/* Primary (230 V) zone: the west corridor, beside T1's primary pins. J1, F1, CX1 and RV1 stand
        in rows from south to north, inside T1's ±22.35 mm y band. With F1 second in the order, the
        live feed is one straight vertical between neighbouring rows and only the neutral has to
        pass a row. Mains copper stays inside the band, except the neutral's run along the south
        strip. Every mains trace is 0.6 mm on the top layer. */}

    {/* J1, the mains inlet, is a TE Mini Universal MATE-N-LOK header; the loom's mains leads are
        crimped into its plug. Its pcbX puts the live pin in F1's pin column, so the live feed is one
        straight vertical. TE fixes the 4.14 mm pitch and the drill, so the live and neutral pads are
        1.94 mm apart, under check:copper's 2.5 mm mains floor at any buildable pad size; TE rates
        the part for 600 V. The ⌀3.18 hole beside the pads takes the housing's nylon locating peg,
        not a screw. The neutral pad is 1.76 mm from it, and the neutral traces are routed so that
        the pad, not a trace, is the nearest copper to it. */}
        <A_1_770166_0 name="J1" pcbX={-36.25} pcbY={-19.306} pcbRotation="270deg"
      schX={-19.3} schY={-0.7} schWidth={1.2} schHeight={1.0} schSheetName="SUPPLY"
      schPinStyle={{ N: { marginTop: 0.4 } }}
      schPinArrangement={{
        rightSide: { pins: ["L", "N"], direction: "top-to-bottom" },
      }} />

    {/* F1, a Schurter OGN 5 × 20 mm fuse holder, stands vertical. Its pcbX holds its pin column on
        J1's live pin, so the unfused live is one straight vertical from J1. */}
        <A_0031_8201 name="F1" pcbX={-32.48} pcbY={-2.8256} pcbRotation="270deg"
      currentRating="32mA" voltageRating="250V"
      schX={-17.6} schY={0.33} schRotation={90} schSheetName="SUPPLY" />

    {/* CX1, a TDK B32921 X2 capacitor across the fused live and the neutral, after the fuse so that
        a capacitor failure blows it. Its 10 mm lead pitch is the live-to-neutral spacing here, and
        the part is X2-approved for that service. */}
    {/* Schematic: a vertical rung between the FUSED_L rail (pin2, up) and the
        N rail (pin1, down), so the X2 cap's L-N shunting reads by shape. */}
    {/* CX1 lies horizontal, a tight fit between the west board edge and T1's courtyard: check both
        gaps before moving it east or west. */}
    <B32921C3104M000 name="CX1" pcbX={-35} pcbY={13.0706} pcbRotation="0deg"
      schX={-16.6} schY={-0.15} schRotation={90} schSheetName="SUPPLY" />

    {/* RV1, the varistor, across the fused live and the neutral beside CX1. */}
    {/* Schematic: a second live-to-neutral rung beside CX1, pin 1 the fused live up and pin 2 the
        neutral down. */}
    {/* RV1 lies flat, its pins on a diagonal. Its x puts the neutral pin on CX1.pin1's column, so
        that link is one straight vertical; the two links between CX1 and RV1 cost one bend between
        them at any x, so this one is the straight one. Its y puts the fused-live pin on T1.pin6's
        row, so the transformer feed is one straight run east. */}
    <B72207S0271K101 name="RV1" pcbX={-37.5006} pcbY={19.479006} pcbRotation="180deg"
      schX={-15.35} schY={0} schWidth={0.6} schHeight={0.4} schSheetName="SUPPLY"
      schPinArrangement={{
        topSide: { pins: ["pin1"], direction: "left-to-right" },
        bottomSide: { pins: ["pin2"], direction: "left-to-right" },
      }} />

    {/* T1, a Talema 70013K 3.2 VA encapsulated toroid, 44.7 mm square, turned −90° so its primary
        column faces west and its secondary column east. */}
    {/* Schematic: primary on the left and secondary on the right, so the sheet reads from mains to
        rectifier left to right. schWidth and schHeight are set because the default body overprints
        the left and right pin names. */}
        <Talema70013K name="T1" pcbX={-4.1} pcbY={0} pcbRotation="-90deg"
      schX={-11.8} schY={0} schWidth={2.3} schHeight={2.4} schSheetName="SUPPLY"
      schPinArrangement={{
        leftSide: { pins: ["PRI_L", "PRI_J1", "PRI_J2", "PRI_N"], direction: "top-to-bottom" },
        rightSide: { pins: ["SEC_A1", "SEC_A2", "SEC_B1", "SEC_B2"], direction: "top-to-bottom" },
      }}
      schPinStyle={{
        PRI_J1: { marginTop: 0.6 },
        PRI_J2: { marginTop: 0.2 },
        PRI_N: { marginTop: 0.6 },
        SEC_A2: { marginTop: 0.2 },
        SEC_B1: { marginTop: 0.2 },
        SEC_B2: { marginTop: 0.2 },
      }} />

    {/* Primary routes, top layer, 0.6 mm. A pcbPath is in its from-component's frame, turned with
        it. */}

    {/* The unfused live: J1 to F1, one straight vertical, which holds only while J1's live pin and
        F1 share a column. */}
    <trace name="J1.pin1--F1.pin2" from=".J1 > .pin1" to=".F1 > .pin2" thickness="0.6mm"
      pcbPath={[
        { x: 0, y: 3.77 },
      ]} />

    {/* The fused live from F1 to CX1: one exact 45° off the fuse pad, then straight north into
        CX1.pin2, so that the pad is entered square. The 45° is set by the x offset between F1's pin
        column and CX1.pin2. */}
    <trace name="F1.pin1--CX1.pin2" from=".F1 > .pin1" to=".CX1 > .pin2" thickness="0.6mm"
      pcbPath={[
        { x: -11.249914, y: 0 },
        { x: -13.729914, y: 2.48 },
        { x: -15.8962, y: 2.48 },
      ]} />

    {/* The fused live from CX1 to RV1: a short run west, then one 45° into RV1.pin1. The short run
        is taken at CX1's end, inside the pad, so that it does not lie over the RV1-to-T1 run that
        leaves RV1.pin1 along the same row. */}
    <trace name="CX1.pin2--RV1.pin1" from=".CX1 > .pin2" to=".RV1 > .pin1" thickness="0.6mm"
      pcbPath={[
        { x: 4.99999, y: 0 },
        { x: 4.70813, y: 0 },
        { x: -0.00127, y: 4.7094 },
      ]} />

    {/* The fused live into T1.pin6, straight east from RV1.pin1. T1's primary pins must be entered
        level: any 45° line into one passes its neighbour, a different mains net 5.08 mm along the
        column, at 3.59 mm, under the 3.9 mm that the pad, a 0.6 mm trace and the 2.5 mm floor
        need. */}
    <trace name="RV1.pin1--T1.pin6" from=".RV1 > .pin1" to=".T1 > .pin6" thickness="0.6mm"
      pcbPath={[
        { x: -2.49936, y: 1.699006 },
      ]} />

    {/* The neutral into T1.pin3: south from J1, east along the south strip at y −23.5, and north
        into the pin, entered square for the reason above. The straight line from J1.pin2 would pass
        J1's live pad. The east leg passes under the L and N labels; ink over a masked trace is not
        a finding. */}
    <trace name="J1.pin2--T1.pin3" from=".J1 > .pin2" to=".T1 > .pin3" thickness="0.6mm"
      pcbPath={[
        { x: 0, y: -0.37 },
        { x: 4.194, y: -0.37 },
        { x: 4.194, y: 11.83 },
      ]} />

    {/* The neutral track from J1 to CX1: north on J1.pin2's own column, then one 45° into
        CX1.pin1. It passes 3.405 mm from the west hole's wall, over the 2.5 mm mains floor, and it
        cannot move east without leaving J1.pin2's column. Do not add a jog round the hole. */}
    <trace name="J1.pin2--CX1.pin1" from=".J1 > .pin2" to=".CX1 > .pin1" thickness="0.6mm"
      pcbPath={[
        { x: 0, y: -0.37 },
        { x: -28.9966, y: -0.37 },
        { x: -32.3766, y: -3.75 },
      ]} />

    {/* The neutral from RV1 to CX1: one straight vertical, because RV1's x puts its pin 2 on
        CX1.pin1's column. */}
    <trace name="RV1.pin2--CX1.pin1" from=".RV1 > .pin2" to=".CX1 > .pin1" thickness="0.6mm"
      pcbPath={[
        { x: 2.49936, y: -1.699006 },
      ]} />

    {/* The 230 V series jumper between primary pins 5 and 4 (Talema catalogue p. 23). */}
    <trace name="T1.pin5--T1.pin4" from=".T1 > .pin5" to=".T1 > .pin4" thickness="0.6mm"
      pcbPath={[
        { x: -12.7, y: -20.32 },
        { x: 12.7,  y: -20.32 },
      ]} />

    {/* The secondary parallel jumpers, 14 to 12 and 13 to 11, with the output on 14 and 13 (Talema
        catalogue p. 23). Each detours round the other pair's pins, and both stay clear of the two
        straight feeds east, so nothing crosses. */}
    <trace name="T1.pin14--T1.pin12" from=".T1 > .pin14" to=".T1 > .pin12" thickness="0.6mm"
      pcbPath={[
        { x: -20.32, y: 20.32 },
        { x: -18.5,  y: 18.5 },
        { x: 13.42,  y: 18.5 },
        { x: 15.24,  y: 20.32 },
      ]} />
    <trace name="T1.pin13--T1.pin11" from=".T1 > .pin13" to=".T1 > .pin11" thickness="0.6mm"
      pcbPath={[
        { x: -15.24, y: 20.32 },
        { x: -13.56, y: 22 },
        { x: 18.64,  y: 22 },
        { x: 20.32,  y: 20.32 },
      ]} />

    {/* The secondary feeds to the bridge: each a straight run east from an outer secondary pin, 14
        or 11, into its bank's snubber resistor. Pins 13 and 11 are one node through the jumper. The
        current between the two banks runs in the GND and HT_RAW inner planes, which lie close
        together, so the loop between the banks encloses little area. */}
    <trace name="T1.pin14--R1.pin1" from=".T1 > .pin14" to=".R1 > .pin1" thickness="0.6mm"
      pcbPath={[
        { x: -20.32, y: 20.32 },
        { x: -20.32, y: 24.64 },
      ]} />
    <trace name="T1.pin11--R4.pin1" from=".T1 > .pin11" to=".R4 > .pin1" thickness="0.6mm"
      pcbPath={[
        { x: 20.32, y: 20.32 },
        { x: 20.32, y: 24.64 },
      ]} />

    {/* SELV zone, east of the transformer. */}

    {/* The bridge: four Nexperia PMEG6030EVP Schottky diodes (60 V, 3 A), whose low forward drop
        leaves the regulator more headroom than a silicon bridge and which have no reverse-recovery
        snap. D1 and D3 take SEC_A, D2 and D4 SEC_B. Each diode has a series RC snubber, 150 Ω and
        100 nF, sized in simulation, directly beside it. The two banks straddle C5, each a 3.4 mm
        pitch column that moves as one unit, because the snubber paths are in their
        from-components' frames. Keep each snubber hard against its diode: added lead inductance
        makes it a worse snubber. */}
    {/* Schematic: drawn as a real bridge. Two vertical legs, SEC_A then SEC_B, each with its
        snubber column to the west. Every diode puts K at the top and A at the bottom, so current in
        both legs flows upward, from GND through the SEC node to HT_RAW. schRotation has no effect
        on a <chip> symbol; pin sides come only from schPinArrangement. schWidth and schHeight make
        each body tall and narrow so the K and A names stand apart. */}
    <PMEG6030EVPX name="D1" pcbX={22.5} pcbY={17.745} pcbRotation="180deg"
      connections={{ cathode: "net.HT_RAW" }}
      schX={-7.85} schY={1.42} schSheetName="SUPPLY"
      schOrientation="neg_top" />
    <PMEG6030EVPX name="D3" pcbX={22.5} pcbY={14.345}
      connections={{ anode: "net.GND" }}
      schX={-7.85} schY={-0.22} schSheetName="SUPPLY"
      schOrientation="neg_top" />
    <PMEG6030EVPX name="D2" pcbX={22.5} pcbY={-14.345} pcbRotation="180deg"
      connections={{ cathode: "net.HT_RAW" }}
      schX={-4.75} schY={1.42} schSheetName="SUPPLY"
      schOrientation="neg_top" />
    <PMEG6030EVPX name="D4" pcbX={22.5} pcbY={-17.745}
      connections={{ anode: "net.GND" }}
      schX={-4.75} schY={-0.22} schSheetName="SUPPLY"
      schOrientation="neg_top" />

    <trace name="D1.A--D3.K" from=".D1 > .A" to=".D3 > .K" thickness="0.6mm"
      pcbPath={[ { x: 1.96, y: 0 }, { x: 1.96, y: 3.4 } ]} />
    <trace name="D2.A--D4.K" from=".D2 > .A" to=".D4 > .K" thickness="0.6mm"
      pcbPath={[ { x: 1.96, y: 0 }, { x: 1.96, y: 3.4 } ]} />

    {/* Each snubber row sits directly beside its own diode: vertical 0603s, R on the SEC pad column
        and C on the rail pad column, so every link is one straight segment. */}
    {/* Schematic: each snubber is its own vertical R-then-C branch 1.2 units west of the diode pair
        it damps, so the diode part numbers print in the clear space east of each leg. The series
        order follows the routes: A, R, C, K for the upper pair (R below C, schRotation 90, pin 1
        down) and K, R, C, A for the lower pair (R above C, schRotation 270, pin 1 up). */}
    <resistor name="R1" resistance="150" footprint="0603"
      pcbX={20.54} pcbY={21.145} pcbRotation="90deg"
      schX={-9.05} schY={1.3} schRotation={90} schSheetName="SUPPLY"
      supplierPartNumbers={{ jlcpcb: [JLC.r150_0603] }} />
    <capacitor name="C1" capacitance="100nF" footprint="0603"
      pcbX={24.46} pcbY={21.145} pcbRotation="-90deg"
      schX={-9.05} schY={2.8} schRotation={90} schSheetName="SUPPLY"
      supplierPartNumbers={{ jlcpcb: [JLC.u100n_0603] }} />
    <resistor name="R3" resistance="150" footprint="0603"
      pcbX={20.54} pcbY={10.945} pcbRotation="-90deg"
      schX={-9.05} schY={-0.1} schRotation={270} schSheetName="SUPPLY"
      supplierPartNumbers={{ jlcpcb: [JLC.r150_0603] }} />
    <capacitor name="C3" capacitance="100nF" footprint="0603"
      pcbX={24.46} pcbY={10.945} pcbRotation="90deg"
      schX={-9.05} schY={-1.6} schRotation={270} schSheetName="SUPPLY"
      supplierPartNumbers={{ jlcpcb: [JLC.u100n_0603] }} />
    <resistor name="R2" resistance="150" footprint="0603"
      pcbX={20.54} pcbY={-10.945} pcbRotation="90deg"
      schX={-5.95} schY={1.3} schRotation={90} schSheetName="SUPPLY"
      supplierPartNumbers={{ jlcpcb: [JLC.r150_0603] }} />
    <capacitor name="C2" capacitance="100nF" footprint="0603"
      pcbX={24.46} pcbY={-10.945} pcbRotation="-90deg"
      schX={-5.95} schY={2.8} schRotation={90} schSheetName="SUPPLY"
      supplierPartNumbers={{ jlcpcb: [JLC.u100n_0603] }} />
    <resistor name="R4" resistance="150" footprint="0603"
      pcbX={20.54} pcbY={-21.145} pcbRotation="-90deg"
      schX={-5.95} schY={-0.1} schRotation={270} schSheetName="SUPPLY"
      supplierPartNumbers={{ jlcpcb: [JLC.r150_0603] }} />
    <capacitor name="C4" capacitance="100nF" footprint="0603"
      pcbX={24.46} pcbY={-21.145} pcbRotation="90deg"
      schX={-5.95} schY={-1.6} schRotation={270} schSheetName="SUPPLY"
      supplierPartNumbers={{ jlcpcb: [JLC.u100n_0603] }} />

    {/* Snubber routes, top layer, 0.6 mm. */}
    <trace name="D1.A--R1.pin1" from=".D1 > .A" to=".R1 > .pin1" thickness="0.6mm"
      pcbPath={[ { x: 1.96, y: 0 }, { x: 1.96, y: -2.575 } ]} />
    <trace name="R1.pin2--C1.pin1" from=".R1 > .pin2" to=".C1 > .pin1" thickness="0.6mm"
      pcbPath={[ { x: 0.825, y: 0 }, { x: 0.825, y: -3.92 } ]} />
    <trace name="C1.pin2--D1.K" from=".C1 > .pin2" to=".D1 > .K" thickness="0.6mm"
      pcbPath={[ { x: 0.825, y: 0 }, { x: 3.4, y: 0 } ]} />
    <trace name="D3.K--R3.pin1" from=".D3 > .K" to=".R3 > .pin1" thickness="0.6mm"
      pcbPath={[ { x: -1.96, y: 0 }, { x: -1.96, y: -2.575 } ]} />
    <trace name="R3.pin2--C3.pin1" from=".R3 > .pin2" to=".C3 > .pin1" thickness="0.6mm"
      pcbPath={[ { x: 0.825, y: 0 }, { x: 0.825, y: 3.92 } ]} />
    <trace name="C3.pin2--D3.A" from=".C3 > .pin2" to=".D3 > .A" thickness="0.6mm"
      pcbPath={[ { x: 0.825, y: 0 }, { x: 3.4, y: 0 } ]} />
    <trace name="D2.A--R2.pin1" from=".D2 > .A" to=".R2 > .pin1" thickness="0.6mm"
      pcbPath={[ { x: 1.96, y: 0 }, { x: 1.96, y: -2.575 } ]} />
    <trace name="R2.pin2--C2.pin1" from=".R2 > .pin2" to=".C2 > .pin1" thickness="0.6mm"
      pcbPath={[ { x: 0.825, y: 0 }, { x: 0.825, y: -3.92 } ]} />
    <trace name="C2.pin2--D2.K" from=".C2 > .pin2" to=".D2 > .K" thickness="0.6mm"
      pcbPath={[ { x: 0.825, y: 0 }, { x: 3.4, y: 0 } ]} />
    <trace name="D4.K--R4.pin1" from=".D4 > .K" to=".R4 > .pin1" thickness="0.6mm"
      pcbPath={[ { x: -1.96, y: 0 }, { x: -1.96, y: -2.575 } ]} />
    <trace name="R4.pin2--C4.pin1" from=".R4 > .pin2" to=".C4 > .pin1" thickness="0.6mm"
      pcbPath={[ { x: 0.825, y: 0 }, { x: 0.825, y: 3.92 } ]} />
    <trace name="C4.pin2--D4.A" from=".C4 > .pin2" to=".D4 > .A" thickness="0.6mm"
      pcbPath={[ { x: 0.825, y: 0 }, { x: 3.4, y: 0 } ]} />

    {/* C5, the 1000 µF 35 V reservoir, Panasonic EEUFR1V102. With the mains 10 % high and no card
        fitted, its peak is about 33 V, within the rating; with the cards fitted it is lower. No 50 V
        1000 µF low-ESR part fits this 12.5 mm, 5 mm pitch land and the height limit. It sits
        between the two bridge banks, equidistant from both, with pin 1 (HT_RAW) facing north. Its
        "+" mark is placed in imports/EEUFR1V102.tsx. */}
    {/* Schematic: on the bridge's own DC output, between the HT_RAW rail (pin 1, +, up) and GND
        (pin 2, down); schRotation 270 puts pin 1 at the top. */}
    <EEUFR1V102 name="C5" pcbX={25.2} pcbY={0} pcbRotation="-90deg"
      connections={{ pin1: "net.HT_RAW", pin2: "net.GND" }}
      schX={-2.15} schY={0.6} schRotation={270} schSheetName="SUPPLY" />

    {/* C5.pin1 reaches the inner HT_RAW plane through these two vias and a stub. The fab pass cuts an
        antipad round every plated hole in an inner plane, whatever its net, so a through-hole pad
        on HT_RAW, which has no outer pour, would otherwise float. Two vias share the whole HT
        rail's charging current. The vias are placed absolutely while the stub is in C5's frame: if
        C5 moves, move the vias by the same amount. */}
    <via name="V_HTC5A" connectsTo="net.HT_RAW" fromLayer="top" toLayer="bottom"
      pcbX={25.2} pcbY={4.7} />
    <via name="V_HTC5B" connectsTo="net.HT_RAW" fromLayer="top" toLayer="bottom"
      pcbX={25.2} pcbY={6.1} />
    {/* One straight vertical from pin 1 through both vias, 0.6 mm wide so its end covers each via.
        C5 is turned −90°, so local (lx, ly) is world offset (ly, −lx) from its centre.
        `to="net.HT_RAW"` ends the stub at its last point without adding a pad. */}
    <trace name="C5.pin1--HT_RAW_PLANE" from=".C5 > .pin1" to="net.HT_RAW"
      thickness="0.6mm"
      pcbPath={[ { x: -4.7, y: 0 }, { x: -6.1, y: 0 } ]} />

    {/* Regulation, the datasheet's minimum part set (TI SBVS204F): C6 and C7 flank U1, C8 sits on
        NR, and a bottom-layer bridge joins EN to IN1. */}
    {/* Schematic: the group carries the schematic anchor, because a leaf's schX and schY are
        relative to its nearest positioned ancestor, and a group with none can be moved elsewhere
        by the layout. */}
    <group name="regulation" schSheetName="REGULATOR" pcbX={37.5} pcbY={8} pcbRotation="270deg"
      schX={4.15} schY={1}>
      {/* C6's pin row is IN2's row, so the link is one straight line. Schematic: west of U1's IN
          pins, HT_RAW up and GND down. */}
      <capacitor name="C6" capacitance="10uF" footprint="1206"
        pcbX={-0.3} pcbY={-2.64} pcbRotation="-90deg"
        connections={{ pin1: "net.HT_RAW", pin2: "net.GND" }}
        schX={-2.3} schY={2.4} schRotation={270}
        supplierPartNumbers={{ jlcpcb: [JLC.u10_1206] }} />

      {/* OUT1, OUT2, SENSE, C7, C9, R5 and J2 are joined by the traces after this group, not by
          `connections`, so the drawn traces are the whole of their connectivity. SENSE must tie to
          OUT (SBVS204F section 5). Schematic: schWidth and schHeight are set because the default
          body cannot carry a 9-pin top row and a 5-pin bottom row. */}
      <TPS7A4700RGWR name="U1" pcbX={1} pcbY={3} pcbRotation="180deg"
        schX={0} schY={1.3} schWidth={2} schHeight={1.72}
        connections={{
          IN1:     "net.HT_RAW",
          IN2:     "net.HT_RAW",
          EN:      "net.HT_RAW",
          GND:     "net.GND",
          "6P4V1": "net.GND",
          "6P4V2": "net.GND",
          "0P8V":  "net.GND",
          EP:      "net.GND",
        }}
      />

      {/* U1's grounds (pin 7 and the ANY-OUT straps 6P4V1, 6P4V2 and 0P8V) join the exposed pad by
          top-copper spokes, and the pad's vias take them to inner1: the package drawing puts vias
          in the exposed pad only, and SBVS204F section 10.1 wants ground returns joined by a wide
          component-side surface. Each spoke is one 45° leg into the pad centre. These paths are in
          U1's frame and move with it; the ring vias are fixed in sync-stitch-vias.ts, which checks
          them against the built pad centre on every sync. */}
      <trace name="EPG_GND" from=".U1 > .GND" to=".U1 > .EP" thickness="0.3mm"
        pcbPath={[{ x: -0.65, y: -0.65 }]} />
      <trace name="EPG_0P8V" from=".U1 > .0P8V" to=".U1 > .EP" thickness="0.3mm"
        pcbPath={[{ x: 0.65, y: -0.65 }]} />
      <trace name="EPG_6P4V2" from=".U1 > .6P4V2" to=".U1 > .EP" thickness="0.3mm"
        pcbPath={[{ x: -0.65, y: -0.65 }]} />
      <trace name="EPG_6P4V1" from=".U1 > .6P4V1" to=".U1 > .EP" thickness="0.3mm"
        pcbPath={[{ x: -1.3, y: -1.3 }]} />

      {/* EN (pin 13) to IN1 (pin 15), bridged on the bottom layer through vias in the pads, the
          short form SBVS204F section 10.1 allows; ask JLCPCB to fill these vias. In U1's frame. */}
      <trace name="U1.EN--U1.IN1"
        from=".U1 > .EN"
        to=".U1 > .IN1"
        pcbPath={[
          { x: 2.468, y: 0,    via: true, toLayer: "bottom" },
          { x: 2.468, y: 0                                   },
          { x: 2.468, y: 1.3                                 },
          { x: 2.468, y: 1.3,  via: true, toLayer: "top"    },
        ]}
      />

      {/* C7's pin row is OUT2's row, so the link is one straight line. Schematic: east of U1's OUT
          pins, HT2 up and GND down. */}
      <capacitor name="C7" capacitance="47uF" footprint="1206"
        pcbX={2.3} pcbY={-2.64} pcbRotation="-90deg"
        connections={{ pin2: "net.GND" }}
        schX={2.4} schY={1.15} schRotation={270}
        supplierPartNumbers={{ jlcpcb: [JLC.u47_1206] }} />

      {/* C8's pin 1 sits on the NR pin's column, so the link is one straight line. Schematic: under
          C6 on U1's west side, pin 1 up to NR and pin 2 down to GND. */}
      <capacitor name="C8" capacitance="10uF" footprint="0603"
        pcbX={-3.95} pcbY={2.35} pcbRotation="180deg"
        connections={{ pin2: "net.GND" }}
        schX={-2.25} schY={-0.8} schRotation={270}
        supplierPartNumbers={{ jlcpcb: [JLC.u10_0603] }} />
      <trace name="C8.pin1--U1.NR" from=".C8 > .pin1" to=".U1 > .NR" thickness="0.3mm"
        pcbPath={[ { x: -0.825, y: 0 }, { x: -2.482, y: 0 } ]} />

      {/* Input copper on the top: C6.pin1 to IN2 to IN1. SBVS204F section 10.1 discourages making
          regulator connections through vias and long traces. C6's leg ends on its net, so core sets
          no automatic 1 mm decoupling limit on it. */}
      <trace name="C6.pin1--U1.IN2" from=".C6 > .pin1" to="net.HT_RAW" thickness="0.5mm"
        pcbPaths={[[ ".C6 > .pin1", { x: -1.463, y: 0 }, ".U1 > .IN2" ]]} />
      <trace name="U1.IN2--U1.IN1" from=".U1 > .IN2" to=".U1 > .IN1" thickness="0.5mm"
        pcbPath={[ { x: 1.3, y: 2.468 } ]} />
    </group>

    {/* Output: J2, the header to the chassis loom, and R5, which feeds the front-panel LED. J2's
        pin 1 was Quad's DC switching trigger and is tied to GND. The traces inside the group are in
        their from-components' frames and survive a group move; the links to the regulation group
        need re-checking if the two move apart. The group carries a schematic position, or its
        members drift. */}
    <group name="output" schSheetName="REGULATOR" schX={8.15} schY={2.2}>
      {/* C9, 100 µF aluminium in parallel with C7's ceramic, a mixed-dielectric pair. Schematic:
          beside C7, HT2 up and GND down. */}
      <EEUFR1V101 name="C9" pcbX={36.323} pcbY={-2.0} pcbRotation="-90deg"
        connections={{ pin2: "net.GND" }}
        schX={0} schY={0} schRotation={270} />
      {/* C9's "+" sits beside the + lead, at the 1.8 mm size the fab pass ships, clear of the can's
          ring and of U1's refdes. */}
      <silkscreentext text="+" pcbX={39.017} pcbY={2.456} fontSize={1.8} anchorAlignment="center" layer="top" />

      {/* Schematic: HT2 and LED on the west face and the three 0 V pins down. The pin names come
          from the import and match the PCB silk. */}
      <M20_9990546 name="J2"
        pcbX={37.54} pcbY={22.35}
        pcbRotation="0deg"
        schX={2.7} schY={0.28}
        schWidth={2.2} schHeight={1.08}
        schPinArrangement={{
          leftSide: { pins: ["HT2", "LED"], direction: "top-to-bottom" },
          bottomSide: { pins: ["GND1", "GND2", "GND3"], direction: "left-to-right" },
        }}
        // Default 0.2 pitch put all five pin names inside a 0.6-unit square and
        // the left names printed straight through the bottom ones.
        schPinStyle={{
          LED: { marginTop: 0.3 },
          GND2: { marginLeft: 0.3 },
          GND3: { marginLeft: 0.3 },
        }}
        connections={{
          pin1: "net.GND",
          pin3: "net.GND",
          pin5: "net.GND",
        }}
      />
      {/* R5, the LED dropper, sits in J2.pin4's column so that R5.pin2 runs straight into it. At
          4.7 kΩ the LED takes little from the secondary, at the cost of a dimmer LED. Schematic:
          horizontal, HT2 in on pin 1 and LED_A out on pin 2 into J2's LED pin. */}
      <resistor name="R5" resistance="4.7k" footprint="0603"
        pcbX={39.255} pcbY={18.5}
        schX={-0.6} schY={-1.35}
        supplierPartNumbers={{ jlcpcb: [JLC.r4k7_0603] }} />

      {/* C9 bonds to C7, its parallel partner, by one straight vertical. */}
      <trace name="C9.pin1--C7.pin1" from=".C9 > .pin1" to=".C7 > .pin1" thickness="0.5mm"
        pcbPath={[ { x: -1.75, y: 0 } ]} />
      {/* HT2 to R5: a short step north, then one 45° into J2.pin2. */}
      <trace name="R5.pin1--J2.pin2" from=".R5 > .pin1" to=".J2 > .pin2" thickness="0.5mm"
        pcbPath={[ { x: -0.825, y: 0 }, { x: -0.825, y: 0.42 }, { x: -4.255, y: 3.85 } ]} />
      {/* LED_A: R5.pin2 straight north into J2.pin4. */}
      <trace name="R5.pin2--J2.pin4" from=".R5 > .pin2" to=".J2 > .pin4" thickness="0.3mm"
        pcbPath={[ { x: 0.825, y: 0 } ]} />
    </group>

    {/* HT2 and SENSE routes between the regulation and output groups: top layer, 0.5 mm for power
        and 0.3 mm for SENSE. U1 is turned 90° anticlockwise in the world, 180° of its own plus the
        group's 270°, and a path in its frame takes that rotation. */}
    <trace name="U1.OUT2--C7.pin1" from=".U1 > .OUT2" to=".C7 > .pin1" thickness="0.5mm"
      pcbPath={[ { x: -1.3, y: 2.468 } ]} />
    <trace name="U1.OUT1--U1.OUT2" from=".U1 > .OUT1" to=".U1 > .OUT2" thickness="0.5mm"
      pcbPath={[ { x: -2.468, y: 1.3 } ]} />
    {/* SENSE must connect to OUT (SBVS204F section 5): a short stub under the NC1 pin. */}
    <trace name="U1.pin3--U1.OUT1" from=".U1 > .pin3" to=".U1 > .OUT1" thickness="0.3mm"
      pcbPath={[ { x: -3.4, y: 0 }, { x: -3.4, y: 1.3 } ]} />
    {/* HT2 to the header: one 45° off C7.pin1 onto a lane, then straight north into J2.pin2. It
        cannot leave straight north, because C6.pin1, on HT_RAW, sits directly above on the same
        column; the lane threads the gap between C6's pads, and J2's x puts pin 2 on it. C7 is in
        the regulation group, so its frame composes the group's 270° with its own −90°, a 180°
        turn: world offset (−lx, −ly), not the (ly, −lx) of a lone part at −90°. */}
    <trace name="C7.pin1--J2.pin2" from=".C7 > .pin1" to=".J2 > .pin2" thickness="0.5mm"
      pcbPath={[ { x: -1.462, y: 0 }, { x: -0.14, y: -1.322 }, { x: -0.14, y: -16.65 } ]} />

    {/* Four ⌀3.2 holes take the nylon supports the board stands on; the two 4BA screws below fix it.
        The south-west hole's wall is 4.5 mm from the nearest mains copper and the north-west's 7.0 mm.
        The north pair leave 2 mm of laminate to the edge, and the north-east hole stands inboard at
        x = 27.5 because J2's pin labels fill the corner. */}
    <hole pcbX={-42}   pcbY={-27.0} diameter="3.2mm" solderMaskMargin="0.148mm" />
    {/* Two 4BA nylon screws fix the board to the cage floor's bushes. Their centres are at Quad's
        imperial spacing, 2⅜ by 1¼ inches (60.325 by 31.750 mm): east locates, and west is east less
        that spacing. 4BA's major diameter is 3.6 mm. The east hole is ⌀3.9, because a looser hole
        lets the head drift towards T1's body, whose corner is 3.65 mm from the centre; the west
        hole is ⌀4.0. Fit ⌀6.3 cheese heads without washers, since a ⌀8 washer would foul T1's
        body, and fit the east screw first.

        The screws must stay nylon: a metal head in the west hole would break the 2.5 mm mains floor
        to the neutral track, as the west hole's entry in resources/dfm/waivers.yaml sets out. Do not
        open the west hole, which would bring its wall closer to that track. The relief round the
        east screw is set at the top of this file; the west hole needs none, because the SELV pour
        stops at x −15.6. */}
    <hole pcbX={-42.325} pcbY={-5.75} diameter="4.0mm" solderMaskMargin="0.148mm" />
    <hole pcbX={18}    pcbY={26}    diameter="3.9mm" solderMaskMargin="0.148mm" />
    <hole pcbX={-20}   pcbY={26.4}  diameter="3.2mm" solderMaskMargin="0.148mm" />
    <hole pcbX={27.5}  pcbY={26.4}  diameter="3.2mm" solderMaskMargin="0.148mm" />
    <hole pcbX={41.5}  pcbY={-26.5} diameter="3.2mm" solderMaskMargin="0.148mm" />

    {/* Safety markings stand on board that can be seen with the parts fitted, beside the mains
        parts they warn about. check:fabdfm treats only pads, plated-hole rings and drills as silk
        obstacles, so ink over a masked trace is not a finding. */}
    <LetteringText text="DANGER 230V" cap={SILK.safety} pcbX={-30.5} pcbY={-25.5} layer="top" />
    {/* The fuse rating. The board ships without a cartridge; anything above T32 mA fails to clear a
        secondary short (Schurter 0031.8201 datasheet). T is time-lag. It stands as two short
        columns, because one line would run into the west screw's head. */}
    <LetteringText text="T32mA" cap={SILK.safety} pcbX={-41.5} pcbY={2.5}
      rotation={90} layer="top" />
    <LetteringText text="250V" cap={SILK.safety} pcbX={-39.4} pcbY={2.5}
      rotation={90} layer="top" />
    {/* "≥" is in neither alphabet: @tscircuit/alphabet 0.0.25 has no glyph for it and the lettering
        face covers printable ASCII only, so the minimum is spelt out. */}
    {/* The mounting instruction is sized with DANGER 230V because it is a safety requirement: a
        metal standoff at the south-west hole would be a conductor inside the primary area. It wraps
        to two lines to fit the south strip, and stays on the top so that it can be read during
        assembly. */}
    <LetteringText text="MOUNT ON M3 NYLON" cap={SILK.safety}
      pcbX={11.5} pcbY={-25.5} layer="top" />
    <LetteringText text="STANDOFFS 10mm MIN" cap={SILK.safety}
      pcbX={11.5} pcbY={-27.4} layer="top" />
    <silkscreenpath route={[ { x: -19.7, y: -24 }, { x: -19.7, y: 24 } ]} />
    {/* The isolation boundary's legend, on the top face beside the line it names. */}
    <LetteringText text="ISOLATION BOUNDARY" cap={SILK.note} pcbX={-29.3} pcbY={-27.5} layer="top" />

    {/* The drawing number is etched in copper, as on Quad's M12032 artwork. The mark's placement
        comes from ./silk/copper-mark-windows.ts and must not be retyped here: normalize-pours
        derives the top pour's window from the same record and fails the export if they disagree.
        It carries no QUAD 33 plate, which does not fit here at the fleet's size, and every piece is
        unconnected copper by design. It is SELV artwork: keep it clear of the primary zone. */}
    {COPPER_MARK_PLACEMENTS["power-supply"]!.map((m) => (
      <CopperMark key={m.name} {...m} />
    ))}
    {/* The board name stands in the north-west strip, west of the north-west standoff, because the
        east screw sits where the name would stand above the drawing number. On this board alone
        the two are apart. */}
    <LetteringText text="POWER SUPPLY" cap={2.0} pcbX={-33} pcbY={26.2} layer="top" />

    {/* J1's L and N labels stand each in line with its own pin, outside the header's body, so they
        can be read with the connector fitted. */}
    <LetteringText text="L" cap={SILK.pinName} pcbX={-32.48} pcbY={-23.5} layer="top" />
    <LetteringText text="N" cap={SILK.pinName} pcbX={-36.62} pcbY={-23.5} layer="top" />
    {/* J2's pin names: one vertical row, each above its own pin, pin 1 to pin 5 west to east, at the
        pin-name size, the largest that vertical labels on adjacent 2.54 mm pins take. Every 0 V pin
        is labelled, so the loom is not miscounted beside the 15 V pin. */}
    <LetteringText text="0V" cap={SILK.pinName} pcbX={32.46} pcbY={26.3} rotation={90} layer="top" />
    <LetteringText text="HT+" cap={SILK.pinName} pcbX={35} pcbY={26.3} rotation={90} layer="top" />
    <LetteringText text="0V" cap={SILK.pinName} pcbX={37.54} pcbY={26.3} rotation={90} layer="top" />
    <LetteringText text="LED" cap={SILK.pinName} pcbX={40.08} pcbY={26.3} rotation={90} layer="top" />
    <LetteringText text="0V" cap={SILK.pinName} pcbX={42.62} pcbY={26.3} rotation={90} layer="top" />

    {/* Schematic sheets and net labels. A netlabel only names a net the traces already make; it
        never joins or re-wires. A label stands where a run cannot be drawn as a wire: across the
        sheet boundary (HT_RAW), on a rail, or between pins further apart than the default
        schMaxTraceDistance. */}
    <schematicsheet name="SUPPLY" displayName="230V MAINS INPUT - TRANSFORMER - BRIDGE - RESERVOIR" sheetIndex={0}>
      <netlabel net="L"       connection="J1.pin1"  inline />
      <netlabel net="FUSED_L" connection="F1.pin1"  inline />
      <netlabel net="N"       connection="J1.pin2"  inline />
      <netlabel net="PRI_JMP" connection="T1.pin4"  schX={-13.55} schY={0.0}   anchorSide="right" />
      <netlabel net="SEC_A"   connection="D1.A"     inline />
      <netlabel net="SEC_B"   connection="D2.A"     schX={-6.55}  schY={0.6}   anchorSide="right" />
      <netlabel net="SNUB1"   connection="R1.pin2"  inline />
      <netlabel net="SNUB3"   connection="R3.pin2"  inline />
      <netlabel net="SNUB2"   connection="R2.pin2"  inline />
      <netlabel net="SNUB4"   connection="R4.pin2"  inline />
    </schematicsheet>
    <schematicsheet name="REGULATOR" displayName="LDO REGULATION 15V - OUTPUT TO CHASSIS LOOM" sheetIndex={1}>
      <netlabel net="NR"      connection="C8.pin1"  inline />
      <netlabel net="HT2"     connection="C7.pin1"  inline />
      <netlabel net="HT_RAW"  connection="C6.pin1"  schX={0.95}   schY={3.95}  anchorSide="right" />
      <netlabel net="LED_A"   connection="R5.pin2"  inline />
    </schematicsheet>

    {/* The pours are clipped to the SELV region (SELV_POUR_RECT). The power plane is HT_RAW, before
        the regulator; HT2 stays a trace to J2. Inner1 GND also spreads U1's exposed-pad heat
        (SBVS204F section 10.1). Stitch vias come from
        `bun run scripts/sync-stitch-vias.ts power-supply --nets GND,HT_RAW`. */}
    <PourStackUp4Layer powerNet="HT_RAW" stitchVias={PSU_STITCH_VIAS}
      boardEdgeMargin="0mm"
      outline={SELV_POUR_OUTLINE_TOP}
      outlineByLayer={{
        top: SELV_POUR_OUTLINE_TOP,
        inner1: SELV_POUR_OUTLINE_INNER,
        inner2: SELV_POUR_OUTLINE_INNER,
        bottom: SELV_POUR_OUTLINE_BOTTOM,
      }} />
  </board>
)

export default PowerSupplyBoard
