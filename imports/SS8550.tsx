import type { TransistorProps } from "@tscircuit/props"

// JCST (Jiangsu Changjiang) SS8550 — PNP, SOT-23, hFE rank H 200–350 marked Y2, JLC C8542
// ("SS8550 Y2 (RANGE:200-350)"). Pin numbering per the maker's sheet (issue A, Apr 2011,
// p.1): 1 BASE, 2 EMITTER, 3 COLLECTOR. The sheet publishes no package outline and no land
// pattern, so the land is the raw `tsci import --jlcpcb C8542` EasyEDA/LCSC land (the one
// JLC assembles this part on): pads 1.0 × 0.65 mm, rows 2.0 mm apart, pins 1–2 at 1.9 mm
// pitch. It covers the TO-236AB foot as Nexperia dimensions it (H_E 2.1–2.5 mm, so tips
// at ±1.25 max; BAT54C sheet p.5) with 0.25 mm of toe.
// Orientation: pins 1 and 2 on +x, pin 3 on −x — the standard top view turned 90° CCW,
// not mirrored. The land is asymmetric, so it fixes the part's orientation on its own.
const pinLabels = {
  pin1: ["B", "base"],
  pin2: ["E", "emitter"],
  pin3: ["C", "collector"]
} as const

export const SS8550 = (props: Omit<TransistorProps, "type">) => {
  return (
    <transistor
      type="pnp"
      pinLabels={pinLabels}
      supplierPartNumbers={{
  "jlcpcb": [
    "C8542"
  ]
}}
      manufacturerPartNumber="SS8550"
      footprint={<footprint>
        <smtpad portHints={["pin1"]} pcbX="0.999998mm" pcbY="-0.94996mm" width="0.999998mm" height="0.6500114mm" shape="rect" />
<smtpad portHints={["pin2"]} pcbX="0.999998mm" pcbY="0.94996mm" width="0.999998mm" height="0.6500114mm" shape="rect" />
<smtpad portHints={["pin3"]} pcbX="-0.999998mm" pcbY="0mm" width="0.999998mm" height="0.6500114mm" shape="rect" />
<silkscreenpath route={[{"x":0.726211400000011,"y":1.5262098000000606},{"x":-0.726211400000011,"y":1.5262098000000606},{"x":-0.726211400000011,"y":0.49458879999997407}]} />
<silkscreenpath route={[{"x":0.726211400000011,"y":-1.5262097999999469},{"x":-0.726211400000011,"y":-1.5262097999999469},{"x":-0.726211400000011,"y":-0.49458879999997407}]} />
<silkscreenpath route={[{"x":0.726211400000011,"y":0.45539659999997184},{"x":0.726211400000011,"y":-0.45539659999985815}]} />
<silkscreentext text="{NAME}" pcbX="0.0254mm" pcbY="2.524mm" anchorAlignment="center" fontSize="1mm" />
<courtyardoutline outline={[{"x":-1.748600000000124,"y":1.774000000000001},{"x":1.7993999999998778,"y":1.774000000000001},{"x":1.7993999999998778,"y":-1.774000000000001},{"x":-1.748600000000124,"y":-1.774000000000001},{"x":-1.748600000000124,"y":1.774000000000001}]} />
      </footprint>}
      cadModel={{
        objUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C8542.obj?uuid=d777607a152f4f3aac9bb0d0c14ed6fd",
        stepUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C8542.step?uuid=d777607a152f4f3aac9bb0d0c14ed6fd",
        pcbRotationOffset: 180,
        modelOriginPosition: { x: 0.000012700000070253736, y: -0.000012699999956566899, z: 0.050795 },
      }}
      {...props}
    />
  )
}
