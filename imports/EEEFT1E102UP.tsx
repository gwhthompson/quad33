import type { CapacitorProps } from "@tscircuit/props"
import { vChip } from "./lib/cad-mesh"

// Panasonic EEEFT1E102UP — 1000 µF ±20 % 25 V aluminium electrolytic, FT series SMD V-chip,
// size code G (Ø10 × L10.2 mm), JLC C401766 (extended; live 5,429 in stock 6 Oct 2026). The amp
// card v2-lite's C6 (in place of the 22 mm-tall EEUFR1E102 can; same C, tolerance,
// voltage and 0.01 CV leakage limit). Panasonic FT datasheet:
//   - p.1 Dimensions, size G: øD 10.0 ±0.5, L 10.2 ±0.3 (10.5 seated at most), base plate A, B
//     10.3 ±0.2, terminal span H 12.0 max, terminal width W 0.90 ±0.2; ⊕ on the base plate's
//     chamfered side, the printed minus half on the top;
//   - p.2 Land / Pad pattern, standard products, size G: a 4.6 (gap), b 4.1 (land length),
//     c 2.0 (land width), so lands 4.1 × 2.0 mm centred ±4.35 mm.
// Courtyard: the 12.8 × 10.5 mm land-and-base envelope plus 0.25 mm, as the house's other imports.
// Pin1 = + (anode), pin2 = − (cathode). The board file draws the "+" (one home per mark).
type EEEFT1E102UPProps = Omit<CapacitorProps, "capacitance" | "manufacturerPartNumber" | "footprint" | "supplierPartNumbers" | "cadModel" | "polarized">

export const EEEFT1E102UP = (props: EEEFT1E102UPProps) => {
  return (
    <capacitor
      capacitance="1000uF"
      polarized
      manufacturerPartNumber="EEEFT1E102UP"
      supplierPartNumbers={{ jlcpcb: ["C401766"] }}
      footprint={<footprint>
        <smtpad portHints={["pin1"]} pcbX="-4.35mm" pcbY="0mm" width="4.1mm" height="2mm" shape="rect" />
        <smtpad portHints={["pin2"]} pcbX="4.35mm" pcbY="0mm" width="4.1mm" height="2mm" shape="rect" />
        {/* Base-plate outline with the + end's corners chamfered, as on the part (FT p.1). */}
        <silkscreenpath route={[{ x: -3.9, y: 5.4 }, { x: 5.4, y: 5.4 }, { x: 5.4, y: -5.4 }, { x: -3.9, y: -5.4 }, { x: -5.4, y: -3.9 }, { x: -5.4, y: 3.9 }, { x: -3.9, y: 5.4 }]} />
        <silkscreentext text="{NAME}" pcbX="0mm" pcbY="6.2mm" anchorAlignment="center" fontSize="1mm" />
        <courtyardrect pcbX="0mm" pcbY="0mm" width="13.3mm" height="11mm" />
      </footprint>}
      /* 3D body (imports/lib/cad-mesh.ts) at the p.1 maxima, can Ø10.5 × 10.5 mm on the 10.5 mm
         base plate, terminals to the 12.0 mm span. Colours: judged from the FT p.1 product photo
         (bare aluminium can, black base plate, black minus half on the top). Visual only. */
      cadModel={{ objUrl: vChip({ d: 10.5, l: 10.5, a: 10.5, tip: 12, w: 0.9, can: 0xc4c3c2, base: 0x1a1a1a, minus: 0x161618 }) }}
      {...props}
    />
  )
}
