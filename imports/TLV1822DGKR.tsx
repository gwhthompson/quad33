import type { ChipProps } from "tscircuit"

// TI TLV1822DGKR — dual 40 V open-drain comparator, VSSOP-8 (DGK0008A), JLC C22450636.
// EasyEDA has no component for C22450636 (easyeda.com/api/products/C22450636/components
// returns 404, checked 2026-09-27), so this footprint is hand-built from TI's own drawing:
// SNOSDC8E p.61 EXAMPLE BOARD LAYOUT — 8 pads 1.4 × 0.45 mm, 0.65 mm pitch, 4.4 mm pad-row
// centre span, non-solder-mask-defined preferred. Orientation copies the EasyEDA land of
// the TLV1702AIDGKR fallback (C2870937, "VSSOP-8_L3.0-W3.0-P0.65-LS4.9-BL"): rows parallel
// to x, pin 1 bottom-left, counter-clockwise viewed from the top, so a TLV1702 swap is a
// change of part number only (TLV1702 p.5 pin table and p.30 land pattern: identical).
// Pin names per SNOSDC8E Table 4-2 p.4. Body 3.0 × 3.0 mm, 1.1 mm max height (p.60).
const pinLabels = {
  pin1: ["OUT1"],
  pin2: ["IN1_NEG"],
  pin3: ["IN1_POS"],
  pin4: ["V_NEG"],
  pin5: ["IN2_POS"],
  pin6: ["IN2_NEG"],
  pin7: ["OUT2"],
  pin8: ["V_POS"]
} as const

export const TLV1822DGKR = (props: Omit<ChipProps<typeof pinLabels>, "pinAttributes">) => {
  return (
    <chip
      pinLabels={pinLabels}
      pinAttributes={{
        V_POS: { requiresPower: true },
        V_NEG: { requiresGround: true },
      }}
      supplierPartNumbers={{
  "jlcpcb": [
    "C22450636"
  ]
}}
      manufacturerPartNumber="TLV1822DGKR"
      footprint={<footprint>
        <smtpad portHints={["pin1"]} pcbX="-0.975mm" pcbY="-2.2mm" width="0.45mm" height="1.4mm" shape="rect" />
<smtpad portHints={["pin2"]} pcbX="-0.325mm" pcbY="-2.2mm" width="0.45mm" height="1.4mm" shape="rect" />
<smtpad portHints={["pin3"]} pcbX="0.325mm" pcbY="-2.2mm" width="0.45mm" height="1.4mm" shape="rect" />
<smtpad portHints={["pin4"]} pcbX="0.975mm" pcbY="-2.2mm" width="0.45mm" height="1.4mm" shape="rect" />
<smtpad portHints={["pin5"]} pcbX="0.975mm" pcbY="2.2mm" width="0.45mm" height="1.4mm" shape="rect" />
<smtpad portHints={["pin6"]} pcbX="0.325mm" pcbY="2.2mm" width="0.45mm" height="1.4mm" shape="rect" />
<smtpad portHints={["pin7"]} pcbX="-0.325mm" pcbY="2.2mm" width="0.45mm" height="1.4mm" shape="rect" />
<smtpad portHints={["pin8"]} pcbX="-0.975mm" pcbY="2.2mm" width="0.45mm" height="1.4mm" shape="rect" />
<silkscreenpath route={[{"x":-1.576,"y":-1.071},{"x":-1.576,"y":1.071},{"x":1.576,"y":1.071},{"x":1.576,"y":-1.071},{"x":-1.576,"y":-1.071}]} />
{/* Pin-1 mark: drawn by the board file as a silk dot beside pin 1, outside the body (JLC's
    marking). */}
<silkscreentext text="{NAME}" pcbX="0mm" pcbY="3.7mm" anchorAlignment="center" fontSize="1mm" />
<courtyardrect pcbX="0mm" pcbY="0mm" width="3.6mm" height="6.3mm" />
      </footprint>}
      cadModel={{
        // No EasyEDA model exists for C22450636; the TLV1702 (C2870937) DGK model is the same package.
        objUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C2870937.obj?uuid=745f4a63f92f44b78c4ba3925feaa542",
        stepUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C2870937.step?uuid=745f4a63f92f44b78c4ba3925feaa542",
        pcbRotationOffset: 90,
        modelOriginPosition: { x: -0.000012700000070253736, y: 0, z: -0.149083 },
      }}
      {...props}
    />
  )
}
