import type { ChipProps } from "tscircuit"

// Nexperia BAT54C,215 — dual Schottky, common cathode, SOT23 (TO-236AB), JLC C37704.
// Pins per the product data sheet (1 July 2022) Table 2 p.1: 1 A1 (anode, diode 1),
// 2 A2 (anode, diode 2), 3 K (common cathode K1/K2). A <chip>, not a <diode>: a
// two-terminal <diode> cannot carry the third pin.
// Pads are Nexperia's reflow footprint, not the EasyEDA land: Fig. 6 p.6 (sot023_fr) —
// three 0.6 × 0.7 mm lands (0.7 along the lead), pins 1–2 at 1.9 mm pitch, rows 2.0 mm
// apart; paste 0.5 × 0.6. (EasyEDA's C37704 land is 1.07 × 0.6 mm on a 2.47 mm row span.)
// Orientation is the EasyEDA one: pins 1 and 2 on +x, pin 3 on −x — Fig. 5 p.5's top view
// turned 90° CCW, not mirrored. The land is asymmetric, so it fixes orientation on its own.
// Body 2.8–3.0 × 1.2–1.4 mm, 0.9–1.1 mm high (Fig. 5 p.5).
const pinLabels = {
  pin1: ["A1"],
  pin2: ["A2"],
  pin3: ["K"]
} as const

export const BAT54C = (props: ChipProps<typeof pinLabels>) => {
  return (
    <chip
      pinLabels={pinLabels}
      supplierPartNumbers={{
  "jlcpcb": [
    "C37704"
  ]
}}
      manufacturerPartNumber="BAT54C,215"
      footprint={<footprint>
        <smtpad portHints={["pin1"]} pcbX="1mm" pcbY="-0.95mm" width="0.7mm" height="0.6mm" shape="rect" />
<smtpad portHints={["pin2"]} pcbX="1mm" pcbY="0.95mm" width="0.7mm" height="0.6mm" shape="rect" />
<smtpad portHints={["pin3"]} pcbX="-1mm" pcbY="0mm" width="0.7mm" height="0.6mm" shape="rect" />
<silkscreenpath route={[{"x":0.876,"y":1.536},{"x":-0.876,"y":1.536},{"x":-0.876,"y":0.495}]} />
<silkscreenpath route={[{"x":0.876,"y":-1.536},{"x":-0.876,"y":-1.536},{"x":-0.876,"y":-0.495}]} />
<silkscreenpath route={[{"x":0.876,"y":0.455},{"x":0.876,"y":-0.455}]} />
<silkscreentext text="{NAME}" pcbX="0mm" pcbY="2.5mm" anchorAlignment="center" fontSize="1mm" />
<courtyardrect pcbX="0mm" pcbY="0mm" width="3.3mm" height="3.5mm" />
      </footprint>}
      cadModel={{
        objUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C37704.obj?uuid=cefd4596db214da394d9632b2b88f8f2",
        stepUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C37704.step?uuid=cefd4596db214da394d9632b2b88f8f2",
        pcbRotationOffset: 90,
        modelOriginPosition: { x: 0.000012699999956566899, y: 0, z: 0 },
      }}
      {...props}
    />
  )
}
