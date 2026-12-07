/**
 * Talema 70013K — 3.2VA PCB-mount encapsulated toroidal transformer (2×15V)
 *
 * Sized per ADR-033 (70003K fails at V5 load — zero LDO headroom at typical,
 * dropout at worst-case; this 3.2VA frame passes all gates at ≤78% rated).
 *
 * Geometry from the Talema catalog "Dimensions - 7XXXX Series" table +
 * Pin Side View drawing (catalog p.23):
 *   Body 44.7 × 44.7 × 19.5 mm, pin grid XY = 40.64 mm, pins 1.0×0.5 mm,
 *   M4×6 blind insert at center (bolt from board underside — secures the
 *   110 g toroid for flat chassis mounting).
 * Pin positions generalize the family pattern validated on the 70003K
 * (RS drawing L223898-01): rows at ±XY/2; secondary pins at ±XY/2 and
 * ±(XY/2−5.08); primary pins at ±(XY/2−2.54) and ±(XY/2−7.62).
 *
 * Wiring is family-uniform (catalog p.23):
 *   230V: jumper pins 5+4; catalog-nominal hookup is live on pin 6, neutral
 *   on pin 3. The V5 PSU feeds the series primary in REVERSE winding order
 *   (fused live → pin 3, neutral → pin 6; power-supply.circuit.tsx "Mains is
 *   fed in reverse winding order") — electrically identical for an isolated
 *   winding feeding a bridge, and it makes the primary routing crossing-free.
 *   PRI_L/PRI_N below therefore label the AS-BUILT mains functions. Gates and
 *   traces reference these pins by NUMBER, so the rename is symbol/netlabel-only.
 *   ** 2026-08-24 SWAPPED BACK TO CATALOG-NOMINAL (fused live -> pin 6, neutral
 *   -> pin 3). ** The 2026-08-06 label-swap tracked the reverse feed; the
 *   south-entry PSU relayout returns the board to the catalog hookup, so the
 *   labels return with it: PRI_L = pin 6 (P1 start, dot), PRI_N = pin 3 (P2
 *   end). Electrically identical either way for an isolated winding feeding a
 *   bridge — this is the SECOND exercise of a freedom the design already used.
 *   Parallel 15V secondaries: jumper 14+12 and 13+11, output on 14 & 13
 *
 * Default orientation: secondary at top (Y+), primary at bottom (Y−).
 * Holes 1.3 mm: the 1.0×0.5 mm rectangular pin has a 1.12 mm diagonal —
 * the 70003K import's 1.0 mm drill would not accept the pin.
 */

import type { ChipProps } from "tscircuit"

const pinLabels = {
  pin3:  ["PRI_N"],    // P2 end — AS-BUILT neutral input (230V)
  pin4:  ["PRI_J2"],   // P2 start (dot) — jumper to pin 5
  pin5:  ["PRI_J1"],   // P1 end — jumper to pin 4
  pin6:  ["PRI_L"],    // P1 start (dot) — AS-BUILT fused live input (230V)
  pin11: ["SEC_B2"],   // S2 end — jumper to pin 13
  pin12: ["SEC_A2"],   // S2 start (dot) — jumper to pin 14
  pin13: ["SEC_B1"],   // S1 end — output B
  pin14: ["SEC_A1"],   // S1 start (dot) — output A
} as const

// Schematic symbol: only the 8 REAL pins (3-6 primary, 11-14 secondary).
// Without schPinArrangement, <chip> auto-creates filler ports 1/2/7/8 and pins
// 11-14 get no schematic port at all — the secondary winding vanished from the
// sheet and four phantom pins rendered instead (VIS-POWER-SUPPLY-1, 2026-08-06
// audit). Left = mains series chain top-to-bottom in wiring order
// (live → J2 → J1 → neutral); right = paralleled secondaries.
// Right-side ORDER is A1, A2, B1, B2 (pins 14, 12, 13, 11), i.e. both winding
// "start" pins then both "end" pins: that puts each parallel jumper (14↔12,
// 13↔11) between ADJACENT pins. The natural per-winding order A1,B1,A2,B2 makes
// the two jumpers cross each other on the page for no gain.
export const Talema70013K = (props: ChipProps<typeof pinLabels>) => {
  return (
    <chip
      pinLabels={pinLabels}
      schPinArrangement={{
        leftSide: { pins: ["PRI_N", "PRI_J2", "PRI_J1", "PRI_L"], direction: "top-to-bottom" },
        rightSide: { pins: ["SEC_A1", "SEC_A2", "SEC_B1", "SEC_B2"], direction: "top-to-bottom" },
      }}
      // Default pin pitch is 0.2 units, so all four primary pins landed inside
      // a 0.6-unit band and every mains wire had to fan into it. 0.2 extra
      // margin per pin => 0.4 pitch, so PRI_L and PRI_N sit exactly 1.2 apart —
      // the same span as a vertical 2-pin rung (CX1/RV1 at schHeight 1.2).
      // That is what lets the L and N runs be two straight horizontal rails
      // with the shunt rungs landing pin-on-rail instead of jogging.
      schPinStyle={{
        PRI_J2: { marginTop: 0.2 },
        PRI_J1: { marginTop: 0.2 },
        PRI_L: { marginTop: 0.2 },
        SEC_A2: { marginTop: 0.2 },
        SEC_B1: { marginTop: 0.2 },
        SEC_B2: { marginTop: 0.2 },
      }}
      manufacturerPartNumber="70013K"
      footprint={<footprint>
        {/* Secondary pins — top edge (two pairs) */}
        <platedhole portHints={["pin14"]} pcbX="-20.32mm" pcbY="20.32mm"
          outerDiameter="2.2mm" holeDiameter="1.3mm" shape="circle" />
        <platedhole portHints={["pin13"]} pcbX="-15.24mm" pcbY="20.32mm"
          outerDiameter="2.2mm" holeDiameter="1.3mm" shape="circle" />
        <platedhole portHints={["pin12"]} pcbX="15.24mm" pcbY="20.32mm"
          outerDiameter="2.2mm" holeDiameter="1.3mm" shape="circle" />
        <platedhole portHints={["pin11"]} pcbX="20.32mm" pcbY="20.32mm"
          outerDiameter="2.2mm" holeDiameter="1.3mm" shape="circle" />

        {/* Primary pins — bottom edge (two pairs) */}
        <platedhole portHints={["pin6"]} pcbX="-17.78mm" pcbY="-20.32mm"
          outerDiameter="2.2mm" holeDiameter="1.3mm" shape="circle" />
        <platedhole portHints={["pin5"]} pcbX="-12.70mm" pcbY="-20.32mm"
          outerDiameter="2.2mm" holeDiameter="1.3mm" shape="circle" />
        <platedhole portHints={["pin4"]} pcbX="12.70mm" pcbY="-20.32mm"
          outerDiameter="2.2mm" holeDiameter="1.3mm" shape="circle" />
        <platedhole portHints={["pin3"]} pcbX="17.78mm" pcbY="-20.32mm"
          outerDiameter="2.2mm" holeDiameter="1.3mm" shape="circle" />

        {/* M4 clear hole for the blind insert (M4×6 deep, part underside).
            Bolt from below the board into the insert — the standoff height
            (≥10mm) leaves room for the bolt head. */}
        <hole pcbX="0mm" pcbY="0mm" diameter="4.3mm" solderMaskMargin="0.148mm" />

        {/* Silkscreen — square body outline */}
        <silkscreenpath route={[
          {x: -22.35, y: -22.35}, {x: 22.35, y: -22.35},
          {x: 22.35, y: 22.35}, {x: -22.35, y: 22.35},
          {x: -22.35, y: -22.35}
        ]} />
        <silkscreentext text="SEC" pcbX="0mm" pcbY="11mm" fontSize="2mm" />
        <silkscreentext text="PRI" pcbX="0mm" pcbY="-11mm" fontSize="2mm" />
        {/* Refdes — outside the 44.7 mm body so it survives assembly (ACC-
            POWER-SUPPLY-7: T1 shipped with no refdes anywhere; the CAM
            placer only relocates existing refdes text, never synthesizes).
            Local (0,-23.5) → world (-31.5, 0) at the PSU's rot -90: the
            F1↔T1 canyon, visible on the built board. */}
        <silkscreentext text="{NAME}" pcbX="0mm" pcbY="-23.5mm" fontSize="1.2mm" />

        {/* Courtyard = body */}
        <courtyardrect pcbX="0mm" pcbY="0mm" width="44.7mm" height="44.7mm" />
      </footprint>}
      {...props}
    />
  )
}
