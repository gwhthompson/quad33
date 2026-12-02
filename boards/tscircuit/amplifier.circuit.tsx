/**
 * Amplifier M12017, one card per channel in the sockets of Quad's pair. Each takes its channel from
 * the volume control on A1 and drives the output socket from A4, through Quad's filter board, and
 * Quad's bass, treble and balance controls act through A5 to A7.
 *
 * In signal order:
 * - C1 470 nF into U1A, gain +5.03 dB: R9 and R10 in parallel over R11, with C8 returning R11 to 0 V.
 * - R16 and C31 out on A5 to Quad's tone and balance network, which returns on A6 through FB1 to U2,
 *   the inverting tone stage: R17 and C35 at its input, C32 across it and R18 feeding back on A7.
 * - The record-warp filter, a third-order Sallen-Key high-pass: twenty-one 100 nF C0G capacitors,
 *   C9 to C29, with R12 to R14, then R15 into U1B as a follower.
 * - R4 1.2 kΩ, C2 47 µF and the photorelay K51 to A4; R61 2.2 kΩ holds C2's output side at 0 V.
 * VGND is passive: R6 and R7, 22 kΩ each, halve HT, with C5 100 µF and the clamp D1 to HT. The
 * mute holds K51 open at switch-on and when HT droops: U51, a dual comparator, watches HT, and Q51
 * drives K51's LED, whose string R62 ends.
 *
 * scripts/check-amplifier-netlist.ts checks the built board against the design's SPICE netlist, part
 * for part. This source follows the cards as they run, with parts changed by hand after manufacture;
 * resources/dfm/fab-comparison-2026-11-30.md lists the copper that differs from the cards as made.
 *
 * The board is hand-routed with routing disabled, every run straight or at 45°. The mains loom is
 * nearest the A1 end, so C6 and C8 stand there as C1's hum screen; the input stage is on A1's column,
 * the filter along the top edge, the tone stage over A5 to A7, the output on A4's column and the mute
 * in the top-east corner. Pin-1 and polarity marks are drawn here from each part's placement, never
 * in the imports.
 */

import { sel } from "tscircuit"
import { amplifierOutline, amplifierWidth, amplifierHeight, AMP_SLOTS, AMP_CONNECTOR_X } from "./outlines"
import { Quad33EdgeConnector, parseSlots } from "./edge-connector"
import { PourStackUp4Layer } from "./pour-stackup"
import { PinArrow } from "./silk/quad-silk"
import { LetteringText } from "./silk/lettering-text"
import { SILK } from "./silk/sizes"
import { CopperMark } from "./silk/copper-mark"
import { COPPER_MARK_PLACEMENTS } from "./silk/copper-mark-windows"
import { STITCH_VIAS as AMP_STITCH_VIAS } from "./generated/amplifier.stitch-vias"
import { OPA2210IDRGR } from "../../imports/OPA2210IDRGR"
import { OPA210IDR } from "../../imports/OPA210IDR"
import { TLV1822DGKR } from "../../imports/TLV1822DGKR"
import { AQY221N2S } from "../../imports/AQY221N2S"
import { SS8550 } from "../../imports/SS8550"
import { BAT54C } from "../../imports/BAT54C"
import { PESD12VL1BA } from "../../imports/PESD12VL1BA"
import { BLM18GG471SN1D } from "../../imports/BLM18GG471SN1D"
import { B32672P4474J000 } from "../../imports/B32672P4474J000"
import { R82DC4150Z360J } from "../../imports/R82DC4150Z360J"
import { EEUFR1C471B } from "../../imports/EEUFR1C471B"
import { EEUFC1E101S } from "../../imports/EEUFC1E101S"
import { EEUFR1E470B } from "../../imports/EEUFR1E470B"
import { EEEFT1E102UP } from "../../imports/EEEFT1E102UP"
import { MAL201336479E3 } from "../../imports/MAL201336479E3"

/** JLC codes, per the design's board map (final-v16). */
const JLC = {
  r1k_01: "C110776", // Yageo RT0603BRD071KL 0.1 %
  r3k65_01: "C705773",
  r4k64_01: "C861444",
  r3k01_01: "C705772",
  r140k_01: "C861125",
  r1m_01: "C326730",
  r1k2_01: "C136970",
  c100n_c0g_1206: "C1864297", // Murata GCM31C5C1H104FA16L 1 % C0G
  c22p: "C1653",
  c47p: "C1671",
  c100p: "C14858",
  c1n_c0g: "C163508",
  c47n: "C1622",
  c100n: "C14663",
  c1u_x7r_1206: "C1848", // Samsung CL31B105KBHNNNE 50 V
  r22k: "C31850", // UNI-ROYAL 0603WAF2202T5E 1 %
  r200: "C8218",
  r330: "C23138",
  r470k: "C23178",
  r10k: "C25804",
  r33: "C23140",
  r47k: "C25819",
  r5m1: "C13320",
  r3k3: "C22978",
  r100k: "C25803", // UNI-ROYAL 0603WAF1003T5E 1 % (R21 and R58; confirmed live 6 Oct)
  r2k2_0805: "C17520",
  r2k2_1206_01: "C723635", // Yageo RT1206BRD072K2L 0.1 %, as fitted
  r220_1206: "C137353", // Yageo RC1206FR-07220RL 1 %, as fitted
} as const

/** Pour clip: the pours stop 0.9 mm short of the insertion edge and inside
 *  the finger span on the tab, so no hair of copper wipes through the socket
 *  (V5 finding, 2026-07-26/27; see amp-v5-as-built for the full derivation).
 *  Inner1 and inner2 stay whole under the fingers: the A6 radio result rests on
 *  their capacitance to the planes (EMI audit, 5 Oct). */
const AMP_LEADING_EDGE_Y = -amplifierHeight / 2
const AMP_POUR_CLIP_Y = AMP_LEADING_EDGE_Y + 0.4
const AMP_TAB_TOP_Y = -15.25
const AMP_TAB_X = { left: -22.5, right: 13.1 }
const AMP_SLOT_INFO = parseSlots(AMP_SLOTS)
const AMP_FINGER_HALF =
  Math.max(...AMP_SLOT_INFO.pinPositions.map((p) => Math.abs(p.offset - AMP_SLOT_INFO.totalSpan / 2))) + 3.0 / 2
const AMP_POUR_X_MIN = AMP_CONNECTOR_X - AMP_FINGER_HALF
const AMP_POUR_X_MAX = AMP_CONNECTOR_X + AMP_FINGER_HALF
const AMP_POUR_OUTLINE = amplifierOutline
  .map((p) => {
    const y = Math.max(p.y, AMP_POUR_CLIP_Y)
    const inTab = p.y <= AMP_TAB_TOP_Y && p.x >= AMP_TAB_X.left && p.x <= AMP_TAB_X.right
    return { x: inTab ? Math.min(Math.max(p.x, AMP_POUR_X_MIN), AMP_POUR_X_MAX) : p.x, y }
  })
  .filter((p, i, a) => {
    const prev = a[(i + a.length - 1) % a.length]!
    return Math.abs(p.x - prev.x) > 1e-9 || Math.abs(p.y - prev.y) > 1e-9
  })
/** The top pour's notch (ADR-021 Amendment 1, 6 Oct): no top GND over the input stage
 *  or the filter block, so no pour island forms among their parts or between the ladder's
 *  rows; inner1 GND is the reference there. A bite from the top edge, west to east
 *  (the outline runs clockwise, so its top edge runs west to east). */
const AMP_TOP_NOTCH = [
  { x: -26.9, y: amplifierHeight / 2 }, { x: -26.9, y: 4.7 }, { x: -16.2, y: 4.7 }, { x: -16.2, y: 13.6 },
  { x: -16.0, y: 13.6 }, { x: -16.0, y: 18.0 }, { x: 11.25, y: 18.0 }, { x: 11.25, y: amplifierHeight / 2 },
]
const AMP_TOP_EDGE = AMP_POUR_OUTLINE.findIndex((p, i, a) =>
  Math.abs(p.y - amplifierHeight / 2) < 1e-6 && Math.abs(a[i + 1]!.y - amplifierHeight / 2) < 1e-6)
const AMP_TOP_POUR_OUTLINE = [
  ...AMP_POUR_OUTLINE.slice(0, AMP_TOP_EDGE + 1), ...AMP_TOP_NOTCH, ...AMP_POUR_OUTLINE.slice(AMP_TOP_EDGE + 1),
]

type NetName =
  | "HT" | "GND" | "VGND" | "AMP_IN" | "SP" | "FBN" | "FBC" | "A1O" | "P5X" | "P5" | "P6" | "P6C" | "P7"
  | "TINV" | "TP" | "TOUT" | "SA" | "SB" | "SQ" | "SQI" | "AOUT" | "APOST" | "XR" | "AMP_OUT"
  | "M_TA" | "M_TB" | "M_SL" | "M_P" | "M_HF" | "M_CT" | "M_BO" | "M_LB" | "M_LC" | "M_LED" | "M_LM"
const N = sel.net<NetName>()

/* ── Placement and marks ── */
type Rot = 0 | 90 | 180 | 270
interface Place { x: number; y: number; r: Rot }
const place = (p: Place) => ({ pcbX: p.x, pcbY: p.y, pcbRotation: p.r })
/** A point given in a part's own unrotated frame, carried to the board (rotation counter-clockwise). */
const onPart = (p: Place, dx: number, dy: number) => {
  const a = (p.r * Math.PI) / 180
  const c = Math.round(Math.cos(a)), s = Math.round(Math.sin(a))
  return { x: p.x + dx * c - dy * s, y: p.y + dx * s + dy * c }
}
/** Parts named by a silk legend or a hand-placed label (REFDES) instead of the refdes the export
 *  would place: core then emits no refdes text for them. */
const NO_REFDES = { silkscreenTextVisibility: "hidden" } as const
/** Hand-placed refdes, for parts whose label the export finds no room for beside the part outside
 *  every courtyard: the label's anchor as an offset from the part's centre, reading up the board
 *  when `r` is 90. Each sits on its own part's column or row, nearer its copper than any other. */
const REFDES: Record<string, { dx: number; dy: number; r?: 90 }> = {
  C6: { dx: -7.3, dy: 0.1 },
  C4: { dx: -2.15, dy: 0.1 },
  C30: { dx: 3.15, dy: 0.1 },
  R10: { dx: 0.1, dy: -3.0, r: 90 },
  R7: { dx: -0.1, dy: -2.35, r: 90 },
  R6: { dx: -0.1, dy: -2.35, r: 90 },
  C7: { dx: 0.85, dy: -2.35, r: 90 },
  R12: { dx: -1.35, dy: 0.2, r: 90 },
  R13: { dx: -0.25, dy: 3.45, r: 90 },
  C35: { dx: -0.1, dy: -3.05, r: 90 },
  R17: { dx: -0.1, dy: -3.05, r: 90 },
  R21: { dx: -0.1, dy: -3.05, r: 90 },
  C33: { dx: -0.1, dy: -3.95, r: 90 },
  FB1: { dx: -2.55, dy: 1.45 },
  R20: { dx: 0, dy: 1.4 },
  R19: { dx: 0, dy: 1.4 },
  C32: { dx: -0.1, dy: 3.45, r: 90 },
  C34: { dx: 1.2, dy: 0.65, r: 90 },
  R18: { dx: 1.15, dy: 2.7 },
  K51: { dx: 5.21, dy: -0.28, r: 90 },
  R61: { dx: 0, dy: -2.77 },
  R62: { dx: 0, dy: 1.85 },
  R4: { dx: -2.0, dy: 0.1 },
  C2: { dx: -3.9, dy: 4.2 },
  Q51: { dx: -2.5, dy: -0.8, r: 90 },
  R58: { dx: 3.6, dy: 0.1 },
  U51: { dx: 1.0, dy: -3.25, r: 90 },
  R51: { dx: -0.1, dy: -2.15, r: 90 },
  R52: { dx: 1.95, dy: 1.25, r: 90 },
  R54: { dx: 3.45, dy: -0.2 },
  R56: { dx: -0.05, dy: -2.3, r: 90 },
  C52: { dx: 0.2, dy: 3.85 },
}
/** A REFDES label, in the board's refdes size. */
const Refdes = ({ of }: { of: string }) => {
  const { dx, dy, r } = REFDES[of]!
  return <silkscreentext text={of} pcbX={PL[of]!.x + dx} pcbY={PL[of]!.y + dy} pcbRotation={r ?? 0} fontSize={1.4} anchorAlignment="center" layer="top" />
}
/** Silk legend text, right-aligned on x (its centre from the emitted width, 0.9 x font x characters). */
const Legend = ({ text, right, y }: { text: string; right: number; y: number }) => (
  <silkscreentext text={text} pcbX={right - (0.9 * 1.4 * text.length) / 2} pcbY={y} fontSize={1.4} anchorAlignment="center" layer="top" />
)
/** Pin-1 mark: a solid 0.45 mm silk disc (the export redraws it as a path, never clipped). */
const Pin1Dot = ({ of, dx, dy }: { of: Place; dx: number; dy: number }) => {
  const q = onPart(of, dx, dy)
  return <silkscreencircle pcbX={q.x} pcbY={q.y} radius="0.075mm" strokeWidth={0.3} layer="top" />
}
/** Polarity mark: "+" as silk text beside the + lead (text, because the export clips silk paths).
 *  On the radial cans (C2, C5, C8, C31) it stands just outside the can, 30° clockwise of the + lead. */
const PlusMark = ({ of, dx, dy }: { of: Place; dx: number; dy: number }) => {
  const q = onPart(of, dx, dy)
  return <silkscreentext text="+" pcbX={q.x} pcbY={q.y} fontSize={1.5} anchorAlignment="center" layer="top" />
}

/** A corner of a hand-drawn run, in board coordinates: [x, y]; [x, y, layer] puts a via there and
 *  carries on in that layer; "C30.pin2" is that pad's centre. */
type Corner = string | readonly [number, number] | readonly [number, number, "top" | "bottom"]
const pin = (ref: string) => `.${ref.replace(".", " > .")}`
/** One hand-drawn run from a pad (the floorplan's routes). `to` is a pad, or "net.X" for a run that ends
 *  on another run of its net at its last corner. core reads pcbPath in the from-part's own frame,
 *  so each corner is carried into it here. */
const Run = ({ from, to, via = [], w = 0.3, name }: { from: string; to: string; via?: Corner[]; w?: number; name?: string }) => {
  const at = PL[from.split(".")[0]!]!
  const a = (at.r * Math.PI) / 180
  const c = Math.round(Math.cos(a)), s = Math.round(Math.sin(a))
  const local = (x: number, y: number) => ({ x: (x - at.x) * c + (y - at.y) * s, y: -(x - at.x) * s + (y - at.y) * c })
  const pcbPath = via.flatMap((v): (string | { x: number; y: number; via?: boolean; toLayer?: "top" | "bottom" })[] => {
    if (typeof v === "string") return [pin(v)]
    const q = local(v[0], v[1])
    // a via needs a wire point on each side of it (the misaligned-via check)
    return v.length === 2 ? [q] : [q, { ...q, via: true, toLayer: v[2] }, q]
  })
  return (
    <trace name={name ?? `${from}--${to}`} from={pin(from)} to={to.startsWith("net.") ? to : pin(to)}
      thickness={w} pcbPath={pcbPath} />
  )
}

/* ── Anchors (the floorplan's names) ── */
/** Finger centre x, A1..A7 (J1 is mirrored: A1 west). */
const A = (k: number) => AMP_CONNECTOR_X + (k - 4) * 5.08

// 1 Loom end: the two cans on one column, C1's hum screen. C8's + lead is one exact 45°
// from R11's FBC pad; C6, the V-chip, stands centred on C8's column.
const CAN_X = -28.125

// 2 Input: C1 on A1's column straight into U1A's +IN (U1 rot 90: bottom row W→E OUT1 IN1− IN1+
// V−, top row V+ OUT2 IN2− IN2+, 0.5 mm pitch, rows ±1.407414). U1A's network stands as
// vertical teeth under the bottom row, their top pads on y 10.65, their bottom pads on the
// VGND bus at y 9.0. R16 stands as the sixth tooth west of R10, and A1O wraps
// round R16's west end as a chamfered U on x A1O_W.
const U1_AT: Place = { x: -19.9, y: 13.7, r: 90 }
const U1_TOP = U1_AT.y + 1.407414
const U1_BOT = U1_AT.y - 1.407414
const TEETH_Y = 9.825
const A1O_W = -26.3

// 3 Filter: two rows of vertical 1206s along the top edge, one 2.27 mm pitch. Lower row:
// C24..C29 (SQ/SB) then C9..C13 (TOUT/SA); upper row: C21..C23 (SB/SA) then C14..C20 (SA/TOUT), one slot west of floorplan v4 so both
// rows start on one west face. R15, R14 and R12 share one column; R13 stands on
// U1B's output run.
const ROW_L = 20.79
const ROW_U = 25.36
const PITCH = Array<number>(10).fill(2.27)
const SLOT: number[] = PITCH.reduce((s, p) => [...s, Math.round((s[s.length - 1]! + p) * 1e4) / 1e4], [-13.96])
const COL_R = -17.3
/** The ladder's pad rows: lower row bottom pads, upper row bottom and top pads. */
const [L_BOT, U_BOT, U_TOP] = [ROW_L - 1.4625, ROW_U - 1.4625, ROW_U + 1.4625]
/** The ladder's banks by slot: C_S3 lower 0..5, C_S1 lower 6..10 and upper 3..9, C_S2 upper 0..2. */
const BANKS: [first: number, slot0: number, count: number, row: number][] = [
  [24, 0, 6, ROW_L], [9, 6, 5, ROW_L], [14, 3, 7, ROW_U], [21, 0, 3, ROW_U],
]

// 4 Tone stage over A5..A7: U2 rot 0 (pin 1 bottom-left), its −IN and +IN facing the fingers.
// R17, C35 and R21 stand as teeth under the bottom row; FB1 stands on A6's run above the
// R20 / R19 bar, pin 1 on the finger side.
const U2_AT: Place = { x: 7.7, y: -0.4, r: 0 }
const U2_TOP_T = U2_AT.y - 4.54
const U2_TY = U2_TOP_T - 0.825
const R18_Y = U2_AT.y + 5.215 // centred on C34
const BAR_Y = -14.0
/** The finger drops' jog row: A5, A6 and A7 each step once onto their finger's centre here. */
const JOG_Y = -9.5

// 7 Mute: the detector in the top-east corner (U51 rot 90: comparator A west, B east; the
// divider string on one row).
const U51_AT: Place = { x: 19.8, y: 21.0, r: 90 }
const SROW = U51_AT.y + 2.54

/** Every part's centre and rotation (the floorplan's numbers), the one home for each. */
const PL: Record<string, Place> = {
  // 1 Loom end
  C8: { x: CAN_X, y: 3.85, r: 180 },
  C6: { x: CAN_X, y: -7.5, r: 90 }, // + pad south, toward the board edge
  // 2 Input
  C1: { x: A(1), y: -1.1, r: 90 },
  U1: U1_AT,
  C4: { x: -22.5, y: U1_TOP - 0.825, r: 270 },
  R5: { x: -18.825, y: TEETH_Y, r: 270 },
  C7: { x: -17.355, y: TEETH_Y, r: 270 },
  R11: { x: -20.475, y: TEETH_Y, r: 90 },
  R9: { x: -21.945, y: TEETH_Y, r: 270 },
  R10: { x: -23.415, y: TEETH_Y, r: 270 },
  R16: { x: -25.385, y: TEETH_Y, r: 90 },
  C30: { x: COL_R, y: U1_TOP - 0.825, r: 90 },
  R15: { x: COL_R, y: 17.27, r: 90 },
  // 3 Filter
  ...Object.fromEntries(BANKS.flatMap(([first, slot0, count, row]) =>
    Array.from({ length: count }, (_, k) => [`C${first + k}`, { x: SLOT[slot0 + k]!, y: row, r: 90 as Rot }]))),
  R14: { x: COL_R, y: ROW_L, r: 90 },
  R12: { x: COL_R, y: ROW_U, r: 90 },
  R13: { x: -15.83, y: ROW_L + 1.4625 - 0.825, r: 270 },
  // 4 Tone stage
  U2: U2_AT,
  R17: { x: U2_AT.x - 0.635, y: U2_TY, r: 90 },
  C35: { x: U2_AT.x - 0.635 - 1.47, y: U2_TY, r: 90 },
  R21: { x: U2_AT.x - 0.635 + 1.47, y: U2_TY, r: 90 },
  C33: { x: 10.41, y: U2_TOP_T - 1.4625 - 0.015, r: 270 },
  C32: { x: 3.9, y: U2_TOP_T + 0.825, r: 270 },
  C34: { x: U2_AT.x - 0.635, y: U2_AT.y + 3.725 + 1.49, r: 90 },
  R18: { x: 10.775, y: R18_Y, r: 0 },
  C31: { x: -0.6, y: -2.35, r: 90 },
  R20: { x: (A(5) + A(6)) / 2, y: BAR_Y, r: 0 },
  R19: { x: (A(6) + A(7)) / 2, y: BAR_Y, r: 0 },
  FB1: { x: A(6), y: -12.4, r: 90 },
  // 5 Output on A4's column: R4 standing above C2, C2 standing under it.
  R4: { x: A(4), y: 17.0, r: 270 },
  C2: { x: A(4), y: 10.89, r: 270 },
  K51: { x: A(4) + 3.4, y: 3.78, r: 90 },
  // R61 stands west of K51, its XR pad on LOAD_A's row; R62 lies over K51, its M_LM pad on LED_K's column.
  R61: { x: -6.8, y: 3.5875, r: 270 },
  R62: { x: 3.8525, y: 7.42, r: 0 },
  D2: { x: A(4) - 2.3, y: -10.2, r: 0 },
  // 6 VGND source
  C5: { x: -12.1, y: 7.75, r: 270 },
  R7: { x: -15.0, y: 2.175, r: 90 },
  R6: { x: -13.53, y: 2.175, r: 90 },
  D1: { x: -11.0, y: 2.05, r: 180 },
  // 7 Mute: the LED driver beside K51, then the detector
  R59: { x: 2.39, y: 12.95, r: 90 },
  Q51: { x: 2.39, y: 16.7, r: 90 },
  R58: { x: 6.025, y: 17.7, r: 0 },
  R57: { x: 5.2, y: 15.48, r: 90 },
  U51: U51_AT,
  C54: { x: U51_AT.x - 2.2, y: 17.7, r: 270 },
  R60: { x: 15.16, y: SROW, r: 0 },
  C55: { x: 12.54, y: SROW - 1.4625, r: 90 },
  R52: { x: U51_AT.x - 2.2 + 2.22, y: SROW, r: 0 },
  C51: { x: U51_AT.x - 2.2, y: SROW + 0.825, r: 90 },
  R51: { x: 15.16, y: U51_AT.y + 0.975, r: 180 },
  R54: { x: U51_AT.x + 4.64, y: SROW, r: 0 },
  R53: { x: U51_AT.x + 3.815, y: SROW + 2.22, r: 90 },
  C52: { x: U51_AT.x + 13.68, y: SROW, r: 0 },
  R56: { x: U51_AT.x + 4.64, y: U51_AT.y - 0.325, r: 0 },
  R55: { x: U51_AT.x + 7.435, y: U51_AT.y - 1.15, r: 90 },
  C53: { x: U51_AT.x + 13.68, y: U51_AT.y - 4.07, r: 0 },
}

// 8 Title block, centred in its free column: the copper mark at
// (24.9, −2.58) (copper-mark-windows.ts) and AMPLIFIER above it.
const NAME = { x: 24.9, y: 5.73 }

/* ── Schematic ──
   Schematic-only: nothing below reaches copper. Six A4 sheets, one per functional block, in
   signal order (SHEETS). Each sheet is centred on its own parts, so coordinates are shared only
   within a sheet. A net that leaves its sheet meets the next block as a flag; inside a sheet
   every connection is drawn as wire.
   Every wire is a pin pair inside the renderer's 2.4-unit wire threshold, never a raised
   threshold: parts sit so that facing pins share a row or a column, and a net
   whose pins fall into two wired groups is split by the renderer and tagged twice, so its
   groups are brought within reach. A rail pin with no same-net partner inside the threshold is
   wired to one of its three nearest same-net pins whenever that path is clear, so a rail pin
   that would be joined from afar gets its own rail symbol. A wire too short for its name gets
   the name as a flag on end, so a part that would sit one short link from a pin sits on it.
   Symbol facts used throughout: passives' pins sit 0.3 either side of centre, r90 puts pin 1
   at the bottom and r270 at the top; a chip's pins stand 0.4 off its box. */
type SchAt = { x: number; y: number; r?: Rot }
/** U1's rows: A's + input (SP) and B's + input (the ladder's SQ bus), 3.7 apart. */
const Y_SP = 0.6
const Y_SQ = -3.1
/** U1B's output row, R4 to K51. */
const Y_OUT = Y_SQ + 0.4
/** The ladder's buses, 1.5 apart, each bank's pins 0.2 off the bus either side. */
const [Y_SB, Y_SA, Y_TOUT] = [Y_SQ - 1.5, Y_SQ - 3.0, Y_SQ - 4.5]
/** Ladder slots run west from slot 0, 1.12 apart: an upright cap and its "100nF" are 1.10 wide. */
const skX = (slot: number) => Math.round((-5.2 - 1.12 * slot) * 1e3) / 1e3
/** U2 sits with its OUT 0.9 short of the ladder's west cap. */
const U2X = skX(11) - 2.1
/** The mute detector's centre (U51), and Q51's: its collector and emitter 0.29 above its centre. */
const [MX, MY] = [9.5, 2.6]
const [Q51X, Q51Y] = [MX + 6.1, MY - 0.8]
/** J1's centre. */
const [JX, JY] = [-24, 2.6]
/** The VGND source's west column (R6 over R7); the decoupling bank follows it east. */
const VX = -17.4
/** U1's two boxes, each 1.8 wide with its pins 1.3 either side of x 0: A's top row level with
 *  its feedback, B's level with the ladder's SQ bus. */
const U1A_BOX = { x: 0, y: Y_SP - 0.3, w: 1.8, h: 1.8 }
const U1B_BOX = { x: 0, y: Y_SQ - 0.65, w: 1.8, h: 2.5 }
const SCH: Record<string, SchAt> = {
  // Card edge: R20 and R19 stand between their fingers, as on the card
  J1: { x: JX, y: JY },
  R20: { x: JX + 1.9, y: JY - 0.75, r: 270 },
  R19: { x: JX + 1.9, y: JY - 2.25, r: 270 },
  // VGND source: R6 over R7, D1 over C5, HT bus on top, 0 V bus underneath
  R6: { x: VX, y: 2.95, r: 270 },
  R7: { x: VX, y: 0.75, r: 90 },
  D1: { x: VX + 1.25, y: 2.6 },
  C5: { x: VX + 1.25, y: 0.77, r: 270 },
  // Decoupling bank: the HT bulk and the three op-amp / comparator decouplers
  C6: { x: VX + 3.8, y: 1.52, r: 270 },
  C4: { x: VX + 5.1, y: 1.5, r: 270 },
  C34: { x: VX + 6.2, y: 1.5, r: 270 },
  C54: { x: VX + 7.3, y: 1.5, r: 270 },
  // Input and gain stage: C1 into U1A, R5 and C7 on SP up to VGND, R9 and R10 back from OUTA
  C1: { x: -4.6, y: Y_SP },
  R5: { x: -3.3, y: Y_SP + 0.75, r: 90 },
  C7: { x: -2.3, y: Y_SP + 0.75, r: 90 },
  R9: { x: 0.75, y: 2.6 },
  R10: { x: 0.75, y: 3.6 },
  R11: { x: -3.4, y: 3.6 },
  C8: { x: -4.65, y: 2.87, r: 270 },
  R16: { x: 2.45, y: 1.0 },
  C31: { x: 3.8, y: 1.0, r: 180 },
  // Filter: U1B's input, the ladder and its legs
  C30: { x: -2.3, y: Y_SQ - 0.75, r: 90 },
  R15: { x: -3.4, y: Y_SQ, r: 180 },
  ...Object.fromEntries([
    ...Array.from({ length: 6 }, (_, k) => [`C${29 - k}`, { x: skX(k), y: Y_SQ - 0.75, r: 270 as Rot }]),
    ...Array.from({ length: 3 }, (_, k) => [`C${23 - k}`, { x: skX(k), y: Y_SB - 0.75, r: 270 as Rot }]),
    ...Array.from({ length: 12 }, (_, k) => [`C${20 - k}`, { x: skX(k), y: Y_SA - 0.75, r: (20 - k >= 14 ? 270 : 90) as Rot }]),
  ]),
  // The legs: R14 down from SQ and R12 up from SA meet at VGND; R12's foot sits 0.56 above the
  // caps' SA pins, the height the renderer gives every SA link, so the bus is one row. R13
  // leaves SB's east end for U1B's output
  R14: { x: skX(6.3), y: Y_SQ - 0.75, r: 270 },
  R12: { x: skX(6.3), y: Y_SA + 0.41, r: 270 },
  R13: { x: skX(0) + 1.15, y: Y_SB },
  // Tone stage: R17 and C35 in, C32 from OUT back to their junction, R18 over the top, R21 and
  // C33 the +IN reference under the input
  U2: { x: U2X, y: Y_TOUT - 0.75 },
  R17: { x: U2X - 2.25, y: Y_TOUT + 0.5 },
  C35: { x: U2X - 2.25, y: Y_TOUT + 1.7 },
  C32: { x: U2X + 0.3, y: Y_TOUT + 1.7, r: 180 },
  R18: { x: U2X + 0.85, y: Y_TOUT + 3.1, r: 180 },
  FB1: { x: U2X - 4.2, y: Y_TOUT + 0.5 },
  R21: { x: U2X - 3.1, y: Y_TOUT - 0.5 },
  C33: { x: U2X - 2.0, y: Y_TOUT - 1.25, r: 270 },
  // Output: R4, C2, K51 along U1B's output row; R61 and D2 hang from it, R62 from K51's LED
  R4: { x: 2.45, y: Y_OUT },
  C2: { x: 3.8, y: Y_OUT },
  R61: { x: 5.0, y: Y_OUT - 0.75, r: 270 },
  K51: { x: 7.4, y: Y_OUT },
  R62: { x: 7.1, y: Y_OUT - 1.65, r: 270 },
  D2: { x: 9.9, y: Y_OUT - 1.6 },
  // Mute detector: the divider string west, U51 with its hold loop over the top, R56 / R55 / C53
  // and the LED driver east
  U51: { x: MX, y: MY },
  R51: { x: MX - 3.2, y: MY + 2.25, r: 90 },
  R52: { x: MX - 3.2, y: MY + 0.75, r: 270 },
  R53: { x: MX - 3.2, y: MY - 0.75, r: 270 },
  C51: { x: MX - 4.4, y: MY + 0.75, r: 270 },
  R54: { x: MX - 2.2, y: MY - 0.75, r: 270 },
  C52: { x: MX - 2.8, y: MY - 2.25, r: 270 },
  R60: { x: MX - 0.55, y: MY + 3.2, r: 180 },
  C55: { x: MX + 0.75, y: MY + 3.2, r: 180 },
  R56: { x: MX + 2.45, y: MY + 1.5 },
  C53: { x: MX + 3.1, y: MY + 0.35, r: 270 },
  R55: { x: MX + 4.15, y: MY + 1.8, r: 270 },
  // The LED driver: R58 on OUT1's row into Q51's base, R57 standing from the emitter's HT to
  // the base, R59 off the collector toward K51's LED
  R58: { x: MX + 3.85, y: MY - 1.5, r: 180 },
  Q51: { x: Q51X, y: Q51Y },
  R57: { x: Q51X + 1.4, y: Q51Y - 0.21, r: 270 },
  R59: { x: Q51X - 0.95, y: Q51Y + 0.29 },
}
/** One A4 sheet per functional block, in signal order. The ladder's buffer U1B and the output
 *  it drives share the filter's sheet, so U1 is drawn as two boxes, U1A and U1B. */
const SHEETS = {
  EDGE: { index: 0, title: "Card edge", parts: ["J1", "R20", "R19"] },
  INPUT: { index: 1, title: "Input and gain stage, U1A", parts: ["C1", "R5", "C7", "R9", "R10", "R11", "C8", "R16", "C31"] },
  TONE: { index: 2, title: "Tone stage, U2", parts: ["U2", "R17", "C35", "C32", "R18", "FB1", "R21", "C33"] },
  FILTER: {
    index: 3,
    title: "Subsonic filter, output follower U1B and mute relay",
    parts: [...Array.from({ length: 21 }, (_, k) => `C${9 + k}`), "R12", "R13", "R14", "C30", "R15", "R4", "C2", "R61", "K51", "R62", "D2"],
  },
  VGND: { index: 4, title: "VGND reference and decoupling", parts: ["R6", "R7", "D1", "C5", "C6", "C4", "C34", "C54"] },
  MUTE: {
    index: 5,
    title: "Mute detector and relay drive",
    parts: ["U51", "R51", "R52", "R53", "C51", "R54", "C52", "R60", "C55", "R56", "C53", "R55", "R58", "R57", "Q51", "R59"],
  },
} as const
type SheetName = keyof typeof SHEETS
const SHEET_OF = new Map<string, SheetName>(
  Object.entries(SHEETS).flatMap(([sheet, { parts }]) => parts.map((p) => [p, sheet as SheetName] as const)))
const sch = (name: string) => {
  const s = SCH[name]!
  return { schX: s.x, schY: s.y, schRotation: s.r ?? 0, schSheetName: SHEET_OF.get(name)! }
}
/** A block title on the sheet, in the section-caption style. */
const SchTitle = ({ text, x, y, anchor = "left" }: { text: string; x: number; y: number; anchor?: "left" | "center" }) => (
  <schematictext text={text} schX={x} schY={y} anchor={anchor} fontSize={0.18} color="#000000" />
)

export const AmplifierBoard = () => (
  <board
    title="Quad 33 M12017 amplifier v2-lite: gain buffer, tone stage, subsonic filter, solid-state mute"
    width={amplifierWidth}
    height={amplifierHeight}
    outline={amplifierOutline}
    layers={4}
    pcbStyle={{ viaPadDiameter: "0.55mm", viaHoleDiameter: "0.2mm", silkscreenFontSize: 1.4, silkscreenTextPosition: "outside" }}
    routingDisabled
    isViaInPadAllowed
    minTraceWidth={0.3}
  >
    {/* Board-level routingDisabled: every net is an explicit octilinear Run, drawn by hand. */}
    <net name="HT" isPowerNet />
    <net name="GND" isGroundNet />
    <net name="VGND" isPowerNet />

    {/* ── Schematic sheets ── Each sheet holds its block's flags and, where it carries two blocks,
        their titles. A net that leaves a sheet meets the next block as a flag. A <netlabel> only
        names a net that already exists; it never joins or splits one. Net-name tags the renderer
        would otherwise stand on end or drop on a part's name each sit on a pin of the wire the
        renderer chose for it, so they replace that tag, never double it. */}
    <schematicsheet name="EDGE" displayName={SHEETS.EDGE.title} sheetIndex={SHEETS.EDGE.index}>
      <netlabel net="AMP_IN" connection="J1.A1" schX={JX + 1.2} schY={JY + 3.0} anchorSide="left" />
      <netlabel net="AMP_OUT" connection="J1.A4" schX={JX + 1.2} schY={JY + 0.8} anchorSide="left" />
      <netlabel net="P5" connection="R20.pin1" schX={JX + 2.3} schY={JY} anchorSide="left" />
      <netlabel net="P6" connection="J1.A6" schX={JX + 2.3} schY={JY - 1.5} anchorSide="left" />
      <netlabel net="P7" connection="R19.pin2" schX={JX + 2.3} schY={JY - 3.0} anchorSide="left" />
    </schematicsheet>
    <schematicsheet name="INPUT" displayName={SHEETS.INPUT.title} sheetIndex={SHEETS.INPUT.index}>
      <netlabel net="AMP_IN" connection="C1.pin1" schX={-5.4} schY={Y_SP} anchorSide="right" />
      <netlabel net="P5" connection="C31.pin1" schX={4.6} schY={1.0} anchorSide="left" />
    </schematicsheet>
    <schematicsheet name="TONE" displayName={SHEETS.TONE.title} sheetIndex={SHEETS.TONE.index}>
      <netlabel net="P6" connection="FB1.pin1" schX={U2X - 5.4} schY={Y_TOUT + 0.5} anchorSide="right" />
      <netlabel net="P7" connection="R18.pin2" schX={U2X - 0.1} schY={Y_TOUT + 3.1} anchorSide="right" />
      <netlabel net="VGND" connection="R21.pin1" schX={U2X - 3.8} schY={Y_TOUT - 0.5} anchorSide="right" />
      <netlabel net="TOUT" connection="U2.OUT" schX={U2X + 2.2} schY={Y_TOUT} anchorSide="left" />
    </schematicsheet>
    <schematicsheet name="FILTER" displayName={SHEETS.FILTER.title} sheetIndex={SHEETS.FILTER.index}>
      <netlabel net="TOUT" connection="C9.pin1" schX={U2X + 1.7} schY={Y_TOUT + 0.17} anchorSide="right" />
      <netlabel net="AOUT" connection="R13.pin2" schX={skX(0) + 2.0} schY={Y_SB} anchorSide="left" />
      <netlabel net="AMP_OUT" connection="K51.LOAD_B" schX={10.0} schY={Y_OUT} anchorSide="left" />
      <netlabel net="M_LED" connection="K51.LED_A" schX={7.9} schY={Y_OUT - 1.1} anchorSide="left" />
      {([
        ["SUBSONIC FILTER, THIRD-ORDER SALLEN-KEY HIGH-PASS", skX(6.3) - 0.5, -1.9],
        ["OUTPUT FOLLOWER U1B AND MUTE RELAY", 1.6, -1.9],
      ] as const).map(([text, x, y]) => <SchTitle key={text} text={text} x={x} y={y} />)}
      <SchTitle text="C_S1 = C9 TO C20, C_S2 = C21 TO C23, C_S3 = C24 TO C29: EACH BANK IS 100 nF C0G CAPACITORS IN PARALLEL"
        x={(skX(0) + skX(11)) / 2} y={Y_TOUT - 0.6} anchor="center" />
    </schematicsheet>
    <schematicsheet name="VGND" displayName={SHEETS.VGND.title} sheetIndex={SHEETS.VGND.index}>
      <netlabel net="VGND" connection="C5.pin1" schX={VX + 1.75} schY={1.5} anchorSide="left" />
    </schematicsheet>
    <schematicsheet name="MUTE" displayName={SHEETS.MUTE.title} sheetIndex={SHEETS.MUTE.index}>
      <netlabel net="M_LED" connection="R59.pin1" schX={Q51X - 1.55} schY={Q51Y + 0.29} anchorSide="right" />
      <netlabel net="HT" connection="R57.pin1" schX={Q51X + 1.4} schY={Q51Y + 0.29} anchorSide="bottom" />
      <netlabel net="HT" connection="R55.pin1" schX={MX + 4.15} schY={MY + 2.2} anchorSide="bottom" />
    </schematicsheet>

    {/* ── Edge connector ── fixed by the chassis socket (mirrored: pin 1 west). */}
    <Quad33EdgeConnector
      name="J1"
      slots={AMP_SLOTS}
      mirrored
      fingerWidth={3.0}
      slitNarrow={0.1}
      fingerLength={10}
      edgeGap={0.78}
      orientation="horizontal"
      pcbX={AMP_CONNECTOR_X}
      pcbBottomEdgeY={-amplifierHeight / 2}
      /* Schematic: the sheet's west edge, fingers in socket order down its east face; the
         A5..A7 pitch fits R20 and R19 standing between their fingers. */
      {...sch("J1")}
      schWidth={1.0}
      schHeight={6.4}
      schPinArrangement={{ rightSide: { pins: ["A1", "A2", "A3", "A4", "A5", "A6", "A7"], direction: "top-to-bottom" } }}
      schPinStyle={{
        A2: { marginTop: 0.4 }, A3: { marginTop: 0.6 }, A4: { marginTop: 0.6 },
        A5: { marginTop: 0.6 }, A6: { marginTop: 1.3 }, A7: { marginTop: 1.3 },
      }}
      powerPins={[2]}
      groundPins={[3]}
      connections={{
        A1: N.AMP_IN,
        A2: N.HT,
        A3: N.GND,
        A4: N.AMP_OUT,
        A5: N.P5,
        A6: N.P6,
        A7: N.P7,
      }}
    />

    {/* ════════ 1 Loom end ════════ */}

    {/* C8 (C_GG), U1A's gain-leg reference, its 0 V return in the solid plane under the
        gain-leg run; C6, the 1000 µF HT bulk (an SMD V-chip), centred on C8's column. */}
    <EEUFR1C471B name="C8" {...place(PL.C8)} {...sch("C8")} connections={{ pin1: N.FBC, pin2: N.GND }} />
    <PlusMark of={PL.C8} dx={-4.3} dy={2.15} />
    <EEEFT1E102UP name="C6" {...place(PL.C6)} {...sch("C6")} pcbStyle={NO_REFDES} connections={{ pin1: N.HT, pin2: N.GND }} />
    {/* Outside the base plate, so it stays visible once the part is fitted. */}
    <PlusMark of={PL.C6} dx={-5.9} dy={1.675} />

    {/* ════════ 2 Input ════════ */}

    {/* C1, the 470 nF PP coupler, on A1's column; pin 2 (SP) rises straight to U1.IN1_POS. */}
    <B32672P4474J000 name="C1" {...place(PL.C1)} {...sch("C1")}
      connections={{ pin1: N.AMP_IN, pin2: N.SP }} />

    <OPA2210IDRGR name="U1" {...place(PL.U1)}
      connections={{
        V_POS: N.HT,
        V_NEG: N.GND,
        EP: N.GND,
        IN1_POS: N.SP,
        IN1_NEG: N.FBN,
        OUT1: N.A1O,
        IN2_POS: N.SQI,
        IN2_NEG: N.AOUT,
        OUT2: N.AOUT,
      }} />
    {/* sch: U1A on the input sheet, V+ under its output; U1B on the filter's sheet, IN2_NEG under
        OUT2 for the follower's one short link and V- and EP under IN2_POS, where C30 returns. */}
    <schematicbox name="U1A" chipRef=".U1" schSheetName="INPUT" schX={U1A_BOX.x} schY={U1A_BOX.y}
      width={U1A_BOX.w} height={U1A_BOX.h}
      pinLabels={{ pin1: "OUTA", pin2: "IN1_NEG", pin3: "IN1_POS", pin8: "V_POS" }}
      schPinArrangement={{ leftSide: ["pin2", "pin3"], rightSide: ["pin1", "pin8"] }}
      schPinStyle={{ pin3: { marginTop: 0.2, marginBottom: 1.0 }, pin8: { marginTop: 1.2 } }} />
    <schematicbox name="U1B" chipRef=".U1" schSheetName="FILTER" schX={U1B_BOX.x} schY={U1B_BOX.y}
      width={U1B_BOX.w} height={U1B_BOX.h}
      pinLabels={{ pin4: "V_NEG", pin5: "IN2_POS", pin6: "IN2_NEG", pin7: "OUTB", pin9: "EP" }}
      schPinArrangement={{ leftSide: ["pin5", "pin4", "pin9"], rightSide: ["pin7", "pin6"] }}
      schPinStyle={{ pin5: { marginTop: 0.4 }, pin4: { marginTop: 1.3 }, pin6: { marginTop: 0.2, marginBottom: 1.7 } }} />
    {/* OUT1 leaves pin 1 west along its row, so the dot sits at the body's south-west corner. */}
    <Pin1Dot of={PL.U1} dx={-2.05} dy={1.35} />
    {/* C4, V+'s decoupler, on V+'s row west of the pin; it mirrors C30 across U1. */}
    <capacitor name="C4" capacitance="100nF" footprint="0603_nosilkscreen" {...place(PL.C4)} {...sch("C4")} pcbStyle={NO_REFDES}
      connections={{ pin1: N.HT, pin2: N.GND }} supplierPartNumbers={{ jlcpcb: [JLC.c100n] }} />

    {/* U1A's teeth, W→E R10 R9 R11 | R5 C7. R11 (R_GG) under IN1−, so −IN is one drop into
        the FBN bus along the top pads of R11, R9 and R10; R9 ∥ R10 (R_GF2 ∥ R_GF3) take A1O
        on their bottom pads. R10, the gain trim, is the west tooth, open for an iron. East of
        the SP riser, R5 1 M and C7 22 pF hang SP on the VGND bus. */}
    <resistor name="R5" resistance="1M" footprint="0603" {...place(PL.R5)} {...sch("R5")}
      connections={{ pin1: N.SP, pin2: N.VGND }} supplierPartNumbers={{ jlcpcb: [JLC.r1m_01] }} />
    <capacitor name="C7" capacitance="22pF" footprint="0603" {...place(PL.C7)} {...sch("C7")} pcbStyle={NO_REFDES}
      connections={{ pin1: N.SP, pin2: N.VGND }} supplierPartNumbers={{ jlcpcb: [JLC.c22p] }} />
    <resistor name="R11" resistance="1k" footprint="0603" {...place(PL.R11)} {...sch("R11")}
      connections={{ pin1: N.FBC, pin2: N.FBN }} supplierPartNumbers={{ jlcpcb: [JLC.r1k_01] }} />
    <resistor name="R9" resistance="1k" footprint="0603" {...place(PL.R9)} {...sch("R9")}
      connections={{ pin1: N.FBN, pin2: N.A1O }} supplierPartNumbers={{ jlcpcb: [JLC.r1k_01] }} />
    <resistor name="R10" resistance="3.65k" footprint="0603" {...place(PL.R10)} {...sch("R10")} pcbStyle={NO_REFDES}
      connections={{ pin1: N.FBN, pin2: N.A1O }} supplierPartNumbers={{ jlcpcb: [JLC.r3k65_01] }} />
    {/* R16, the sixth tooth: A1O on its bottom pad, P5X on its top pad (via in pad, then under
        the board to C31); its courtyard 0.51 mm clear of R10's, keeping R10's iron room. */}
    <resistor name="R16" resistance="200" footprint="0603" {...place(PL.R16)} {...sch("R16")}
      connections={{ pin1: N.A1O, pin2: N.P5X }} supplierPartNumbers={{ jlcpcb: [JLC.r200] }} />

    {/* U1B's +IN: the pin node carries only the pin, C30 (C_BIN, 1.85 mm from the pin, its
        own plane via) and R15 (R_BIN); R15 rises into the filter on COL_R. */}
    <capacitor name="C30" capacitance="47pF" footprint="0603_nosilkscreen" {...place(PL.C30)} {...sch("C30")} pcbStyle={NO_REFDES}
      connections={{ pin1: N.GND, pin2: N.SQI }} supplierPartNumbers={{ jlcpcb: [JLC.c47p] }} />
    <resistor name="R15" resistance="1k" footprint="0603" {...place(PL.R15)} {...sch("R15")}
      connections={{ pin1: N.SQI, pin2: N.SQ }} supplierPartNumbers={{ jlcpcb: [JLC.r1k_01] }} />

    {/* Input runs. A1 straight up C1's column; C1's SP lead straight up into +IN, with R5 and C7
        hung off it on the teeth's top row. −IN drops into the FBN bus on R11's pad; C8's + lead
        is one exact 45° from R11. A1O leaves pin 1 west and wraps round R16 as a chamfered U
        onto the bottom row, taking R16, R10 and R9. */}
    <Run from="C1.pin1" to="J1.A1" />
    <Run from="C1.pin2" to="U1.IN1_POS" />
    <Run from="C7.pin1" to="net.SP" via={[[A(1), 10.65]]} />
    <Run from="U1.IN1_NEG" to="R11.pin2" via={[[-20.1499, 10.65]]} />
    <Run from="R11.pin2" to="R10.pin1" />
    <Run from="R11.pin1" to="C8.pin1" />
    <Run from="U1.OUTA" to="R9.pin2"
      via={[[A1O_W + 0.45, U1_BOT], [A1O_W, U1_BOT - 0.45], [A1O_W, 9.45], [A1O_W + 0.45, 9.0]]} />
    {/* V−, U1's only ground pin, bonds into the EP by a spoke (the fleet's EPG pattern, TI's land
        pattern: vias in the EP only). */}
    <Run name="EPG_V_NEG" from="U1.V_NEG" to="U1.EP" via={[[-19.1499, 12.95]]} w={0.28} />
    {/* U1B: the pin node is the pin, C30's pad and R15's, nothing else; SQ rises into R14 and
        the SQ band takes the lower row's bottom pads. Pin 7 meets pin 6 along the row and leaves
        north, both necked to 0.2 between the 0.5 mm pads. */}
    <Run from="U1.IN2_POS" to="R15.pin1" via={["C30.pin2"]} />
    <Run from="R15.pin2" to="R14.pin1" />
    <Run from="C29.pin1" to="net.SQ" via={[[COL_R, L_BOT]]} />
    <Run from="U1.OUTB" to="U1.IN2_NEG" w={0.2} />
    <Run from="U1.OUTB" to="net.AOUT" via={[[-20.1499, 15.707]]} w={0.2} />
    {/* U1B's output, with no guard ring: scored against this route, a ring buys no hum
        (dist/v2-study/solutions/ring-2026-10-07). Up pin 7's column, one 45° onto R14's centre
        line between its pads, into R13's pad; R4's run tees on between R15's pads and steps up
        one 45° onto R4.pin1's row. */}
    <Run from="R13.pin2" to="net.AOUT" via={[[-15.83, ROW_L], [-17.9599, ROW_L], [-20.1499, 18.6], [-20.1499, 15.707]]} />
    <Run from="R4.pin1" to="net.AOUT" via={[[-15.935, 17.825], [-16.49, 17.27], [-20.1499, 17.27]]} />

    {/* ════════ 3 Filter ════════ */}

    {/* The ladder, bank by bank: C_S3 (SQ to SB), C_S1 lower (TOUT to SA), C_S1 upper (SA to TOUT),
        C_S2 (SB to SA). */}
    {BANKS.flatMap(([first, , count], b) =>
      Array.from({ length: count }, (_, k) => {
        const [p1, p2] = ([[N.SQ, N.SB], [N.TOUT, N.SA], [N.SA, N.TOUT], [N.SB, N.SA]] as const)[b]!
        return (
          <capacitor key={`C${first + k}`} name={`C${first + k}`} capacitance="100nF" footprint="1206"
            {...place(PL[`C${first + k}`]!)} {...sch(`C${first + k}`)} pcbStyle={NO_REFDES}
            connections={{ pin1: p1, pin2: p2 }} supplierPartNumbers={{ jlcpcb: [JLC.c100n_c0g_1206] }} />
        )
      }))}
    <resistor name="R14" resistance="140k" footprint="0603" {...place(PL.R14)} {...sch("R14")}
      connections={{ pin1: N.SQ, pin2: N.VGND }} supplierPartNumbers={{ jlcpcb: [JLC.r140k_01] }} />
    <resistor name="R12" resistance="4.64k" footprint="0603" {...place(PL.R12)} {...sch("R12")} pcbStyle={NO_REFDES}
      connections={{ pin1: N.VGND, pin2: N.SA }} supplierPartNumbers={{ jlcpcb: [JLC.r4k64_01] }} />
    {/* R13: its AOUT pad on U1B's output run, its SB pad on the SB strip. */}
    <resistor name="R13" resistance="3.01k" footprint="0603" {...place(PL.R13)} {...sch("R13")} pcbStyle={NO_REFDES}
      connections={{ pin1: N.SB, pin2: N.AOUT }} supplierPartNumbers={{ jlcpcb: [JLC.r3k01_01] }} />

    {/* Ladder runs: each bank sits across two top-layer strips on its pad rows (no vias), and
        each strip ends on a pad. TOUT: the lower band, then the chamfered end link up the east
        end into the upper band. SB: R13 along the lower row's top pads, three links up to C_S2.
        SA: the lower and upper strips with four links, and R12's top strip, one exact 45° down
        onto C14. VGND joins R14 to R12 up the resistor column. */}
    <Run from="C9.pin1" to="C13.pin1" />
    <Run from="C13.pin1" to="C14.pin2"
      via={[[SLOT[10]! + 1.1, L_BOT], [SLOT[10]! + 1.55, L_BOT + 0.45], [SLOT[10]! + 1.55, U_TOP - 0.45], [SLOT[10]! + 1.1, U_TOP]]} />
    <Run from="R13.pin1" to="C29.pin2" />
    <Run from="C21.pin1" to="C23.pin1" />
    <Run from="C24.pin2" to="C21.pin1" />
    <Run from="C25.pin2" to="C22.pin1" />
    <Run from="C26.pin2" to="C23.pin1" />
    <Run from="C9.pin2" to="C13.pin2" />
    <Run from="C14.pin1" to="C20.pin1" />
    <Run from="C9.pin2" to="C17.pin1" />
    <Run from="C10.pin2" to="C18.pin1" />
    <Run from="C11.pin2" to="C19.pin1" />
    <Run from="C12.pin2" to="C20.pin1" />
    <Run from="R12.pin2" to="C14.pin1" via={[[-16.6625, U_TOP], [SLOT[3]! - (U_TOP - U_BOT), U_TOP]]} />
    <Run from="R14.pin2" to="R12.pin1" />

    {/* ════════ 4 Tone stage ════════ */}

    <OPA210IDR name="U2" {...place(PL.U2)} {...sch("U2")}
      /* sch: V+ over OUT, V- under IN_POS where C33 returns, the three NC pins under OUT; the box
         stops just over V+, clear of C32's row. */
      schWidth={1.6} schHeight={2.9}
      schPinArrangement={{
        leftSide: { pins: ["IN_NEG", "IN_POS", "V_NEG"], direction: "top-to-bottom" },
        rightSide: { pins: ["V_POS", "OUT", "NC1", "NC2", "NC3"], direction: "top-to-bottom" },
      }}
      schPinStyle={{ IN_POS: { marginTop: 0.8 }, V_NEG: { marginTop: 1.3 }, OUT: { marginTop: 0.4 }, NC1: { marginTop: 0.4 }, NC3: { marginBottom: 1.1 } }}
      connections={{
        IN_NEG: N.TINV,
        IN_POS: N.TP,
        V_NEG: N.GND,
        V_POS: N.HT,
        OUT: N.TOUT,
      }} />
    {/* The dot sits west of pin 1's toe. */}
    <Pin1Dot of={PL.U2} dx={-2.7} dy={-3.45} />
    {/* −IN (a hum-sensitive node): R17 under the pin with C35 tight across it, C32 from OUT
        fed under the body beside NC1. +IN's reference: R21 from VGND, C33 (1206) to 0 V on
        its own via. C34, V+'s decoupler, on V+'s column, vias in both pads. C32, C33 and C34 drop
        their footprint outline: what the export's clip leaves of it crossed U2's dot and their labels. */}
    <resistor name="R17" resistance="330" footprint="0603" {...place(PL.R17)} {...sch("R17")} pcbStyle={NO_REFDES}
      connections={{ pin1: N.P6C, pin2: N.TINV }} supplierPartNumbers={{ jlcpcb: [JLC.r330] }} />
    <capacitor name="C35" capacitance="1nF" footprint="0603" {...place(PL.C35)} {...sch("C35")} pcbStyle={NO_REFDES}
      connections={{ pin1: N.P6C, pin2: N.TINV }} supplierPartNumbers={{ jlcpcb: [JLC.c1n_c0g] }} />
    <resistor name="R21" resistance="100k" footprint="0603" {...place(PL.R21)} {...sch("R21")} pcbStyle={NO_REFDES}
      connections={{ pin1: N.VGND, pin2: N.TP }} supplierPartNumbers={{ jlcpcb: [JLC.r100k] }} />
    <capacitor name="C33" capacitance="1uF" footprint="1206_nosilkscreen" {...place(PL.C33)} {...sch("C33")} pcbStyle={NO_REFDES}
      connections={{ pin1: N.TP, pin2: N.GND }} supplierPartNumbers={{ jlcpcb: [JLC.c1u_x7r_1206] }} />
    <capacitor name="C32" capacitance="100pF" footprint="0603_nosilkscreen" {...place(PL.C32)} {...sch("C32")} pcbStyle={NO_REFDES}
      connections={{ pin1: N.TOUT, pin2: N.TINV }} supplierPartNumbers={{ jlcpcb: [JLC.c100p] }} />
    <capacitor name="C34" capacitance="100nF" footprint="0603_nosilkscreen" {...place(PL.C34)} {...sch("C34")} pcbStyle={NO_REFDES}
      connections={{ pin1: N.HT, pin2: N.GND }} supplierPartNumbers={{ jlcpcb: [JLC.c100n] }} />
    {/* R18 from OUT to A7 (the mesh feedback). */}
    <resistor name="R18" resistance="330" footprint="0603" {...place(PL.R18)} {...sch("R18")} pcbStyle={NO_REFDES}
      connections={{ pin1: N.TOUT, pin2: N.P7 }} supplierPartNumbers={{ jlcpcb: [JLC.r330] }} />
    {/* C31 (C_A31, 47 µF) carries U1A's output from R16 (P5X, under the board) to A5; + toward A5. */}
    <EEUFR1E470B name="C31" {...place(PL.C31)} {...sch("C31")} connections={{ pin1: N.P5, pin2: N.P5X }} />
    <PlusMark of={PL.C31} dx={-3.5} dy={1.9} />
    {/* The R20 / R19 bar across the finger drops: A5 to A6, A6 to A7. */}
    <resistor name="R20" resistance="470k" footprint="0603" {...place(PL.R20)} {...sch("R20")} pcbStyle={NO_REFDES}
      connections={{ pin1: N.P5, pin2: N.P6 }} supplierPartNumbers={{ jlcpcb: [JLC.r470k] }} />
    <resistor name="R19" resistance="470k" footprint="0603" {...place(PL.R19)} {...sch("R19")} pcbStyle={NO_REFDES}
      connections={{ pin1: N.P6, pin2: N.P7 }} supplierPartNumbers={{ jlcpcb: [JLC.r470k] }} />
    {/* FB1 (final-v15): the GHz bead on A6's run, pin 1 on the finger side with the bar,
        pin 2 to R17 and C35. A swap part, so it keeps iron room. */}
    <BLM18GG471SN1D name="FB1" {...place(PL.FB1)} {...sch("FB1")} pcbStyle={NO_REFDES}
      connections={{ pin1: N.P6, pin2: N.P6C }} />

    {/* Tone-stage runs. OUT climbs one spine on its own column to the ladder's lower band,
        R18 stepping off it, and reaches C32 under the body by one 45°. −IN and +IN drop onto the
        teeth's top row; C35 lies across R17. The finger drops each jog once onto their finger's
        centre on JOG_Y; FB1 sits in A6's. U1A's output reaches C31 under the board from R16. */}
    <Run from="U2.OUT" to="net.TOUT" via={[[8.335, L_BOT]]} />
    <Run from="R18.pin1" to="net.TOUT" via={[[8.335, R18_Y]]} />
    <Run from="U2.OUT" to="C32.pin1" via={[[8.335, 1.145]]} />
    <Run from="U2.IN_NEG" to="C32.pin2" via={["R17.pin2"]} />
    <Run from="U2.IN_POS" to="C33.pin1" via={[[8.335, U2_TOP_T], [10.41, U2_TOP_T]]} />
    <Run from="C35.pin1" to="R17.pin1" />
    <Run from="R17.pin1" to="FB1.pin2" via={[[7.065, JOG_Y], [A(6), JOG_Y - (7.065 - A(6))]]} />
    <Run from="FB1.pin1" to="J1.A6" />
    <Run from="R18.pin2" to="J1.A7" via={[[11.6, JOG_Y], [A(7), JOG_Y - (11.6 - A(7))]]} />
    <Run from="C31.pin1" to="J1.A5" via={[[-0.6, JOG_Y], [A(5), JOG_Y - (A(5) + 0.6)]]} />
    <Run from="R20.pin1" to="net.P5" via={[[A(5), BAR_Y]]} />
    <Run from="R20.pin2" to="R19.pin1" />
    <Run from="R19.pin2" to="net.P7" via={[[A(7), BAR_Y]]} />
    <Run from="R16.pin2" to="C31.pin2" via={[[-25.385, 10.65, "bottom"], [-11.1, 10.65]]} />

    {/* ════════ 5 Output ════════ */}

    {/* R4 1.2 k stands on A4's column, AOUT (pin1) up to U1B's output run, APOST (pin2) down; its
        courtyard sits between C2's and the ladder's. C2 (47 µF, Vishay 013 RLC, about +7.5 V,
        U1B's side positive) stands under it, and XR, K51 and the finger follow straight down.
        R61 2.2 k holds C2's socket-side plate to 0 V; R62 220 ohm ends K51's LED string. */}
    <resistor name="R4" resistance="1.2k" footprint="0603" {...place(PL.R4)} {...sch("R4")} pcbStyle={NO_REFDES}
      connections={{ pin1: N.AOUT, pin2: N.APOST }} supplierPartNumbers={{ jlcpcb: [JLC.r1k2_01] }} />
    <MAL201336479E3 name="C2" {...place(PL.C2)} {...sch("C2")} pcbStyle={NO_REFDES} connections={{ pin1: N.APOST, pin2: N.XR }} />
    <PlusMark of={PL.C2} dx={-4.55} dy={2.75} />
    <AQY221N2S name="K51" {...place(PL.K51)} {...sch("K51")} pcbStyle={NO_REFDES}
      schWidth={2.34} schHeight={1.0}
      schPinArrangement={{
        leftSide: { pins: ["LOAD_A"], direction: "top-to-bottom" },
        rightSide: { pins: ["LOAD_B"], direction: "top-to-bottom" },
        bottomSide: { pins: ["LED_K", "LED_A"], direction: "left-to-right" },
      }}
      schPinStyle={{ LED_A: { marginLeft: 0.4 } }}
      connections={{ LED_A: N.M_LED, LED_K: N.M_LM, LOAD_A: N.XR, LOAD_B: N.AMP_OUT }} />
    <Pin1Dot of={PL.K51} dx={-2.18} dy={-3.4} />
    <resistor name="R61" resistance="2.2k" footprint="1206" {...place(PL.R61)} {...sch("R61")} pcbStyle={NO_REFDES}
      manufacturerPartNumber="RT1206BRD072K2L" connections={{ pin1: N.XR, pin2: N.GND }}
      supplierPartNumbers={{ jlcpcb: [JLC.r2k2_1206_01] }} />
    <resistor name="R62" resistance="220" footprint="1206" {...place(PL.R62)} {...sch("R62")} pcbStyle={NO_REFDES}
      manufacturerPartNumber="RC1206FR-07220RL" connections={{ pin1: N.M_LM, pin2: N.GND }}
      supplierPartNumbers={{ jlcpcb: [JLC.r220_1206] }} />
    {/* ESD at the output pin: do not fit. */}
    <PESD12VL1BA name="D2" doNotPlace {...place(PL.D2)} {...sch("D2")}
      schWidth={0.6} schHeight={0.8}
      schPinArrangement={{
        topSide: { pins: ["pin2"], direction: "left-to-right" },
        bottomSide: { pins: ["pin1"], direction: "left-to-right" },
      }}
      connections={{ pin1: N.GND, pin2: N.AMP_OUT }} />

    {/* Output runs, all on A4's column: R4 down into C2's +, C2's − down to K51, K51 out straight
        to finger A4, with D2's pad stepping off it; R59 feeds K51's LED under the board. R61's
        XR pad faces K51's LOAD_A on its row, and R62's M_LM pad sits on LED_K's column. */}
    <Run from="R4.pin2" to="C2.pin1" />
    <Run from="C2.pin2" to="K51.LOAD_A" />
    <Run from="R61.pin1" to="K51.LOAD_A" />
    <Run from="K51.LED_K" to="R62.pin1" />
    <Run from="K51.LOAD_B" to="J1.A4" />
    <Run from="D2.pin2" to="net.AMP_OUT" via={[[A(4), -10.2]]} />
    <Run from="R59.pin1" to="K51.LED_A" via={[[2.39, 12.0375, "bottom"], [2.39, 2.51, "top"]]} />

    {/* ════════ 6 VGND source ════════ */}

    {/* C5 100 µF (+ up), R7 22 k to 0 V, R6 22 k from HT, D1 clamp to HT (one diode, A2 open). */}
    <EEUFC1E101S name="C5" {...place(PL.C5)} {...sch("C5")} connections={{ pin1: N.VGND, pin2: N.GND }} />
    <PlusMark of={PL.C5} dx={-3.5} dy={2.15} />
    {/* R7 and R6 in 0603 like the teeth, their VGND pads on D1's anode row, y 3.0. */}
    <resistor name="R7" resistance="22k" footprint="0603" {...place(PL.R7)} {...sch("R7")} pcbStyle={NO_REFDES}
      connections={{ pin1: N.GND, pin2: N.VGND }} supplierPartNumbers={{ jlcpcb: [JLC.r22k] }} />
    <resistor name="R6" resistance="22k" footprint="0603" {...place(PL.R6)} {...sch("R6")} pcbStyle={NO_REFDES}
      connections={{ pin1: N.HT, pin2: N.VGND }} supplierPartNumbers={{ jlcpcb: [JLC.r22k] }} />
    <BAT54C name="D1" {...place(PL.D1)} {...sch("D1")}
      schWidth={0.6} schHeight={1.0}
      schPinArrangement={{
        topSide: { pins: ["K"], direction: "left-to-right" },
        bottomSide: { pins: ["A1"], direction: "left-to-right" },
        rightSide: { pins: ["A2"], direction: "top-to-bottom" },
      }} connections={{ A1: N.VGND, K: N.HT }} />
    <Pin1Dot of={PL.D1} dx={1.2} dy={-1.75} />

    {/* VGND, a routed star from R7's pad (never a pour). The bus along the teeth's bottom row
        to C5; the trunk up x −16; R14's drop under the board, down to the trunk; and
        the spoke east along R6 and D1, then under the board to U2's +IN reference. */}
    <Run from="R5.pin2" to="C5.pin1" />
    <Run name="VGND_TRUNK" from="R7.pin2" to="net.VGND" via={[[-16, 4], [-16, 11.47]]} />
    <Run from="R14.pin2" to="net.VGND" via={[[COL_R, 21.615, "bottom"], [-16, 20.315], [-16, 13.3, "top"], [-16, 11.47]]} />
    <Run from="R7.pin2" to="R21.pin1"
      via={[[-9.35, 3, "bottom"], [-9.35, -0.4], [-3.16, -6.59], [8.535, -6.59, "top"]]} />

    {/* ════════ 7 Mute ════════ */}

    {/* LED driver beside K51: R59 (R_LED), Q51's collector above it, R58 on the base
        row, R57 from HT. */}
    <resistor name="R59" resistance="2.2k" footprint="0805" {...place(PL.R59)} {...sch("R59")}
      connections={{ pin1: N.M_LED, pin2: N.M_LC }} supplierPartNumbers={{ jlcpcb: [JLC.r2k2_0805] }} />
    <SS8550 name="Q51" {...place(PL.Q51)} {...sch("Q51")} pcbStyle={NO_REFDES}
      connections={{ collector: N.M_LC, emitter: N.HT, base: N.M_LB }} />
    {/* The ladder's pads sit 0.56 mm above pin 1, so the dot sits east of pin 1 on its row, above
        the body's corner. */}
    <Pin1Dot of={PL.Q51} dx={1.0} dy={-1.75} />
    <resistor name="R58" resistance="100k" footprint="0603" {...place(PL.R58)} {...sch("R58")} pcbStyle={NO_REFDES}
      connections={{ pin1: N.M_LB, pin2: N.M_BO }} supplierPartNumbers={{ jlcpcb: [JLC.r100k] }} />
    <resistor name="R57" resistance="47k" footprint="0603" {...place(PL.R57)} {...sch("R57")}
      connections={{ pin1: N.HT, pin2: N.M_LB }} supplierPartNumbers={{ jlcpcb: [JLC.r47k] }} />

    {/* Detector. Channel 2 is the droop comparator (A), channel 1 the hold (B): the trip
        node M_P runs from OUT2 to IN1− under the package. */}
    <TLV1822DGKR name="U51" {...place(PL.U51)} {...sch("U51")} pcbStyle={NO_REFDES}
      /* sch: comparator A (pins 5..7) up top, B (1..3) below; B's -IN under A's OUT, the supply
         pins between it and B's OUT. */
      schWidth={1.8} schHeight={3.4}
      schPinArrangement={{
        leftSide: { pins: ["IN2_POS", "IN1_POS", "IN2_NEG"], direction: "top-to-bottom" },
        rightSide: { pins: ["OUT2", "IN1_NEG", "V_POS", "V_NEG", "OUT1"], direction: "top-to-bottom" },
      }}
      schPinStyle={{
        IN1_POS: { marginTop: 1.3 }, IN2_NEG: { marginTop: 1.3 },
        IN1_NEG: { marginTop: 0.2 }, V_POS: { marginTop: 0.6 }, V_NEG: { marginTop: 0.6 }, OUT1: { marginTop: 0.8 },
      }}
      connections={{
        IN2_POS: N.M_TA,
        IN2_NEG: N.M_SL,
        OUT2: N.M_P,
        IN1_POS: N.M_TB,
        IN1_NEG: N.M_P,
        OUT1: N.M_BO,
        V_POS: N.HT,
        V_NEG: N.GND,
      }} />
    {/* OUT1's via sits on pin 1's row just past the pad, so the dot sits past the pad's toe. */}
    <Pin1Dot of={PL.U51} dx={-1.575} dy={-3.2} />
    {/* C54 stands end-on below V+ (the M_P run to C55 takes the house tooth's place on pin 8's row). */}
    <capacitor name="C54" capacitance="100nF" footprint="0603" {...place(PL.C54)} {...sch("C54")}
      connections={{ pin1: N.HT, pin2: N.GND }} supplierPartNumbers={{ jlcpcb: [JLC.c100n] }} />
    {/* The fast tap M_TA (keep-out 10 × 5 mm, top only, guarded): R51 the tooth on IN2+'s row,
        C51 straight above IN2+, R60 and R52 on the divider string's row. The hold on
        comparator A: C55 west, its M_P pad on OUT2's row, m_hf kept small to R60. */}
    <resistor name="R60" resistance="1M" footprint="0603" {...place(PL.R60)} {...sch("R60")}
      connections={{ pin1: N.M_HF, pin2: N.M_TA }} supplierPartNumbers={{ jlcpcb: [JLC.r1m_01] }} />
    <capacitor name="C55" capacitance="100nF" footprint="1206" {...place(PL.C55)} {...sch("C55")}
      connections={{ pin1: N.M_P, pin2: N.M_HF }} supplierPartNumbers={{ jlcpcb: [JLC.c100n_c0g_1206] }} />
    <resistor name="R52" resistance="33" footprint="0603" {...place(PL.R52)} {...sch("R52")} pcbStyle={NO_REFDES}
      connections={{ pin1: N.M_TA, pin2: N.M_TB }} supplierPartNumbers={{ jlcpcb: [JLC.r33] }} />
    <capacitor name="C51" capacitance="47nF" footprint="0603" {...place(PL.C51)} {...sch("C51")}
      connections={{ pin1: N.M_TA, pin2: N.GND }} supplierPartNumbers={{ jlcpcb: [JLC.c47n] }} />
    <resistor name="R51" resistance="10k" footprint="0603" {...place(PL.R51)} {...sch("R51")} pcbStyle={NO_REFDES}
      connections={{ pin1: N.M_TA, pin2: N.HT }} supplierPartNumbers={{ jlcpcb: [JLC.r10k] }} />
    {/* The string on: R54 to the slow tap, square over R56; R53 to 0 V under its M_TB pad; C52 the slow film at the row's end. */}
    <resistor name="R54" resistance="47k" footprint="0603" {...place(PL.R54)} {...sch("R54")} pcbStyle={NO_REFDES}
      connections={{ pin1: N.M_TB, pin2: N.M_SL }} supplierPartNumbers={{ jlcpcb: [JLC.r47k] }} />
    <resistor name="R53" resistance="10k" footprint="0603" {...place(PL.R53)} {...sch("R53")}
      connections={{ pin1: N.M_TB, pin2: N.GND }} supplierPartNumbers={{ jlcpcb: [JLC.r10k] }} />
    <R82DC4150Z360J name="C52" {...place(PL.C52)} {...sch("C52")} pcbStyle={NO_REFDES}
      connections={{ pin1: N.M_SL, pin2: N.GND }} />
    {/* The hold: R56 from M_P, R55 (R_MT) from HT, one exact 45° into C53. */}
    <resistor name="R56" resistance="3.3k" footprint="0603" {...place(PL.R56)} {...sch("R56")} pcbStyle={NO_REFDES}
      connections={{ pin1: N.M_P, pin2: N.M_CT }} supplierPartNumbers={{ jlcpcb: [JLC.r3k3] }} />
    <resistor name="R55" resistance="5.1M" footprint="0603" {...place(PL.R55)} {...sch("R55")}
      connections={{ pin1: N.HT, pin2: N.M_CT }} supplierPartNumbers={{ jlcpcb: [JLC.r5m1] }} />
    <R82DC4150Z360J name="C53" {...place(PL.C53)} {...sch("C53")}
      connections={{ pin1: N.M_CT, pin2: N.GND }} />

    {/* Mute runs. The LED driver: collector straight down to R59, base along its row to R58,
        R57 down onto it. The detector: M_P from A's output under the package through B's −IN
        to R56, and west to C55; the tap from R51 along IN2+'s row and straight up to C51, then
        along the string row; B's +IN under the body onto the row; A's −IN dives under U51 to
        C52's lead; the hold through R55 by one 45° into C53; B's output steps off its pad and
        runs under the board to R58. */}
    <Run from="Q51.C" to="R59.pin2" />
    <Run from="Q51.B" to="R58.pin1" />
    <Run from="R57.pin2" to="R58.pin1" />
    <Run from="U51.OUT2" to="R56.pin1" />
    <Run from="U51.OUT2" to="C55.pin1" via={[[12.54, 20.675]]} />
    <Run from="R60.pin1" to="C55.pin2" />
    <Run from="R51.pin1" to="C51.pin1" via={["U51.IN2_POS"]} />
    <Run from="R60.pin2" to="R52.pin1" />
    <Run from="U51.IN1_POS" to="R54.pin1" via={[[21.3, 21.325], [20.645, 21.98], "R52.pin2"]} />
    <Run from="R53.pin1" to="R54.pin1" />
    <Run from="U51.IN2_NEG" to="C52.pin1" via={[[18.9, 21.325, "bottom"], [28.765, 21.325]]} />
    <Run from="R54.pin2" to="C52.pin1" />
    <Run from="R56.pin2" to="C53.pin1" via={["R55.pin2"]} />
    <Run from="U51.OUT1" to="R58.pin2" via={[[22, 19.35, "bottom"], [20.35, 17.7], [6.85, 17.7, "top"]]} />

    {/* ── Legends ── the ladder's banks, right-aligned west of R12..R15's column, their ink
        0.6 mm clear of the board edge; then the hand-placed refdes. */}
    <Legend text="C9-C20 C_S1" right={-22.8} y={26.6} />
    <Legend text="C21-C23 C_S2" right={-22.8} y={25.2} />
    <Legend text="C24-C29 C_S3" right={-22.8} y={23.8} />
    {Object.keys(REFDES).map((n) => <Refdes key={n} of={n} />)}

    {/* ── Edge-finger labels (V5 silk) ── numerals on all seven, name and arrow on A1..A4. */}
    {([
      { n: 1, name: "IN" },
      { n: 2, name: "HT" },
      { n: 3, name: "GND" },
      { n: 4, name: "OUT" },
      { n: 5 },
      { n: 6 },
      { n: 7 },
    ] as { n: number; name?: string }[]).flatMap(({ n, name }) => [
      <LetteringText key={`num-t-${n}`} text={String(n)} cap={SILK.pinNumber} pcbX={A(n)} pcbY={-16.35} layer="top" />,
      ...(name
        ? [
            <PinArrow key={`arr-t-${n}`} pcbX={A(n)} pcbY={-14.72} rotation={180} length={0.7} layer="top" />,
            <LetteringText key={`nm-t-${n}`} text={name} cap={SILK.pinName} pcbX={A(n)}
              pcbY={name.length === 3 ? -12.57 : -13.23} rotation={90} layer="top" />,
          ]
        : []),
    ])}

    {/* ── Identity ── the approved site, centred in its column: the name over the copper mark. */}
    <LetteringText text="AMPLIFIER" cap={SILK.name} pcbX={NAME.x} pcbY={NAME.y} layer="top" />
    {COPPER_MARK_PLACEMENTS["amplifier"]!.map((m) => (
      <CopperMark key={m.name} {...m} />
    ))}

    {/* Plane vias: one in every top GND and HT pad, U1's EP array and the fast tap's guard,
        generated by `bun run scripts/sync-stitch-vias.ts amplifier` (its "amplifier" entry). */}
    <PourStackUp4Layer powerNet="HT" stitchVias={AMP_STITCH_VIAS} outline={AMP_POUR_OUTLINE}
      outlineByLayer={{ top: AMP_TOP_POUR_OUTLINE }} />
  </board>
)

export default AmplifierBoard
