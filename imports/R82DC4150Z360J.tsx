import type { CapacitorProps } from "@tscircuit/props"
import { filmBox } from "./lib/cad-mesh"

// KEMET R82DC4150Z360J — 1.5 µF ±5 % 63 V DC metallised polyester (PET) film, R82 series,
// 5 mm lead spacing, bought at Farnell and hand-fitted, so no JLC part number. EasyEDA/JLC
// carry no footprint for this MPN; hand-built from the KEMET datasheet (F3101_R82,
// 2026-05-19):
//   - p.9 ratings table: R82DC4150(1)60(2) = 63 V DC, 1.5 µF, T 6.0 × H 11.0 × L 7.2 mm,
//     S 5.0 mm; (1) Z3 = bulk, long leads 17 +1/−2 mm (p.2), (2) J = ±5 %;
//   - p.2 dimensions, T 6.0 row: S 5.0 ±0.4, T +0.1/−0.5, H +0.1/−0.5, L +0.3/−0.5,
//     lead Ø F 0.5 ±0.05. H is measured to the seating plane under the 0.5 mm stand-off
//     feet; the side view puts the leads centred in T.
// Max body 7.5 × 6.1 mm, seated height 11.1 mm max. Holes are lead Ø + 0.4 mm = 0.9 mm,
// Ø1.7 pads. Non-polar.
type R82DC4150Z360JProps = Omit<CapacitorProps, "capacitance" | "manufacturerPartNumber" | "footprint" | "supplierPartNumbers" | "cadModel">

export const R82DC4150Z360J = (props: R82DC4150Z360JProps) => {
  return (
    <capacitor
      capacitance="1.5uF"
      manufacturerPartNumber="R82DC4150Z360J"
      footprint={<footprint>
        <platedhole portHints={["pin1"]} pcbX="-2.5mm" pcbY="0mm" outerDiameter="1.7mm" holeDiameter="0.9mm" shape="circle" />
<platedhole portHints={["pin2"]} pcbX="2.5mm" pcbY="0mm" outerDiameter="1.7mm" holeDiameter="0.9mm" shape="circle" />
<silkscreenpath route={[{"x":-3.75,"y":3.05},{"x":3.75,"y":3.05},{"x":3.75,"y":-3.05},{"x":-3.75,"y":-3.05},{"x":-3.75,"y":3.05}]} />
<silkscreentext text="{NAME}" pcbX="0mm" pcbY="4.05mm" anchorAlignment="center" fontSize="1mm" />
<courtyardrect pcbX="0mm" pcbY="0mm" width="8mm" height="6.6mm" />
      </footprint>}
      /* 3D body: JLC lists the MPN (C3779750) but EasyEDA has no model for it, so a coloured
         mesh (imports/lib/cad-mesh.ts) at the p.2 maxima above, 7.5 along the pads × 6.1 ×
         11.1 mm high, the case on the p.2 0.5 mm stand-off feet (H runs from the seating
         plane under them), leads Ø0.5 at the 5.0 mm holes. Visual only.
         Colour: cream case, hex read from the p.1 product image (the datasheet text gives
         none). */
      cadModel={{ objUrl: filmBox({ l: 7.5, w: 6.1, h: 11.1, pitch: 5, lead: 0.5, colour: 0xdedec2, feet: 0.5 }) }}
      {...props}
    />
  )
}
