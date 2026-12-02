/**
 * Disc adaptor M12021, the plug-in card behind the back panel, in the socket of Quad's. It has no
 * active parts: it carries the cartridge from SK1 straight through to the preamplifier, which sets
 * all the cartridge loading, and passes each preamplifier output on to the input selector.
 *
 * Quad's card is square and plugs in four ways round, each edge giving a different loading and
 * gain. This card has the pinout of the M2 edge, high-output magnetic:
 * - pins 1 and 2, HT, are linked, as are pins 6 and 7 (left cartridge) and 10 and 11 (right);
 * - pins 5 and 12 are GND, and pins 8 and 9 are not connected;
 * - each preamplifier output, on pin 4 (left) and pin 13 (right), passes through R1 or R2 100 Ω,
 *   with C1 or C2 1 nF C0G to GND, to pin 3 or 14 for the selector.
 * That filter's corner is 1.6 MHz, where Quad's card had 3.3 kΩ and 1500 pF; the 100 Ω isolates
 * the op-amp from the capacitance of the chassis wiring.
 *
 * Quad's drawing is a solder-side view, so J1 is mirrored to put pin 1 on the left of the component
 * side, as on Quad's card. The pad positions come from DISC_SLOTS in outlines.ts. The board is
 * hand-routed with routing disabled.
 */

import { sel } from "tscircuit"
import {
  discAdapterOutline,
  discAdapterWidth,
  discAdapterHeight,
  DISC_SLOTS,
  DISC_CONNECTOR_X,
} from "./outlines"
import { Quad33EdgeConnector, parseSlots } from "./edge-connector"
import { STITCH_VIAS as DISC_STITCH_VIAS } from "./generated/disc-adapter.stitch-vias"
import { PourStackUp4Layer } from "./pour-stackup"
import { PinArrow } from "./silk/quad-silk"
import { LetteringText } from "./silk/lettering-text"
import { SILK } from "./silk/sizes"
import { CopperMark } from "./silk/copper-mark"
import { COPPER_MARK_PLACEMENTS } from "./silk/copper-mark-windows"

const FINGER_LENGTH = 10

/**
 * The pour's notch round the keying slit is wider than the slit. A6 and A7 flank the slit, so with
 * the pour inset 0.5 mm from the slit and the finger pads' own carve, a GND ribbon thinner than the
 * fab floor would stand down each side of the slit on both faces, where it could peel as the card
 * wipes into its socket. At ±1.20 the poured void reaches 0.16 mm past each finger's inner edge, so
 * no ribbon forms. Only the copper retreats; the routed slit stays 1.5 mm.
 */
const DISC_SLIT_HALF = 0.75 // outlines.ts: 1.5 mm slit, centred (DISC_CONNECTOR_X = 0)
const DISC_SLIT_TOP_Y = -27 // slitDepth 13 up from the −40 insertion edge
const DISC_SLOT_INFO = parseSlots(DISC_SLOTS)
/** Inner copper edge of the fingers flanking the slit: ±(2.54 − fingerWidth/2). */
const DISC_INNER_FINGER_X =
  Math.min(...DISC_SLOT_INFO.pinPositions.map((p) => Math.abs(p.offset - DISC_SLOT_INFO.totalSpan / 2))) - 2.0 / 2
const DISC_POUR_SLIT_HALF = DISC_INNER_FINGER_X + 0.16 - 0.5 // 1.20, a poured void of ±1.70
const DISC_POUR_OUTLINE = discAdapterOutline.map((p) =>
  Math.abs(p.x) <= DISC_SLIT_HALF + 1e-9 && p.y <= DISC_SLIT_TOP_Y + 1e-9
    ? { x: Math.sign(p.x) * DISC_POUR_SLIT_HALF, y: p.y }
    : p,
)

/**
 * Silkscreen pin map: each edge finger gets its numeral and a vertical upper-case signal name. The
 * names are the chassis-pad designators (DA3, PA2, PA1, DA14) and NC for the open pins 8 and 9.
 * `arrow` marks a finger with room for a barbed arrow. x is each J1 pad's centre.
 */
const DISC_PINS: { n: number; x: number; name: string; arrow?: boolean }[] = [
  { n: 1, x: -27.94, name: "HT", arrow: true },
  { n: 2, x: -22.86, name: "HT", arrow: true },
  { n: 3, x: -17.78, name: "DA3" },
  { n: 4, x: -12.7, name: "PA2" },
  { n: 5, x: -7.62, name: "GND", arrow: true },
  { n: 6, x: -5.08, name: "L IN", arrow: true },
  { n: 7, x: -2.54, name: "L", arrow: true },
  { n: 8, x: 2.54, name: "NC", arrow: true },
  { n: 9, x: 7.62, name: "NC", arrow: true },
  { n: 10, x: 12.7, name: "R", arrow: true },
  { n: 11, x: 15.24, name: "R IN", arrow: true },
  { n: 12, x: 17.78, name: "GND", arrow: true },
  { n: 13, x: 22.86, name: "PA1" },
  { n: 14, x: 27.94, name: "DA14" },
]

const JLC = {
  r100_0603: "C22775",       // Uni Ohm 100 Ω 1 % 0603
  c1n_0603:  "C913702",      // Murata GRM1885C1H102FA01D 1 nF 50 V C0G 1 % 0603
} as const

export const DiscAdapterBoard = () => (
  <board
    width={discAdapterWidth}
    height={discAdapterHeight}
    outline={discAdapterOutline}
    layers={4}
    pcbStyle={{ viaPadDiameter: "0.55mm", viaHoleDiameter: "0.2mm" }}
    routingDisabled
    isViaInPadAllowed
    /* The schematic is placed by hand. Setting `schAutoLayoutEnabled` makes core override every
       schX and schY, so it is not set, and every component below must carry schX and schY or it
       collapses onto the origin.

       `schMaxTraceDistance` is not set either. Its default of 2.4 is the bar: if a signal run
       comes out as a label pair, the parts move closer rather than the limit moving out. */
  >
    {/* Every signal is an explicit trace. GND and HT_DISC ride the pours, the outer GND fills and
        the inner planes, bonded by the generated stitch vias and J1's power and ground vias. */}
    <net name="GND" isGroundNet />

    {/* J1, the 14-pin edge connector on the bottom edge, its pads from DISC_SLOTS. A and B pads are
        linked so both faces make contact in the socket. The card's jumpers are internal pin
        groups: pins 1 and 2 (HT), pins 5 and 12 (GND), pins 6 and 7 (the left cartridge to the
        preamp input) and pins 10 and 11 (the right). */}
    <Quad33EdgeConnector
      name="J1"
      /* Schematic anchor. J1 is the hub of a passthrough card, every signal entering and leaving
         through it, so it sits at the sheet origin with the two RC blocks mirrored either side.
         Core fixes the pin pitch at 0.2 and ignores schPinSpacing. The positional finger order
         must not be re-sorted by function, because J1 is read the same way on all five boards. */
      schX={0}
      schY={0}
      schSheetName="DISC"
      /* Open a gap below each ground finger. Core fixes pin pitch at 0.2 and ignores
         schPinSpacing (deprecated), so per-pin margins are the only way to make room:
         a ground symbol hung under A5/A12 lands in the pin-number gutter of the
         finger below it without one. Instance-level, so no other board is affected. */
      /* All 14 fingers are declared in positional order, so the two-column split does not depend on
         core's default side assignment. The body is sized to the pin field rather than the default
         3.0, so the stub-mounted pennants clear it. */
      schHeight={2.8}
      schPinArrangement={{
        leftSide:  { direction: "top-to-bottom", pins: ["A1","A2","A3","A4","A5","A6","A7"] },
        rightSide: { direction: "top-to-bottom", pins: ["A14","A13","A12","A11","A10","A9","A8"] },
      }}
      schPinStyle={{
        A5: { marginBottom: 0.4 }, A12: { marginBottom: 0.4 },
        A3: { marginBottom: 0.2 }, A14: { marginBottom: 0.2, marginTop: 0.8 },
      }}
      slots={DISC_SLOTS}
      fingerWidth={2.0}
      fingerLength={FINGER_LENGTH}
      /* The fingers stop 0.5 mm short of the edge, clearing JLCPCB's pad-to-edge rule. Every trace
         endpoint stays inside the fingers. */
      edgeGap={0.5}
      orientation="horizontal"
      mirrored
      pcbX={DISC_CONNECTOR_X}
      pcbBottomEdgeY={-discAdapterHeight / 2}
      /* Through vias at each finger's inner end, clear of the socket's wipe zone, bond the power and
         ground fingers to the inner planes; without them the HT_DISC plane would float and the A1 to
         A2 HT link would not exist in copper. */
      powerPins={[1, 2]}
      powerNet="HT_DISC"
      groundPins={[5, 12]}
      noConnectPins={[8, 9]}
      connections={{
        // R_SHORT5: the GND tie, carried by the GND pour
        A5:  sel.net.GND,
        A12: sel.net.GND,
        // R_SHORT1: HT continuity
        A1:  "net.HT_DISC",
        A2:  "net.HT_DISC",
        // R_SHORT6: the left cartridge to the preamp input
        A6:  "net.L_CART",
        A7:  "net.L_CART",
        // R_SHORT10: the right cartridge to the preamp input
        A10: "net.R_CART",
        A11: "net.R_CART",
        // The forward path: the preamp's output through 100 Ω to the switching matrix.
        A4:  "net.L_PREAMP_PAD",   // chassis pad PA2, from the preamp's CH1_OUT
        A3:  "net.L_PREAMP_DA3",   // chassis pad DA3, to the switching matrix
        A13: "net.R_PREAMP_PAD",   // chassis pad PA1, from the preamp's CH2_OUT
        A14: "net.R_PREAMP_DA14",  // chassis pad DA14, to the switching matrix
        // A8 and A9 are left open. Quad's M12021 used them, chassis pads PA3 and PA7, to route the
        // radio-cancel signal to preamp pins 3 and 7 (TONE.cir); this card does not use that path,
        // and the preamp leaves its pins 3 and 7 open too.
      }}
    />

    {/* The jumpers A6 to A7 (L_CART) and A10 to A11 (R_CART) are straight horizontals at the
        plated-hole row, each entering its finger through its own pad: at the pad-centre row they
        break same-net pad-to-trace clearance. A1 to A2 (HT_DISC) and A5 to A12 (GND) ride their
        inner planes through J1's vias. */}
    <trace name="J1.A6--J1.A7" from=".J1 > .A6" to=".J1 > .A7" thickness="0.4mm"
      pcbPath={[ { x: -5.08, y: -33.6 }, { x: -2.54, y: -33.6 } ]} />
    <trace name="J1.A10--J1.A11" from=".J1 > .A10" to=".J1 > .A11" thickness="0.4mm"
      pcbPath={[ { x: 12.7, y: -33.6 }, { x: 15.24, y: -33.6 } ]} />

    {/* The forward-path RC, the preamp output to the switching matrix: 100 Ω and 1 nF C0G, a
        1.6 MHz low-pass, in place of Quad's 3.3 kΩ and 1500 pF. It isolates the OPA2210 from the
        cable's capacitance and costs under 0.02 dB in the audio band. Both RC pairs stand on one
        row at y −26.0, wholly north of the slit top at y −27, so they clear the socket's guides.
        Their outer pins sit on the finger columns, so every drop is a straight vertical and each
        R-to-C link a straight horizontal; L and R mirror each other, with each C's GND pin outboard
        into the top pour. */}
    {/* Schematic: both channels are the same block, a net label in, a series R, the junction and a
        shunt C down to a local ground, reflected about J1's centreline: L west feeding A3, R east
        feeding A14. Each resistor sits on its channel's output finger row, so the R-to-connector
        run is one straight wire; the input finger carries a net label. The 0.4 row offset between
        the blocks comes from the pinout.

        Two wires of different nets must never touch: an endpoint touch or a collinear overlap
        reads as a short on the page. The renderer emits a fixed 0.20 pin-escape stub, so parts
        whose pins share a row run collinear wires. Check with the net-contact detector, not by
        eye.

        The resistors are horizontal: vertical resistors either leave different-net contacts or
        turn the input into a vertical label pennant through the title block. The R-to-finger run
        is 1.60, the shortest that carries its net-label tag without the tag landing on J1's pin
        numbers or the resistor; that fixes the resistors at ∓3.25 and the caps at ∓2.70. */}
    <resistor name="R1" resistance="100" footprint="0603"
      schX={-3.25} schY={0.5} schSheetName="DISC"
      pcbX={-13.525} pcbY={-26.0} pcbRotation="180deg"
      connections={{ pin1: "net.L_PREAMP_PAD", pin2: "net.L_PREAMP_DA3" }}
      supplierPartNumbers={{ jlcpcb: [JLC.r100_0603] }} />
    {/* schRotation 270deg is 90° clockwise (tscircuit rotation is anticlockwise-positive), which
        turns the capacitor's west pin 1 to the north: pin 1 (signal) faces up into the R-to-connector
        run and pin 2 (GND) down into its own ground symbol, on both channels. */}
    <capacitor name="C1" capacitance="1nF" footprint="0603"
      schX={-2.7} schY={-0.95} schRotation="270deg" schSheetName="DISC"
      pcbX={-18.605} pcbY={-26.0} pcbRotation="180deg"
      connections={{ pin1: "net.L_PREAMP_DA3", pin2: sel.net.GND }}
      supplierPartNumbers={{ jlcpcb: [JLC.c1n_0603] }} />
    {/* R2 carries schRotation 180deg so its pin1 (input, R_PREAMP_PAD) faces EAST and
        pin2 (output) faces the connector, the mirror of R1, whose pin1 faces west. */}
    <resistor name="R2" resistance="100" footprint="0603"
      schX={3.25} schY={0.5} schRotation="180deg" schSheetName="DISC"
      pcbX={23.685} pcbY={-26.0}
      connections={{ pin1: "net.R_PREAMP_PAD", pin2: "net.R_PREAMP_DA14" }}
      supplierPartNumbers={{ jlcpcb: [JLC.r100_0603] }} />
    <capacitor name="C2" capacitance="1nF" footprint="0603"
      schX={2.7} schY={-0.95} schRotation="270deg" schSheetName="DISC"
      pcbX={28.765} pcbY={-26.0}
      connections={{ pin1: "net.R_PREAMP_DA14", pin2: sel.net.GND }}
      supplierPartNumbers={{ jlcpcb: [JLC.c1n_0603] }} />

    {/* Forward-path routes, every one straight: the pins sit on the finger columns or share rows,
        so the closing segment is the whole run. A pcbPath is in its from-component's frame. */}
    <trace name="R1.pin1--J1.A4" from=".R1 > .pin1" to=".J1 > .A4" thickness="0.3mm"
      pcbPath={[ { x: -0.825, y: 0 } ]} />
    <trace name="R1.pin2--C1.pin1" from=".R1 > .pin2" to=".C1 > .pin1" thickness="0.3mm"
      pcbPath={[ { x: 0.825, y: 0 } ]} />
    <trace name="C1.pin1--J1.A3" from=".C1 > .pin1" to=".J1 > .A3" thickness="0.3mm"
      pcbPath={[ { x: -0.825, y: 0 } ]} />
    <trace name="R2.pin1--J1.A13" from=".R2 > .pin1" to=".J1 > .A13" thickness="0.3mm"
      pcbPath={[ { x: -0.825, y: 0 } ]} />
    <trace name="R2.pin2--C2.pin1" from=".R2 > .pin2" to=".C2 > .pin1" thickness="0.3mm"
      pcbPath={[ { x: 0.825, y: 0 } ]} />
    <trace name="C2.pin1--J1.A14" from=".C2 > .pin1" to=".J1 > .A14" thickness="0.3mm"
      pcbPath={[ { x: -0.825, y: 0 } ]} />

    <schematicsheet name="DISC" displayName="QUAD 33 - M12021 DISC ADAPTOR (V5)" sheetIndex={0}>
    {/* Every named net carries an explicit label, so nothing is left to core's auto-labeller.
        A label's body extends away from the side named: anchorSide="right" puts it west of its port,
        "left" east, and "top" hangs it below. left and right render horizontally and top and bottom
        vertically, so signal labels use left and right. With no schX and schY a netlabel anchors
        exactly on its port, which keeps each ground local to the pin it grounds. */}

    {/* GND - A5 and A12 are the two chassis ground fingers (R_SHORT5). Core's
        ground pass wires each one to its own channel's shunt-cap ground, so each
        side of the sheet shows one ground symbol, under C1 and C2. */}
    <netlabel net="GND" connection="J1.A5" anchorSide="top" />
    <netlabel net="GND" connection="J1.A12" anchorSide="top" />

    {/* The filter outputs are named on the R-to-finger run, one label per channel. Anchoring on the
        resistor's output pin suppresses core's own placement there, because core skips a placement
        whose pins already carry a user label, and it lets core drop the one-pin stub it would
        otherwise leave. */}

    {/* The chassis-pad inputs, the preamp's output arriving from the motherboard. Each end carries a
        matching label rather than a wire: the finger and the resistor pin are 3.10 apart, over the
        2.4 limit, and the resistor cannot move closer without its output tag colliding. */}
    <netlabel net="R_PREAMP_PAD" connection="J1.A13" anchorSide="left" />
    <netlabel net="R_PREAMP_PAD" connection="R2.pin1" anchorSide="left" />

    {/* Passthrough nets, the R_SHORT card links. Each is a jumper between two adjacent
        fingers and stays drawn as the short wire loop beside J1 (0.2 apart, well under
        the threshold); the label just names it. */}
    <netlabel net="L_PREAMP_DA3" connection="J1.A3" inline />
    <netlabel net="L_PREAMP_PAD" connection="J1.A4" anchorSide="right" />
    <netlabel net="L_PREAMP_PAD" connection="R1.pin1" anchorSide="right" />
    <netlabel net="HT_DISC" connection="J1.A1" anchorSide="right" />
    <netlabel net="L_CART" connection="J1.A7" schX={-1.25} schY={-1.55} anchorSide="left" />
    <netlabel net="R_CART" connection="J1.A10" schX={1.25} schY={-1.55} anchorSide="right" />

    {/* Sheet title and notes, below the lowest drawn element. The jumper note matters, because the
        jumpers are the point of the card and are drawn only as wire loops beside J1. A single sheet
        renders without its displayName, so the title is drawn here. The notes name only what the
        drawing shows, in the symbols' notation. */}
    <schematictext text="QUAD 33 - M12021 DISC ADAPTOR (V5)" schX={-5.4} schY={-2.6} fontSize={0.22} anchor="left" />
    <schematictext text="Passive passthrough card. The three link staples are plated jumpers, not fitted parts:" schX={-5.4} schY={-3.05} fontSize={0.16} anchor="left" />
    <schematictext text="A1–A2 HT continuity · A6–A7 L cartridge · A10–A11 R cartridge" schX={-5.4} schY={-3.3} fontSize={0.16} anchor="left" />
    <schematictext text="A5 and A12 are separate chassis grounds. A8 and A9 are intentionally unused." schX={-5.4} schY={-3.55} fontSize={0.16} anchor="left" />
    <schematictext text="R1/C1 and R2/C2 = V5 forward path, 100Ω + 1nF C0G (1.6 MHz LPF): preamp output" schX={-5.4} schY={-3.9} fontSize={0.16} anchor="left" />
    <schematictext text="(A4/A13, chassis pads PA2/PA1) to switching matrix (A3/A14, pads DA3/DA14)." schX={-5.4} schY={-4.15} fontSize={0.16} anchor="left" />
    </schematicsheet>

    {/* SK1 connects at top-level assembly: sk1_l to pin 6, through R_SHORT6 to pin 7 and the
        preamp's pin 4; sk1_r to pin 11, through R_SHORT10 to pin 10 and the preamp's pin 6; sk1_gnd
        to pins 5 and 12. */}

    {/* End-to-end MM sim: simulation/spice/preamplifier-riaa-response.cir */}

    {/* The four-layer stack-up and stitch vias (pour-stackup.tsx). HT_DISC is the chassis-jumpered
        HT link from pin 1 to pin 2, with the inner2 plane as its return path. The stitch vias bond
        the outer GND fills to inner1 at the two capacitors' GND pins. Stitch vias come from
        `bun run scripts/sync-stitch-vias.ts disc-adapter`. */}
    {/* Silkscreen is on the top face only. Authored text is LetteringText, glyph outlines sized by
        cap height from ./silk/sizes.ts; refdes stay stock text placed by the CAM. The drawing number
        and the QUAD 33 mark are etched in copper at the board's centre. */}

    {/* The board name, centred above the copper mark in an empty field. */}
    <LetteringText text="DISC ADAPTOR" cap={SILK.name} pcbX={0} pcbY={9.5} layer="top" />

    {/* The drawing number and the QUAD 33 mark are etched in copper, as on Quad's cards, on one line
        at cap 2.2, the original's own size. The placement comes from ./silk/copper-mark-windows.ts
        and must not be retyped here: normalize-pours derives the top pour's window from the same
        record and fails the export if they disagree. The slab is GND-bonded by two vias; the
        letters and counter islands are unconnected copper, as on the original card. */}
    {COPPER_MARK_PLACEMENTS["disc-adapter"]!.map((m) => (
      <CopperMark key={m.name} {...m} />
    ))}

    {/* Orientation mark, after the original's corner "M2 down": "M2" reading upward and a barbed
        arrow toward the fingered edge. M1, C1 and S1 are omitted, because the board fits one way
        only. It is set at cap 2.6, a one-off size for a one-off mark. */}
    <LetteringText text="M2" cap={2.6} pcbX={-34.5} pcbY={-30.5} rotation={90} layer="top" />
    <PinArrow pcbX={-34.5} pcbY={-34} rotation={180} length={3} layer="top" />

    {/* Pin labels: a numeral just above each finger and a vertical upper-case name above the RC
        row, with a barbed arrow where the finger is clear (DISC_PINS.arrow). The name row stands
        at y −21.3, clear of the C1 and C2 refdes the CAM places under the RC row; the names are
        centred on that y, so the row moves as one. */}
    {DISC_PINS.flatMap((p) => [
      <LetteringText key={`n-t-${p.n}`} text={String(p.n)} cap={SILK.pinNumber} pcbX={p.x} pcbY={-28} layer="top" />,
      <LetteringText key={`s-t-${p.n}`} text={p.name} cap={SILK.pinName} pcbX={p.x} pcbY={-21.3} rotation={90} layer="top" />,
      ...(p.arrow
        /* The arrow's origin sits between the arrowed names above and the numeral row below; the
           0.45 mm gap below its tip is the binding one. */
        ? [<PinArrow key={`a-t-${p.n}`} pcbX={p.x} pcbY={-24.85} rotation={180} length={2} layer="top" />]
        : []),
    ])}

    {/* `outline` is the board outline with the keying slit's copper void widened to ±1.70, so no
        sub-floor GND ribbon forms beside it (DISC_POUR_OUTLINE above). */}
    <PourStackUp4Layer powerNet="HT_DISC" stitchVias={DISC_STITCH_VIAS}
      outline={DISC_POUR_OUTLINE} />
  </board>
)

export default DiscAdapterBoard
