/**
 * Board outlines for the Quad 33 replacement cards.
 *
 * Component-side coordinates: (0,0) = center, +X = right, +Y = up.
 * Slit positions derived from connector slot patterns.
 */

import { parseSlots, makeOutlineWithSlit } from "./edge-connector"

// ── Connector slot patterns (single source of truth) ─────────

export const TAPE_SLOTS    = "PPPPPPPPSPPPPPPPPP"          // 18 slots, 17 pins, S@9
export const AMP_SLOTS     = "PEPEPEPSPEPEP"               // 13 slots, 7 pins, S@8
export const PREAMP_SLOTS  = "PEPEPEPESEPEPEPEP"           // 17 slots, 8 pins, S@9 (1-based like the other three; photo-verified 2026-08-08) (symmetric — 4 pins each side of slit; A5 = preamp's only 0V pin per TONE.cir:255, bonded to chassis at backplane like every other "0" pin in M.12065 — not a special dedicated chassis-earth distinct from signal-return)
export const DISC_SLOTS    = "PEPEPEPEPPPSPEPEPPPEPEP"      // 23 slots, 14 pins, S@12

// ── Tape Adaptor M12027: 96 × 54mm ──────────────────────────

export const tapeAdapterWidth = 96
export const tapeAdapterHeight = 54
export const TAPE_CONNECTOR_Y = -2.41

export const tapeAdapterOutline = makeOutlineWithSlit({
  width: 96, height: 54, cornerRadius: 1.79,
  slitEdge: "right",
  connector: parseSlots(TAPE_SLOTS),
  connectorCenter: TAPE_CONNECTOR_Y,
  slitDepth: 13.0,
})

// ── Amplifier M12017: 77.7 × 56.5mm ─────────────────────────
// T-shaped: wide main body, narrow connector tab at bottom.
// Tab boundaries from the traced amplifier outline.

export const amplifierWidth = 77.7
export const amplifierHeight = 56.5
export const AMP_CONNECTOR_X = -4.41

// J1 carries `mirrored` (pin 1 west, matching the original M12017 card and the
// chassis socket, verified on the unit 2026-07-09), so the raw slitOffset from the
// slot string places the slit correctly in component view: −4.41 + (17.78 −
// 15.24) = −1.87, between pins 4 and 5. The former `totalSpan − slitOffset`
// flip compensated for the missing `mirrored` and left the pins end-for-end
// reversed vs the socket (slit at −6.95, A1 east).
export const amplifierOutline = makeOutlineWithSlit({
  width: 77.7, height: 56.5, cornerRadius: 1.81,
  slitEdge: "bottom",
  connector: parseSlots(AMP_SLOTS),
  connectorCenter: AMP_CONNECTOR_X,
  slitDepth: 13.0,
  tabLeft: -22.5,
  tabRight: 13.1,
})

// ── Preamplifier M12019: 88.9 × 57mm ────────────────────────

export const preamplifierWidth = 88.9
export const preamplifierHeight = 57
export const PREAMP_CONNECTOR_X = -8.67

export const preamplifierOutline = makeOutlineWithSlit({
  width: 88.9, height: 57, cornerRadius: 2.31,
  slitEdge: "bottom",
  connector: parseSlots(PREAMP_SLOTS),
  connectorCenter: PREAMP_CONNECTOR_X,
  slitDepth: 13.0,
})

// ── Disc Adaptor M12021: 80 × 80mm ──────────────────────────

export const discAdapterWidth = 80
export const discAdapterHeight = 80
export const DISC_CONNECTOR_X = 0

export const discAdapterOutline = makeOutlineWithSlit({
  width: 80, height: 80, cornerRadius: 2.31,
  slitEdge: "bottom",
  connector: parseSlots(DISC_SLOTS),
  connectorCenter: DISC_CONNECTOR_X,
  slitDepth: 13.0,
})

// ── Power Supply M12032 ──────────────────────────────────────
// Flat-mount redesign (ADR-033, 2026-06-10): the original 40×110 card-on-edge
// form factor could not carry the required 3.2 VA toroid (44.7 mm body vs
// 40 mm width). The board now lies flat on ≥10 mm standoffs in the chassis
// PSU corner (original EI transformer + M12032 + C500/C501 floor area,
// ~100×160 mm available; Red Hill's 87×64 mm flat replacement is the
// existence proof). Height budget: board 1.6 + standoff 10 + T1 19.5 ≈ 31 mm
// — clears the ~40 mm chassis interior. Mains zone occupies the west strip;
// all four copper pours are outlined to the SELV region east of x=0.

export const powerSupplyWidth = 90
export const powerSupplyHeight = 60
