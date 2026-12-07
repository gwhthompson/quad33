/**
 * The streamer on the tape adaptor: an ESP32-S3 module (U1) running Squeezelite-ESP32 plays over
 * Wi-Fi into a TAD5242 stereo DAC (U3), whose outputs feed the tape adaptor's injection network.
 *
 * - Supply: HT through R58 14 Ω, with C67 1000 µF to GND, to VIN_FILT. The TPSM82912 buck module
 *   (U2) makes the 3.3 V digital rail, and the ferrite FB2 takes it to the 3.3 V analogue rail.
 * - SW1 switches the buck's enable between VIN_FILT and GND, so the digital side can be powered off
 *   while the tape path keeps working. It is a changeover because the enable pin's internal pull-down
 *   lets go after start-up, and an open pin would float.
 * - I²S: IO7 is BCLK, IO6 LRCLK and IO5 data, and the firmware's pin settings must match. Native USB
 *   on IO19 and IO20 gives a serial console, JTAG and firmware download.
 * - The DAC's mode pins are strapped for target-mode I²S and single-ended stereo line out.
 *
 * The streamer group has no anchor, so every coordinate in this file is a board coordinate. The
 * ESP32's antenna points west into the strip the tape adaptor keeps clear of copper. On the 0.5 mm
 * pitch pad rows, a trace touching a pad whose neighbour carries a GND stitch via in its pad must be
 * no wider than 0.2 mm, or its edge overlaps that via's annulus.
 */

import { ESP32_S3_WROOM_1_N16R8 } from "../../imports/ESP32_S3_WROOM_1_N16R8"
import { TAD5242IRGER } from "../../imports/TAD5242IRGER"
import { TPSM82912RDUR } from "../../imports/TPSM82912RDUR" // the 2 A sibling of the TPSM82913: same package and data sheet
import { BLE18PS080SN1D } from "../../imports/BLE18PS080SN1D"
import { EEEFT1E102UP } from "../../imports/EEEFT1E102UP"
import { MSS3_V_T_R } from "../../imports/MSS3_V_T_R"
import { TYPE_C_16P_LTH6_8 } from "../../imports/TYPE_C_16P_LTH6_8/TYPE_C_16P_LTH6_8"
import { Cap100n0402 } from "./util/parts"
import { LetteringText } from "./silk/lettering-text"
import { SILK } from "./silk/sizes"

const JLC = {
  r5k1_0402:  "C25905",
  r10k_0402:  "C843837",  // Vishay CRCW040210K0FKEE 10 kΩ 1 % 0402, R54 and R55, the SoC pull-ups
  r15k8_0402: "C226795",  // YAGEO AC0402FR-0715K8L 15.8 kΩ 1 % 0402, the buck's FB top resistor
  r5k11_0402: "C227153",  // YAGEO AC0402FR-075K11L 5.11 kΩ 1 % 0402, the buck's FB bottom resistor (data sheet section 8.2.2.2.5)
  r7k5_0402:  "C25918",   // Uni-Royal 0402WGF7501TCE 7.5 kΩ 1 % 0402, S-CONF: 2.2 MHz with spread spectrum (data sheet table 7-1)
  n2_2_0402:  "C3892498", // KEMET C0402C222F3GECAUTO 2.2 nF C0G 25 V 1 % 0402, the buck's VIN HF bypass
  n220_0402:  "C16772",   // 220 nF X7R 16 V 0402, the buck's NR/SS
  u1_0402:    "C52923",   // 1 µF X5R 25 V 0402
  u10_0805:   "C15850",   // 10 µF X5R 25 V 0805, SoC and DAC bulk
  u22_0805:   "C45783",   // 22 µF X5R 25 V 0805, the buck's input and output bulk
  r14_0603:   "C402992",  // Panasonic ERJ3EKF14R0V 14 ohm 1 % 0603, R58
} as const

export const STREAMER_NETS = {
  dacOutL: "net._str_out1p",
  dacOutR: "net._str_out2p",
} as const

const N = {
  ht:   "net.HT",
  gnd:  "net.GND",
  vinf: "net._str_vin_filt",
  v3d:  "net._str_3v3d",
  v3a:  "net._str_3v3a",
  fb:   "net._str_fb",
  nrss: "net._str_nrss",
  sconf:"net._str_sconf",
  pgnc: "net._str_pg_nc",
  enbk: "net._str_en_buck",        // SW1's common to the buck's EN/SYNC
  en:   "net._str_en_soc",
  io0:  "net._str_io0",
  bclk: "net._str_i2s_bclk",
  lrck: "net._str_i2s_lrck",
  din:  "net._str_i2s_din",
  dreg: "net._str_dreg",
  vref: "net._str_vref",
  out1p:"net._str_out1p", out2p:"net._str_out2p",
  usbDp:"net._str_usb_dp", usbDm:"net._str_usb_dm",
  usbCc1:"net._str_usb_cc1", usbCc2:"net._str_usb_cc2",
} as const

/** Ground pin pairs bypass `schMaxTraceDistance`, so core ties distant GND pins
 *  with long wires; an explicit GND label on the pin ends it at a local ground
 *  symbol instead. An explicit label also suppresses the one core would place,
 *  which keeps R52's ground out of SW1's body. A netlabel takes no
 *  `schSheetName`, so these sit inside the buck sheet. */
const StreamerBuckGroundLabels = () => (
  <>
    <netlabel net="GND" connection="U2.PGND5"  anchorSide="top" schX={0.711} schY={7.9} />
    <netlabel net="GND" connection="SW1.C"     anchorSide="top" schX={-3.0} schY={13.4} />
    <netlabel net="GND" connection="U2.PSNS"   anchorSide="top" schX={4.7}  schY={10.9} />
    <netlabel net="GND" connection="R51.pin2"  anchorSide="top" schX={-3.4} schY={10.3} />
    <netlabel net="GND" connection="R52.pin2"  anchorSide="top" schX={-2.75} schY={12.6} />
  </>
)

/** A part's refdes printed where the CAM's placer would not put it: with the
 *  part's own `pcbStyle={NO_REFDES}`, the label is a board-level text, which
 *  the placer treats as fixed. Each anchor is the 1.8 mm text's centre less its
 *  ink offset (`silkTextExtent`), so the ink lands where the comment says. */
const NO_REFDES = { silkscreenTextVisibility: "hidden" } as const
const HAND_PLACED_SILK: { text: string; pcbX: number; pcbY: number; pcbRotation?: number }[] = [
  // The 3V3D bank's 2 mm pitch is narrower than a label, so the four labels
  // zigzag in two rows above it, in column order, each row's pair 1.1 mm apart.
  { text: "C53", pcbX: -33.94, pcbY: -8.27 },
  { text: "C55", pcbX: -29.61, pcbY: -8.27 },
  { text: "C54", pcbX: -32.57, pcbY: -9.61 },
  { text: "C57", pcbX: -28.13, pcbY: -9.61 },
  // Upright under their own pads: side by side at 1.09 mm pitch, a level pair would run together.
  { text: "C58", pcbX: -34.04, pcbY: -23.56, pcbRotation: 90 },
  { text: "R51", pcbX: -32.35, pcbY: -23.37, pcbRotation: 90 },
  // Against C63's west bracket, under R56: the only clear room beside C63.
  { text: "C63", pcbX: -16.23, pcbY: -5.72 },
  // U3's pin-1 mark, above pin 1 and clear of C60's outline.
  { text: "1", pcbX: -14.02, pcbY: -6.6 },
]
const HandPlacedSilk = () => (
  <>
    {HAND_PLACED_SILK.map(({ text, pcbX, pcbY, pcbRotation }) => (
      // @ts-expect-error key is a React intrinsic; SilkscreenTextProps omits React.Attributes.
      <silkscreentext key={text} text={text} pcbX={pcbX} pcbY={pcbY} pcbRotation={pcbRotation ?? 0}
        fontSize={1.8} anchorAlignment="center" layer="top" />
    ))}
  </>
)

export const StreamerModule = () => {
  return (
    <>

      {/* U1, the ESP32-S3-WROOM-1 module. */}
      {/* Two of the card's three schematic sheets, each reading west to east:
          buck (HT, R58, C67, SW1, U2, the 3V3D bank) and digital (USB-C, SoC, DAC).
          The tape path's sheet is in the parent file. Rails and the nets the
          sheets share travel by net label. */}
      <schematicsheet name="buck" displayName="Supply: HT to 3V3D buck (TPSM82912)" sheetIndex={0}>
        <StreamerBuckGroundLabels />
      </schematicsheet>
      <schematicsheet name="digital" displayName="Streamer: USB-C, ESP32-S3, TAD5242 DAC" sheetIndex={1} />
      <HandPlacedSilk />
      <ESP32_S3_WROOM_1_N16R8 name="U1"
        pcbX={-30.7} pcbY={2} pcbRotation="90deg"
        schX={0.0} schY={3.0} schSheetName="digital"
        connections={{
          pin1:  N.gnd, pin2:  N.v3d, pin3:  N.en,
          pin5:  N.din,   // IO5, I²S DIN
          pin6:  N.lrck,  // IO6 = I²S LRCLK
          pin7:  N.bclk,  // IO7, I²S BCLK
          pin13: N.usbDm, pin14: N.usbDp,
          pin27: N.io0,
          pin40: N.gnd,
          pin41: N.gnd, pin42: N.gnd, pin43: N.gnd, pin44: N.gnd,
          pin45: N.gnd, pin46: N.gnd, pin47: N.gnd, pin48: N.gnd,
          pin49: N.gnd,
        }}
      />

      {/* U2, the TPSM82912 buck, on the TPSM82913's footprint and turned 180°. Its SW pad must
          float. */}
      <TPSM82912RDUR name="U2"
        pcbX={-32.475} pcbY={-17} pcbRotation="180deg"
        noConnect={["pin4"]}
        schX={0.7105} schY={11.8} schWidth={3.421} schSheetName="buck"
        /* Control pins spread to a 1.0 row pitch, because the default 0.2 is narrower than one
           passive's name and value text. At 1.0 each of R52, C58 and R51 sits on its own pin row and
           reaches it with a straight stub. VIN and EN_SYNC stay on the native 0.2 pitch: SW1 feeds
           them, not a passive. */
        schPinStyle={{
          SCONF: { topMargin: 1.4 },
          NR_SS: { topMargin: 0.8 },
          FB:    { topMargin: 0.8 },
          SW:    { topMargin: 1.8 },
        }}
        connections={{
          pin18: N.vinf, pin24: N.enbk, pin20: N.gnd,
          pin21: N.nrss, pin22: N.fb, pin23: N.sconf,
          pin19: N.pgnc,
          pin10: N.v3d, pin11: N.v3d, pin12: N.v3d,
          pin13: N.v3d, pin14: N.v3d, pin15: N.v3d, pin27: N.v3d,
          pin1: N.gnd, pin2: N.gnd, pin3: N.gnd, pin5: N.gnd,
          pin6: N.gnd, pin7: N.gnd, pin8: N.gnd, pin9: N.gnd,
          pin16: N.gnd, pin17: N.gnd,
          pin25: N.gnd, pin26: N.gnd, pin28: N.gnd,
        }}
      />

      {/* The input hot loop: C51's pin 1 on VIN's row, a 1.8 mm trace with no via (SLVSGJ4C section
          8.4.1), and its return to PGND by one 45°. The HF bypass sits west of the PG corner. */}
      <capacitor name="C51" capacitance="22uF" footprint="0805"
        pcbX={-36.4} pcbY={-17.337} pcbRotation="90deg"
        connections={{ pin1: N.vinf, pin2: N.gnd }}
        supplierPartNumbers={{ jlcpcb: [JLC.u22_0805] }}
        schX={-5.3} schY={14.15} schRotation="270deg" schSheetName="buck"
      />
      <capacitor name="C52" capacitance="2.2nF" footprint="0402"
        pcbX={-36.6} pcbY={-19.55} pcbRotation="180deg"
        connections={{ pin1: N.vinf, pin2: N.gnd }}
        supplierPartNumbers={{ jlcpcb: [JLC.n2_2_0402] }}
        schX={-6.5} schY={14.15} schRotation="270deg" schSheetName="buck"
      />

      {/* R58, the supply filter's resistor, lies across the y −23.05 lane with pin 2 on it. Its lands
          copy the BLE18PS080SN1D pads (imports/BLE18PS080SN1D.tsx). The fitted part is a Panasonic
          ERJPA3F14R0V, 14 Ω 1 % 0603 anti-surge; the JLC line is the same value, size and tolerance
          but 0.1 W and not anti-surge. The 0.54 W, 45 ms switch-on pulse is cleared for the fitted
          part only. */}
      <resistor name="R58" resistance="14"
        pcbX={-25.0} pcbY={-22.35} pcbRotation="-90deg"
        connections={{ pin1: N.ht, pin2: N.vinf }}
        supplierPartNumbers={{ jlcpcb: [JLC.r14_0603] }}
        footprint={<footprint>
          <smtpad portHints={["pin1"]} pcbX="-0.6998970000000782mm" pcbY="0mm" width="0.7999983999999999mm" height="0.8640064000000001mm" shape="rect" />
          <smtpad portHints={["pin2"]} pcbX="0.6998969999999645mm" pcbY="0mm" width="0.7999983999999999mm" height="0.8640064000000001mm" shape="rect" />
          <courtyardrect pcbX="0mm" pcbY="0mm" width="2.7mm" height="1.364mm" />
          <silkscreentext text="{NAME}" pcbX="0mm" pcbY="1.2mm" anchorAlignment="center" fontSize="1mm" />
        </footprint>}
        schX={-8.7} schY={14.7} schSheetName="buck"
      />

      <EEEFT1E102UP name="C67"
        pcbX={-5.15} pcbY={-18.45} pcbRotation="0deg"
        connections={{ pin1: N.vinf, pin2: N.gnd }}
        schX={-7.6} schY={14.15} schRotation="270deg" schSheetName="buck"
      />

      {/* The 3V3D output bank: four vertical 0805s at 2.0 mm pitch, their V3D pads on the south row
          that forms the bus and their GND pads north with in-pad stitch vias, clear of the DIN run.
          C56 sits in line on the flank just before the SoC's pin 2. */}
      <capacitor name="C53" capacitance="22uF" footprint="0805"
        pcbStyle={NO_REFDES}
        pcbX={-34.465} pcbY={-12.0} pcbRotation="90deg"
        connections={{ pin1: N.v3d, pin2: N.gnd }}
        supplierPartNumbers={{ jlcpcb: [JLC.u22_0805] }}
        schX={3.6} schY={12.3} schRotation="270deg" schSheetName="buck"
      />
      <capacitor name="C54" capacitance="22uF" footprint="0805"
        pcbStyle={NO_REFDES}
        pcbX={-32.465} pcbY={-12.0} pcbRotation="90deg"
        connections={{ pin1: N.v3d, pin2: N.gnd }}
        supplierPartNumbers={{ jlcpcb: [JLC.u22_0805] }}
        schX={4.7} schY={12.3} schRotation="270deg" schSheetName="buck"
      />
      <capacitor name="C55" capacitance="22uF" footprint="0805"
        pcbStyle={NO_REFDES}
        pcbX={-30.465} pcbY={-12.0} pcbRotation="90deg"
        connections={{ pin1: N.v3d, pin2: N.gnd }}
        supplierPartNumbers={{ jlcpcb: [JLC.u22_0805] }}
        schX={5.8} schY={12.3} schRotation="270deg" schSheetName="buck"
      />
      {/* C56 is the SoC's own 3V3 bypass (in-line on the flank right before
          U1 pin2), so it is drawn in the soc band beside that pin, not with
          the buck's output bank. */}
      <Cap100n0402 name="C56"
        pcbX={-37.05} pcbY={-8.4} pcbRotation="0deg"
        connections={{ pin1: N.v3d, pin2: N.gnd }}
        schX={-4.4} schY={4.2} schRotation="180deg" schSheetName="digital"
      />
      <capacitor name="C57" capacitance="10uF" footprint="0805"
        pcbStyle={NO_REFDES}
        pcbX={-28.465} pcbY={-12.0} pcbRotation="90deg"
        connections={{ pin1: N.v3d, pin2: N.gnd }}
        supplierPartNumbers={{ jlcpcb: [JLC.u10_0805] }}
        schX={6.9} schY={12.3} schRotation="270deg" schSheetName="buck"
      />

      {/* The control tier: every node within 3 mm of its pin. R51 straight under FB, the NR cap west
          with a 45°, S-CONF east with a 45° kept at least 0.5 mm from the EN escape's parallel 45°. */}
      <resistor name="R51" resistance="5.11k" footprint="0402"
        pcbStyle={NO_REFDES}
        pcbX={-32.465} pcbY={-21.15} pcbRotation="-90deg"
        connections={{ pin1: N.fb, pin2: N.gnd }}
        supplierPartNumbers={{ jlcpcb: [JLC.r5k11_0402] }}
        schX={-2.8} schY={10.6} schRotation="180deg" schSheetName="buck"
      />
      {/* Schematic: the control tier as one row south-west of U2's control face, in pin order
          (NR_SS, S-CONF, FB bottom, FB top), each part under the pin it terminates and returning
          straight down to its own GND. */}
      <capacitor name="C58" capacitance="220nF" footprint="0402"
        pcbStyle={NO_REFDES}
        pcbX={-33.565} pcbY={-21.15} pcbRotation="-90deg"
        connections={{ pin1: N.nrss, pin2: N.gnd }}
        supplierPartNumbers={{ jlcpcb: [JLC.n220_0402] }}
        schX={-2.2} schY={11.9} schRotation="180deg" schSheetName="buck"
      />
      <resistor name="R52" resistance="7.5k" footprint="0402"
        pcbX={-31.365} pcbY={-21.15} pcbRotation="-90deg"
        connections={{ pin1: N.sconf, pin2: N.gnd }}
        supplierPartNumbers={{ jlcpcb: [JLC.r7k5_0402] }}
        schX={-2.2} schY={13.2} schRotation="180deg" schSheetName="buck"
      />
      {/* The FB divider's top leg stands fourth on the tier beside R51, so that the whole FB node stays
          in the control tier: SLVSGJ4C section 8.4.1 asks for the FB resistors close to the FB pin.
          The long run is on the VOUT side, as a remote sense trace. */}
      <resistor name="R53" resistance="15.8k" footprint="0402"
        pcbX={-30.265} pcbY={-21.15} pcbRotation="-90deg"
        connections={{ pin1: N.v3d, pin2: N.fb }}
        supplierPartNumbers={{ jlcpcb: [JLC.r15k8_0402] }}
        schX={-2.8} schY={9.3} schRotation="0deg" schSheetName="buck"
      />

      {/* SW1, the digital-disable slide switch, a Diptronics MSS3-V-T/R turned 180°, with its signal
          pads on the south row facing the VIN_FILT lane. Pin 1 (A) is VIN_FILT, pin 2 (B, the common)
          goes to EN and pin 3 (C) is GND. The knob toward A, east, is on and toward C, west, is off;
          the knob faces north. The EH tabs go to GND. */}
      {/* Schematic: A at the top, so the switch sits in the VIN_FILT rail (R58, C67, C52, C51, SW1.A
          and U2.VIN on one line); B, the common, on the right, so EN_BUCK is a short drawn wire into
          U2.EN_SYNC; C and the four EH tabs at the bottom, so every ground-side pin leaves
          downward. */}
      <MSS3_V_T_R name="SW1"
        pcbX={-19.5} pcbY={-20.3} pcbRotation="180deg"
        schX={-3.5} schY={13.75} schSheetName="buck"
        connections={{
          pin1: N.vinf, pin2: N.enbk, pin3: N.gnd,
          pin4: N.gnd, pin5: N.gnd, pin6: N.gnd, pin7: N.gnd,
        }}
      />
      {/* The legend is at the note size: at the block-legend size its west end would print on U2's
          pin 5. The throw marks are in braces rather than a quoted attribute, because JSX decodes
          &lt; and &gt; in attribute strings, and a legend carried by two angle brackets should not
          depend on that. */}
      <LetteringText text={"DIGITAL  OFF<  >ON"} cap={SILK.note} pcbX={-19.5} pcbY={-15.9} layer="top" />

      {/* The EN RC (10 kΩ pull-up and 1 µF) sits on the west flank, the only region not fenced by the
          I²S lanes: one straight EN column off pin 3 through C56's pad channel into C59.pin1 and on
          into R54.pin1, with R54's V3D pin tapping the flank by one 45°. The flank leg stays east of
          the x −38 antenna line. All top copper, no vias. */}
      <capacitor name="C59" capacitance="1uF" footprint="0402"
        pcbX={-36.54} pcbY={-9.4} pcbRotation="0deg"
        connections={{ pin1: N.en, pin2: N.gnd }}
        supplierPartNumbers={{ jlcpcb: [JLC.u1_0402] }}
        schX={-4.6} schY={1.5} schRotation="270deg" schSheetName="digital"
      />
      <resistor name="R54" resistance="10k" footprint="0402"
        pcbX={-37.05} pcbY={-10.85} pcbRotation="-90deg"
        connections={{ pin1: N.en, pin2: N.v3d }}
        supplierPartNumbers={{ jlcpcb: [JLC.r10k_0402] }}
        schX={-5.75} schY={1.5} schRotation="90deg" schSheetName="digital"
      />

      {/* TP1 sits on PG. The buck's PG pin would otherwise be a one-pad net, which copper-pour-solver
          0.0.35 flooded with GND, a short that only check:copper catches. A round test point on the
          same net, routed to PG, makes it a two-pad routed net that the solver carves.
          It is not tied to GND, which would defeat power-good, and it doubles as a bring-up probe.
          Its mask opening must not touch PG's, or JLCDFM reports one opening built from two shapes,
          so it keeps a 0.25 mm mask dam. */}
      <testpoint name="TP1" footprintVariant="pad" isSmt={false}
        padShape="circle" padDiameter="1mm"
        pcbX={-34.75} pcbY={-20.70}
        connections={{ pin1: N.pgnc }}
        schX={3.2} schY={10.5} schRotation="270deg" schSheetName="buck"
      />
      {/* One straight vertical north out of TP1 to just inside PG's polygon, then a 45° to the pad
          centre. */}
      <trace name="PG_TP" from=".TP1 > .pin1" to=".U2 > .PG" thickness="0.2mm"
        pcbPath={[ { x: 0, y: 0.935 } ]} />

      {/* IO0 pull-up and debug test points, north of the module's NE
          corner. 3V3 arrives on the bottom-layer spur (vias off-pad). */}
      <resistor name="R55" resistance="10k" footprint="0402"
        pcbX={-23.235} pcbY={14.9} pcbRotation="90deg"
        connections={{ pin1: N.io0, pin2: N.v3d }}
        supplierPartNumbers={{ jlcpcb: [JLC.r10k_0402] }}
        schX={-4.4} schY={3.3} schRotation="90deg" schSheetName="digital"
      />
      {/* The bring-up test points stand in one straight stack on the SoC's IO0 column at a 2.1 mm
          pitch, going north: U1.pin27 (IO0), TP2 (IO0), R55, TP3 (3V3D) and TP4 (GND). The IO0 and
          3V3D chain is already one straight vertical, so every connection in the block is a straight
          segment, with TP2 in line on the pin27-to-R55 run. TP4 has no trace: it bonds to the plane
          through its own stitch via. */}
      <testpoint name="TP2" footprintVariant="pad" isSmt={false}
        padShape="circle" padDiameter="1mm"
        pcbX={-23.235} pcbY={12.8}
        connections={{ pin1: N.io0 }}
        schX={-5.0} schY={3.45} schRotation="90deg" schSheetName="digital"
      />
      <testpoint name="TP3" footprintVariant="pad" isSmt={false}
        padShape="circle" padDiameter="1mm"
        pcbX={-23.235} pcbY={17.0}
        connections={{ pin1: N.v3d }}
        schX={-6.6} schY={0.4} schSheetName="digital"
      />
      <testpoint name="TP4" footprintVariant="pad" isSmt={false}
        padShape="circle" padDiameter="1mm"
        pcbX={-23.235} pcbY={19.1}
        connections={{ pin1: N.gnd }}
        schX={-5.4} schY={0.4} schSheetName="digital"
      />

      {/* USB-C, a debug-only port. The receptacle is vertical-mount, so it needs no board edge, and it
          sits north of the I²S corridor so that the D± runs do not cross it. VBUS is unused; the
          5.1 kΩ Rd resistors make it a sink. */}
      <TYPE_C_16P_LTH6_8 name="J2"
        pcbX={-16.0} pcbY={-0.5} pcbRotation="180deg"
        noConnect={["pin6", "pin10", "pin11", "pin13", "pin14", "pin18"]}
        schX={-7.54} schY={2.7} schWidth={2.48} schSheetName="digital"
        connections={{
          pin1: N.gnd, pin2: N.gnd, pin3: N.gnd, pin4: N.gnd,
          pin5:  N.gnd,
          pin7:  N.usbCc2,
          pin8:  N.usbDp,
          pin9:  N.usbDm,
          pin12: N.gnd,
          pin15: N.usbDm,
          pin16: N.usbDp,
          pin17: N.usbCc1,
          pin19: N.gnd,
          pin20: N.gnd,
        }}
      />
      {/* The CC resistors sit on their pads' own exit columns: R56 due south of A5 and R57 due north
          of B5. */}
      <resistor name="R56" resistance="5.1k" footprint="0402"
        pcbX={-15.25} pcbY={-4.3} pcbRotation="-90deg"
        connections={{ pin1: N.usbCc1, pin2: N.gnd }}
        supplierPartNumbers={{ jlcpcb: [JLC.r5k1_0402] }}
        schX={-8.7} schY={0.0} schRotation="270deg" schSheetName="digital"
      />
      <resistor name="R57" resistance="5.1k" footprint="0402"
        pcbX={-16.75} pcbY={3.0} pcbRotation="90deg"
        connections={{ pin1: N.usbCc2, pin2: N.gnd }}
        supplierPartNumbers={{ jlcpcb: [JLC.r5k1_0402] }}
        schX={-7.4} schY={0.0} schRotation="270deg" schSheetName="digital"
      />

      {/* U3, the TAD5242 DAC. Its east-side grounds join the exposed pad by spokes, and the MD straps
          on the south side set the mode. */}
      <TAD5242IRGER name="U3"
        pcbSx={{ "& chip silkscreentext[text=1]": { visibility: "hidden" } }}
        pcbX={-12} pcbY={-8.85} pcbRotation="0deg"
        noConnect={["pin11", "pin19", "pin22"]}
        schX={6.4} schY={2.0} schSheetName="digital"
        connections={{
          pin1:  N.dreg, pin2:  N.bclk, pin3:  N.lrck, pin4:  N.gnd,
          pin5:  N.din,  pin6:  N.v3d,  pin7:  N.gnd,  pin8:  N.gnd,
          pin9:  N.gnd,  pin10: N.gnd,
          pin12: N.v3d,  pin13: N.gnd,  pin14: N.gnd, pin15: N.gnd,
          pin16: N.gnd,  pin17: N.gnd,  pin18: N.gnd,
          pin20: N.out1p, pin21: N.out2p,
          pin23: N.v3a, pin24: N.vref,
          pin25: N.gnd,
          pin26: N.gnd, pin27: N.gnd, pin28: N.gnd, pin29: N.gnd,
        }}
      />

      {/* C60, the DREG cap, sits just north of U3.pin1's row so that the BCLK lane can run straight
          at its pad's own y; its feed takes one small 45° step onto the pin's row. */}
      <capacitor name="C60" capacitance="1uF" footprint="0402"
        pcbX={-15.9} pcbY={-7.455} pcbRotation="180deg"
        connections={{ pin1: N.dreg, pin2: N.gnd }}
        supplierPartNumbers={{ jlcpcb: [JLC.u1_0402] }}
        schX={4.6} schY={3.7} schRotation="180deg" schSheetName="digital"
      />
      {/* IOVDD bypasses, on the IOVDD row and riser west of the pin. */}
      {/* C61 sits just south of the IOVDD row so that DIN can run straight at its pad's row; its
          feed takes one small 45° into U3.pin6. */}
      <Cap100n0402 name="C61"
        pcbX={-15.9} pcbY={-10.225} pcbRotation="180deg"
        connections={{ pin1: N.v3d, pin2: N.gnd }}
        schX={3.6} schY={1.0} schRotation="270deg" schSheetName="digital"
      />
      <Cap100n0402 name="C62"
        pcbX={-15.9} pcbY={-11.3} pcbRotation="180deg"
        connections={{ pin1: N.v3d, pin2: N.gnd }}
        schX={2.5} schY={1.0} schRotation="270deg" schSheetName="digital"
      />

      {/* The VREF cap: pin 1 takes a 45° and a drop into VREF, and pin 2 returns on the top layer
          directly to the A1 corner VSS pad, looping west of the body. SLASF31A section 7.4.1 wants a
          direct connection from the VREF capacitor's ground to VSS, so the return must not go through
          vias and a plane; a straight top run is impossible, because pin 1 lies between. */}
      <capacitor name="C63" capacitance="1uF" footprint="0402"
        pcbStyle={NO_REFDES}
        pcbX={-13.8} pcbY={-4.6} pcbRotation="90deg"
        connections={{ pin1: N.vref, pin2: N.gnd }}
        supplierPartNumbers={{ jlcpcb: [JLC.u1_0402] }}
        schX={9.9} schY={0.6} schRotation="270deg" schSheetName="digital"
      />

      {/* The V3A bank and its series ferrite: all four V3A pins on one straight rail at y −4.71, BYP
          nearest AVDD, then MID, BULK and the ferrite to the east. C64's pin 1 sits directly above
          U3.pin23, so the AVDD feed is one straight drop. V3D reaches the ferrite by a bottom hop
          from the IOVDD riser, the only way across the audio lanes. */}
      <Cap100n0402 name="C64"
        pcbX={-12.756} pcbY={-4.2} pcbRotation="90deg"
        connections={{ pin1: N.v3a, pin2: N.gnd }}
        schX={10.75} schY={2.2} schRotation="270deg" schSheetName="digital"
      />
      <capacitor name="C65" capacitance="1uF" footprint="0402"
        pcbX={-9.4} pcbY={-4.2} pcbRotation="90deg"
        connections={{ pin1: N.v3a, pin2: N.gnd }}
        supplierPartNumbers={{ jlcpcb: [JLC.u1_0402] }}
        schX={12.05} schY={2.2} schRotation="270deg" schSheetName="digital"
      />
      <capacitor name="C66" capacitance="10uF" footprint="0805"
        pcbX={-7.75} pcbY={-3.7975} pcbRotation="90deg"
        connections={{ pin1: N.v3a, pin2: N.gnd }}
        supplierPartNumbers={{ jlcpcb: [JLC.u10_0805] }}
        schX={13.35} schY={2.2} schRotation="270deg" schSheetName="digital"
      />
      {/* FB2 heads the 3V3A rail: 3V3D in from the west, 3V3A out east onto
          the C64/C65/C66 bank that decouples the DAC's analog supply. */}
      <BLE18PS080SN1D name="FB2"
        pcbX={-5.4} pcbY={-4.01} pcbRotation="-90deg"
        connections={{ pin1: N.v3d, pin2: N.v3a }}
        schX={9.5} schY={3.1} schSheetName="digital"
      />

      {/* Routes. A pcbPath is in its from-component's frame:
            rot 0     local = world − c
            rot 90    local = (wy − cy, −(wx − cx))
            rot 180   local = c − world
            rot −90   local = (−(wy − cy), wx − cx)
          The final hop to the destination pad centre is implicit. Power and GND pads with no trace
          bond to the planes through stitch vias. */}

      {/* The I²S corridor: three 0.2 mm lanes, each at its own DAC pad's y, so all three land
          straight. IO5, IO6 and IO7 each run due south to their pad's own south edge, inside the pad,
          then take one 45° down to their lane; the three diagonals are parallel at the 1.27 mm pad
          pitch. The 45° must not start at the pad centre: on this pitch that diagonal would touch the
          east neighbour's pad corner. The turn-downs run west to east, DIN, LRCLK, BCLK, so no
          diagonal meets a shallower net's lane. */}
      {/* BCLK runs one lane straight into pin 2. West of C60 the top GND fill between the ESP32's
          south pad row and this lane must stay under the 0.127 mm fab floor, so that the pour pass
          deletes it rather than leaving a floating ribbon no via can bond; at 0.2 mm wide the lane
          does that. USB D−'s parallel run beside it is the tightest pair in the corridor. */}
      <trace name="I2S_BCLK" from=".U1 > .pin7" to=".U3 > .pin2" thickness="0.2mm"
        pcbPath={[
          { x: -9.5, y: 1.425 },
          { x: -10.106, y: 0.819 },
        ]} />
      <trace name="I2S_LRCLK" from=".U1 > .pin6" to=".U3 > .pin3" thickness="0.2mm"
        pcbPath={[
          { x: -9.5, y: 2.695 },
          { x: -10.606, y: 1.589 },
        ]} />
      {/* DIN runs the whole way at its own pad's row and lands straight. */}
      <trace name="I2S_DIN" from=".U1 > .pin5" to=".U3 > .pin5" thickness="0.2mm"
        pcbPath={[
          { x: -9.5, y: 3.965 },
          { x: -11.604, y: 1.861 },
        ]} />

      {/* USB D±: the connector sits north of the I²S corridor, so neither net crosses it. The SoC's
          pin pair and the A-row pads share their west-to-east order, so D− routes entirely on top; D+
          needs one change of layer, because the B row interleaves. */}
      {/* D−: pin13 escapes on the I²S fan, due south to the pad's edge and one 45° onto its lane,
          then a 45° up and a straight riser into A7 from below. No vias. */}
      <trace name="USB_DM" from=".U1 > .pin13" to=".J2 > .pin15" thickness="0.15mm"
        pcbPath={[
          { x: -9.5, y: -6.195 },
          { x: -9.78, y: -6.475 },
          { x: -9.78, y: -12.8 },
          { x: -8.13, y: -14.45 },
        ]} />
      {/* D− row tie: the two row ties must cross, because the B row's pad order interleaves the A
          row's, so one hops to the bottom. DM takes the hop on the empty north side, down B7's column
          on the bottom and up through a via on A7's own column, over USB_DM's same-net riser. That
          via's y balances its clearance to the A-row pad corners against the DP pop-up via. */}
      <trace name="USB_DM_B" from=".J2 > .pin9" to=".J2 > .pin15" thickness="0.15mm"
        pcbPath={[
          { x: -0.25, y: -1.9 },
          { x: -0.25, y: -1.9 },
          { x: -0.25, y: -1.9, via: true, toLayer: "bottom" },
          { x: -0.25, y: -1.9 },
          { x: -0.25, y: 1.18 },
          { x: 0.25, y: 1.68 },
          { x: 0.25, y: 1.68 },
          { x: 0.25, y: 1.68, via: true, toLayer: "top" },
          { x: 0.25, y: 1.68 },
        ]} />
      {/* D+: an in-pad via at SoC pin14, east on the bottom, a 45° up, and a pop-up via directly under
          A6, then a straight top riser into A6. A6 cannot take an in-pad via: the D− bottom trace
          passes directly under it, so a via there would short D+ to D−. Do not tidy the riser
          away. */}
      <trace name="USB_DP" from=".U1 > .pin14" to=".J2 > .pin16" thickness="0.15mm"
        pcbPath={[
          { x: -9.1, y: -7.465 },
          { x: -9.1, y: -7.465 },
          { x: -9.1, y: -7.465, via: true, toLayer: "bottom" },
          { x: -9.1, y: -7.465 },
          { x: -9.1, y: -12.7 },
          { x: -6.85, y: -14.95 },
          { x: -4.8, y: -14.95 },
          { x: -4.8, y: -14.95, via: true, toLayer: "top" },
          { x: -4.8, y: -14.95 },
        ]} />
      {/* D+ row tie: down the A6 column, a 45° up and west, and up the B6 column into B6, all on top,
          the one tie that stays on one layer. The 45° starts low enough to clear B7's corner. */}
      <trace name="USB_DP_B" from=".J2 > .pin16" to=".J2 > .pin8" thickness="0.15mm"
        pcbPath={[
          { x: -0.25, y: 0.15 },
          { x: 0.25, y: -0.35 },
        ]} />
      {/* CC1 (A5): dead-straight drop south into R56's north pad. */}
      <trace name="USB_CC1" from=".J2 > .pin17" to=".R56 > .pin1" thickness="0.15mm"
        pcbPath={[
          { x: -0.75, y: 2.0 },
        ]} />
      {/* CC2 (B5): dead-straight rise north into R57's south pad. */}
      <trace name="USB_CC2" from=".J2 > .pin7" to=".R57 > .pin1" thickness="0.15mm"
        pcbPath={[
          { x: 0.75, y: -2.0 },
        ]} />

      {/* VIN_FILT: one south lane at y −23.05 under the control tier. SW1.pin1 drops and dives 45°
          onto the lane, which runs straight through R58.pin2; the trunk continues west and rises
          straight into C52.pin1, then a 45° into VIN. All top copper, no vias. */}
      <trace name="VINF_SW" from=".SW1 > .pin1" to=".R58 > .pin2" thickness="0.3mm"
        pcbPath={[
          { x: -2.25, y: 2.35 },
          { x: -1.85, y: 2.75 },
        ]} />
      <trace name="VINF_TRUNK" from=".R58 > .pin2" to=".C52 > .pin1" thickness="0.3mm"
        pcbPath={[
          { x: 0.7, y: 0 },
          { x: 0.7, y: -10.04 },
          { x: -0.35, y: -11.09 },
          { x: -2.35, y: -11.09 },
        ]} />
      {/* C67's + land: one 45° south-west, then west at y=−21.65 (0.25 mm below EH1) into
          SW1's leg A, turning 45° inside the pad. */}
      <trace name="VINF_C67" from=".C67 > .pin1" to=".SW1 > .pin1" thickness="0.3mm"
        pcbPath={[
          { x: -7.55, y: -3.2 },
          { x: -11.95, y: -3.2 },
        ]} />
      {/* Bypass legs between a capacitor and a supply pin end on their net rather than a pad, so core sets
          no automatic 1 mm decoupling limit (check:layout grades the distance); the pcbPaths
          port entries keep both pads as the copper's ends. */}
      <trace name="VINF_VIN" from=".C51 > .pin1" to={N.vinf} thickness="0.6mm"
        pcbPaths={[[
          ".C51 > .pin1",
          { x: -0.9125, y: 0 },
          ".U2 > .pin18",
        ]]} />
      <trace name="VINF_BYP" from=".C52 > .pin1" to={N.vinf} thickness="0.4mm"
        pcbPaths={[[
          ".C52 > .pin1",
          { x: -0.51, y: 0 },
          { x: -1.81, y: -1.3 },
          ".U2 > .pin18",
        ]]} />
      <trace name="VINF_RET" from=".C51 > .pin2" to=".U2 > .pin16" thickness="0.45mm"
        pcbPath={[
          { x: 0.9125, y: 0 },
          { x: 0.337, y: -0.5755 },
        ]} />

      {/* EN_BUCK: from the switch's common, a short stub south to a via, west on the bottom under the
          VIN_FILT lane and the buck, then up through a via in the pocket between pins 24 and 25 and
          straight south into the EN/SYNC pad. It must not thread the gap between the east polygon
          pads 1 and 2: polygon pads carry no mask expansion, so a trace there would sit in exposed
          mask openings, and no buildable width clears them. */}
      <trace name="EN_BUCK" from=".SW1 > .pin2" to=".U2 > .pin24" thickness="0.15mm"
        pcbPath={[
          { x: 0.75, y: 2.15 },
          { x: 0.75, y: 2.15 },
          { x: 0.75, y: 2.15, via: true, toLayer: "bottom" },
          { x: 0.75, y: 2.15 },
          { x: 5.63, y: 2.15 },
          { x: 9.305, y: -1.525 },
          { x: 11.965, y: -1.525 },
          { x: 11.965, y: -1.525 },
          { x: 11.965, y: -1.525, via: true, toLayer: "top" },
          { x: 11.965, y: -1.525 },
        ]} />

      {/* The control tier's fan, pads at 0.5 mm pitch and passives at 1.5 mm: NR/SS and S-CONF enter
          by equal 1.0 mm 45°s from either side and FB runs straight. Every node is within 2 mm. */}
      <trace name="FB_NODE" from=".R51 > .pin1" to=".U2 > .pin22" thickness="0.2mm"
        pcbPath={[
          { x: -0.51, y: 0 },
        ]} />
      <trace name="NRSS_NODE" from=".C58 > .pin1" to=".U2 > .pin21" thickness="0.2mm"
        pcbPath={[
          { x: -0.51, y: 0 },
          { x: -1.11, y: 0.6 },
        ]} />
      <trace name="SCONF_NODE" from=".R52 > .pin1" to=".U2 > .pin23" thickness="0.15mm"
        pcbPath={[
          { x: -0.51, y: 0 },
          { x: -1.11, y: -0.6 },
        ]} />
      {/* FB divider: V3D leaves C55.pin1 by a 45° and runs down a column and west into R53.pin1, the
          remote sense leg. The FB side runs from R53.pin2 by a 45°, west under R52's body through its
          pad channel, then a 45° into R51.pin1. */}
      <trace name="FBTOP_V3D" from=".C55 > .pin1" to=".R53 > .pin1" thickness="0.3mm"
        pcbPath={[
          { x: -0.9125, y: 0 },
          { x: -2.9775, y: -2.065 },
          { x: -8.24, y: -2.065 },
          { x: -8.64, y: -1.665 },
        ]} />
      <trace name="FBTOP_FB" from=".R53 > .pin2" to=".R51 > .pin1" thickness="0.15mm"
        pcbPath={[
          { x: 0.51, y: 0 },
          { x: 0, y: -0.51 },
          { x: 0, y: -1.69 },
        ]} />

      {/* 3V3D: the buck's VOUT pins are tied by two short pad-row traces, VOUT5, 6 and 7, and VOUT3,
          2 and 4, and V3D_VOUTJOIN joins the two groups, so the net is whole in copper without
          relying on the module's internal bonds. The straps and the pin10 riser are 0.2 mm, because
          pin10's east neighbour is a stitched GND pad and anything wider overlaps its via. The main
          output is pin27's polygon into the pin12 column. */}
      <trace name="V3D_VOUTROW" from=".U2 > .pin12" to=".U2 > .pin10" thickness="0.2mm"
        pcbPath={[ { x: 1, y: -2.6 } ]} />
      <trace name="V3D_VOUTJOIN" from=".U2 > .pin13" to=".U2 > .pin12" thickness="0.2mm"
        pcbPath={[ { x: 1.1, y: -2.49 } ]} />
      <trace name="V3D_VOUTCOL" from=".U2 > .pin13" to=".U2 > .pin15" thickness="0.2mm"
        pcbPath={[
          { x: 2.01, y: -2.49 },
          { x: 2.11, y: -2.39 },
          { x: 2.11, y: -1.25 },
          { x: 2.11, y: -0.52 },
          { x: 2.09, y: -0.5 },
        ]} />
      {/* VOUT feeds: pin10 rises dead straight into C54.pin1; the
          pin12 column rises to the bus and tees; pin27 (the module's
          primary output pad) ties up its own column into pin12. */}
      <trace name="V3D_VOUT10" from=".U2 > .pin10" to={N.v3d} thickness="0.2mm"
        pcbPaths={[[
          ".U2 > .pin10",
          { x: -0.01, y: -3.0 },
          ".C54 > .pin1",
        ]]} />
      <trace name="V3D_VOUT12" from=".U2 > .pin12" to={N.v3d} thickness="0.5mm"
        pcbPaths={[[
          ".U2 > .pin12",
          { x: 0.99, y: -3.7875 },
          { x: 1.29, y: -4.0875 },
          ".C53 > .pin1",
        ]]} />
      <trace name="V3D_PIN27" from=".U2 > .pin27" to=".U2 > .pin12" thickness="0.4mm"
        pcbPath={[
          { x: 0.715, y: -2.0 },
          { x: 0.99, y: -2.275 },
        ]} />
      {/* Flank: SoC pin 2 (3V3) by a 45° to C56.pin1, its in-line HF bypass, straight down x −37.76,
          then east onto the bus. All top copper, no vias. */}
      <trace name="V3D_FLANK" from=".U1 > .pin2" to={N.v3d} thickness="0.4mm"
        pcbPaths={[[
          ".U1 > .pin2",
          { x: -9.485, y: 7.775 },
          ".C56 > .pin1",
        ]]} />
      <trace name="V3D_FLANK_S" from=".C56 > .pin1" to=".C53 > .pin1" thickness="0.3mm"
        pcbPath={[
          { x: -0.51, y: 0 },
          { x: -0.71, y: -0.2 },
          { x: -0.71, y: -3.9125 },
          { x: -0.11, y: -4.5125 },
        ]} />
      {/* Bus: one straight rail along the caps' V3D row: C53, C54, C55 and the bulk cap. */}
      <trace name="V3D_BUS" from=".C53 > .pin1" to=".C57 > .pin1" thickness="0.5mm"
        pcbPath={[
          { x: -0.9125, y: 0 },
        ]} />

      {/* 3V3D trunk east: along the bus row to the riser column at x −14.5, north to the IOVDD row,
          then west into C61.pin1. The pin-6 entry is carried by the 0.2 mm IOVDD traces, because the
          DAC's corner VSS via sits just below the pad. Both riser junctions are mitred, so the 0.5 mm
          arm to C61 turns at C61's row and only the 0.2 mm arms carry on to U3.pin6, which keeps the
          DIN lane clear. */}
      <trace name="V3D_TRUNK" from=".C57 > .pin1" to=".C61 > .pin1" thickness="0.5mm"
        pcbPath={[
          { x: -0.9125, y: 0 },
          { x: -0.9125, y: -13.665 },
          { x: -0.6125, y: -13.965 },
          { x: 1.655, y: -13.965 },
          { x: 1.775, y: -13.845 },
        ]} />
      {/* EN pull-up supply comes off the west V3D flank (see
          FB_TOP_V3D); R54.pin2 tees onto the flank's south leg. */}
      {/* IOVDD bypass row: caps' pin1 straight east into the riser/pin,
          0.2 mm past the corner-VSS via. */}
      <trace name="V3D_IOVDD" from=".C61 > .pin1" to=".U3 > .pin6" thickness="0.2mm"
        pcbPath={[
          { x: -0.51, y: 0 },
          { x: -1.28, y: 0 },
          { x: -1.4, y: -0.12 },
        ]} />
      <trace name="V3D_IOVDD2" from=".C62 > .pin1" to=".U3 > .pin6" thickness="0.2mm"
        pcbPath={[
          { x: -0.51, y: 0 },
          { x: -1.2, y: 0 },
          { x: -1.4, y: -0.2 },
          { x: -1.4, y: -0.995 },
          { x: -1.6, y: -1.195 },
        ]} />
      {/* MD5 strap: drops to the trunk's y=−12.9125 lane so the two
          runs read as one continuous line, west to the riser column. */}
      <trace name="V3D_MD5" from=".U3 > .pin12" to=".U3 > .pin6" thickness="0.2mm"
        pcbPath={[
          { x: 1.245, y: -1.9 },
          { x: 1.245, y: -3.8625 },
          { x: 1.045, y: -4.0625 },
          { x: -2.3, y: -4.0625 },
          { x: -2.5, y: -3.8625 },
          { x: -2.5, y: -1.455 },
          { x: -2.3, y: -1.255 },
        ]} />

      {/* V3D to FB2: a bottom hop from the IOVDD riser across the audio lanes, the one crossing at
          the DAC that cannot be made on top. The bottom 45° runs on the line x − y = −3.97, mid-way
          in the band the DAC's in-pad GND vias leave free, and lands on the trunk's riser column,
          where the via comes up. */}
      <trace name="V3D_FERRITE" from=".FB2 > .pin1" to=".C61 > .pin1" thickness="0.3mm"
        pcbPath={[
          { x: -0.7, y: 0 },
          { x: -1.1, y: 0 },
          { x: -1.1, y: 0, via: true, toLayer: "bottom" },
          { x: -1.1, y: 0 },
          { x: -1.1, y: -1.48 },
          { x: 6.52, y: -9.1 },
          { x: 6.52, y: -9.1, via: true, toLayer: "top" },
          { x: 6.52, y: -9.1 },
          { x: 6.335, y: -9.1 },
          { x: 6.215, y: -9.22 },
        ]} />

      {/* V3A: one straight rail along y −4.71 from the ferrite's pin 2 through BULK and MID to BYP,
          then the AVDD feed. */}
      <trace name="V3A_BANK" from=".FB2 > .pin2" to=".C66 > .pin1" thickness="0.4mm"
        pcbPath={[
          { x: 0.7, y: 0 },
        ]} />
      <trace name="V3A_BULK_MID" from=".C66 > .pin1" to=".C65 > .pin1" thickness="0.4mm"
        pcbPath={[
          { x: -0.9125, y: 0 },
        ]} />
      <trace name="V3A_MID_BYP" from=".C65 > .pin1" to=".C64 > .pin1" thickness="0.4mm"
        pcbPath={[
          { x: -0.51, y: 0 },
        ]} />
      {/* One straight vertical drop from C64.pin1 into pin 23. */}
      <trace name="V3A_AVDD" from=".C64 > .pin1" to=".U3 > .pin23" thickness="0.3mm"
        pcbPath={[
          { x: -0.51, y: 0 },
        ]} />

      {/* VREF: pin 1 by a 45° and a drop into pin 24; pin 2 on the top layer directly to the A1
          corner VSS pad, looping west of the cap body. */}
      <trace name="VREF_CAP" from=".C63 > .pin1" to={N.vref} thickness="0.2mm"
        pcbPaths={[[
          ".C63 > .pin1",
          { x: -0.51, y: 0 },
          { x: -1.056, y: -0.546 },
          ".U3 > .pin24",
        ]]} />
      <trace name="VREF_RET" from=".C63 > .pin2" to=".U3 > .pin26" thickness="0.3mm"
        pcbPath={[
          { x: 0.51, y: 0 },
          { x: 0.51, y: 0.4 },
          { x: 0.21, y: 0.7 },
          { x: -1.75, y: 0.7 },
        ]} />

      {/* DREG: one straight horizontal, 0.2 mm wide because the DAC's corner VSS via sits close to
          the pin-1 entry. */}
      <trace name="DREG_CAP" from=".C60 > .pin1" to=".U3 > .pin1" thickness="0.2mm"
        pcbPath={[
          { x: -0.51, y: 0 },
          { x: -1.55, y: 0 },
          { x: -1.7, y: 0.15 },
        ]} />

      {/* The DAC's central ground area (SLASF31A section 7.4.1, figure 7-5): every U3 ground, VSSA1
          to 5, MD0, the MD straps and the A2 to A4 corner anchors, joins the exposed pad by a
          top-copper spoke, and the pad's vias take it to inner1; the package drawing puts vias in
          the exposed pad only. Each pin leaves on its own row or column with one 45° into the pad
          centre. A1 bonds through VREF_RET to C63.pin2's via. U3 is at rotation 0:
          local = world + (12, 8.85). */}
      <trace name="EPG_VSSA1" from=".U3 > .pin14" to=".U3 > .pin25" thickness="0.25mm"
        pcbPath={[{ x: 0.755, y: -0.754 }]} />
      <trace name="EPG_VSSA2" from=".U3 > .pin15" to=".U3 > .pin25" thickness="0.25mm"
        pcbPath={[{ x: 0.258, y: -0.257 }]} />
      <trace name="EPG_VSSA3" from=".U3 > .pin16" to=".U3 > .pin25" thickness="0.25mm"
        pcbPath={[{ x: 0.245, y: 0.244 }]} />
      <trace name="EPG_VSSA4" from=".U3 > .pin17" to=".U3 > .pin25" thickness="0.25mm"
        pcbPath={[{ x: 0.745, y: 0.744 }]} />
      <trace name="EPG_VSSA5" from=".U3 > .pin18" to=".U3 > .pin25" thickness="0.25mm"
        pcbPath={[{ x: 1.246, y: 1.245 }]} />
      <trace name="EPG_MD0" from=".U3 > .pin13" to=".U3 > .pin25" thickness="0.25mm"
        pcbPath={[{ x: 1.256, y: -1.255 }]} />
      <trace name="EPG_MD1" from=".U3 > .pin7" to=".U3 > .pin25" thickness="0.25mm"
        pcbPath={[{ x: -1.254, y: -1.255 }]} />
      <trace name="EPG_MD2" from=".U3 > .pin8" to=".U3 > .pin25" thickness="0.25mm"
        pcbPath={[{ x: -0.756, y: -0.757 }]} />
      <trace name="EPG_MD3" from=".U3 > .pin9" to=".U3 > .pin25" thickness="0.25mm"
        pcbPath={[{ x: -0.256, y: -0.257 }]} />
      <trace name="EPG_MD4" from=".U3 > .pin10" to=".U3 > .pin25" thickness="0.25mm"
        pcbPath={[{ x: 0.244, y: -0.243 }]} />
      <trace name="EPG_MD6" from=".U3 > .pin4" to=".U3 > .pin25" thickness="0.25mm"
        pcbPath={[{ x: -0.256, y: -0.257 }]} />
      <trace name="EPG_A2" from=".U3 > .pin27" to=".U3 > .pin7" thickness="0.2mm"
        pcbPath={[{ x: -1.254, y: -1.725 }]} />
      <trace name="EPG_A3" from=".U3 > .pin28" to=".U3 > .pin13" thickness="0.2mm"
        pcbPath={[{ x: 1.725, y: -1.255 }]} />
      <trace name="EPG_A4" from=".U3 > .pin29" to=".U3 > .pin18" thickness="0.2mm"
        pcbPath={[{ x: 1.725, y: 1.245 }]} />

      {/* EN (SoC): from pin 3 a small 45° onto the x −37.05 column, then straight down through C56's
          pad channel into C59.pin1 and on into R54.pin1. All top copper, no vias. */}
      <trace name="EN_SOC" from=".U1 > .pin3" to=".C59 > .pin1" thickness="0.15mm"
        pcbPath={[
          { x: -9.2, y: 6.505 },
          { x: -9.355, y: 6.35 },
        ]} />
      <trace name="EN_REN" from=".C59 > .pin1" to=".R54 > .pin1" thickness="0.15mm"
        pcbPath={[
          { x: -0.51, y: 0 },
        ]} />
      {/* R54's V3D (south) pin taps the flank leg with one 0.71 mm
          45°; the rest retraces the flank down to the bus corner. */}
      <trace name="REN_V3D" from=".R54 > .pin2" to=".C53 > .pin1" thickness="0.3mm"
        pcbPath={[
          { x: 0.51, y: 0 },
          { x: 1.22, y: -0.71 },
          { x: 1.4625, y: -0.71 },
          { x: 2.0625, y: -0.11 },
        ]} />

      {/* IO0 pull-up and test points. */}
      <trace name="IO0_PULLUP" from=".U1 > .pin27" to=".R55 > .pin1" thickness="0.2mm"
        pcbPath={[
          { x: 8.75, y: -7.465 },
        ]} />
      {/* TP2 is in line on the pin27-to-R55.pin1 run, so its route is one point at its own pad. */}
      <trace name="IO0_TP" from=".TP2 > .pin1" to=".U1 > .pin27" thickness="0.2mm"
        pcbPath={[
          { x: 0, y: 0 },
        ]} />
      <trace name="V3D_SPUR" from=".R55 > .pin2" to=".TP3 > .pin1" thickness="0.3mm"
        pcbPath={[
          { x: 0.51, y: 0 },
        ]} />
      {/* The 3V3D spur: off the trunk row at x −25.3, down a via, north under the module, up a via
          level with TP3, and straight east into it. x −25.3 keeps it clear of the USB_DM corridor's
          via. */}
      <trace name="V3D_SPUR_BOTTOM" from=".C55 > .pin1" to=".TP3 > .pin1" thickness="0.3mm"
        pcbPath={[
          { x: -0.9125, y: 0 },
          { x: -0.9125, y: -5.165 },
          { x: -0.9125, y: -5.165, via: true, toLayer: "bottom" },
          { x: -0.9125, y: -5.165 },
          { x: 29.0, y: -5.165 },
          { x: 29.0, y: -5.165, via: true, toLayer: "top" },
          { x: 29.0, y: -5.165 },
        ]} />

      {/* DAC outputs to the tape path's attenuators: two lanes east, north of the DAC, R above at
          y −6.0 and L below at −6.4, then L by a 45° up to the CH1 row and R by a 45° down to the
          CH2 row. Each pad escape is chamfered 0.2 mm, the largest this 0.5 mm pad pitch allows
          before the diagonal meets OUT1M's pad corner. */}
      <trace name="DAC_OUT_L" from=".U3 > .pin20" to=".C3 > .pin1" thickness="0.2mm"
        pcbPath={[
          { x: 0.745, y: 1.9 },
          { x: 0.745, y: 2.25 },
          { x: 0.945, y: 2.45 },
          { x: 6.2, y: 2.45 },
          // The run is an exact 45° then a vertical into C3.pin1. The 45° starts at world (−5.8, −6.4),
          // so if C3 moves west by δ the corner moves (−δ, −δ) here.
          { x: 17.557, y: 13.807 },
        ]} />
      {/* R's 45° down would cross L's 45° up on the top layer, so R ducks under it on a short bottom
          bridge north of the lane pair. The vias' positions balance their clearance to the OUT1P lane
          against the width of the GND pour between the lanes. The endpoint's x stays at C3's and
          C4's pin-1 x so the closing segment stays vertical. */}
      <trace name="DAC_OUT_R" from=".U3 > .pin21" to=".C4 > .pin1" thickness="0.2mm"
        pcbPath={[
          { x: 0.244, y: 1.9 },
          { x: 0.244, y: 2.65 },
          { x: 0.444, y: 2.85 },
          { x: 5.5, y: 2.85 },
          { x: 5.65, y: 3.0 },
          { x: 5.65, y: 3.0, via: true, toLayer: "bottom" },
          { x: 5.65, y: 3.0 },
          { x: 7.6, y: 3.0 },
          { x: 7.6, y: 3.0, via: true, toLayer: "top" },
          { x: 7.6, y: 3.0 },
          { x: 7.6, y: 2.95 },
          // The 45° down ends north of C4.pin1 and a vertical drops into it, the mirror of DAC_OUT_L.
          // The 45° starts at world (−4.4, −5.9), so if C4 moves west by δ the corner moves (−δ, +δ).
          { x: 17.557, y: -7.007 },
        ]} />

    </>
  )
}

export default StreamerModule
