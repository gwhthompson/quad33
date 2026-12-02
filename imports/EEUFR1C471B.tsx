import type { CapacitorProps } from "@tscircuit/props"
import { radialCan } from "./lib/cad-mesh"

// Panasonic EEUFR1C471B — 470 µF ±20 % 16 V radial aluminium electrolytic, FR series,
// Ø8 × L11.5 mm, bought at Farnell (1800634, cut tape) and hand-fitted, so no JLC part
// number. EasyEDA/JLC carry no footprint for this MPN; hand-built from the Panasonic FR
// datasheet:
//   - characteristics list (p.4): EEUFR1C471( ) = 470 µF 16 V, Ø8.0 × 11.5, lead Ø 0.6,
//     lead space straight 3.5, taping *B 5.0;
//   - footnote: "When requesting taped product, please put the letter "B" or "H" between
//     the "()". Lead wire pitch *B = 5 mm". The trailing B makes this the taped part with
//     leads formed out to 5.0 mm, NOT the 3.5 mm straight-lead part (Farnell lists 1800634
//     at 5 mm lead spacing). The straight-lead part is EEUFR1C471, no suffix.
//   - p.1 dimensions: ØD ±0.5, L ±1.5 (L ≤ 16), lead Ø ±0.05.
// Max can Ø8.5 × 13.0 mm; the formed leads stand the can off the board by the kink, which
// the filed sheet does not dimension. Holes are lead Ø + 0.4 mm = 1.0 mm, Ø2.1 pads, as
// EEUFR1V101. Pin1 = + (anode), pin2 = − (cathode), the EEUFR1V101 / EEUFR1V102 convention.
type EEUFR1C471BProps = Omit<CapacitorProps, "capacitance" | "manufacturerPartNumber" | "footprint" | "supplierPartNumbers" | "cadModel" | "polarized">

export const EEUFR1C471B = (props: EEUFR1C471BProps) => {
  return (
    <capacitor
      capacitance="470uF"
      polarized
      manufacturerPartNumber="EEUFR1C471B"
      footprint={<footprint>
        <platedhole portHints={["pin1"]} pcbX="-2.5mm" pcbY="0mm" outerDiameter="2.1mm" holeDiameter="1mm" shape="circle" />
<platedhole portHints={["pin2"]} pcbX="2.5mm" pcbY="0mm" outerDiameter="2.1mm" holeDiameter="1mm" shape="circle" />
<silkscreencircle pcbX="0mm" pcbY="0mm" radius="4mm" />
{/* Polarity "+": drawn by the board file as silk text beside the + lead (one home per mark). */}
<silkscreentext text="{NAME}" pcbX="0mm" pcbY="5.2mm" anchorAlignment="center" fontSize="1mm" />
<courtyardcircle pcbX="0mm" pcbY="0mm" radius="4.5mm" />
      </footprint>}
      /* 3D body: JLC lists this MPN (C1579437), but its EasyEDA model is the straight-lead
         part, leads 3.5 mm apart running 5 mm below the seating plane, so it would miss
         these 5 mm holes and spike through the board. A coloured mesh (imports/lib/cad-mesh.ts)
         instead, at the p.1 maxima, Ø8.5 × 13.0 mm, leads Ø0.6 straight down at the 5.0 mm
         holes. The kink standoff of the formed leads is on Panasonic's separate "Taping
         dimensions" page, not in the filed sheet, so the can is drawn seated on the board
         surface and the true seated height is that much taller. Visual only.
         Colours: FR p.1 product photo (black sleeve, grey minus stripe, aluminium top; hex read
         from it); vent per p.1 "Pressure relief ø6.3 ≤". */
      cadModel={{ objUrl: radialCan({ d: 8.5, l: 13, pitch: 5, lead: 0.6, sleeve: 0x161618, stripe: 0x5a5e65, top: 0xc4c3c2, vent: true }) }}
      {...props}
    />
  )
}
