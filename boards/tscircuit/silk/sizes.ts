/**
 * Canonical lettering cap heights (mm) for AUTHORED board silk.
 *
 * These are CAP HEIGHTS, not tscircuit `fontSize` — `<LetteringText cap={...}>`
 * scales the OTF so the capital letters measure exactly this. They are NOT
 * interchangeable with stock `silkscreentext fontSize` numbers: stock text is a
 * vector line alphabet whose nominal size is the EM box; circuit-json-to-gerber
 * 0.0.126 draws capitals 0.7 × fontSize tall and advances each glyph 0.692 ×
 * fontSize (see .claude/rules/tscircuit-design.md § "Silkscreen: emitted width").
 *
 * Floor: the lettering stem is 130/770 of the cap, so cap 0.9 mm is where the stroke
 * reaches the 0.15 mm JLC silk aperture floor. The boards keep to cap ≥ 1.2 mm, and
 * every size below clears it.
 *
 * Refdes are deliberately absent: they stay in the stock font, CAM-placed by
 * scripts/lib/normalize-silkscreen.ts, and are untouched by this lettering.
 */
export const SILK = {
  /** board name / title line */
  name: 2.2,
  /** legend inside a block or box (e.g. connector function groups) */
  blockLegend: 1.6,
  /** safety-relevant callouts (mains, HT, keep-out) */
  safety: 1.6,
  /** connector / header pin NAMES */
  pinName: 1.4,
  /** connector / header pin NUMBERS */
  pinNumber: 1.2,
  /** small annotations and notes — at the fleet floor */
  note: 1.2,
} as const

export type SilkSize = keyof typeof SILK
