import type { ChipProps } from "tscircuit"

// Nexperia PESD12VL1BA — 12 V bidirectional ESD protection diode, SOD323 (SC-76),
// JLC C38558 (PESD12VL1BA,115). Fitted as a do-not-fit option on the amp card.
// Pins (Table 2 p.2): 1 K1, 2 K2 — two back-to-back cathodes, so the part has no polarity
// and either end may go to either net.
// Pads are Nexperia's reflow footprint, not the EasyEDA land: Fig. 9 p.8 (sod323_fr) —
// two 0.6 × 0.6 mm lands, 2.2 mm centre to centre; paste 0.5 × 0.5. (EasyEDA's C38558
// land is 0.985 × 0.49 mm at 2.235 mm.) Body D 1.6–1.8 × E 1.15–1.35 mm, H_D 2.3–2.7 mm
// tip to tip, A 0.8–1.1 mm high (Fig. 8 p.7).
const pinLabels = {
  pin1: ["pin1"],
  pin2: ["pin2"]
} as const

export const PESD12VL1BA = (props: ChipProps<typeof pinLabels>) => {
  return (
    <chip
      pinLabels={pinLabels}
      supplierPartNumbers={{
  "jlcpcb": [
    "C38558"
  ]
}}
      manufacturerPartNumber="PESD12VL1BA"
      footprint={<footprint>
        <smtpad portHints={["pin1"]} pcbX="-1.1mm" pcbY="0mm" width="0.6mm" height="0.6mm" shape="rect" />
<smtpad portHints={["pin2"]} pcbX="1.1mm" pcbY="0mm" width="0.6mm" height="0.6mm" shape="rect" />
<silkscreenpath route={[{"x":-0.55,"y":0.725},{"x":0.55,"y":0.725}]} />
<silkscreenpath route={[{"x":-0.55,"y":-0.725},{"x":0.55,"y":-0.725}]} />
<silkscreentext text="{NAME}" pcbX="0mm" pcbY="1.6mm" anchorAlignment="center" fontSize="1mm" />
<courtyardrect pcbX="0mm" pcbY="0mm" width="3.3mm" height="1.85mm" />
      </footprint>}
      cadModel={{
        objUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C38558.obj?uuid=f9eb3c564310447fa7e5a2d35bef3787",
        stepUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C38558.step?uuid=f9eb3c564310447fa7e5a2d35bef3787",
        pcbRotationOffset: 0,
        modelOriginPosition: { x: -0.000012700000070253736, y: -0.000012700000070253736, z: 0 },
      }}
      {...props}
    />
  )
}
