/**
 * Preamplifier M12019, the disc preamplifier, in the socket of Quad's card. The disc adaptor
 * brings the cartridge to it, and its outputs return through the disc adaptor to the input selector.
 *
 * Each channel, in signal order (left channel numbers; the right channel's are 50 higher):
 * - Input: R1 68 kΩ and R2 150 kΩ load the cartridge with 46.8 kΩ, C1 470 nF couples it, and
 *   R3 1 MΩ biases the op-amp input to VGND.
 * - RIAA stage, OPA2210 channel A, non-inverting: R5 64.9 kΩ across C4 and C5 (49.2 nF), then
 *   R6 5.36 kΩ across C6 and C7 (14 nF), to R4 196 Ω and C3 470 µF at VGND.
 * - R8 768 Ω and C8 1.8 nF: the pole that finishes the curve at high frequencies, where a
 *   non-inverting stage cannot fall below unity gain.
 * - Subsonic filter, a third-order Sallen-Key high-pass at 20 Hz: C9, C10 and C11 470 nF with
 *   R7 16.5 kΩ, R9 7.5 kΩ and R10 61.9 kΩ, around channel B as a unity-gain follower.
 * - Output: C12 47 µF, then R11 100 Ω to the finger, with R12 22 kΩ to VGND.
 * U2 serves the left channel and U1 the right. U3 buffers VGND, half of HT, from R80, R81 and C82.
 *
 * In simulation/spice/preamplifier-riaa-response.cir, with TI's OPA2210 model and an AT-VM95E cartridge,
 * the gain is +30.6 dB at 1 kHz, and from 20 Hz to 20 kHz the response is within 0.15 dB of the
 * RIAA curve with a third-order 20 Hz high-pass. simulation/spice/preamplifier-noise.cir gives a
 * signal-to-noise ratio of 77.1 dB(A) against 4 mV at 1 kHz. simulation/spice/deck-board-map.yaml
 * maps the decks' part names to these.
 *
 * The left channel's stages sit in the −X half and the right channel's, the same group turned 180°,
 * in the +X half. Each input and output group sits over its finger, so the right channel's output
 * group, on A1, is in the left half. The board is hand-routed with routing disabled. C3 and C9 to
 * C11 and their twins are hand-soldered, and the six films are matched to within 0.34 % on a meter.
 */

import { sel } from "tscircuit"
import {
  preamplifierOutline,
  preamplifierWidth,
  preamplifierHeight,
  PREAMP_SLOTS,
  PREAMP_CONNECTOR_X,
} from "./outlines"
import { Quad33EdgeConnector, parseSlots } from "./edge-connector"
import { STITCH_VIAS as PREAMP_STITCH_VIAS } from "./generated/preamplifier.stitch-vias"
import { PourStackUp4Layer } from "./pour-stackup"
import { PinArrow } from "./silk/quad-silk"
import { LetteringText } from "./silk/lettering-text"
import { SILK } from "./silk/sizes"
import { CopperMark } from "./silk/copper-mark"
import { COPPER_MARK_PLACEMENTS } from "./silk/copper-mark-windows"
import { Cap100n0402 } from "./util/parts"
import { OPA2210IDRGR } from "../../imports/OPA2210IDRGR"
import { EEEFT1E470AR } from "../../imports/EEEFT1E470AR"
import { EEEFT1E101AP } from "../../imports/EEEFT1E101AP"
import { ECWFD2W474J } from "../../imports/ECWFD2W474J"

const JLC = {
  r150k: "C93947",                              // YAGEO RC0402FR-07150KL 150 kΩ 1 % 0402
  r68k:  "C482226",                             // Vishay CRCW040268K0FKED 68 kΩ 1 % 0402
  r1m:   "C26083",                              // Uni-Royal 0402WGF1004TCE 1 MΩ 1 % 0402
  r64k9: "C865603",                             // YAGEO RT0805BRD0764K9L 64.9 kΩ 0.1 % 25 ppm thin film 0805, the same series as R6 so the pair tracks
  r5k36: "C706247",                             // YAGEO RT0805BRD075K36L 5.36 kΩ 0.1 % 25 ppm thin film 0805
  r196:  "C865243",                             // YAGEO RT0805BRD07196RL 196 Ω 0.1 % 25 ppm thin film 0805
  r768:  "C2076789",                            // Vishay CRCW0402768RFKED 768 Ω 1 % 0402; it has no EasyEDA footprint, so the generic 0402 land is used
  r16k5: "C409891",                             // Panasonic ERJ2RKF1652X 16.5 kΩ 1 % 0402
  r7k5:  "C413093",                             // Panasonic ERJ2RKF7501X 7.5 kΩ 1 % 0402
  r61k9: "C25912",                              // Uni-Royal 0402WGF6192TCE 61.9 kΩ 1 % 0402
  r100:  "C22775",
  r22k:  "C31850",                              // Uni-Royal 0603WAF2202T5E 22 kΩ 1 % 0603
  r22k_0805: "C17560",                          // Uni-Royal 0805W8F2202T5E 22 kΩ 1 % 0805
  c47n_0805:  "C2233314",                       // KEMET C0805C473F3GECAUTO 47 nF C0G 1 % 0805
  c12n_0805:  "C17191257",                      // Murata GCM2195C1H123FA16D 12 nF C0G 1 % 0805
  c2n_0603:   "C1870141",                       // Murata GCM1885C1H202FA16J 2 nF C0G 1 % 0603
  c2n2_0805:  "C1517809",                       // Murata GCM2165C2A222FA16D 2.2 nF C0G 1 % 0805
  c1n8_0603:  "C5182459",                       // YAGEO CC0603FRNPO9BN182 1.8 nF NP0 1 % 0603
  c470n_1206: "C6049896",                       // Murata GRM31C5C1E474JE01L 470 nF C0G 5 % 1206
  opa2210: "C2866278",                          // Texas Instruments OPA2210IDRGR, WSON-8
} as const

// The property form of `sel.net` admits only tscircuit's common net names; the call form admits
// this board's own nets.
const N = sel.net<"HT" | "VGND">()

/** Parts named by a hand-placed REFDES label: core emits no refdes text for them. */
const NO_REFDES = { silkscreenTextVisibility: "hidden" } as const
/** Hand-placed refdes, board coordinates of each label's centre anchor, for the parts the export's
 *  refdes placer sets inside C3/C53's rings, inside C11/C61's outlines or away from their part.
 *  Each R-channel label is its L twin turned 180° about the audio groups' centre (−6.13, 7.168)
 *  and kept upright, aligned on the edge that faces its parts. The 0402 columns beside each op-amp
 *  (C13, R9, R10 and C63, R59, R60) are 0.95 mm apart, closer than a label is tall, so their labels
 *  stand as a stack in the parts' own order between the film capacitor's outline and the can's ring.
 *  R51 and R52 keep the places the export gave them; R1 and R2 sit between their column and C1. */
const REFDES: Record<string, { x: number; y: number; r?: 90 }> = {
  U2: { x: -15.15, y: 3.9 }, U1: { x: 3.48, y: 10.72 },
  R4: { x: -14.45, y: 9.7 }, R54: { x: 2.69, y: 4.92 },
  C13: { x: -20.57, y: 4.32 }, C63: { x: 8.8, y: 10.29 },
  R9: { x: -19.92, y: 5.48 }, R59: { x: 8.85, y: 9.13 },
  R10: { x: -20.58, y: 6.63 }, R60: { x: 8.85, y: 7.98 },
  C7: { x: -8.02, y: 11.57 }, C57: { x: -4.38, y: 3.04 },
  C6: { x: -8.02, y: 9.87 }, C56: { x: -4.39, y: 4.74 },
  R6: { x: -7.97, y: 7.92 }, R56: { x: -4.39, y: 6.69 },
  R5: { x: -7.97, y: 5.98 }, R55: { x: -4.38, y: 8.65 },
  C4: { x: -8.02, y: 4.02 }, C54: { x: -4.41, y: 10.59 },
  C5: { x: -8.02, y: 2.07 }, C55: { x: -4.38, y: 12.54 },
  C3: { x: -27.62, y: 9.56 }, C53: { x: 16.25, y: 5.25 },
  R1: { x: -15.86, y: -13.39 }, R2: { x: -16.0, y: -15.11 },
  R51: { x: 9.25, y: -13.58 }, R52: { x: 4.12, y: -14.46, r: 90 },
  C12: { x: -23.2, y: -4.3 }, C62: { x: -29.7, y: -4.3 }, C83: { x: 14.9, y: -12.4 },
}
/** A REFDES label, at the refdes size the export sets. */
const Refdes = ({ of }: { of: string }) => {
  const { x, y, r } = REFDES[of]!
  return <silkscreentext text={of} pcbX={x} pcbY={y} pcbRotation={r ?? 0} fontSize={1.8} anchorAlignment="center" layer="top" />
}

/** C0, a Panasonic ECEA0JN471XB 470 µF 6.3 V bipolar radial: 10 mm across (10.5 mm with the sleeve, so a 5.25 mm courtyard
 *  radius), 12.5 mm tall, 5.0 mm lead pitch with 1.1 mm holes and 1.9 mm pads. It is hand-soldered,
 *  and as an AC ground it sees about 0 V DC (7.5 V under a single fault). Bipolar, so no polarity mark.
 *  `pcbRotation` passes through so the can can turn 23.75°, legal because C3 and C53 are in no
 *  pick-and-place file: it is the one angle that puts the VGND hole on C8's pin row and the R0C0 hole
 *  on R4's, 2.014 mm apart at the 5.0 mm pitch. */
const RadialBipolar470u = (props: {
  name: string
  pcbX?: number | string
  pcbY?: number | string
  pcbRotation?: number | string
  schX?: number
  schY?: number
  schRotation?: number
  connections?: { pin1?: string; pin2?: string }
}) => (
  <capacitor
    {...props}
    capacitance="470uF"
    maxVoltageRating="6.3V"
    manufacturerPartNumber="ECEA0JN471XB"
    /* No EasyEDA model exists for this can, and borrowed radial meshes carry uncut leads that poke
       through the board in the 3D view, so the body is a plain cylinder standing on the top face. */
    cadModel={{
      jscad: {
        type: "cylinder",
        radius: 5,
        height: 12.5,
        center: [0, 0, 6.25],
        segments: 48,
      },
    }}
    footprint={
      <footprint>
        <platedhole
          portHints={["pin1"]}
          pcbX={-2.5}
          pcbY={0}
          shape="circle"
          holeDiameter="1.1mm"
          outerDiameter="1.9mm"
        />
        <platedhole
          portHints={["pin2"]}
          pcbX={2.5}
          pcbY={0}
          shape="circle"
          holeDiameter="1.1mm"
          outerDiameter="1.9mm"
        />
        <silkscreencircle pcbX={0} pcbY={0} radius="5mm" strokeWidth={0.15} />
        <courtyardcircle pcbX={0} pcbY={0} radius="5.25mm" />
      </footprint>
    }
  />
)

const preamp = parseSlots(PREAMP_SLOTS)
const halfSpan = preamp.totalSpan / 2
// Quad's M12019 drawing is a solder-side view, so J1 is `mirrored` and pin 1 is at −X. Unmirrored,
// pin 1 would meet the socket's pin 8, HT. pinX() follows the mirrored pads.
const pinX = (n: number) =>
  PREAMP_CONNECTOR_X -
  halfSpan +
  preamp.pinPositions.find((p) => p.pin === n)!.offset

// calc() in @tscircuit/core 0.0.2491 exposes board.minX, maxX, minY and maxY, so cx() turns an offset
// from the board's centre into a calc string through board.minX.
const HALF_W = preamplifierWidth / 2  // 44.45 mm
const cx = (offset_mm: number) =>
  `calc(board.minX + ${(HALF_W + offset_mm).toFixed(3)}mm)`

interface ChannelCfg {
  s: "L" | "R"
  inPin: number       // connector input pin: L=4, R=6
  outPin: number      // connector output pin: L=2, R=1
  inNet: "CH1_IN" | "CH2_IN"
  outNet: "CH1_OUT" | "CH2_OUT"
  ic: "U1" | "U2"     // the channel's own OPA2210: U2 left, U1 right
}

const CH_L: ChannelCfg = { s: "L", inPin: 4, outPin: 2, inNet: "CH1_IN", outNet: "CH1_OUT", ic: "U2" }
const CH_R: ChannelCfg = { s: "R", inPin: 6, outPin: 1, inNet: "CH2_IN", outNet: "CH2_OUT", ic: "U1" }

const Channel = ({ ch }: { ch: ChannelCfg }) => {
  const { s, ic, inPin, outPin, inNet, outNet } = ch
  const n = (name: string) => `net.${name}_${s}`
  // The right channel's parts are numbered 50 above the left's; parts the channels share start at 80.
  const d = s === "L" ? 0 : 50
  const rn = (i: number) => `R${i + d}`
  const cn = (i: number) => `C${i + d}`

  // Schematic: each channel is its own sheet, read west to east along the signal. The two channels
  // sit on identical x columns so they compare column by column, and every group is anchored at
  // sch (0, 0), so the coordinates below are absolute. No wire crosses a sheet boundary, so a
  // channel's whole chain stays on its sheet.
  const sy = (dy: number) => (s === "L" ? 6.7 + dy : -6.7 + dy)
  const sheet = `CH_${s}`

  return (
    <>
      {/* A <group>, not a <subcircuit>: a subcircuit scopes its nets and would split this channel's
          nets from the parts outside it. frontend holds the op-amp cluster and the RIAA feedback
          column, so moving or turning frontend moves both; it is turned 180° so the op-amp's
          Sallen-Key half faces its film capacitors. The audio group is laid out once, in the left
          channel's coordinates, and the right channel is the same group turned 180°. The input and
          output groups stay outside it, because they follow the edge-connector pins, which are not
          symmetric. */}
      {/* Group offsets stay on a 0.001 mm grid: the stitch-via sync writes via coordinates to three
          decimals, so an offset off that grid would move each via off its pad centre. */}
      <group name={`audio_${s}`}
        pcbX={s === "L" ? cx(0) : cx(-12.26)} pcbY={s === "L" ? 3.2130 : 11.1232}
        pcbRotation={s === "L" ? "0deg" : "180deg"}
        schX={0} schY={0} schSheetName={sheet}>
      <group name={`frontend_${s}`}
        pcbX={-15.157} pcbY={3.136}
        pcbRotation="180deg"
        schX={0} schY={0}>
      <group name={`ic_cluster_${s}`}
        pcbX={0} pcbY={0}
        schX={0} schY={0}>
        <OPA2210IDRGR
          name={ic}
          pcbStyle={NO_REFDES}
          pcbX={0} pcbY={0}
          /* Channel A is the RIAA stage and channel B the Sallen-Key follower. */
          noSchematicRepresentation
          connections={{
            V_POS: N.HT, V_NEG: N.GND, EP: N.GND,
            IN1_POS: n("CART"), IN1_NEG: n("INV"), OUT1: n("RIAA_OUT"),
            IN2_POS: n("SK_VPLUS"), IN2_NEG: n("SK_OUT"), OUT2: n("SK_OUT"),
          }}
        />
        {/* sch: A, the RIAA stage, carries the supply pins; B is drawn inside the
            Sallen-Key stage, IN2_POS on the C11 row and IN2_NEG under OUTB. */}
        <schematicbox name={`${ic}A`} chipRef={`.${ic}`}
          schX={0} schY={sy(0.2)} width={2.165} height={1.6}
          pinLabels={{ pin1: "OUTA", pin2: "IN1_NEG", pin3: "IN1_POS", pin4: "V_NEG", pin8: "V_POS", pin9: "EP" }}
          schPinArrangement={{ leftSide: ["pin2", "pin3"], rightSide: ["pin1"], topSide: ["pin8"], bottomSide: ["pin4", "pin9"] }}
          schPinStyle={{ pin3: { marginTop: 0.7, marginBottom: 0.5 }, pin4: { marginLeft: 1.5 }, pin9: { marginLeft: 0.2 } }} />
        <schematicbox name={`${ic}B`} chipRef={`.${ic}`}
          schX={12.45} schY={sy(0.2)} width={1.5} height={0.6}
          pinLabels={{ pin5: "IN2_POS", pin6: "IN2_NEG", pin7: "OUTB" }}
          schPinArrangement={{ leftSide: ["pin5"], rightSide: ["pin7", "pin6"] }}
          schPinStyle={{ pin7: { marginTop: 0.2 } }} />
        {/* C13 decouples pin 8, V_POS, with its HT pad facing the pin. */}
        <Cap100n0402 name={cn(13)}
          pcbStyle={NO_REFDES}
          pcbX={3.00} pcbY={0.95} pcbRotation="0deg"
          /* sch: upright beside the op-amp, HT above and GND below. */
          schX={2.4} schY={sy(-1.6)} schRotation={270}
          connections={{ pin1: N.HT, pin2: N.GND }} />
        {/* R9, R10 and C13 stand against the op-amp's east side at 0.95 mm pitch, not 0.94:
            courtyards that only touch still raise a courtyard overlap error. */}
        <resistor name={rn(9)} resistance="7.5k" footprint="0402"
          pcbStyle={NO_REFDES}
          pcbX={3.00} pcbY={0}
          pcbRotation="180deg"
          /* sch: RB, the SK bootstrap, under C11 and the follower from SK_MID to IN2_NEG. */
          schX={11.85} schY={sy(-0.9)}
          connections={{ pin1: n("SK_MID"), pin2: n("SK_OUT") }}
          supplierPartNumbers={{ jlcpcb: [JLC.r7k5] }} />
        <resistor name={rn(10)} resistance="61.9k" footprint="0402"
          pcbStyle={NO_REFDES}
          pcbX={3.00} pcbY={-0.95}
          pcbRotation="0deg"
          /* sch: RC, the SK's shunt leg, up from IN2_POS's wire to VGND. */
          schX={11.1} schY={sy(1.75)} schRotation={90}
          connections={{ pin1: n("SK_VPLUS"), pin2: N.VGND }}
          supplierPartNumbers={{ jlcpcb: [JLC.r61k9] }} />
        <resistor name={rn(4)} resistance="196" footprint="0805"
          pcbStyle={NO_REFDES}
          pcbX={-0.7} pcbY={-4.85}
          pcbRotation="0deg"
          /* sch: R4, the gain-setting leg, drawn down from INV. */
          schX={-0.85} schY={sy(6.4)}
          connections={{ pin1: n("INV"), pin2: n("R0C0") }}
          supplierPartNumbers={{ jlcpcb: [JLC.r196] }} />
        {/* C3 is an AC ground with no signal across it, so the longer run from R4 costs nothing.
            VGND's star lands on its pin 2 hole, which reaches every layer. */}
        <RadialBipolar470u name={cn(3)}
          pcbX={6.919480} pcbY={-5.857000} pcbRotation={-23.753337}
          /* sch: C3, the AC ground below R4 that closes the gain leg onto VGND. */
          schX={-0.85} schY={sy(7.8)} schRotation={180}
          connections={{ pin1: n("R0C0"), pin2: N.VGND }} />
      </group>

      {/* The RIAA feedback network as one column beside the op-amp: C5, C4, R5, R6 and C6 at
          1.95 mm pitch with C7 below, so each net runs down one straight column of pads. */}
      {/* sch: the feedback network drawn as its two series arms above the op-amp. The west column,
          R6 with C6 and C7, runs from MID to INV; the east column, R5 with C4 and C5, from RIAA_OUT
          to MID; MID is the gap between them. */}
      <group name={`riaa_fb_${s}`}
        pcbX={-4.16}
        pcbY={0.52}
        schX={0} schY={0}>
        <capacitor name={cn(5)} capacitance="2.2nF" footprint="0805"
          pcbStyle={NO_REFDES}
          pcbX={0} pcbY={3.9} pcbRotation="180deg"
          schX={2.3} schY={sy(5.0)} schRotation={180}
          connections={{ pin1: n("RIAA_OUT"), pin2: n("MID") }}
          supplierPartNumbers={{ jlcpcb: [JLC.c2n2_0805] }} />
        <capacitor name={cn(4)} capacitance="47nF" footprint="0805"
          pcbStyle={NO_REFDES}
          pcbX={0} pcbY={1.95} pcbRotation="180deg"
          schX={2.3} schY={sy(3.6)} schRotation={180}
          connections={{ pin1: n("RIAA_OUT"), pin2: n("MID") }}
          supplierPartNumbers={{ jlcpcb: [JLC.c47n_0805] }} />
        <resistor name={rn(6)} resistance="5.36k" footprint="0805"
          pcbStyle={NO_REFDES}
          pcbX={0} pcbY={-1.95} pcbRotation="0deg"
          schX={-0.85} schY={sy(2.2)} schRotation={180}
          connections={{ pin1: n("MID"), pin2: n("INV") }}
          supplierPartNumbers={{ jlcpcb: [JLC.r5k36] }} />
        <resistor name={rn(5)} resistance="64.9k" footprint="0805"
          pcbStyle={NO_REFDES}
          pcbX={0} pcbY={0} pcbRotation="180deg"
          schX={2.3} schY={sy(2.2)} schRotation={180}
          connections={{ pin1: n("RIAA_OUT"), pin2: n("MID") }}
          supplierPartNumbers={{ jlcpcb: [JLC.r64k9] }} />
        <capacitor name={cn(6)} capacitance="12nF" footprint="0805"
          pcbStyle={NO_REFDES}
          pcbX={0} pcbY={-3.9} pcbRotation="0deg"
          schX={-0.85} schY={sy(3.6)} schRotation={180}
          connections={{ pin1: n("MID"), pin2: n("INV") }}
          supplierPartNumbers={{ jlcpcb: [JLC.c12n_0805] }} />
        {/* C7's 0603 pads are pitched differently from the 0805s above it, so it sits 0.0875 mm off
            the column to put its MID pad on the MID column. */}
        <capacitor name={cn(7)} capacitance="2nF" footprint="0603"
          pcbStyle={NO_REFDES}
          pcbX={-0.0875}
          pcbY={-5.604}
          pcbRotation="0deg"
          schX={-0.85} schY={sy(5.0)} schRotation={180}
          connections={{ pin1: n("MID"), pin2: n("INV") }}
          supplierPartNumbers={{ jlcpcb: [JLC.c2n_0603] }} />
      </group>
      </group>


      {/* The subsonic filter's three films, C9, C10 and C11, form an L at the board's west end, with
          R7 in the pocket between them. All coordinates are the left channel's; the right channel is
          the audio group turned 180°. The fitted films are Panasonic ECWFE2W474J, matched on a meter,
          on the ECWFD2W474J footprint. */}
      <ECWFD2W474J name={cn(9)}
        pcbX={-19.41}
        pcbY={18.1372}
        pcbRotation="180deg"
        schX={5.8} schY={sy(0.2)}
        connections={{ pin1: n("HF_OUT"), pin2: n("N4") }} />
      <ECWFD2W474J name={cn(10)}
        pcbX={-33.1612} pcbY={10.6366}
        pcbRotation="-90deg"
        schX={8.2} schY={sy(0.2)}
        connections={{ pin1: n("N4"), pin2: n("SK_MID") }} />
      <ECWFD2W474J name={cn(11)}
        pcbX={-25.6606} pcbY={-2.666}
        pcbRotation="0deg"
        schX={10.6} schY={sy(0.2)}
        connections={{ pin1: n("SK_MID"), pin2: n("SK_VPLUS") }} />

      <group name={`hf_filter_${s}`}
        pcbX={-27.420600}
        pcbY={15.042000}
        pcbRotation="180deg"
        schX={0} schY={0}>
        <resistor name={rn(7)} resistance="16.5k" footprint="0402"
          pcbX={0} pcbY={0.705}
          pcbRotation="0deg"
          schX={7.4} schY={sy(1.75)} schRotation={90}
          connections={{ pin1: n("N4"), pin2: N.VGND }}
          supplierPartNumbers={{ jlcpcb: [JLC.r16k5] }} />
      </group>

      {/* R8 and C8, the pole that finishes the RIAA curve, sit at the foot of the feedback column
          on the op-amp's output, ahead of the film capacitors. R8 stands vertical on the RIAA_OUT
          column so both its pads share that column's x. */}
      <resistor name={rn(8)} resistance="768" footprint="0402"
        pcbX={-11.9095} pcbY={10.0}
        pcbRotation="90deg"
        schX={3.25} schY={sy(0.2)}
        connections={{ pin1: n("RIAA_OUT"), pin2: n("HF_OUT") }}
        supplierPartNumbers={{ jlcpcb: [JLC.r768] }} />
      <capacitor name={cn(8)} capacitance="1.8nF" footprint="0603"
        pcbX={-14.93} pcbY={10.0}
        pcbRotation="180deg"
        schX={5.0} schY={sy(1.75)} schRotation={90}
        connections={{ pin1: n("HF_OUT"), pin2: N.VGND }}
        supplierPartNumbers={{ jlcpcb: [JLC.c1n8_0603] }} />
      </group>
      {/* The input network stays over its finger, so its x follows the input pin. No part body may
          reach south of y = −15.5, the top of the 13 mm slit. */}
      <group name={`input_${s}`} pcbX={pinX(inPin) + 1.5} pcbY={-12.65}
        schX={0} schY={0} schSheetName={sheet}>
        {/* The input corner shares three rows: C1.pin2 with R3.pin1 (CART), R1, and C1.pin1 with
            R2.pin1 (the input net). Every leg here is therefore straight, and five pcbPaths below are
            derived from these rows, so move them together. C1 is the southernmost body on the board. */}
        <capacitor name={cn(1)} capacitance="470nF" footprint="1206"
          pcbX={-1.5} pcbY={-0.6175} pcbRotation="90deg"
          schX={-4.5} schY={sy(0.0)}
          connections={{ pin1: `net.${inNet}`, pin2: n("CART") }}
          supplierPartNumbers={{ jlcpcb: [JLC.c470n_1206] }} />
        {/* R1 and R2 as one group, mirrored between the channels by rotation. Children take explicit
            coordinates: on @tscircuit/core 0.0.1245, packing a nested group that is not a subcircuit
            collapsed its bounds to a single part. */}
        <group name={`load_div_${s}`}
          pcbX={s === "L" ? -6.07 : 3.07} pcbY={-1.58}
          pcbRotation={s === "L" ? "0deg" : "180deg"}
          schX={0} schY={0}>
          <resistor name={rn(1)} resistance="68k" footprint="0402"
            pcbStyle={NO_REFDES}
            pcbX={0} pcbY={s === "L" ? 0.5 : -0.5} pcbRotation="180deg"
            schX={-6.4} schY={sy(-1.05)} schRotation={270}
            connections={{ pin1: `net.${inNet}`, pin2: N.GND }}
            supplierPartNumbers={{ jlcpcb: [JLC.r68k] }} />
          <resistor name={rn(2)} resistance="150k" footprint="0402"
            pcbStyle={NO_REFDES}
            pcbX={0} pcbY={s === "L" ? -0.5 : 0.5} pcbRotation="180deg"
            schX={-7.6} schY={sy(-1.05)} schRotation={270}
            connections={{ pin1: `net.${inNet}`, pin2: N.GND }}
            supplierPartNumbers={{ jlcpcb: [JLC.r150k] }} />
        </group>
        <group name={`bias_load_${s}`}
          pcbX={s === "L" ? -6.07 : 3.07} pcbY={1.345}
          pcbRotation="0deg"
          schX={0} schY={0}>
          <resistor name={rn(3)} resistance="1M" footprint="0402"
            pcbX={0} pcbY={-0.5}
            pcbRotation={s === "L" ? "180deg" : undefined}
            schX={-2.6} schY={sy(1.05)} schRotation={90}
            connections={{ pin1: n("CART"), pin2: N.VGND }}
            supplierPartNumbers={{ jlcpcb: [JLC.r1m] }} />
        </group>
      </group>

      {/* Each output group sits over its finger, so both are in the west half: A2 for the left
          channel, A1 for the right. Bodies stay north of y = −15.5; the divider's stubs to the
          finger cross the band below it, where only copper may go. SK_OUT_R's trace runs between
          the pads of both couplers, through the 1.40 mm gap this can's footprint leaves. */}
      <group name={`output_${s}`} pcbX={pinX(outPin)} pcbY={-18.27}
        schX={0} schY={0} schSheetName={sheet}>
        {/* C12's positive lead faces north onto SK_OUT, the driven side, which leads while the
            supply ramps. The footprint prints no refdes, so C12 and C62 take REFDES labels. */}
        <EEEFT1E470AR name={cn(12)}
          pcbX={s === "L" ? 0.75 : -0.75}
          pcbY={9.489547}
          pcbRotation="270deg"
          schX={14.4} schY={sy(0.2)}
          connections={{ pin1: n("SK_OUT"), pin2: n("OUT_CAP") }} />
        <group name={`out_div_${s}`} pcbX={0} pcbY={4.17}
          pcbRotation={s === "L" ? "270deg" : "90deg"}
          schX={0} schY={0}>
          <resistor name={rn(11)} resistance="100" footprint="0603"
            pcbX={0} pcbY={0.75}
            pcbRotation={s === "R" ? "180deg" : "0deg"}
            schX={16.1} schY={sy(0.2)}
            connections={{ pin1: n("OUT_CAP"), pin2: `net.${outNet}` }}
            supplierPartNumbers={{ jlcpcb: [JLC.r100] }} />
          {/* R12 returns to VGND, not GND, so the output rests at the same DC level as the source
              selector it feeds and switching sources makes no pop. */}
          <resistor name={rn(12)} resistance="22k" footprint="0603"
            pcbX={0} pcbY={-0.75}
            pcbRotation={s === "R" ? "0deg" : "180deg"}
            schX={17.2} schY={sy(1.75)} schRotation={90}
            connections={{ pin1: `net.${outNet}`, pin2: N.VGND }}
            supplierPartNumbers={{ jlcpcb: [JLC.r22k] }} />
        </group>
      </group>
    </>
  )
}


export const PreamplifierBoard = () => (
  <board
    width={preamplifierWidth}
    height={preamplifierHeight}
    outline={preamplifierOutline}
    layers={4}
    pcbStyle={{ viaPadDiameter: "0.55mm", viaHoleDiameter: "0.2mm" }}
    minTraceWidth={0.2}
    routingDisabled
    isViaInPadAllowed
    /* schMaxTraceDistance keeps its default: the schematic draws a wire between same-net pins
       only within 2.4 units, so a net that renders as a pair of labels means its parts need
       moving closer, not a larger limit. */
  >
    {/* Every signal net and the VGND star is an explicit trace; power pads reach the inner planes
        through the stitch vias in PourStackUp4Layer. The board query server shows HT split per pad
        and the inner planes unreached, which is how it walks vias, not a disconnection. */}


    <schematicsheet name="CH_L" displayName="L channel: input, RIAA stage 1, HF pole, 3rd-order Sallen-Key, output" sheetIndex={0} />
    <schematicsheet name="CH_R" displayName="R channel: input, RIAA stage 1, HF pole, 3rd-order Sallen-Key, output" sheetIndex={1} />
    <schematicsheet name="REF" displayName="Card edge, VGND reference and HT bulk" sheetIndex={2} />

    <net name="HT" isPowerNet />
    <net name="GND" isGroundNet />
    <net name="VGND" isPowerNet />
    {/* Signal nets, declared not power: core reads any name with a "_V" segment
        (SK_VPLUS) as a supply rail and draws it with a power symbol. */}
    {[
      "CART", "RIAA_OUT", "MID", "INV", "R0C0",
      "HF_OUT", "N4",
      // The Sallen-Key nets carry the end-to-end deck's node names: HF_OUT is riaa_out, N4 is n4,
      // SK_MID is sk_a and SK_VPLUS is sk_b. SK_OUT ties the follower's output to its inverting input.
      "SK_MID", "SK_VPLUS", "SK_OUT",
      "OUT_CAP",
    ].flatMap((n) =>
      ["L", "R"].map((ch) => (
        // @ts-expect-error key is a React intrinsic; NetProps omits React.Attributes (same pattern as edge-connector.tsx smtpads)
        <net key={`${n}_${ch}`} name={`${n}_${ch}`} isPowerNet={false} />
      )),
    )}

    <Quad33EdgeConnector
      name="J1"
      slots={PREAMP_SLOTS}
      fingerWidth={3.0}
      /* Finger copper spans y −28.0 to −18.0. Every body sits north of y −15.5, the depth the card
         enters its socket, so nothing comes near the finger tops. */
      fingerLength={10}
      /* The fingers stop 0.5 mm short of the edge, clearing JLCPCB's 0.3 mm copper-to-edge rule;
         the socket's springs touch partway up, as on Quad's cards. */
      edgeGap={0.5}
      orientation="horizontal"
      mirrored
      /* sch: fingers in positional order A1 to A8 top to bottom, because a
         reader checks a card edge against the chassis socket by counting
         fingers. A8 sits on the row of the HT feed into the divider, so HT
         enters the reference block as a drawn wire. */
      schX={-5.6} schY={-11.05} schSheetName="REF"
      schWidth={1.29} schHeight={3.9}
      schPinArrangement={{
        rightSide: {
          pins: ["A1", "A2", "A3", "A4", "A5", "A6", "A7", "A8"],
          direction: "top-to-bottom",
        },
      }}
      /* The default 0.2-unit pin pitch overprints CH2_OUT on CH1_OUT and GND
         on CH2_IN. Widen every gap so all eight finger labels stand alone. */
      schPinStyle={{
        A2: { marginTop: 0.3 }, A3: { marginTop: 0.3 },
        A4: { marginTop: 0.3 }, A5: { marginTop: 0.3 },
        A6: { marginTop: 0.3 }, A7: { marginTop: 0.3 },
        A8: { marginTop: 0.3 },
      }}
      pcbX={PREAMP_CONNECTOR_X}
      pcbBottomEdgeY={-preamplifierHeight / 2}
      powerPins={[8]}
      groundPins={[5]}
      /* On Quad's card A3 and A7 returned the feedback network through the disc adaptor's
         sensitivity network (TONE.cir). This card carries the whole network and the disc adaptor
         leaves its pins 8 and 9 open, so both ends float. */
      noConnectPins={[3, 7]}
      connections={{
        A1: "net.CH2_OUT", A2: "net.CH1_OUT",
        A4: "net.CH1_IN", A5: N.GND,
        A6: "net.CH2_IN", A8: N.HT,
      }}
    />

    {/* U3 makes VGND, half of HT, at the top centre between the channels, so the VGND star reaches
        both equally. Each part sits on the row of the pin it serves. */}
    <group name="u3_cluster"
      pcbX={cx(0)}
      pcbY={22.2}
      schX={0} schY={0} schSheetName="REF">
      <OPA2210IDRGR
        name="U3"
        pcbX={0} pcbY={0}
        schX={0} schY={-15.2} schWidth={2.165} schHeight={2.4}
        schPinArrangement={{
          /* U3's two VGND pins, IN1_NEG and IN2_POS, sit together so the follower's feedback and the
             spare channel's reference join across one pin gap. Ordered like U1 and U2, that link
             would cross HT_DIVMID. */
          leftSide: { pins: ["IN1_NEG", "IN2_POS", "IN1_POS"], direction: "top-to-bottom" },
          rightSide: { pins: ["OUT1", "OUT2", "IN2_NEG"], direction: "top-to-bottom" },
          topSide: { pins: ["V_POS"], direction: "left-to-right" },
          bottomSide: { pins: ["V_NEG", "EP"], direction: "left-to-right" },
        }}
        /* V_NEG and EP land on the default 0.2-unit bottom-side pitch, which
           overprints their two labels. Both are GND; spread them so the sheet
           still says so twice. */
        schPinStyle={{
          V_NEG: { marginLeft: 0.7 },
          EP: { marginLeft: 0.9 },
          IN2_POS: { marginTop: 0.7 },
          IN1_POS: { marginTop: 0.7 },
        }}
        connections={{
          V_POS: N.HT, V_NEG: N.GND, EP: N.GND,
          // ch A, the VGND follower. OUT1 (pin1) is U3's only VGND net member;
          // IN1_NEG (feedback) and IN2_POS/IN2_NEG (spare B) reach VGND only
          // through the under-U3 bridge traces below.
          IN1_POS: "net.HT_DIVMID", OUT1: N.VGND,
        }}
      />
      {/* C80 decouples pin 8 on the pin's own row, so pin, via, plane, via and capacitor lie on one
          straight line. */}
      <Cap100n0402 name="C80"
        pcbX={3.00} pcbY={0.75} pcbRotation="0deg"
        schX={2.0} schY={-17.0} schRotation={270}
        connections={{ pin1: N.HT, pin2: N.GND }} />
      {/* U3's output drives the VGND star with no capacitor on it: a capacitive load on the
          follower takes its phase margin and it oscillates. R80 and R81, the divider, stand
          vertical side by side south of U3, with both HT_DIVMID pads on one row and both plane pads
          on another, each plane pad taking its own via down, so the divider needs no top-side HT
          copper. */}
      {/* C82 stays outside this group so its courtyard does not swallow the group's bounds. */}
      <group name="rc_div" pcbX={-0.465} pcbY={-3.70} schX={0} schY={0}>
        <resistor name="R80" resistance="22k" footprint="0805"
          pcbX={0.975} pcbY={0} pcbRotation="90deg"
          schX={-3.0} schY={-13.8} schRotation={270}
          connections={{ pin1: N.HT, pin2: "net.HT_DIVMID" }}
          supplierPartNumbers={{ jlcpcb: [JLC.r22k_0805] }} />
        <resistor name="R81" resistance="22k" footprint="0805"
          pcbX={-0.975} pcbY={0} pcbRotation="270deg"
          schX={-3.0} schY={-16.6} schRotation={270}
          connections={{ pin1: "net.HT_DIVMID", pin2: N.GND }}
          supplierPartNumbers={{ jlcpcb: [JLC.r22k_0805] }} />
      </group>
      {/* C82 filters the divider. At 47 µF, preamplifier-supply-rejection fails its −20 % tolerance corner,
          so C82 is 100 µF. */}
      <EEEFT1E101AP name="C82"
        pcbX={-6.20} pcbY={-4.00}
        pcbRotation="270deg"
        schX={-4.6} schY={-16.6} schRotation={270}
        connections={{ pin1: "net.HT_DIVMID", pin2: N.GND }} />
    </group>

    {/* U3's pins 1, 2 and 5 are VGND: the follower's output, its feedback and the spare channel's
        reference. Pins 1 and 2 join on top, because vias at the 0.5 mm pin pitch would overlap. The
        link to pin 5 runs in U3's frame, down a via, along the bottom under the exposed pad to the
        right arm's via at pin 5. It carries the right channel's whole VGND arm, so it is 0.4 mm wide
        like the trunk; the right arm's stub at pin 5 passes close to IN2_NEG's pad, so do not move
        that via or widen these traces. The only metal the two channels' VGND arms share is the OUTA
        pad and its barrel.
        Core drills a via at every via point of every trace, so where two traces meet at one via only
        one declares it. The other is a pcbPaths run that ends there on the bottom: a pcbPath would
        append its end pad on the bottom layer too, and pcbPaths appends nothing. */}
    <trace name="U3.OUTA--U3.IN1_NEG" from=".U3 > .OUTA" to=".U3 > .IN1_NEG" pcbPath={[
      { x: -1.407, y: 0.75 },
      { x: -1.407, y: 0.25 },
    ]} />
    <trace name="U3.OUTA--U3.IN2_POS" from=".U3 > .OUTA" to=".U3 > .IN2_POS" thickness={0.4} pcbPaths={[[
      ".U3 > .OUTA",
      { x: -1.407, y: 0.75, via: true, toLayer: "bottom" },
      { x: -1.407, y: 0.75 },
      { x: -1.407, y: -0.15 },
      { x: -0.707, y: -0.85 },
      { x: 1.407, y: -0.85 },
    ]]} />
    {/* U3's spare channel B is a follower: IN2_POS holds VGND and IN2_NEG ties to OUTB. OUTB must
        not join VGND, where it would fight OUTA, and a channel left open rails on its own offset. */}
    <trace name="U3.IN2_NEG--U3.OUTB" from=".U3 > .IN2_NEG" to=".U3 > .OUTB" pcbPath={[
      { x: 1.407, y: -0.25 },
      { x: 1.407, y: 0.25 },
    ]} />
    {/* Names the follower's tie so the schematic prints a net name rather than the trace's name.
        It adds no copper, and it is not a VGND net, for the reason above. */}
    <netlabel net="U3B_FB" connection="U3.OUTB"
      schX={2.4} schY={-15.6} anchorSide="left" />

    {/* Bypass legs between a capacitor and a supply pin end on their net rather than a pad, so core sets
        no automatic 1 mm decoupling limit (check:layout grades the distance); the pcbPaths
        port entries keep both pads as the copper's ends. */}
    <trace name="U3.V_POS--C80.pin1" from=".U3 > .V_POS" to={N.HT} pcbPaths={[[
      ".U3 > .V_POS",
      { x: 1.407, y: 0.75 },
      { x: 2.49, y: 0.75 },
      ".C80 > .pin1",
    ]]} />

    {/* U3's exposed-pad vias are the north pair, because the VGND bridge blocks the south (see the
        preamplifier entry in sync-stitch-vias.ts). */}
    <trace name="EPG_V_NEG_U3" from=".U3 > .V_NEG" to=".U3 > .EP" thickness="0.25mm"
      pcbPath={[{ x: -0.75, y: -0.75 }]} />

    {/* HT_DIVMID: U3's VGND set-point divider (HT, R80, HT_DIVMID,
        R81 to GND, filtered by C82), tapped by U3.IN1_POS. R81.pin1 is the
        hub. */}
    <trace name="C82.pin1--R81.pin1" from=".C82 > .pin1" to=".R81 > .pin1" pcbPath={[
      { x: -2.670, y: 0 },
      { x: -1.212, y: 1.458 },
      { x: -1.212, y: 4.76 },
    ]} />
    {/* HT_DIVMID must reach IN1_POS from the west: the x = −1.407 column runs through V_NEG's GND
        pad, and the slots between the pad columns and the exposed pad are too narrow for a trace.
        The first step west rides R81.pin1's other trace, so it adds no copper. */}
    <trace name="R81.pin1--U3.IN1_POS" from=".R81 > .pin1" to=".U3 > .IN1_POS" pcbPath={[
      { x: -0.912, y: 0 },
      { x: -0.912, y: -0.63 },
      { x: -3.45, y: -0.63 },
      { x: -3.45, y: 0.033 },
    ]} />
    <trace name="R80.pin2--R81.pin1" from=".R80 > .pin2" to=".R81 > .pin1" pcbPath={[
      { x: 0.912, y: 0.0 },
      { x: 0.912, y: 1.95 },
    ]} />

    {/* Right channel routes. A pcbPath is in its from component's frame, turned with that
        component's rotation. */}

    <trace name="C60.pin1--C59.pin2" from=".C60 > .pin1" to=".C59 > .pin2" pcbPath={[
      { x: -7.5006, y: 0 },
      { x: -7.5006, y: 6.2506 },
    ]} />

    <trace name="R54.pin2--C53.pin1" from=".R54 > .pin2" to=".C53 > .pin1" pcbPath={[
      { x: 0.9125, y: 0 },
      { x: 5.33126, y: 0 },
    ]} />

    <trace name="C51.pin2--U1.pin3" from=".C51 > .pin2" to=".U1 > .pin3" pcbPath={[
      { x: 1.4625, y: 0, via: true, toLayer: "bottom" },
      { x: 1.4625, y: 0 },
    ]} />

    <trace name="R55.pin1--R58.pin1" from=".R55 > .pin1" to=".R58 > .pin1" pcbPath={[
      { x: -0.9125, y: 0, via: true, toLayer: "bottom" },
      { x: -0.9125, y: 0 },
      { x: -0.9125, y: 6.874 },
      { x: -0.9125, y: 6.874, via: true, toLayer: "top" },
      { x: -0.9125, y: 6.874 },
    ]} />
    <trace name="R58.pin2--C59.pin1" from=".R58 > .pin2" to=".C59 > .pin1" pcbPath={[
      { x: 0.51, y: 0 },
      { x: 8.1372, y: 0 },
    ]} />
    {/* The link enters R58.pin2 along its row, not on the 45°: a 45° into one pad of a part at
        this pitch passes too close to the other pad, here RIAA_OUT's. */}
    <trace name="C58.pin1--R58.pin2" from=".C58 > .pin1" to=".R58 > .pin2" pcbPath={[
      { x: -0.825, y: 0 },
      { x: -1.335, y: -0.510 },
      { x: -3.0205, y: -0.510 },
    ]} />
    {/* C58's VGND arm goes straight to the hub at C53.pin2, not through R57, which closed a ring
        round the pads. */}
    <trace name="C58.pin2--C53.pin2" from=".C58 > .pin2" to=".C53 > .pin2" thickness={0.4} pcbPath={[
      { x: 0.825, y: 0 },
      { x: 9.4347, y: 0 },
    ]} />

    <trace name="U1.IN1_NEG--R56.pin2" from=".U1 > .IN1_NEG" to=".R56 > .pin2" pcbPath={[
      { x: -1.407, y: 0.25 },
      { x: -1.924, y: 0.25 },
      { x: -3.248, y: -1.074 },
      { x: -3.248, y: -1.43 },
    ]} />
    <trace name="R56.pin2--C56.pin2" from=".R56 > .pin2" to=".C56 > .pin2" pcbPath={[
      { x: 0.912, y: 0 },
      { x: 0.912, y: -1.95 },
    ]} />
    <trace name="C56.pin2--R54.pin1" from=".C56 > .pin2" to=".R54 > .pin1" pcbPath={[
      { x: 0.912, y: 0 },
      { x: 2.382, y: -1.47 },
      { x: 2.5475, y: -1.47 },
    ]} />
    <trace name="C57.pin2--R54.pin1" from=".C57 > .pin2" to=".R54 > .pin1" pcbPath={[
      { x: 0.825, y: 0 },
      { x: 2.401, y: 0 },
      { x: 2.635, y: 0.234 },
    ]} />

    {/* MID and RIAA_OUT run as straight verticals down the feedback bank's two pad columns. */}
    <trace name="C55.pin2--C54.pin2" from=".C55 > .pin2" to=".C54 > .pin2" pcbPath={[{ x: 0.9125, y: 0 }, { x: 0.9125, y: 1.95 }]} />
    <trace name="C54.pin2--R55.pin2" from=".C54 > .pin2" to=".R55 > .pin2" pcbPath={[{ x: 0.913, y: 0 }, { x: 0.913, y: 1.95 }]} />
    <trace name="R55.pin2--R56.pin1" from=".R55 > .pin2" to=".R56 > .pin1" pcbPath={[{ x: 0.913, y: 0 }, { x: 0.913, y: 1.95 }]} />
    <trace name="R56.pin1--C56.pin1" from=".R56 > .pin1" to=".C56 > .pin1" pcbPath={[{ x: -0.913, y: 0 }, { x: -0.913, y: -1.95 }]} />
    <trace name="C56.pin1--C57.pin1" from=".C56 > .pin1" to=".C57 > .pin1" pcbPath={[{ x: -0.9125, y: 0 }, { x: -0.9125, y: -1.704 }]} />
    <trace name="C55.pin1--C54.pin1" from=".C55 > .pin1" to=".C54 > .pin1" pcbPath={[{ x: -0.9125, y: 0 }, { x: -0.9125, y: 1.95 }]} />
    <trace name="C54.pin1--R55.pin1" from=".C54 > .pin1" to=".R55 > .pin1" pcbPath={[{ x: -0.912, y: 0 }, { x: -0.912, y: 1.95 }]} />

    <trace name="U1.OUTA--R55.pin1" from=".U1 > .OUTA" to=".R55 > .pin1" pcbPath={[
      { x: -1.407, y: 0.75 },
      { x: -3.018, y: 0.75 },
      { x: -3.248, y: 0.52 },
    ]} />
    <trace name="U1.V_POS--C63.pin1" from=".U1 > .V_POS" to={N.HT} pcbPaths={[[
      ".U1 > .V_POS",
      { x: 1.407, y: 0.75 },
      { x: 2.29, y: 0.75 },
      { x: 2.49, y: 0.95 },
      ".C63 > .pin1",
    ]]} />
    {/* V_NEG, the op-amp's only ground pin, bonds to the exposed pad by a top-copper spoke, and the
        pad carries the vias to inner1. TI's land pattern (SBOS924H, DRG0008B note 5) puts vias in
        the exposed pad only, never in pin pads, where they would wick solder. U2 and U3 use the
        same path, in the footprint's own frame. */}
    <trace name="EPG_V_NEG_R" from=".U1 > .V_NEG" to=".U1 > .EP" thickness="0.25mm"
      pcbPath={[{ x: -0.75, y: -0.75 }]} />
    <trace name="U1.IN2_NEG--U1.OUTB" from=".U1 > .IN2_NEG" to=".U1 > .OUTB" pcbPath={[
      { x: 1.407, y: -0.25 },
      { x: 1.407, y: 0.25 },
    ]} />
    <trace name="R59.pin2--U1.IN2_NEG" from=".R59 > .pin2" to=".U1 > .IN2_NEG" pcbPath={[
      { x: 0.51, y: 0 },
      { x: 1.343, y: 0 },
      { x: 1.593, y: 0.25 },
    ]} />
    <trace name="U1.IN2_POS--R60.pin1" from=".U1 > .IN2_POS" to=".R60 > .pin1" pcbPath={[
      { x: 1.407, y: -0.75 },
      { x: 2.29, y: -0.75 },
      { x: 2.49, y: -0.95 },
    ]} />
    {/* SK_VPLUS rises up the gutter between the pad columns of C63, R59 and R60, 0.15 mm wide
        because it carries only bias current. Its centreline is the via channel's centre, so do not
        move it. */}
    <trace name="C61.pin2--R60.pin1" from=".C61 > .pin2" to=".R60 > .pin1" thickness={0.15} pcbPath={[
      { x: 7.5006, y: 0 },
      { x: 7.5006, y: 6.239 },
      { x: 8.0136, y: 6.752 },
    ]} />
    <trace name="R60.pin2--C53.pin2" from=".R60 > .pin2" to=".C53 > .pin2" thickness={0.4} pcbPath={[
      { x: 0.51, y: 0 },
      { x: 0.51, y: -0.2163 },
      { x: 6.2077, y: -5.914 },
    ]} />
    {/* SK_MID runs under C53, which stands off the board on its leads. */}
    <trace name="R59.pin1--C60.pin2" from=".R59 > .pin1" to=".C60 > .pin2" pcbPath={[
      { x: -0.51, y: 0 },
      { x: -15.0042, y: 0 },
    ]} />
    <trace name="C60.pin2--C61.pin1" from=".C60 > .pin2" to=".C61 > .pin1" pcbPath={[
      { x: 7.5006, y: 0 },
      { x: 13.3026, y: 0 },
    ]} />

    <trace name="R57.pin1--C59.pin2" from=".R57 > .pin1" to=".C59 > .pin2" pcbPath={[
      { x: -0.51, y: 0 },
      { x: -0.51, y: -3.8002 },
    ]} />
    <trace name="R57.pin2--C53.pin2" from=".R57 > .pin2" to=".C53 > .pin2" thickness={0.4} pcbPath={[
      { x: 0.51, y: 0 },
      { x: 0.51, y: 0.7711 },
      { x: -3.0559, y: 4.337 },
    ]} />
    <trace name="R53.pin1--C51.pin2" from=".R53 > .pin1" to=".C51 > .pin2" pcbPath={[
      { x: -0.51, y: 0 },
      { x: -4.57, y: 0 },
    ]} />

    {/* VGND star legs. The hub is C53's pin 2 hole, which reaches every layer. This path is authored
        from C53, which carries the can's −23.75° turn, so its local points are the world route
        turned into that frame: straight south from the hub on x = 12.1047, 45° south-west to
        (7.5, −11.805), then west into R53.pin2. */}
    <trace name="C53.pin2--R53.pin2" from=".C53 > .pin2" to=".R53 > .pin2" thickness={0.4} pcbPath={[
      { x: 2.5, y: 0 },
      { x: 5.852687, y: -7.618408 },
      { x: 3.492834, y: -13.687808 },
      { x: 2.641616, y: -14.062412 },
    ]} />

    {/* Routed from C51, because a pcbPath from J1 is in board coordinates, not the component's. */}
    <trace name="C51.pin1--J1.A6" from=".C51 > .pin1" to=".J1 > .A6" pcbPath={[
      { x: -1.4625, y: 0 },
      { x: -8.8825, y: 0 },
    ]} />
    <trace name="R52.pin1--R51.pin1" from=".R52 > .pin1" to=".R51 > .pin1" pcbPath={[
      { x: -0.51, y: 0 },
      { x: -0.51, y: 1.0 },
    ]} />
    <trace name="R52.pin1--C51.pin1" from=".R52 > .pin1" to=".C51 > .pin1" pcbPath={[
      { x: -0.51, y: 0 },
      { x: -4.57, y: 0 },
    ]} />

    {/* Left channel routes. The left audio group is the right's turned 180°, which negates both the
        offset and the from component's frame, so a trace with both ends in the audio group has the
        same pcbPath as its right twin. Traces that leave the group are worked out on their own. */}

    <trace name="C10.pin1--C9.pin2" from=".C10 > .pin1" to=".C9 > .pin2" pcbPath={[
      { x: -7.5006, y: 0 },
      { x: -7.5006, y: 6.2506 },
    ]} />
    <trace name="R4.pin2--C3.pin1" from=".R4 > .pin2" to=".C3 > .pin1" pcbPath={[
      { x: 0.9125, y: 0 },
      { x: 5.33126, y: 0 },
    ]} />
    <trace name="C1.pin2--U2.pin3" from=".C1 > .pin2" to=".U2 > .pin3" pcbPath={[
      { x: 1.4625, y: 0, via: true, toLayer: "bottom" },
      { x: 1.4625, y: 0 },
    ]} />
    {/* RIAA_OUT drops to the bottom layer through vias in its pads. It is a low-impedance op-amp
        output, so the change of reference plane costs nothing. */}
    <trace name="R5.pin1--R8.pin1" from=".R5 > .pin1" to=".R8 > .pin1" pcbPath={[
      { x: -0.9125, y: 0, via: true, toLayer: "bottom" },
      { x: -0.9125, y: 0 },
      { x: -0.9125, y: 6.874 },
      { x: -0.9125, y: 6.874, via: true, toLayer: "top" },
      { x: -0.9125, y: 6.874 },
    ]} />
    <trace name="R8.pin2--C9.pin1" from=".R8 > .pin2" to=".C9 > .pin1" pcbPath={[
      { x: 0.51, y: 0 },
      { x: 8.1372, y: 0 },
    ]} />
    <trace name="C8.pin1--R8.pin2" from=".C8 > .pin1" to=".R8 > .pin2" pcbPath={[
      { x: -0.825, y: 0 },
      { x: -1.335, y: -0.510 },
      { x: -3.0205, y: -0.510 },
    ]} />
    <trace name="C8.pin2--C3.pin2" from=".C8 > .pin2" to=".C3 > .pin2" thickness={0.4} pcbPath={[
      { x: 0.825, y: 0 },
      { x: 9.4347, y: 0 },
    ]} />

    <trace name="U2.IN1_NEG--R6.pin2" from=".U2 > .IN1_NEG" to=".R6 > .pin2" pcbPath={[
      { x: -1.407, y: 0.25 },
      { x: -1.918, y: 0.25 },
      { x: -3.248, y: -1.08 },
      { x: -3.248, y: -1.43 },
    ]} />
    <trace name="R6.pin2--C6.pin2" from=".R6 > .pin2" to=".C6 > .pin2" pcbPath={[
      { x: 0.912, y: 0 },
      { x: 0.912, y: -1.95 },
    ]} />
    <trace name="C6.pin2--R4.pin1" from=".C6 > .pin2" to=".R4 > .pin1" pcbPath={[
      { x: 0.912, y: 0 },
      { x: 2.382, y: -1.47 },
      { x: 2.5475, y: -1.47 },
    ]} />
    <trace name="C7.pin2--R4.pin1" from=".C7 > .pin2" to=".R4 > .pin1" pcbPath={[
      { x: 0.825, y: 0 },
      { x: 2.401, y: 0 },
      { x: 2.635, y: 0.234 },
    ]} />

    <trace name="C5.pin2--C4.pin2" from=".C5 > .pin2" to=".C4 > .pin2" pcbPath={[{ x: 0.9125, y: 0 }, { x: 0.9125, y: 1.95 }]} />
    <trace name="C4.pin2--R5.pin2" from=".C4 > .pin2" to=".R5 > .pin2" pcbPath={[{ x: 0.913, y: 0 }, { x: 0.913, y: 1.95 }]} />
    <trace name="R5.pin2--R6.pin1" from=".R5 > .pin2" to=".R6 > .pin1" pcbPath={[{ x: 0.913, y: 0 }, { x: 0.913, y: 1.95 }]} />
    <trace name="R6.pin1--C6.pin1" from=".R6 > .pin1" to=".C6 > .pin1" pcbPath={[{ x: -0.913, y: 0 }, { x: -0.913, y: -1.95 }]} />
    <trace name="C6.pin1--C7.pin1" from=".C6 > .pin1" to=".C7 > .pin1" pcbPath={[{ x: -0.9125, y: 0 }, { x: -0.9125, y: -1.704 }]} />
    <trace name="C5.pin1--C4.pin1" from=".C5 > .pin1" to=".C4 > .pin1" pcbPath={[{ x: -0.9125, y: 0 }, { x: -0.9125, y: 1.95 }]} />
    <trace name="C4.pin1--R5.pin1" from=".C4 > .pin1" to=".R5 > .pin1" pcbPath={[{ x: -0.912, y: 0 }, { x: -0.912, y: 1.95 }]} />

    <trace name="U2.OUTA--R5.pin1" from=".U2 > .OUTA" to=".R5 > .pin1" pcbPath={[
      { x: -1.407, y: 0.75 },
      { x: -3.018, y: 0.75 },
      { x: -3.248, y: 0.52 },
    ]} />
    <trace name="U2.V_POS--C13.pin1" from=".U2 > .V_POS" to={N.HT} pcbPaths={[[
      ".U2 > .V_POS",
      { x: 1.407, y: 0.75 },
      { x: 2.29, y: 0.75 },
      { x: 2.49, y: 0.95 },
      ".C13 > .pin1",
    ]]} />
    <trace name="EPG_V_NEG_L" from=".U2 > .V_NEG" to=".U2 > .EP" thickness="0.25mm"
      pcbPath={[{ x: -0.75, y: -0.75 }]} />
    <trace name="U2.IN2_NEG--U2.OUTB" from=".U2 > .IN2_NEG" to=".U2 > .OUTB" pcbPath={[
      { x: 1.407, y: -0.25 },
      { x: 1.407, y: 0.25 },
    ]} />
    <trace name="R9.pin2--U2.IN2_NEG" from=".R9 > .pin2" to=".U2 > .IN2_NEG" pcbPath={[
      { x: 0.51, y: 0 },
      { x: 1.343, y: 0 },
      { x: 1.593, y: 0.25 },
    ]} />
    <trace name="U2.IN2_POS--R10.pin1" from=".U2 > .IN2_POS" to=".R10 > .pin1" pcbPath={[
      { x: 1.407, y: -0.75 },
      { x: 2.29, y: -0.75 },
      { x: 2.49, y: -0.95 },
    ]} />
    <trace name="C11.pin2--R10.pin1" from=".C11 > .pin2" to=".R10 > .pin1" thickness={0.15} pcbPath={[
      { x: 7.5006, y: 0 },
      { x: 7.5006, y: 6.239 },
      { x: 8.0136, y: 6.752 },
    ]} />
    <trace name="R10.pin2--C3.pin2" from=".R10 > .pin2" to=".C3 > .pin2" thickness={0.4} pcbPath={[
      { x: 0.51, y: 0 },
      { x: 0.51, y: -0.2163 },
      { x: 6.2077, y: -5.914 },
    ]} />
    <trace name="R9.pin1--C10.pin2" from=".R9 > .pin1" to=".C10 > .pin2" pcbPath={[
      { x: -0.51, y: 0 },
      { x: -15.0042, y: 0 },
    ]} />
    <trace name="C10.pin2--C11.pin1" from=".C10 > .pin2" to=".C11 > .pin1" pcbPath={[
      { x: 7.5006, y: 0 },
      { x: 13.3026, y: 0 },
    ]} />

    <trace name="R7.pin1--C9.pin2" from=".R7 > .pin1" to=".C9 > .pin2" pcbPath={[
      { x: -0.51, y: 0 },
      { x: -0.51, y: -3.8002 },
    ]} />
    {/* R7's VGND arm leaves pin 2 southward before its 45°: a 45° straight off the pad would pass
        too close to R7.pin1, which is N4. */}
    <trace name="R7.pin2--C3.pin2" from=".R7 > .pin2" to=".C3 > .pin2" thickness={0.4} pcbPath={[
      { x: 0.51, y: 0 },
      { x: 0.51, y: 0.7711 },
      { x: -3.0559, y: 4.337 },
    ]} />
    <trace name="R3.pin1--C1.pin2" from=".R3 > .pin1" to=".C1 > .pin2" pcbPath={[
      { x: -0.51, y: 0 },
      { x: -4.57, y: 0 },
    ]} />

    <trace name="C1.pin1--J1.A4" from=".C1 > .pin1" to=".J1 > .A4" pcbPath={[
      { x: -1.4625, y: 0 },
      { x: -8.8825, y: 0 },
    ]} />
    <trace name="R2.pin1--R1.pin1" from=".R2 > .pin1" to=".R1 > .pin1" pcbPath={[
      { x: -0.51, y: 0 },
      { x: -0.51, y: -1.0 },
    ]} />
    <trace name="R2.pin1--C1.pin1" from=".R2 > .pin1" to=".C1 > .pin1" pcbPath={[
      { x: -0.51, y: 0 },
      { x: -4.57, y: 0 },
    ]} />

    {/* Output chain, per channel: SK_OUT, C12, OUT_CAP, R11 100 Ω to the finger, and R12 22 kΩ from
        the finger to VGND. Rotations here add the out_div group's to each part's own. */}
    <trace name="R11.pin1--C12.pin2" from=".R11 > .pin1" to=".C12 > .pin2" pcbPath={[
      { x: -0.825, y: 0 },
      { x: -3.2195, y: 0 },
    ]} />
    <trace name="R61.pin1--C62.pin2" from=".R61 > .pin1" to=".C62 > .pin2" pcbPath={[
      { x: -0.825, y: 0 },
      { x: -3.2195, y: 0 },
    ]} />
    {/* R11 and R12 join at one point on the finger's centre line, and a single stem runs down to
        the finger. */}
    <trace name="R11.pin2--J1.A2" from=".R11 > .pin2" to=".J1 > .A2" pcbPath={[
      { x: 0.825, y: 0 },
      { x: 1.575, y: -0.75 },
      { x: 4.15, y: -0.75 },
    ]} />
    <trace name="R12.pin1--J1.A2" from=".R12 > .pin1" to=".J1 > .A2" pcbPath={[
      { x: -0.825, y: 0 },
      { x: -1.575, y: -0.75 },
      { x: -4.15, y: -0.75 },
    ]} />
    <trace name="R61.pin2--J1.A1" from=".R61 > .pin2" to=".J1 > .A1" pcbPath={[
      { x: 0.825, y: 0 },
      { x: 1.575, y: 0.75 },
      { x: 4.15, y: 0.75 },
    ]} />
    <trace name="R62.pin1--J1.A1" from=".R62 > .pin1" to=".J1 > .A1" pcbPath={[
      { x: -0.825, y: 0 },
      { x: -1.575, y: 0.75 },
      { x: -4.15, y: 0.75 },
    ]} />

    {/* SK_OUT_L runs on the bottom, from a via at C12.pin1 to a via in R9.pin2's pad, because the
        top layer over this tower carries SK_OUT_R. Its column doglegs between C11.pin2's barrel and
        U2's V_POS via, which pin it from opposite sides, and it ends in a 0.3 mm chamfer rather than
        a full 45° to keep clear of C13's pad corner. A plain point repeats each via's location so
        the copper renders wire to wire. */}
    <trace name="C12.pin1--R9.pin2" from=".C12 > .pin1" to=".R9 > .pin2" thickness={0.2} pcbPath={[
      { x: -2.100072, y: 0, via: true, toLayer: "bottom" },
      { x: -2.100072, y: 0 },
      { x: -8.460072, y: 6.36 },
      { x: -13.380453, y: 6.36 },
      { x: -13.673453, y: 6.067 },
      { x: -14.829453, y: 6.067 },
      { x: -15.129453, y: 5.767 },
      { x: -15.129453, y: 5.513 },
      { x: -15.129453, y: 5.513, via: true, toLayer: "top" },
    ]} />

    {/* SK_OUT_R crosses the board on the top layer, because the input and VGND runs take the
        bottom. It can cross the RIAA_OUT column only south of C59.pin1's barrel, so it runs between
        C12's two pads at y −8.986, the height that leaves equal gaps to C12.pin2 and to the barrel,
        then drops to the bottom and climbs R59's column into a via in R59.pin2's pad. A plain point
        repeats each via's location before the via: with `via: true` alone the via point carries the
        move, and the PCB viewer, which draws only wire-to-wire segments, drops the run. */}
    <trace name="C62.pin1--R59.pin2" from=".C62 > .pin1" to=".R59 > .pin2" thickness={0.2} pcbPath={[
      { x: -2.100072, y: 0 },
      { x: 0.205547, y: 2.305619 },
      { x: 0.205547, y: 29.3895 },
      { x: -5.531953, y: 35.127 },
      { x: -5.531953, y: 35.127, via: true, toLayer: "bottom" },
      { x: -5.531953, y: 35.127 },
      { x: -16.767653, y: 35.127 },
      { x: -16.767653, y: 35.127, via: true, toLayer: "top" },
    ]} />

    {/* VGND is a routed star, not a pour, and U3's output is its only driver. Each channel's hub is
        the pin 2 hole of its own can, C3 or C53, and each channel's parts return to their own hub,
        so neither channel's VGND current crosses the other's copper. The arms are 0.4 mm wide. */}

    {/* The left arm runs on the bottom from the OUTA via to a via in C8.pin2's pad and continues to
        the hub as C8's own arm. It passes under HF_OUT_L on the other outer layer, with both inner
        planes between them. It is authored from C8.pin2 and ends on the OUTA via, which the pin 5
        link drills. */}
    <trace name="U3.OUTA--C8.pin2" from=".U3 > .OUTA" to=".C8 > .pin2" thickness={0.4} pcbPaths={[[
      ".C8 > .pin2",
      { x: -15.755, y: -8.987, via: true, toLayer: "bottom" },
      { x: -15.755, y: -8.987 },
      { x: -6.018, y: 0.75 },
      { x: -1.407, y: 0.75 },
    ]]} />
    {/* The right arm leaves pin 5, the same VGND node reached through the bridge under U3, on one
        45° to the plunge into the C53 hub. The board query server's describe_net VGND then reports
        two connectivity components, because pin 5 is not a declared VGND member; the copper is
        continuous, and the build gives every VGND trace the same connectivity key. */}
    {/* A via in the middle of a path needs a plain point at its own coordinates on each side: if
        the point before it sits elsewhere, no copper is drawn over the gap and check:routing reports
        a misaligned via. A via at the start or end of a path takes its point from the pad. */}
    <trace name="U3.IN2_POS--C53.pin2" from=".U3 > .IN2_POS" to=".C53 > .pin2" thickness={0.4} pcbPath={[
      { x: 1.407, y: -0.75 },
      { x: 1.407, y: -0.85 },
      { x: 1.407, y: -0.85, via: true, toLayer: "bottom" },
      { x: 1.407, y: -0.85 },
      { x: 12.1047, y: -11.5477 },
      { x: 12.1047, y: -21.0768 },
    ]} />
    {/* R12 to the left hub: down a via at pin 2, north on the bottom along x = −24.66, and a short
        45° into the hole. R3's run is authored from R3.pin2 and ends on the same via. Both are
        authored in R12's frame, turned 90°:
        world x = −24.66 − py, world y = −14.1 + px. */}
    <trace name="R12.pin2--C3.pin2" from=".R12 > .pin2" to=".C3 > .pin2" thickness={0.4} pcbPath={[
      { x: 0.825, y: 0, via: true, toLayer: "bottom" },
      { x: 0.825, y: 0 },
      { x: 27.0177, y: 0 },
      { x: 27.313, y: -0.2953 },
    ]} />
    {/* R62's spoke to R53 runs on the bottom. Its lane at y −12.735 passes between R1's GND vias to
        the south and the CART vias to the north, at the height where both channels read the same
        clearances; if the input cluster rises, raise the lane with it by adding the rise to the two
        1.365 locals. Authored in R62's frame, turned 90°: world x = −28.24 − py,
        world y = −14.1 + px. */}
    <trace name="R62.pin2--R53.pin2" from=".R62 > .pin2" to=".R53 > .pin2" thickness={0.4} pcbPath={[
      { x: 0.825, y: 0, via: true, toLayer: "bottom" },
      { x: 0.825, y: 0 },
      { x: -0.05, y: -0.875 },
      { x: -0.05, y: -4.24 },
      { x: 1.365, y: -5.655 },
      { x: 1.365, y: -34.81 },
      { x: 2.295, y: -35.74 },
      { x: 2.295, y: -35.74, via: true, toLayer: "top" },
      { x: 2.295, y: -35.74 },
      { x: 2.295, y: -34.81 },
    ]} />
    <trace name="R12.pin2--R3.pin2" from=".R12 > .pin2" to=".R3 > .pin2" thickness={0.4} pcbPaths={[[
      ".R3 > .pin2",
      { x: 2.295, y: -5.83, via: true, toLayer: "bottom" },
      { x: 2.295, y: -5.83 },
      { x: 2.295, y: -1.47 },
      { x: 0.825, y: 0 },
    ]]} />

    {/* C83, the HT bulk capacitor, takes HT and GND from the planes through vias in its pads, so it
        needs no trace and can sit anywhere along them. It sits east of C59 so that its body clears
        the y −15.5 socket line. */}
    <EEEFT1E470AR name="C83" pcbX={20.10} pcbY={-12.50}
      /* sch: HT bulk sits in the reference row with the rest of the rail
         hardware rather than beside J1.A8, so a reader looking for "what
         holds up HT" finds C83, C80 and the divider in one place. Upright,
         so HT and GND stand on its own pins. */
      schX={3.4} schY={-17.0} schRotation={270} schSheetName="REF"
      connections={{ pin1: N.HT, pin2: N.GND }} />

    <Channel ch={CH_R} />
    <Channel ch={CH_L} />

    {/* Silkscreen is on the top face only. Authored text is LetteringText: glyph outlines sized by
        cap height from ./silk/sizes.ts and filled as regions in the shipped Gerbers. The refdes token
        in C3's footprint stays stock silkscreentext. The drawing number and the QUAD 33 mark are
        etched in copper by CopperMark below. */}

    {/* The board name sits above the copper mark, on its centre line x = 33, so the two read as one.
        It must not move south, where it would meet the mark's lettering. If the mark moves, re-centre
        the name on it and take the mark's window from copperMarkWindow(), not from a figure. */}
    <LetteringText text="PREAMPLIFIER" cap={SILK.name} pcbX={33} pcbY={26.7} layer="top" />

    {/* The mark's placement comes from ./silk/copper-mark-windows.ts and must not be retyped here:
        normalize-pours derives the top pour's window from the same record and fails the export if
        they disagree, because a mark without its window would merge into the GND fill. This board's
        mark carries the QUAD 33 plate at plateCap 2.4, not the fleet's 3.0, which does not fit this
        pocket. The lettering and the plate's counters are unconnected copper, as on Quad's card; the
        slab is the one GND-bonded piece. */}
    {COPPER_MARK_PLACEMENTS["preamplifier"]!.map((m) => (
      <CopperMark key={m.name} {...m} />
    ))}

    {Object.keys(REFDES).map((name) => <Refdes key={name} of={name} />)}

    {/* Finger labels: a numeral above each finger and the signal name upright in the gap west of it,
        because the board above the connector is full. Only A5, beside the slit, has room for an
        arrow. */}
    {([
      { n: "1", fx: -28.99, name: "R OUT" },
      { n: "2", fx: -23.91, name: "L OUT" },
      { n: "3", fx: -18.83, name: "NC" },
      { n: "4", fx: -13.75, name: "L IN" },
      { n: "5", fx: -3.59,  name: "0V" },
      { n: "6", fx: 1.49,   name: "R IN" },
      { n: "7", fx: 6.57,   name: "NC" },
      { n: "8", fx: 11.65,  name: "HT" },
    ] as const).flatMap(({ n, fx, name }) => [
      <LetteringText key={`num-t-${n}`} text={n} cap={SILK.pinNumber} pcbX={fx} pcbY={-16.6} layer="top" />,
      <LetteringText key={`nm-t-${n}`} text={name} cap={SILK.pinName} pcbX={fx - 2.54} pcbY={-22} rotation={90} layer="top" />,
      ...(n === "5"
        ? [
            /* Length 1.2: a longer arrow overprints the 5. */
            <PinArrow key={`arr-t-${n}`} pcbX={fx} pcbY={-14.5} rotation={180} length={1.2} layer="top" />,
          ]
        : []),
    ])}

    {/* Each RIAA feedback column leaves a thin strip of top GND pour between its pad rows, joined to
        the main pour only by a filament, so it would etch free and float beside the board's
        highest-impedance nodes; neither JLCDFM nor check:copper sees the pinch. One through via per
        strip bonds it. They are placed here, not by the stitch-via sync, so regeneration keeps them. */}
    <via name="V_RIAAFB_L" connectsTo="net.GND" fromLayer="top" toLayer="bottom"
      pcbX={-10.997} pcbY={6.804} />
    <via name="V_RIAAFB_R" connectsTo="net.GND" fromLayer="top" toLayer="bottom"
      pcbX={-1.263} pcbY={7.532} />

    {/* The cartridge nets drop to the bottom through vias in the IN1_POS pads. They are 0.45 mm, not
        the board's 0.55 mm: at the 0.5 mm pin pitch a 0.55 mm via would come within 0.085 mm of the
        neighbouring pads. 0.45 mm on a 0.2 mm drill is JLCPCB's smallest via without a surcharge,
        and its 0.125 mm ring is the project's via floor, so check:fabdfm reports each as a soft row. */}
    <via name="V_CART_L" connectsTo="net.CART_L" fromLayer="top" toLayer="bottom"
      outerDiameter="0.45mm" holeDiameter="0.2mm" pcbX={-13.75} pcbY={6.599} />
    <via name="V_CART_R" connectsTo="net.CART_R" fromLayer="top" toLayer="bottom"
      outerDiameter="0.45mm" holeDiameter="0.2mm" pcbX={1.49} pcbY={7.737} />

    {/* VGND is a routed star, never a pour. The stitch vias come from the stitch-via sync. */}
    <PourStackUp4Layer powerNet="HT" stitchVias={PREAMP_STITCH_VIAS} />
  </board>
)

export default PreamplifierBoard
