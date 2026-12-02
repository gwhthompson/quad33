import type { CapacitorProps } from "@tscircuit/props"
import { radialCan } from "./lib/cad-mesh"

// Panasonic EEUFR1E470B — 47 µF ±20 % 25 V radial aluminium electrolytic, FR series,
// Ø5 × L11 mm, bought at Farnell (1907234, cut tape) and hand-fitted, so no JLC part
// number. EasyEDA/JLC carry no footprint for this MPN; hand-built from the Panasonic FR
// datasheet:
//   - characteristics list (p.5): EEUFR1E470( ) = 47 µF 25 V, Ø5.0 × 11.0, lead Ø 0.5,
//     lead space straight 2.0, taping *B 5.0, *H 2.5;
//   - footnote: taping letter B = lead wire pitch 5 mm. The trailing B makes this the taped
//     part with leads formed out to 5.0 mm, NOT the 2.0 mm straight-lead part (Farnell
//     lists 1907234 at 5 mm lead spacing).
//   - p.1 dimensions: ØD ±0.5, L ±1.5 (L ≤ 16), lead Ø ±0.05.
// Max can Ø5.5 × 12.5 mm; the formed leads stand the can off the board by the kink, which
// the filed sheet does not dimension. At a 5.0 mm pitch the holes sit on the can's own
// outline, so the silk circle and courtyard are drawn round the pads, not the can. Holes
// are lead Ø + 0.4 mm = 0.9 mm, Ø1.7 pads. Pin1 = + (anode), pin2 = − (cathode), the
// EEUFR1V101 / EEUFR1V102 convention.
type EEUFR1E470BProps = Omit<CapacitorProps, "capacitance" | "manufacturerPartNumber" | "footprint" | "supplierPartNumbers" | "cadModel" | "polarized">

export const EEUFR1E470B = (props: EEUFR1E470BProps) => {
  return (
    <capacitor
      capacitance="47uF"
      polarized
      manufacturerPartNumber="EEUFR1E470B"
      footprint={<footprint>
        <platedhole portHints={["pin1"]} pcbX="-2.5mm" pcbY="0mm" outerDiameter="1.7mm" holeDiameter="0.9mm" shape="circle" />
<platedhole portHints={["pin2"]} pcbX="2.5mm" pcbY="0mm" outerDiameter="1.7mm" holeDiameter="0.9mm" shape="circle" />
<silkscreencircle pcbX="0mm" pcbY="0mm" radius="3.55mm" />
{/* Polarity "+": drawn by the board file as silk text beside the + lead (one home per mark). */}
<silkscreentext text="{NAME}" pcbX="0mm" pcbY="4.6mm" anchorAlignment="center" fontSize="1mm" />
<courtyardcircle pcbX="0mm" pcbY="0mm" radius="3.6mm" />
      </footprint>}
      /* 3D body: JLC lists this MPN (C1669422) but EasyEDA has no model for it (EEUFR1E470,
         C407893, is the 2.0 mm straight-lead part, a different lead form), so a coloured mesh
         (imports/lib/cad-mesh.ts) at the p.1 maxima, Ø5.5 × 12.5 mm, leads Ø0.5 straight down
         at the 5.0 mm holes. The kink standoff of the formed leads is on Panasonic's separate
         "Taping dimensions" page, not in the filed sheet, so the can is drawn seated on the
         board surface and the true seated height is that much taller. Visual only.
         Colours: FR p.1 product photo (black sleeve, grey minus stripe, aluminium top; hex read
         from it); no vent below ø6.3 per p.1. */
      cadModel={{ objUrl: radialCan({ d: 5.5, l: 12.5, pitch: 5, lead: 0.5, sleeve: 0x161618, stripe: 0x5a5e65, top: 0xc4c3c2 }) }}
      {...props}
    />
  )
}
