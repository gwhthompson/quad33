/**
 * Quad 33 Edge Connector System
 *
 * Configurable edge connector based on the Quad 33's modular slot system.
 * Each connector is defined by a slot pattern string:
 *   P = Pin contact (copper finger on PCB, dual-layer)
 *   S = Separator bar (keying slot cut in PCB edge)
 *   E = Empty (no copper, no cut)
 *
 * All slots are at 0.1" (2.54mm) base pitch. Pin numbering counts
 * only P slots sequentially. The S position drives the board outline slit.
 */

import type { ConnectorProps } from "@tscircuit/props"

const PITCH = 2.54 // mm — 0.1" base pitch for all Quad 33 connectors

// ── Selector helper ──────────────────────────────────────────

/** Build a `.J1 > .A${pin}` selector for the named connector pin.
 *  Centralises the per-channel template-string pattern used by the
 *  preamp and tape boards. */
export const jPin = (pin: number) => `.J1 > .A${pin}` as const

// ── Slot pattern parser ──────────────────────────────────────

export interface SlotInfo {
  slotCount: number
  pinCount: number
  separatorSlotIndex: number | undefined // 0-based index of S slot
  slitOffset: number | undefined         // mm from first slot center to S center
  totalSpan: number                      // mm from first to last slot center
  pinPositions: { pin: number; slotIndex: number; offset: number }[]
}

export function parseSlots(slots: string): SlotInfo {
  const chars = slots.split("")
  const pins: { pin: number; slotIndex: number; offset: number }[] = []
  let separatorSlotIndex: number | undefined
  let pinNum = 0

  for (let i = 0; i < chars.length; i++) {
    const c = chars[i]
    if (c === "P") {
      pinNum++
      pins.push({ pin: pinNum, slotIndex: i, offset: i * PITCH })
    } else if (c === "S") {
      separatorSlotIndex = i
    }
    // E = skip
  }

  return {
    slotCount: chars.length,
    pinCount: pinNum,
    separatorSlotIndex,
    slitOffset: separatorSlotIndex !== undefined ? separatorSlotIndex * PITCH : undefined,
    totalSpan: (chars.length - 1) * PITCH,
    pinPositions: pins,
  }
}

// ── Connector component ──────────────────────────────────────

interface Quad33EdgeConnectorProps extends ConnectorProps {
  name: string
  /** Slot pattern: P=pin, S=separator, E=empty. e.g. "PPPPPPPPSPPPPPPPPP" */
  slots: string
  /** Copper finger width in mm (default 2.0) */
  fingerWidth?: number
  /** Extra width removed from the two fingers FLANKING the keying slit, mm
   *  (default 0 = no narrowing). Per-board on purpose — see the SLIT_NARROW
   *  block below for why this is not a module-wide constant. */
  slitNarrow?: number
  /** Copper finger length in mm, extending toward board edge (default 9.0) */
  fingerLength?: number
  /** Gap (mm) between the finger copper and the board edge (default 0 = reaches edge;
   *  OPT-IN per board — a board-wide non-zero default reroutes every board and broke
   *  disc-adapter, so set it per board after re-verifying that board's routing). The
   *  Painton socket springs contact the fingers PARTWAY in, not at the edge, and
   *  the original Quad 33 cards don't reach the edge either. Setting the fingers back keeps them as ordinary
   *  copper that clears JLC's 0.3mm copper-to-edge rule — so NO gold-finger bevel
   *  / gold-finger service is needed (they just need an ENIG board finish for the
   *  wiping contact). Set to 0 to make fingers reach the edge (legacy behaviour). */
  edgeGap?: number
  /** Pad axis: 'vertical' = pads along Y (left/right edge), 'horizontal' = along X (top/bottom) */
  orientation?: "vertical" | "horizontal"
  /** Mirror pin order along the connector axis.
   *  Default: pin 1 at +x (horizontal) or -y (vertical).
   *  Set true when the slot string is read from a solder-side drawing,
   *  so pin 1 lands at -x (horizontal) or +y (vertical) in the component-side view.
   *
   *  IMPORTANT — the "solder-side drawing ⇒ set mirrored" rule applies to
   *  HORIZONTAL (top/bottom-edge) connectors ONLY. Flipping a board to its
   *  solder side mirrors about the vertical axis (x flips), which REVERSES the
   *  pin order of an x-arranged (horizontal) connector but does NOT reorder the
   *  y-arranged pins of a VERTICAL (left/right-edge) connector. So a
   *  vertical-edge connector transcribed from a solder-side drawing must stay
   *  `mirrored={false}` — this is the tape-adapter case (verified correct before
   *  production). Don't blindly set mirrored just
   *  because the source drawing was solder-side. */
  mirrored?: boolean
  /** Pin numbers (1-based) carrying the board's power rail.
   *  For each, an extra top→inner2 via is placed alongside the stitching
   *  plated hole so the power plane bonds to the chassis spring contact.
   *  The project keeps every plated barrel off the inner planes, so the
   *  parallel `<via>` is what bonds the plane at the connector. */
  powerPins?: number[]
  /** Net name connected to `powerPins` (default `"HT"`). Override for boards
   *  whose inner2 plane uses a different name (PSU = `"HT_RAW"`, disc = `"HT_DISC"`).
   *  Silent miswire prevention — without this, plane-bonding vias would tie a
   *  PSU/disc finger to a non-existent `HT` net. */
  powerNet?: string
  /** Pin numbers (1-based) carrying GND. Adds a top→inner1 bonding via
   *  per pin (same rationale as `powerPins`). */
  groundPins?: number[]
  /** Pin numbers (1-based) intentionally NOT connected — original-Quad-33
   *  chassis fingers that V5 deliberately drops (e.g. switching-matrix
   *  intermediate returns, deprecated SK4 record output, removed tape-
   *  monitor wipers). Sets `doNotConnect:true` on the named pins instead
   *  of `mustBeConnected:true`, suppressing the `source_pin_must_be_
   *  connected_error` DRC. The check at `@tscircuit/checks` 0.0.283
   *  `dist/index.js:6883` is strict-equality on `must_be_connected === true`, so simply
   *  omitting it is sufficient; `doNotConnect:true` additionally suppresses
   *  the orthogonal underspecified-pin warning. */
  noConnectPins?: number[]
}

export const Quad33EdgeConnector = ({
  name,
  slots,
  fingerWidth = 2.0,
  slitNarrow = 0,
  fingerLength = 9.0,
  edgeGap = 0, // OPT-IN per board: default 0 (fingers reach the edge, legacy). A
  // board-wide 0.5 default moved every board's fingers inward and broke disc-adapter's
  // routing (14 trace-to-edge DRC). Set explicitly on a board only after re-verifying
  // its routing at the new finger position. The amp sets edgeGap={0.5}.
  orientation = "vertical",
  mirrored = false,
  powerPins,
  powerNet = "HT",
  groundPins,
  noConnectPins,
  ...connectorProps
}: Quad33EdgeConnectorProps) => {
  const info = parseSlots(slots)
  const halfSpan = info.totalSpan / 2
  const sign = mirrored ? -1 : 1

  // Pin-label model: each card-edge finger is ONE logical pin.
  // All three footprint elements for a finger (top smtpad, bottom smtpad,
  // stitching plated hole) share the SAME portHint `A{n}`, which causes
  // tscircuit's source-port deduplicator to merge them into a single
  // source_port / pcb_port. Result: 14 pins on the schematic, 14 ports
  // in the netlist, one electrical node per card-edge finger.
  const pinLabels: Record<string, string> = {}
  const pinAttributes: Record<string, Record<string, boolean>> = {}
  info.pinPositions.forEach((p, i) => {
    const labelKey = `pin${i + 1}`
    pinLabels[labelKey] = `A${p.pin}`
    if (powerPins?.includes(p.pin)) {
      pinAttributes[labelKey] = { requiresPower: true, mustBeConnected: true }
    } else if (groundPins?.includes(p.pin)) {
      pinAttributes[labelKey] = { requiresGround: true, mustBeConnected: true }
    } else if (noConnectPins?.includes(p.pin)) {
      pinAttributes[labelKey] = { doNotConnect: true }
    } else {
      pinAttributes[labelKey] = { mustBeConnected: true }
    }
  })

  // Two smtpads per finger (top + bottom) plus a plated hole inside the pad
  // area whose barrel bonds the top and bottom copper. Geometry: 0.4 mm hole,
  // 0.8 mm annulus, offset 30% of fingerLength inward from the pad centre,
  // which keeps the drill out of the chassis spring-wipe zone.
  const STITCH_HOLE = 0.4
  const STITCH_OUTER = 0.8
  const STITCH_FRACTION = 0.3
  // Slit-adjacent finger narrowing. The two P-slot fingers flanking the keying
  // slit sit ~0.29mm from the milled slit edge on the amp, under JLC's 0.3mm
  // rule. This was previously left at 0 because narrowing reduces contact width
  // and the Painton socket spring contact width "isn't confirmed locally" — and
  // on the premise that 3.0mm was the "proven original geometry".
  //
  // BOTH halves of that are now settled (2026-07-27), and the premise was WRONG
  // on width. Measured from a photograph of the serial-6264 card (M12017 ISS.2,
  // copper side): scan-line analysis scaled by the known 5.08mm finger pitch
  // (0.060 mm/px) gives an ORIGINAL FINGER WIDTH of ~2.5mm (42px, ±0.2mm for
  // JPEG blur) and a spring WIPE TRACK ~0.3mm wide sitting ~0.15mm left of
  // finger centre, consistent across all 7 fingers. So 3.0mm was right about
  // the pitch/slot pattern, not the width: the card this socket has mated with
  // for ~60 years has ~2.5mm fingers. A 2.9mm finger therefore keeps >1.2mm of
  // margin either side of a ~0.3mm near-centred contact track — strictly safer
  // than the proven original.
  //
  // PER-BOARD, not module-wide: only the amplifier has the finding. Every board
  // with slit-adjacent pins was checked — amp pin4/pin5 at 3.0mm fingers give
  // 0.290mm (the 4 copper-to-edge hards), while disc pin7/pin8 and tape
  // pin8/pin9 at 2.0mm fingers already give 0.790mm, and the preamp has 'E'
  // slots flanking its slit so no pin is adjacent at all. Narrowing those three
  // would perturb two more boards' geometry for no gain, on evidence measured
  // from M12017 only. Hence the prop, defaulted off.
  const SLIT_NARROW = slitNarrow
  const isVertical = orientation === "vertical"

  const fingers = info.pinPositions.map(({ pin, slotIndex, offset }) => {
    // Default: horizontal pin 1 at +x (right), vertical pin 1 at -y (bottom).
    // When mirrored: horizontal pin 1 at -x (left), vertical pin 1 at +y (top).
    const x = isVertical ? 0 : sign * (halfSpan - offset)
    const y = isVertical ? sign * (offset - halfSpan) : 0
    const isSlitAdjacent =
      info.separatorSlotIndex !== undefined && Math.abs(slotIndex - info.separatorSlotIndex) === 1
    const fw = isSlitAdjacent ? fingerWidth - SLIT_NARROW : fingerWidth
    const w = isVertical ? fingerLength : fw
    const h = isVertical ? fw : fingerLength
    return { pin, x, y, w, h }
  })

  const fingerCopperLeft = Math.min(...fingers.map((f) => f.x - f.w / 2))
  const fingerCopperRight = Math.max(...fingers.map((f) => f.x + f.w / 2))
  const fingerCopperBottom = Math.min(...fingers.map((f) => f.y - f.h / 2))
  const fingerCopperTop = Math.max(...fingers.map((f) => f.y + f.h / 2))
  const courtyards = (["top", "bottom"] as const).map((layer) => (
    <courtyardrect
      // @ts-expect-error key is a React intrinsic; CourtyardRectProps omits React.Attributes.
      key={`courtyard-${layer}`}
      layer={layer}
      pcbX={`${(fingerCopperLeft + fingerCopperRight) / 2}mm`}
      pcbY={`${(fingerCopperBottom + fingerCopperTop) / 2}mm`}
      width={`${fingerCopperRight - fingerCopperLeft}mm`}
      height={`${fingerCopperTop - fingerCopperBottom}mm`}
    />
  ))

  const pads = fingers.flatMap(({ pin, x, y, w, h }) => {
    // Stitch-via position: offset from pad centre toward the board interior.
    // For vertical orientation the pad extends along X; board interior is
    // the opposite of the board edge the pads live on. We don't know which
    // edge this will be placed on at footprint definition time, so we pick
    // the local axis that runs along the finger length and offset inward.
    const stitchDX = isVertical ? -fingerLength * STITCH_FRACTION : 0
    const stitchDY = isVertical ? 0 : fingerLength * STITCH_FRACTION

    // All three elements share the same portHints — an explicit
    // `pin${n}` identifier (so tscircuit's auto-numbering doesn't assign
    // different implicit pin numbers to each footprint element) plus the
    // canonical label `A${n}`. This causes getLogicalPortsFromPortHintGroups
    // to deduplicate them into ONE port per finger, giving 14 clean
    // schematic/source pins across three physical footprint elements.
    const hints = [`pin${pin}`, `A${pin}`]

    // Element order: top smtpad first, so core's port dedup picks it as the
    // canonical port (entries[0]). @tscircuit/checks keeps every pad of a
    // port in `padMap` (since 0.0.127, #144), so a trace ending at the smtpad
    // centre passes whatever the plated hole's offset.
    return [
      <smtpad
        // @ts-expect-error key is a React intrinsic; SmtPadProps omits React.Attributes (extracted by React.createElement before the type check).
        key={`t${pin}`}
        portHints={hints}
        pcbX={`${x}mm`}
        pcbY={`${y}mm`}
        width={`${w}mm`}
        height={`${h}mm`}
        shape="rect"
        layer="top"
      />,
      <smtpad
        // @ts-expect-error key is a React intrinsic; SmtPadProps omits React.Attributes.
        key={`b${pin}`}
        portHints={hints}
        pcbX={`${x}mm`}
        pcbY={`${y}mm`}
        width={`${w}mm`}
        height={`${h}mm`}
        shape="rect"
        layer="bottom"
      />,
      <platedhole
        // @ts-expect-error key is a React intrinsic; PlatedHoleProps omits React.Attributes.
        key={`v${pin}`}
        portHints={hints}
        pcbX={`${x + stitchDX}mm`}
        pcbY={`${y + stitchDY}mm`}
        shape="circle"
        holeDiameter={`${STITCH_HOLE}mm`}
        outerDiameter={`${STITCH_OUTER}mm`}
        // The stitch hole sits inside the finger pads (STITCH_FRACTION),
        // whose mask openings already expose it on both faces. Suppress the
        // hole's own mask flash so the gerber has ONE opening per finger —
        // closes JLCDFM "soldermask opening has multiple segments" (7×2=14 W).
        coveredWithSolderMask
      />,
    ]
  })

  // Plane-bonding vias for HT/GND fingers. These MUST live as siblings
  // of the connector (not inside the footprint): on @tscircuit/core 0.0.2491
  // a footprint `<via>` does not take an edge anchor's offset (pcbBottomEdgeY,
  // pcbRightEdgeX), while pads and platedholes do. Placing them as siblings means we
  // compute the board-absolute finger coordinates ourselves from the
  // connector's anchor props (pcbX / pcbBottomEdgeY / pcbRightEdgeX / pcbY).
  // The project keeps every plated barrel off the inner planes, so a parallel
  // `<via>` bonds each finger into inner1 / inner2.
  const fingerHalf = fingerLength / 2

  // Finger setback: shift the whole connector inward from the board edge by
  // edgeGap so the copper fingers stop short of the routed edge. The Painton
  // socket springs contact the fingers partway in (not at the very edge) and
  // the original Quad 33 cards don't reach the edge,
  // so set-back fingers are correct AND keep copper clear of JLC's 0.3mm
  // copper-to-edge rule — no gold-finger bevel/service needed (just an ENIG
  // board finish for the wiping contact). Applied to whichever edge anchor the
  // board used (inward direction) and reused for BOTH the connector footprint anchor
  // (spread below) AND the plane-via math here, so pads + vias stay aligned.
  const connectorPropsSetback = { ...connectorProps } as Record<string, any>
  if (connectorProps.pcbBottomEdgeY !== undefined) connectorPropsSetback.pcbBottomEdgeY = Number(connectorProps.pcbBottomEdgeY) + edgeGap
  else if (connectorProps.pcbTopEdgeY !== undefined) connectorPropsSetback.pcbTopEdgeY = Number(connectorProps.pcbTopEdgeY) - edgeGap
  else if (connectorProps.pcbLeftEdgeX !== undefined) connectorPropsSetback.pcbLeftEdgeX = Number(connectorProps.pcbLeftEdgeX) + edgeGap
  else if (connectorProps.pcbRightEdgeX !== undefined) connectorPropsSetback.pcbRightEdgeX = Number(connectorProps.pcbRightEdgeX) - edgeGap

  const cx =
    connectorPropsSetback.pcbX !== undefined ? Number(connectorPropsSetback.pcbX) :
    connectorPropsSetback.pcbLeftEdgeX !== undefined ? Number(connectorPropsSetback.pcbLeftEdgeX) + (isVertical ? fingerHalf : halfSpan) :
    connectorPropsSetback.pcbRightEdgeX !== undefined ? Number(connectorPropsSetback.pcbRightEdgeX) - (isVertical ? fingerHalf : halfSpan) :
    0
  const cy =
    connectorPropsSetback.pcbY !== undefined ? Number(connectorPropsSetback.pcbY) :
    connectorPropsSetback.pcbBottomEdgeY !== undefined ? Number(connectorPropsSetback.pcbBottomEdgeY) + (isVertical ? halfSpan : fingerHalf) :
    connectorPropsSetback.pcbTopEdgeY !== undefined ? Number(connectorPropsSetback.pcbTopEdgeY) - (isVertical ? halfSpan : fingerHalf) :
    0
  // 0.9mm (was 0.7): with the 0.55mm via + 0.8mm stitch plated-hole, a 0.7mm
  // offset left only 0.7-0.275-0.4 = 0.025mm drill-to-drill web (JLCDFM pad-spacing
  // danger). 0.9mm → 0.225mm web, still inside the 3mm finger (edge at 0.9+0.275=
  // 1.175 < 1.5mm half-width). Perpendicular to finger axis.
  const PLANE_VIA_OFFSET = 0.9

  const planeVias = info.pinPositions.flatMap(({ pin, offset }) => {
    const onPower  = powerPins?.includes(pin)  ?? false
    const onGround = groundPins?.includes(pin) ?? false
    if (!onPower && !onGround) return []
    const localX = isVertical ? 0 : sign * (halfSpan - offset)
    const localY = isVertical ? sign * (offset - halfSpan) : 0
    const stitchDX = isVertical ? -fingerLength * STITCH_FRACTION : 0
    const stitchDY = isVertical ? 0 : fingerLength * STITCH_FRACTION
    const planeDX = isVertical ? 0 : (sign * PLANE_VIA_OFFSET)
    const planeDY = isVertical ? (sign * PLANE_VIA_OFFSET) : 0
    return [
      <via
        // @ts-expect-error key is React intrinsic; ViaProps omits React.Attributes
        key={`${name}-pv${pin}`}
        // THROUGH via (drill L1-L4), not a buried top→inner via: JLC standard
        // 4-layer can't fab buried/blind vias, and the pour solver bonds or
        // antipads it on every crossed plane from from_layer/to_layer
        // (a power finger bonds inner2 + antipads inner1; a ground finger bonds
        // inner1 + antipads inner2).
        fromLayer="top"
        toLayer="bottom"
        connectsTo={onPower ? `net.${powerNet}` : "net.GND"}
        pcbX={`${cx + localX + stitchDX + planeDX}mm`}
        pcbY={`${cy + localY + stitchDY + planeDY}mm`}
      />
    ]
  })

  {/* pcbPath FRAME WARNING (@tscircuit/core 0.0.2491): a
      <trace pcbPath> whose FROM port is one of this connector's fingers
      gets a pre-layout frame without the edge-anchor offset, NOT the chip-centre frame normal
      components give. Trace transforms are computed BEFORE layout, and
      this connector is positioned by edge-anchor props (pcbBottomEdgeY etc.)
      that only resolve DURING layout, so pcbPath coords are BOARD-ABSOLUTE
      along the anchored axis. On the disc board (connector X = 0) a centre-frame
      guess drew 70 mm verticals up the board. Write J1-anchored paths in
      world coordinates, and render-verify on any board whose connector X
      is non-zero before trusting them. */}
  return (
    <>
      <connector
        name={name}
        pinLabels={pinLabels}
        pinAttributes={pinAttributes}
        shouldBeOnEdgeOfBoard
        allowOffBoard
        // Not soldered: core writes no paste on the fingers or their stitch holes.
        isSmt={false}
        {...connectorPropsSetback}
        footprint={
          <footprint>
            {pads}
            {courtyards}
          </footprint>
        }
      />
      {planeVias}
    </>
  )
}

// ── Board outline helper ─────────────────────────────────────

type Point = { x: number; y: number }

function arc(
  cx: number, cy: number, r: number,
  startDeg: number, endDeg: number,
  steps = 8,
): Point[] {
  const pts: Point[] = []
  const s = (startDeg * Math.PI) / 180
  const e = (endDeg * Math.PI) / 180
  for (let i = 1; i <= steps; i++) {
    const a = s + (i / steps) * (e - s)
    pts.push({
      x: Math.round((cx + r * Math.cos(a)) * 100) / 100,
      y: Math.round((cy + r * Math.sin(a)) * 100) / 100,
    })
  }
  return pts
}

/**
 * Build a rectangular board outline with rounded corners and a slit notch.
 * The slit position is derived from the connector's slot pattern and its
 * placement on the board — the S slot in the pattern IS the slit.
 *
 * All dimensions in mm. Centered at (0,0).
 */
export function makeOutlineWithSlit(opts: {
  width: number
  height: number
  cornerRadius: number
  slitEdge: "top" | "bottom" | "left" | "right"
  /** Parsed connector info (from parseSlots) */
  connector: SlotInfo
  /** Connector center position along the slit edge, in mm from board center */
  connectorCenter: number
  /** Slit depth from edge inward in mm */
  slitDepth: number
  /** Override slit width (default: 1 pitch = 2.54mm slot, narrowed to 1.5mm for physical fit) */
  slitWidth?: number
  /** Tab left edge (mm from center) — creates T-shape when paired with tabRight (bottom edge only) */
  tabLeft?: number
  /** Tab right edge (mm from center) — creates T-shape when paired with tabLeft (bottom edge only) */
  tabRight?: number
}): Point[] {
  const { width, height, cornerRadius: r, slitEdge, connector, connectorCenter, slitDepth } = opts

  // Derive slit position from the connector's separator slot
  if (connector.separatorSlotIndex === undefined) {
    throw new Error("Connector has no separator (S) slot — cannot create slit")
  }
  const slitWidth = opts.slitWidth ?? 1.5
  // Separator offset from connector center
  const sepFromCenter = connector.slitOffset! - connector.totalSpan / 2
  // Slit center on the board
  const slitCenter = connectorCenter + sepFromCenter
  const hw = width / 2
  const hh = height / 2
  const slitHalf = slitWidth / 2

  const pts: Point[] = []
  const push = (...points: Point[]) => pts.push(...points)
  const pushArc = (cx: number, cy: number, s: number, e: number) =>
    push(...arc(cx, cy, r, s, e))

  // Helper: insert slit on an edge segment
  // For right edge (going top to bottom): slit cuts inward (negative X)
  // For bottom edge (going right to left): slit cuts inward (positive Y)
  // etc.

  // TL corner
  push({ x: -hw, y: hh - r })
  pushArc(-hw + r, hh - r, 180, 90)

  // Top edge (left to right)
  if (slitEdge === "top") {
    push({ x: slitCenter - slitHalf, y: hh })
    push({ x: slitCenter - slitHalf, y: hh - slitDepth })
    push({ x: slitCenter + slitHalf, y: hh - slitDepth })
    push({ x: slitCenter + slitHalf, y: hh })
  }

  // TR corner
  push({ x: hw - r, y: hh })
  pushArc(hw - r, hh - r, 90, 0)

  // Right edge (top to bottom)
  if (slitEdge === "right") {
    push({ x: hw, y: slitCenter + slitHalf })
    push({ x: hw - slitDepth, y: slitCenter + slitHalf })
    push({ x: hw - slitDepth, y: slitCenter - slitHalf })
    push({ x: hw, y: slitCenter - slitHalf })
  }

  // BR corner → bottom edge → BL corner
  // When tabLeft/tabRight are set (bottom edge), generate T-shape with tab
  const hasTab = slitEdge === "bottom" && opts.tabLeft !== undefined && opts.tabRight !== undefined
  if (hasTab) {
    const bodyBottom = -hh + slitDepth
    const { tabLeft, tabRight } = opts as { tabLeft: number; tabRight: number }

    // BR main body corner (at bodyBottom, not -hh)
    push({ x: hw, y: bodyBottom + r })
    pushArc(hw - r, bodyBottom + r, 0, -90)

    // Step down to tab right edge
    push({ x: tabRight, y: bodyBottom })
    push({ x: tabRight, y: -hh + r })
    pushArc(tabRight - r, -hh + r, 0, -90)

    // Bottom of right leg → slit → bottom of left leg
    push({ x: slitCenter + slitHalf, y: -hh })
    push({ x: slitCenter + slitHalf, y: bodyBottom })
    push({ x: slitCenter - slitHalf, y: bodyBottom })
    push({ x: slitCenter - slitHalf, y: -hh })

    // BL tab corner → step out to main body
    push({ x: tabLeft + r, y: -hh })
    pushArc(tabLeft + r, -hh + r, -90, -180)
    push({ x: tabLeft, y: bodyBottom })

    // BL main body corner (at bodyBottom, not -hh)
    push({ x: -hw + r, y: bodyBottom })
    pushArc(-hw + r, bodyBottom + r, -90, -180)
  } else {
    // BR corner
    push({ x: hw, y: -hh + r })
    pushArc(hw - r, -hh + r, 0, -90)

    // Bottom edge (right to left)
    if (slitEdge === "bottom") {
      push({ x: slitCenter + slitHalf, y: -hh })
      push({ x: slitCenter + slitHalf, y: -hh + slitDepth })
      push({ x: slitCenter - slitHalf, y: -hh + slitDepth })
      push({ x: slitCenter - slitHalf, y: -hh })
    }

    // BL corner
    push({ x: -hw + r, y: -hh })
    pushArc(-hw + r, -hh + r, -90, -180)
  }

  // Left edge (bottom to top)
  if (slitEdge === "left") {
    push({ x: -hw, y: slitCenter - slitHalf })
    push({ x: -hw + slitDepth, y: slitCenter - slitHalf })
    push({ x: -hw + slitDepth, y: slitCenter + slitHalf })
    push({ x: -hw, y: slitCenter + slitHalf })
  }

  // Close
  const first = pts[0], last = pts[pts.length - 1]
  if (first && last && (Math.abs(first.x - last.x) > 0.01 || Math.abs(first.y - last.y) > 0.01)) {
    pts.push({ ...first })
  }

  return pts
}
