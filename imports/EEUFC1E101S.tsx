import type { CapacitorProps } from "@tscircuit/props"
import { radialCan } from "./lib/cad-mesh"

// Panasonic EEUFC1E101S — 100 µF ±20 % 25 V radial aluminium electrolytic, FC series,
// Ø6.3 × L11.2 mm, bought at Farnell (1848439) and hand-fitted, so no JLC part number.
// EasyEDA/JLC carry no footprint for this MPN; hand-built from the Panasonic FC datasheet:
//   - characteristics list (p.6): EEUFC1E101S( ) = 100 µF 25 V, Ø6.3 × 11.2, lead Ø 0.50,
//     lead space straight 2.5 (taping *B 5.0, H 2.5). No taping letter follows the S, so
//     this is the straight-lead part at 2.5 mm (Farnell 1848439: 2.5 mm).
//   - p.1 dimensions: ØD ±0.5, L ±1.0 (L ≤ 16), lead Ø ±0.05.
// Max can Ø6.8 × 12.2 mm, seated on the board. Holes are lead Ø + 0.4 mm = 0.9 mm, Ø1.6
// pads (0.9 mm copper gap at the 2.5 mm pitch). Pin1 = + (anode), pin2 = − (cathode),
// the EEUFR1V101 / EEUFR1V102 convention.
type EEUFC1E101SProps = Omit<CapacitorProps, "capacitance" | "manufacturerPartNumber" | "footprint" | "supplierPartNumbers" | "cadModel" | "polarized">

export const EEUFC1E101S = (props: EEUFC1E101SProps) => {
  return (
    <capacitor
      capacitance="100uF"
      polarized
      manufacturerPartNumber="EEUFC1E101S"
      footprint={<footprint>
        <platedhole portHints={["pin1"]} pcbX="-1.25mm" pcbY="0mm" outerDiameter="1.6mm" holeDiameter="0.9mm" shape="circle" />
<platedhole portHints={["pin2"]} pcbX="1.25mm" pcbY="0mm" outerDiameter="1.6mm" holeDiameter="0.9mm" shape="circle" />
<silkscreencircle pcbX="0mm" pcbY="0mm" radius="3.15mm" />
{/* Polarity "+": drawn by the board file as silk text beside the + lead (one home per mark). */}
<silkscreentext text="{NAME}" pcbX="0mm" pcbY="4.2mm" anchorAlignment="center" fontSize="1mm" />
<courtyardcircle pcbX="0mm" pcbY="0mm" radius="3.65mm" />
      </footprint>}
      /* 3D body: JLC lists the MPN (C128471), but its EasyEDA model is EasyEDA's generic Ø6.3
         can, black with a light-blue stripe, not the FC's colours. So a coloured mesh
         (imports/lib/cad-mesh.ts) at the p.1 maxima, Ø6.8 × 12.2 mm, seated as the straight
         leads seat it, leads Ø0.5 at the 2.5 mm holes. Visual only.
         Colours: FC p.1 product photo (navy sleeve, gold minus stripe, aluminium top; hex read
         from it); vent per p.1 "Pressure relief ø6.3 ≤". */
      cadModel={{ objUrl: radialCan({ d: 6.8, l: 12.2, pitch: 2.5, lead: 0.5, sleeve: 0x12152d, stripe: 0x9c9a40, top: 0xd7d6d2, vent: true }) }}
      {...props}
    />
  )
}
