/**
 * Mask-relief QUAD badge placements, one list per board, front face only, read by
 * scripts/lib/badge-relief.ts in export:gerbers. Every list is empty, because the QUAD marks are
 * etched in copper (./copper-mark.tsx), so the pass returns the mask gerber untouched.
 *
 * A relief opens the solder mask over the outer GND pour in the badge's rectangle and keeps the
 * letters as mask, so on ENIG it reads as a gold panel with green letters; no copper changes. The
 * letters must clear JLC's mask sliver floor of about 0.25 mm: a stacked badge's stroke is
 * 0.027 × boxHeight, so boxHeight ≥ 10.4, and a cartouche's is 0.09 × capHeight, so capHeight ≥ 3.1.
 * The pass hard-fails if an opening comes within clearance of any pad or hole.
 */

export interface BadgeReliefSpec {
  kind: "stacked" | "cartouche"
  /** badge centre, board mm */
  x: number
  y: number
  /** stacked: overall box height (mm) */
  boxHeight?: number
  /** cartouche: letter cap height (mm) */
  capHeight?: number
  /** CCW degrees, cardinal only */
  rotation?: 0 | 90 | 180 | 270
}

/** Empty on every board; see the note at the top of this file. */
export const BADGE_RELIEF: Record<string, BadgeReliefSpec[]> = {
  amplifier: [],
  preamplifier: [],
  "power-supply": [],
  "tape-adapter": [],
  "disc-adapter": [],
}
