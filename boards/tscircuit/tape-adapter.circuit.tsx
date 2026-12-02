/**
 * Tape adaptor M12027, in the socket of Quad's tape card, carrying the streamer in streamer.tsx.
 * The selected source arrives on CH1_IN and CH2_IN and leaves on CH1_OUT and CH2_OUT for the volume
 * control, so the streamer mixes into whichever source is selected.
 *
 * Per channel (left numbers first, then right):
 * - Tape path: C1 or C2 0.47 µF polypropylene from CH_IN to CH_OUT, with 1 MΩ to GND on each side
 *   (R1 to R4).
 * - Streamer injection: the DAC's output through C3 or C4 22 µF, with R5 or R8 47 kΩ to GND, then
 *   R6 or R9 1.2 kΩ into CH_IN, which R7 or R10 2.2 kΩ loads to GND.
 * - A11 and A6 are strapped to CH1_OUT and CH2_OUT, so pressing Tape on the front panel hands the
 *   volume control the same signal instead of an open wire.
 *
 * In simulation/spice/tape-adapter-streamer-response.cir, 1 V from the DAC gives 626 mV at CH1_OUT at 1 kHz,
 * flat within 0.1 dB from 50 Hz to 20 kHz into the volume control.
 *
 * This source follows the card as it runs, with the streamer's supply filter fitted by hand after
 * manufacture; resources/dfm/fab-comparison-2026-11-30.md lists the copper that differs from the
 * card as made. The board is hand-routed with routing disabled. Every pour stops at x = −40, leaving
 * the west strip to the ESP32's antenna, and no courtyard comes within 3 mm of the top and bottom
 * edges (|y| ≤ 24).
 */

import { tapeAdapterOutline, tapeAdapterWidth, tapeAdapterHeight, TAPE_SLOTS, TAPE_CONNECTOR_Y } from "./outlines"
import { Quad33EdgeConnector, parseSlots } from "./edge-connector"
import { STITCH_VIAS as TAPE_STITCH_VIAS } from "./generated/tape-adapter.stitch-vias"
import { PourStackUp4Layer } from "./pour-stackup"
import { Cap100n0402 } from "./util/parts"
import { ECWFD2W474J } from "../../imports/ECWFD2W474J"
import { CL31A226KAHNNNE } from "../../imports/CL31A226KAHNNNE"
import { StreamerModule, STREAMER_NETS } from "./streamer"
import { LetteringText } from "./silk/lettering-text"
import { SILK } from "./silk/sizes"
import { CopperMark } from "./silk/copper-mark"
import { COPPER_MARK_PLACEMENTS } from "./silk/copper-mark-windows"

const JLC = {
  r1m_0402:   "C26083",                          // Uni-Royal 0402WGF1004TCE E96 1% 0402 (R1-R4)
  // R5 to R10 are hand-fitted Vishay CRCW0603 parts; these identities name the same parts for
  // assembly.
  r47k_0603:  "C844929",                         // Vishay CRCW060347K0FKEA 47 kΩ 1 % 0603, R5 and R8, the DAC load
  r1k2_0603:  "C844749",                         // Vishay CRCW06031K20FKEA 1.2 kΩ 1 % 0603, R6 and R9, in series
  r2k2_0603:  "C844925",                         // Vishay CRCW06032K20FKEA 2.2 kΩ 1 % 0603, R7 and R10, shunts on CH_IN
} as const

const tape = parseSlots(TAPE_SLOTS)
const halfSpan = tape.totalSpan / 2

/** Board-Y of a connector pin, derived from slot pattern + connector center */
const pinY = (n: number) =>
  TAPE_CONNECTOR_Y + tape.pinPositions.find(p => p.pin === n)!.offset - halfSpan

/** Pour boundary: the board at a 0.5 mm edge margin, less the antenna strip, everything west of
 *  x −40 on all four layers. Espressif's WROOM-1 layout guide wants no copper under or beside the
 *  PCB antenna on any layer, and the ESP32 import carries no keep-out, so without this clip the
 *  pours would flood the antenna. */
const TAPE_POUR_OUTLINE = [
  { x: -40,  y: -26.5 },
  { x: 47.5, y: -26.5 },
  // The keying slit's notch, at a 0.5 mm margin: an explicit pour outline overrides
  // boardEdgeMargin's outline-following, so without it the pours would flood the milled slot.
  { x: 47.5, y: -4.93 },
  { x: 34.1, y: -4.93 },
  { x: 34.1, y: -2.43 },
  { x: 47.5, y: -2.43 },
  { x: 47.5, y: 26.5 },
  { x: -40,  y: 26.5 },
]

/** Edge-finger labels, from the J1 connections block above and checked against SWITCHING.cir and
 *  TONE.cir. CH1 is left, CH2 right. Each finger has a numeral near its inner end and an upper-case
 *  name in the clear pour column to the west; the channel reads from the group, L OUT above and
 *  R OUT below. Front face only.
 *
 *  `keyed` marks the six pins whose name is carried by a key line (TAPE_PIN_KEYS) instead of the
 *  name column, because C1's and C2's bodies cover that column on their rows and would hide the
 *  names once fitted. At the 2.54 mm pin pitch there is no room to move a name within its row, so a
 *  name moved off its row carries its pin number, or it would stand nearer a neighbouring finger
 *  than its own. */
const TAPE_PINS: { pin: number; name: string; nx?: number; mx?: number; keyed?: true }[] = [
  // mx pulls the name west, clear of R3's GND pad, which shares its rows; the field to the west is
  // empty.
  { pin: 1, name: "GND", mx: 29.6 },
  { pin: 2, name: "GND", keyed: true },       // under C2's body, named in TAPE_PIN_KEYS
  { pin: 3, name: "IN", keyed: true },        // CH2_IN  (R input); under C2
  { pin: 4, name: "R OUT", keyed: true },     // CH2_OUT; under C2
  { pin: 5, name: "GND" },
  { pin: 6, name: "R OUT" },                 // CH2_OUT (tape-monitor strap)
  { pin: 7, name: "GND" },
  { pin: 8, name: "GND" },                    // Quad's SK5 tape replay, tied to GND
  { pin: 9, name: "GND" },                    // Quad's SK5 tape replay, tied to GND
  { pin: 10, name: "NC" },
  { pin: 11, name: "L OUT" },                // CH1_OUT (tape-monitor strap)
  { pin: 12, name: "NC", nx: 35.3 },          // numeral shifted W of GND bond via @ (36.8,6.45)
  { pin: 13, name: "L OUT", keyed: true },   // CH1_OUT; under C1's body, named in TAPE_PIN_KEYS
  { pin: 14, name: "IN", nx: 36.2, keyed: true }, // CH1_IN (L in); 2-digit numeral pulled W off the A14 pad; under C1
  { pin: 15, name: "GND", keyed: true },      // under C1
  // mx: pin 16's name shares its rows with R1's west pad, so it is pulled west like pin 1's. R1's x
  // is fixed by its straight drop into C1's pin-2 hole column.
  { pin: 16, name: "GND", mx: 29.6 },         // Quad's SK4 tape record, tied to GND
  { pin: 17, name: "HT" },                    // HT rail
]

/** The two key lines carrying the `keyed` pins' names, each on the outer margin beside its own cap.
 *  The numerals stay on their finger rows, clear of the cap bodies, so a key only restates each name
 *  against its pin number. The north line must clear both pin 17's HT and the copper mark's window;
 *  the south line mirrors it. The south line is centred at x 12 so that it does not read as one row
 *  with pin 1's GND, which shares its band. Double spaces separate entries, as in the board's other
 *  legends. */
const TAPE_PIN_KEYS: { text: string; x: number; y: number }[] = [
  { text: "13 L OUT  14 IN  15 GND", x: 20, y: 24.5 },
  { text: "2 GND  3 IN  4 R OUT", x: 12, y: -24.5 },
]

const TapePinLabels = () => (
  <>
    {TAPE_PINS.flatMap(({ pin, name, nx, mx, keyed }) => {
      const y = pinY(pin)
      return [
        <LetteringText key={`tn${pin}`} text={`${pin}`}
          cap={SILK.pinNumber} pcbX={nx ?? 36.3} pcbY={y} layer="top" />,
        ...(keyed ? [] : [
          <LetteringText key={`tm${pin}`} text={name}
            cap={SILK.pinName} pcbX={mx ?? 30.5} pcbY={y} layer="top" />,
        ]),
      ]
    })}
    {TAPE_PIN_KEYS.map(({ text, x, y }) => (
      <LetteringText key={`tk${y}`} text={text}
        cap={SILK.pinName} pcbX={x} pcbY={y} layer="top" />
    ))}
  </>
)

/** Each shunt of the tape path ends at its own ground symbol directly below
 *  it. Ground pin pairs bypass `schMaxTraceDistance`, so without these core
 *  joins the eight shunts and J1's ground fingers into one bus. A netlabel
 *  takes no `schSheetName`, so these sit inside the tape path's sheet. */
const SHUNT_GROUND_PINS: { connection: string; schX: number; schY: number }[] = [
  { connection: "R5.pin2",  schX: -7.7, schY: -7.8 },
  { connection: "R7.pin2",  schX: -5.5, schY: -7.8 },
  { connection: "R1.pin2",  schX: -4.4, schY: -8.1 },
  { connection: "R8.pin2",  schX: -7.7, schY: -10.8 },
  { connection: "R10.pin2", schX: -5.5, schY: -10.8 },
  { connection: "R3.pin2",  schX: -4.4, schY: -11.1 },
  { connection: "R4.pin2",  schX: -3.3, schY: -11.1 },
  { connection: "J1.A1",    schX: -2.6, schY: -9.3 },
]

const TapePathShuntGroundLabels = () => (
  <>
    {SHUNT_GROUND_PINS.map(({ connection, schX, schY }) => (
      // @ts-expect-error key is a React intrinsic; NetLabelProps omits React.Attributes.
      <netlabel key={connection} net="GND" connection={connection}
        anchorSide="top" schX={schX} schY={schY} />
    ))}
  </>
)

export const TapeAdapterBoard = () => (
  <board
    width={tapeAdapterWidth}
    height={tapeAdapterHeight}
    outline={tapeAdapterOutline}
    layers={4}
    pcbStyle={{ viaPadDiameter: "0.55mm", viaHoleDiameter: "0.2mm" }}
    routingDisabled
    isViaInPadAllowed
    minTraceWidth={0.15}
  >
    {/* Board-level `routingDisabled`: every net is an explicit <trace pcbPath>,
        and a new net gets its own. */}
    <net name="HT" isPowerNet />
    <net name="GND" isGroundNet />

    {/* One A4 sheet per functional block: the supply and streamer sheets are
        declared in streamer.tsx, the tape path's here. A sheet is a routing
        fence, so every run a sheet should draw stays inside one block, and the
        nets the blocks share (HT, GND, _str_3v3d, _str_out1p, _str_out2p)
        cross between sheets by name. Every part carries an explicit schX/schY. */}
    <schematicsheet name="audio" displayName="Tape path: L (upper), R (lower), edge connector J1" sheetIndex={2}>
      <TapePathShuntGroundLabels />
    </schematicsheet>

    {/* J1, the 17-pin edge connector at the east edge. Its GND fingers are not Quad's M12027 set:
        that card was a buffer with a sensitivity network and record drivers, and this one is
        passive coupling plus the streamer. They bond GND to the chassis at several points, as
        Quad's own wiring does, and tie the chassis-wired fingers that no longer carry a signal to
        GND, so that they do not act as antennae. */}
    <Quad33EdgeConnector
      name="J1"
      slots={TAPE_SLOTS}
      fingerWidth={2.0}
      fingerLength={10}
      edgeGap={0.5}
      orientation="vertical"
      pcbRightEdgeX={tapeAdapterWidth / 2}
      pcbY={TAPE_CONNECTOR_Y}
      // `internallyConnectedPins` is a routing hint only and does not join the pins to a net: each
      // GND pin still needs its own `connections` entry, or it floats in the netlist.
      internallyConnectedPins={[["A1", "A2", "A5", "A7", "A8", "A9", "A15", "A16"]]}
      powerPins={[17]}
      groundPins={[1, 2, 5, 7, 8, 9, 15, 16]}
      noConnectPins={[10, 12]}
      // Schematic: east edge of the sheet, all 17 fingers on one side in
      // positional order, A17 at the top and A1 at the bottom, matching the
      // card in the cage (header: "Pin 17 at top, pin 1 at bottom"). Do not
      // re-sort by function: the same J1 geometry is read across five boards,
      // and a reader checks it against the physical finger they are probing.
      // The default numeric split (A1-A9 west / A17-A10 east) reversed half
      // the column and put the two CH1 pins on opposite sides of the body.
      schX={-1.2075} schY={-7.4} schWidth={1.385}
      schSheetName="audio"
      schPinArrangement={{
        leftSide: {
          pins: [
            "A17", "A16", "A15", "A14", "A13", "A12", "A11", "A10", "A9",
            "A8", "A7", "A6", "A5", "A4", "A3", "A2", "A1",
          ],
          direction: "top-to-bottom",
        },
      }}
      connections={{
        A1: "net.GND",
        A2: "net.GND",
        A5: "net.GND",
        A7: "net.GND",
        // A8 and A9 come from SK5, the tape replay socket (TONE.cir). SK5's DIN pins 3 and 5 are
        // wired in parallel with the tape record socket's, so this ties both sockets' replay pins
        // to GND. The replay path no longer exists, a source driving the short comes to no harm,
        // and grounding stops the chassis wires acting as antennae.
        A8: "net.GND",
        A9: "net.GND",
        A15: "net.GND",
        // A16 is SK4's other tape-record pin, tied to GND like A1 for the same reason.
        A16: "net.GND",
        A3: "net.CH2_IN",
        A4: "net.CH2_OUT",
        A13: "net.CH1_OUT",
        A14: "net.CH1_IN",
        A17: "net.HT",
        // Tape-monitor straps. The front-panel Tape button switches the volume control's input
        // from pins 13 and 4 to pins 11 and 6. Strapping 11 to CH1_OUT and 6 to CH2_OUT makes both
        // positions feed the same signal, so the button does nothing rather than leaving the
        // control on a floating chassis wire. The copper is the CH*_OUT_STRAP traces below.
        A11: "net.CH1_OUT",
        A6:  "net.CH2_OUT",
        // A10 and A12 stay in `noConnectPins`. They are GND on Quad's card, but how the chassis
        // wires them is not known.
      }}
    />

    {/* CH1 (left): C1 on the A14 row, its attenuator in line to the west. These parts take board
        coordinates with no group wrapper, because a group shifted its children on this board's
        builds. */}
    <>
      {/* C1: pin 1 (west) is CH1_OUT and pin 2 (east) CH1_IN. Traces may cross under the raised
          axial body; parts may not. The film's outer foil, marked at pin 1, faces CH1_OUT, the
          quieter side toward the preamp (Jung). */}
      {/* Schematic: tape_l runs along one row at y −5.5, west to east: _str_out1p, C3, R6, CH1_IN,
          C1 and CH1_OUT, with every shunt hanging south to its own GND at y −6.7. tape_r is the same
          block moved −4.5 in y, not reflected, so the channels compare column by column and GND
          stays down. */}
      <ECWFD2W474J name="C1"
        pcbX={25.9} pcbY={11.56}
        schX={-3.7} schY={-6.4} schRotation="180deg" schSheetName="audio"
        connections={{ pin1: "net.CH1_OUT", pin2: "net.CH1_IN" }}
      />
      {/* R1, the 1 MΩ bias from CH1_IN to GND, lies horizontal with pin 1 on C1's pin-2 hole column
          north of the cap, and drops one straight vertical into the hole. Horizontal and this far
          north, its pad clears the plated hole by the through-hole-to-SMD distance JLCPCB grades as
          good. */}
      <resistor name="R1" resistance="1M" footprint="0402"
        pcbRotation="180deg" pcbX={32.8906} pcbY={16.05}
        connections={{ pin1: "net.CH1_IN", pin2: "net.GND" }}
        supplierPartNumbers={{ jlcpcb: [JLC.r1m_0402] }}
        schX={-4.4} schY={-7.8} schRotation="270deg" schSheetName="audio"
      />
      {/* R2, the 1 MΩ bias from CH1_OUT to GND: horizontal, pin 1 on C1's pin-1 hole column south of
          the cap, rising one straight vertical into the hole, placed for the same clearance. */}
      <resistor name="R2" resistance="1M" footprint="0402"
        pcbRotation="180deg" pcbX={17.8894} pcbY={7.07}
        connections={{ pin1: "net.CH1_OUT", pin2: "net.GND" }}
        supplierPartNumbers={{ jlcpcb: [JLC.r1m_0402] }}
        schX={-3.3} schY={-7.8} schRotation="270deg" schSheetName="audio"
      />

      {/* The streamer's left-channel attenuator, in line on the A14 row: R5 47 kΩ, R6 1.2 kΩ and
          R7 2.2 kΩ. Every joint is a straight stub: R5.pin1 sits on the row as the junction of C3
          and R6, and R7's column is R6.pin2's x. R5's GND pad hangs south, away from the detour
          lane, so its stitch via stays clear of CH1_IN. The chain sits far enough west that R6 and
          R7 clear C1's plated hole by the through-hole-to-SMD distance JLCPCB grades as good. Its
          internal joints are relative paths, so only the two runs that leave it move with it. */}
      <CL31A226KAHNNNE name="C3"
        pcbX={7.15} pcbY={11.56}
        schX={-9.0} schY={-6.4} schSheetName="audio"
        connections={{ pin1: STREAMER_NETS.dacOutL, pin2: "net._str_cpl_l" }}
      />
      <resistor name="R5" resistance="47k" footprint="0603"
        pcbRotation="-90deg" pcbX={10.75} pcbY={10.735}
        connections={{ pin1: "net._str_cpl_l", pin2: "net.GND" }}
        supplierPartNumbers={{ jlcpcb: [JLC.r47k_0603] }}
        schX={-7.7} schY={-7.5} schRotation="270deg" schSheetName="audio"
      />
      <resistor name="R6" resistance="1.2k" footprint="0603"
        pcbX={13.0} pcbY={11.56}
        connections={{ pin1: "net._str_cpl_l", pin2: "net.CH1_IN" }}
        supplierPartNumbers={{ jlcpcb: [JLC.r1k2_0603] }}
        schX={-6.6} schY={-6.4} schSheetName="audio"
      />
      <resistor name="R7" resistance="2.2k" footprint="0603"
        pcbRotation="-90deg" pcbX={13.825} pcbY={8.94}
        connections={{ pin1: "net.CH1_IN", pin2: "net.GND" }}
        supplierPartNumbers={{ jlcpcb: [JLC.r2k2_0603] }}
        schX={-5.5} schY={-7.5} schRotation="270deg" schSheetName="audio"
      />

      {/* CH1 routes. A pcbPath is in its from-component's frame. */}
      {/* CH1_IN: C1.pin2 to J1.A14, one straight segment on the row. */}
      <trace name="CH1_IN_J1" from=".C1 > .pin2" to=".J1 > .A14" thickness="0.3mm"
        pcbPath={[ { x: 7.5, y: 0 } ]} />
      {/* CH1_IN's detour: from R6.pin2 a 45° up to y 13.44 over the cap body, then a 45° down into
          C1.pin2. The first points are in R6's frame and move with it; the last are fixed to
          C1.pin2. The 1.88 mm depth matches CH2's detour and keeps the pour's carve line above
          C1.pin1's antipad: shallower, it cuts the antipad and leaves needle-thin GND copper that
          no gate catches. */}
      <trace name="CH1_IN_DETOUR" from=".R6 > .pin2" to=".C1 > .pin2" thickness="0.3mm"
        pcbPath={[
          { x: 0.825, y: 0 },
          { x: 2.705, y: 1.88 },
          { x: 18.521, y: 1.88 },
          { x: 20.401, y: 0 },
        ]} />
      {/* R1's bias run: one straight vertical down the pin-2 hole column, under the cap body, into
          the hole. R1 is turned 180°, but the local point still resolves to pin 1. */}
      <trace name="CH1_IN_BIAS" from=".R1 > .pin1" to=".C1 > .pin2" thickness="0.2mm"
        pcbPath={[ { x: -0.51, y: 0 } ]} />
      <trace name="CH1_SHUNT" from=".R7 > .pin1" to=".R6 > .pin2" thickness="0.3mm"
        pcbPath={[ { x: -0.825, y: 0 } ]} />
      <trace name="CPL_L_NODE" from=".C3 > .pin2" to=".R5 > .pin1" thickness="0.3mm"
        pcbPath={[ { x: 1.593, y: 0 } ]} />
      <trace name="CPL_L_LOAD" from=".R5 > .pin1" to=".R6 > .pin1" thickness="0.3mm"
        pcbPath={[ { x: -0.825, y: 0 } ]} />
      {/* CH1_OUT: a 45° down under the body from C1.pin1, then straight east on the A13 row to
          J1.A13. */}
      <trace name="CH1_OUT_J1" from=".C1 > .pin1" to=".J1 > .A13" thickness="0.3mm"
        pcbPath={[
          { x: -7.5, y: 0 },
          { x: -4.96, y: -2.54 },
        ]} />
      <trace name="CH1_OUT_BIAS" from=".R2 > .pin1" to=".C1 > .pin1" thickness="0.2mm"
        pcbPath={[ { x: -0.51, y: 0 } ]} />
      {/* The tape-monitor strap from A11 to A13, both CH1_OUT, runs inboard rather than along the
          finger row: west off A11, up the x 35 column just east of C1's body, then east along
          CH1_OUT's copper into A13. That keeps it 3.5 mm from A10 and A12 and leaves the GND pour
          between the fingers whole. The path is in J1's frame: x is board-absolute and y is offset
          by J1's pcbY, so pcbPath y = world y + 2.41. */}
      <trace name="CH1_OUT_STRAP" from=".J1 > .A11" to=".J1 > .A13" thickness="0.15mm"
        pcbPath={[
          { x: 36, y: 6.35 },
          { x: 35, y: 7.35 },
          { x: 35, y: 10.43 },
          { x: 36, y: 11.43 },
        ]} />
    </>

    {/* CH2 (right), the mirror of CH1 on the A3 and A4 rows. */}
    <>
      {/* Schematic: the tape_l block moved −4.5 in y. R3 (1 MΩ bias) and R10 hang side by side off
          CH2_IN, each to its own GND: two parallel legs to GND, not a divider. */}
      <ECWFD2W474J name="C2"
        pcbX={25.9} pcbY={-18.92}
        schX={-3.7} schY={-9.4} schRotation="180deg" schSheetName="audio"
        connections={{ pin1: "net.CH2_OUT", pin2: "net.CH2_IN" }}
      />
      {/* R3, the 1 MΩ bias from CH2_IN to GND: horizontal, pin 1 on C2's pin-2 hole column south of
          the cap, rising one straight vertical under the body into the hole. Its courtyard must
          stay north of the 3 mm bottom-edge keep-out at y −24. */}
      <resistor name="R3" resistance="1M" footprint="0402"
        pcbRotation="180deg" pcbX={32.8906} pcbY={-23.42}
        connections={{ pin1: "net.CH2_IN", pin2: "net.GND" }}
        supplierPartNumbers={{ jlcpcb: [JLC.r1m_0402] }}
        schX={-4.4} schY={-10.8} schRotation="270deg" schSheetName="audio"
      />
      {/* R4, the 1 MΩ bias from CH2_OUT to GND: horizontal, pin 1 on C2's pin-1 hole column north of
          the cap, dropping one straight vertical into the hole. */}
      <resistor name="R4" resistance="1M" footprint="0402"
        pcbRotation="180deg" pcbX={17.8894} pcbY={-14.43}
        connections={{ pin1: "net.CH2_OUT", pin2: "net.GND" }}
        supplierPartNumbers={{ jlcpcb: [JLC.r1m_0402] }}
        schX={-3.3} schY={-10.8} schRotation="270deg" schSheetName="audio"
      />

      {/* The mirror of the CH1 attenuator: straight-stub joints, R10's column at R9.pin2's x, and
          R8's GND pad hanging north, away from the detour lane. */}
      <CL31A226KAHNNNE name="C4"
        pcbX={7.15} pcbY={-18.92}
        schX={-9.0} schY={-9.4} schSheetName="audio"
        connections={{ pin1: STREAMER_NETS.dacOutR, pin2: "net._str_cpl_r" }}
      />
      <resistor name="R8" resistance="47k" footprint="0603"
        pcbRotation="90deg" pcbX={10.75} pcbY={-18.095}
        connections={{ pin1: "net._str_cpl_r", pin2: "net.GND" }}
        supplierPartNumbers={{ jlcpcb: [JLC.r47k_0603] }}
        schX={-7.7} schY={-10.5} schRotation="270deg" schSheetName="audio"
      />
      <resistor name="R9" resistance="1.2k" footprint="0603"
        pcbX={13.0} pcbY={-18.92}
        connections={{ pin1: "net._str_cpl_r", pin2: "net.CH2_IN" }}
        supplierPartNumbers={{ jlcpcb: [JLC.r1k2_0603] }}
        schX={-6.6} schY={-9.4} schSheetName="audio"
      />
      <resistor name="R10" resistance="2.2k" footprint="0603"
        pcbRotation="90deg" pcbX={13.825} pcbY={-16.3}
        connections={{ pin1: "net.CH2_IN", pin2: "net.GND" }}
        supplierPartNumbers={{ jlcpcb: [JLC.r2k2_0603] }}
        schX={-5.5} schY={-10.5} schRotation="270deg" schSheetName="audio"
      />

      {/* CH2 routes, the mirror of CH1. */}
      <trace name="CH2_IN_J1" from=".C2 > .pin2" to=".J1 > .A3" thickness="0.3mm"
        pcbPath={[ { x: 7.5, y: 0 } ]} />
      {/* The detour is 1.88 mm deep so that the pour's carve line passes below C2.pin1's antipad
          rather than across it, where the GND fill would taper to a needle. It cannot rise, because
          C2's body edge is just above. */}
      <trace name="CH2_IN_DETOUR" from=".R9 > .pin2" to=".C2 > .pin2" thickness="0.3mm"
        pcbPath={[
          { x: 0.825, y: 0 },
          { x: 2.705, y: -1.88 },
          { x: 18.521, y: -1.88 },
          { x: 20.401, y: 0 },
        ]} />
      <trace name="CH2_IN_BIAS" from=".R3 > .pin1" to=".C2 > .pin2" thickness="0.2mm"
        pcbPath={[ { x: -0.51, y: 0 } ]} />
      <trace name="CH2_SHUNT" from=".R10 > .pin1" to=".R9 > .pin2" thickness="0.3mm"
        pcbPath={[ { x: -0.825, y: 0 } ]} />
      <trace name="CPL_R_NODE" from=".C4 > .pin2" to=".R8 > .pin1" thickness="0.3mm"
        pcbPath={[ { x: 1.593, y: 0 } ]} />
      <trace name="CPL_R_LOAD" from=".R8 > .pin1" to=".R9 > .pin1" thickness="0.3mm"
        pcbPath={[ { x: -0.825, y: 0 } ]} />
      <trace name="CH2_OUT_J1" from=".C2 > .pin1" to=".J1 > .A4" thickness="0.3mm"
        pcbPath={[
          { x: -7.5, y: 0 },
          { x: -4.96, y: 2.54 },
        ]} />
      <trace name="CH2_OUT_BIAS" from=".R4 > .pin1" to=".C2 > .pin1" thickness="0.2mm"
        pcbPath={[ { x: -0.51, y: 0 } ]} />
      {/* The tape-monitor strap from A6 to A4, both CH2_OUT, the inboard mirror of CH1's: west off A6,
          up the x 35 column just east of C2's body, then east along CH2_OUT's copper into A4. It
          stays north of CH2_IN. Same frame: pcbPath y = world y + 2.41. */}
      <trace name="CH2_OUT_STRAP" from=".J1 > .A6" to=".J1 > .A4" thickness="0.15mm"
        pcbPath={[
          { x: 36, y: -8.89 },
          { x: 35, y: -9.89 },
          { x: 35, y: -12.97 },
          { x: 36, y: -13.97 },
        ]} />
    </>

    {/* HT bypass beside J1.A17: pin 1 to A17 is one straight segment, and pin 2 and the A17 finger
        bond to the planes through the stitch vias. */}
    <Cap100n0402 name="C5"
      pcbX={34.0} pcbY={pinY(17)} pcbRotation="180deg"
      connections={{ pin1: "net.HT", pin2: "net.GND" }}
      // Schematic: on J1's A17 (HT) row, HT up and GND down, beside the pin it decouples.
      schX={-1.2} schY={-4.3} schRotation="270deg" schSheetName="audio"
    />
    {/* Bypass legs between a capacitor and a supply pin end on their net rather than a pad, so core sets
        no automatic 1 mm decoupling limit (check:layout grades the distance); the pcbPaths
        port entries keep both pads as the copper's ends. */}
    <trace name="HT_BYP" from=".C5 > .pin1" to="net.HT" thickness="0.4mm"
      pcbPaths={[[ ".C5 > .pin1", { x: -0.95, y: 0 }, ".J1 > .A17" ]]} />

    {/* The streamer submodule. No group wrapper: anchored and anchor-less groups both shifted their
        children on this board's builds, so streamer.tsx uses board coordinates. */}
    <StreamerModule />

    {/* "ANT" marks the copper-free antenna strip, north of the module's courtyard so that it can be
        seen assembled. The keep-out is a copper rule and ink is not copper, so the marker stands
        inside the strip it names. */}
    <LetteringText text="ANT" cap={SILK.safety} pcbX={-44} pcbY={16} layer="top" />

    {/* Edge-finger labels, on the top face only. */}
    <TapePinLabels />


    {/* The board name, on the top face in the strip above C3. Its y solves two derived limits: the
        ink's top stays 0.5 mm below the floor of the copper mark's window, from copperMarkWindow(),
        and its bottom 1.0 mm above C3's courtyard. Re-derive from those if the mark's record
        changes; do not re-tune the figure by eye. */}
    <LetteringText text="TAPE ADAPTOR" cap={SILK.name} pcbX={0} pcbY={15.9} layer="top" />

    {/* The drawing number is etched in copper and stacked, as on Quad's card. Its placement comes
        from ./silk/copper-mark-windows.ts and must not be retyped here: normalize-pours derives the
        top pour's window from the same record and fails the export if they disagree. It carries no
        QUAD 33 plate, which does not fit beside the board name at this site, and every piece is
        unconnected copper by design, as the original card's art copper is. */}
    {COPPER_MARK_PLACEMENTS["tape-adapter"]!.map((m) => (
      <CopperMark key={m.name} {...m} />
    ))}


    {/* Two vias bond the top GND strips between each channel's CH_OUT and CH_IN detour, which are
        walled in with no pad or stitch via of their own and would otherwise float beside the audio
        lines. They sit under the film capacitors' bodies and are placed here, not by the stitch-via
        sync, so regeneration keeps them. */}
    <via connectsTo="net.GND" fromLayer="top" toLayer="bottom" pcbX={27.225} pcbY={10.847} />
    <via connectsTo="net.GND" fromLayer="top" toLayer="bottom" pcbX={27.205} pcbY={-18.226} />
    {/* A third via grounds the GND pour that CH1_OUT_STRAP walls off by the A10 to A13 fingers. A10
        and A12 are not tied to GND to do this, because how the chassis wires them is not known and
        they may carry a switched line. */}
    <via connectsTo="net.GND" fromLayer="top" toLayer="bottom" pcbX={36.8} pcbY={6.45} />

    {/* The four-layer stack-up and stitch vias. The pours are clipped to TAPE_POUR_OUTLINE, so the
        ESP32 antenna strip carries no copper on any layer. build:board regenerates the stitch
        vias. */}
    <PourStackUp4Layer powerNet="HT" stitchVias={TAPE_STITCH_VIAS}
      outline={TAPE_POUR_OUTLINE} />
  </board>
)

export default TapeAdapterBoard
