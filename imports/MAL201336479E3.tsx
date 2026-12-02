import type { CapacitorProps } from "@tscircuit/props"
import { radialCan } from "./lib/cad-mesh"

// Vishay BCcomponents MAL201336479E3 — 013 RLC series, 47 µF ±20 % 25 V radial aluminium
// electrolytic, bought at Farnell (4144458) and hand-fitted, so no JLC part number.
// Hand-built from the Vishay 013 RLC datasheet (doc 28313, revision 03-Jul-2024; the
// 08-Mar-2008 revision is filed alongside):
//   - p.2 Table 1: 25 V / 47 µF, 8.2 × 11 mm case, ordering code 36479E3 = FORM TFA
//     (taped, F = 5.0 mm), i.e. MAL2013 + 36479E3;
//   - p.2 DIMENSIONS table (case code 13N): lead Ø d = 0.6, Ø D max 8.7, L max 12,
//     F = 5.0 ± 0.5 mm;
//   - p.1 Quick Reference Data: nominal case 8.2 × 11 mm, natural pitch 5 mm; "-" sign on
//     top marks the negative terminal.
// The datasheet gives no PCB hole or land recommendation, so holes are lead Ø + 0.4 mm =
// 1.0 mm (as EEUFR1E470B), Ø1.8 pads (3.2 mm copper gap at the 5.0 mm pitch). Silk circle
// and courtyard are drawn from the 8.7 mm maximum can. Pin1 = + (anode), pin2 = − (cathode).
type MAL201336479E3Props = Omit<CapacitorProps, "capacitance" | "manufacturerPartNumber" | "footprint" | "supplierPartNumbers" | "cadModel" | "polarized">

export const MAL201336479E3 = (props: MAL201336479E3Props) => {
  return (
    <capacitor
      capacitance="47uF"
      polarized
      manufacturerPartNumber="MAL201336479E3"
      footprint={<footprint>
        <platedhole portHints={["pin1"]} pcbX="-2.5mm" pcbY="0mm" outerDiameter="1.8mm" holeDiameter="1mm" shape="circle" />
<platedhole portHints={["pin2"]} pcbX="2.5mm" pcbY="0mm" outerDiameter="1.8mm" holeDiameter="1mm" shape="circle" />
<silkscreencircle pcbX="0mm" pcbY="0mm" radius="4.35mm" />
{/* Polarity "+": drawn by the board file as silk text beside the + lead (one home per mark). */}
<silkscreentext text="{NAME}" pcbX="0mm" pcbY="5.4mm" anchorAlignment="center" fontSize="1mm" />
<courtyardcircle pcbX="0mm" pcbY="0mm" radius="4.6mm" />
      </footprint>}
      /* 3D body: JLC lists the MPN (C5115566) but EasyEDA has no model for it, so a coloured
         mesh (imports/lib/cad-mesh.ts) at the p.2 maxima, Ø8.7 × 12 mm, seated on the board,
         leads Ø0.6 at the 5.0 mm holes. Visual only.
         Colours: p.1 "all-insulated (light blue)", so the sleeve covers the top; p.1 MARKING
         puts a minus sign on top for the negative terminal, drawn over pin2; hex values read
         from the p.1 product photo. */
      cadModel={{ objUrl: radialCan({ d: 8.7, l: 12, pitch: 5, lead: 0.6, sleeve: 0x7aa6b6, topMinus: 0x161616 }) }}
      {...props}
    />
  )
}
