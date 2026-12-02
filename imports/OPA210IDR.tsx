import type { ChipProps } from "tscircuit"

// TI OPA210IDR — single 36 V precision op-amp, SOIC-8 (D0008A), JLC C2859316.
// Lands from TI's own drawing, SBOS924H (OPAx210, Rev. H) p.42 EXAMPLE BOARD LAYOUT D0008A
// (4214825/C): 8 pads 1.55 × 0.6 mm, 1.27 mm pitch, 5.4 mm pad-row centre span (dimension
// drawn centreline to centreline), non-solder-mask-defined preferred. The EasyEDA land for
// C2859316 (SOIC-8_L4.9-W3.9-P1.27-LS6.0) is 1.8 × 0.588 mm at a 5.2 mm span; TI's
// figures are used instead, and the EasyEDA orientation is kept (rows parallel to x, pin 1
// bottom-left, counter-clockwise from the top) so the 3D model still fits.
// Pin names per Table 5-1 p.4: 2 = -IN, 3 = +IN, 4 = V-, 6 = OUT, 7 = V+, and pins 1, 5
// and 8 are NC (no internal connection). Body 4.9 × 3.9 mm, 1.75 mm max height (p.41).
const pinLabels = {
  pin1: ["NC1"],
  pin2: ["IN_NEG"],
  pin3: ["IN_POS"],
  pin4: ["V_NEG"],
  pin5: ["NC2"],
  pin6: ["OUT"],
  pin7: ["V_POS"],
  pin8: ["NC3"]
} as const

export const OPA210IDR = (props: Omit<ChipProps<typeof pinLabels>, "pinAttributes">) => {
  return (
    <chip
      pinLabels={pinLabels}
      pinAttributes={{
        V_POS: { requiresPower: true },
        V_NEG: { requiresGround: true },
      }}
      supplierPartNumbers={{
  "jlcpcb": [
    "C2859316"
  ]
}}
      manufacturerPartNumber="OPA210IDR"
      footprint={<footprint>
        <smtpad portHints={["pin1"]} pcbX="-1.905mm" pcbY="-2.7mm" width="0.6mm" height="1.55mm" shape="rect" />
<smtpad portHints={["pin2"]} pcbX="-0.635mm" pcbY="-2.7mm" width="0.6mm" height="1.55mm" shape="rect" />
<smtpad portHints={["pin3"]} pcbX="0.635mm" pcbY="-2.7mm" width="0.6mm" height="1.55mm" shape="rect" />
<smtpad portHints={["pin4"]} pcbX="1.905mm" pcbY="-2.7mm" width="0.6mm" height="1.55mm" shape="rect" />
<smtpad portHints={["pin5"]} pcbX="1.905mm" pcbY="2.7mm" width="0.6mm" height="1.55mm" shape="rect" />
<smtpad portHints={["pin6"]} pcbX="0.635mm" pcbY="2.7mm" width="0.6mm" height="1.55mm" shape="rect" />
<smtpad portHints={["pin7"]} pcbX="-0.635mm" pcbY="2.7mm" width="0.6mm" height="1.55mm" shape="rect" />
<smtpad portHints={["pin8"]} pcbX="-1.905mm" pcbY="2.7mm" width="0.6mm" height="1.55mm" shape="rect" />
<silkscreenpath route={[{"x":-2.5,"y":-1.55},{"x":-2.5,"y":1.55},{"x":2.5,"y":1.55},{"x":2.5,"y":-1.55},{"x":-2.5,"y":-1.55}]} />
{/* Pin-1 mark: drawn by the board file as a silk dot beside pin 1, outside the body (JLC's
    marking). */}
<silkscreentext text="{NAME}" pcbX="0mm" pcbY="4.2mm" anchorAlignment="center" fontSize="1mm" />
<courtyardrect pcbX="0mm" pcbY="0mm" width="5.0mm" height="7.45mm" />
      </footprint>}
      cadModel={{
        objUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C2859316.obj?uuid=ec3b9f9b31a74655be3e55848dbee9c1",
        stepUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C2859316.step?uuid=ec3b9f9b31a74655be3e55848dbee9c1",
        pcbRotationOffset: 0,
        modelOriginPosition: { x: -0.000012700000070253736, y: 0, z: 0 },
      }}
      {...props}
    />
  )
}
