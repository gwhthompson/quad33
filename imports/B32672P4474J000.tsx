import type { CapacitorProps } from "@tscircuit/props"
import { filmBox } from "./lib/cad-mesh"

// TDK B32672P4474J000 — 470 nF ±5 % 450 V DC polypropylene (MKP) film, B3267*P series,
// bought at Farnell and hand-fitted, so no JLC part number. EasyEDA/JLC carry no footprint
// for this MPN; hand-built from the TDK datasheet (June 2026):
//   - p.2 dimensional drawing: lead spacing 15 ±0.4 mm, lead Ø 0.8 ±0.05 mm (B32672P row),
//     leads centred in the body width;
//   - p.5 ordering table: B32672P4474+*** max w × h × l = 5.0 × 10.5 × 18.0 mm; "000" =
//     straight terminals, untaped, lead length 6 −1 mm.
// Holes are lead Ø + 0.4 mm (the repo's THT allowance, as EEUFR1V101) = 1.2 mm, Ø2.0 pads
// as the ECWF2W225JA import. Seated height 10.5 mm max. Non-polar.
type B32672P4474J000Props = Omit<CapacitorProps, "capacitance" | "manufacturerPartNumber" | "footprint" | "supplierPartNumbers" | "cadModel">

export const B32672P4474J000 = (props: B32672P4474J000Props) => {
  return (
    <capacitor
      capacitance="470nF"
      manufacturerPartNumber="B32672P4474J000"
      footprint={<footprint>
        <platedhole portHints={["pin1"]} pcbX="-7.5mm" pcbY="0mm" outerDiameter="2mm" holeDiameter="1.2mm" shape="circle" />
<platedhole portHints={["pin2"]} pcbX="7.5mm" pcbY="0mm" outerDiameter="2mm" holeDiameter="1.2mm" shape="circle" />
<silkscreenpath route={[{"x":-9,"y":2.5},{"x":9,"y":2.5},{"x":9,"y":-2.5},{"x":-9,"y":-2.5},{"x":-9,"y":2.5}]} />
<silkscreentext text="{NAME}" pcbX="0mm" pcbY="3.5mm" anchorAlignment="center" fontSize="1mm" />
<courtyardrect pcbX="0mm" pcbY="0mm" width="18.5mm" height="5.5mm" />
      </footprint>}
      /* 3D body: JLC lists the MPN (C3795359) but EasyEDA has no model for it, so a coloured
         mesh (imports/lib/cad-mesh.ts) at the p.5 max w × h × l, 18.0 along the pads × 5.0 ×
         10.5 mm high, leads Ø0.8 at the 15 mm holes. The p.2 drawing seats the case on the
         board with the leads leaving its underside, so the box starts at the board surface.
         Visual only.
         Colour: the datasheet gives none and has no photo; blue, judged from the EPCOS-branded
         B3267*P render Farnell shows for 3932810 (image 2468992). */
      cadModel={{ objUrl: filmBox({ l: 18, w: 5, h: 10.5, pitch: 15, lead: 0.8, colour: 0x0090d5 }) }}
      {...props}
    />
  )
}
