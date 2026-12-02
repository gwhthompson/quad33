import type { ChipProps } from "tscircuit"

// Pin names follow the OPA1656IDR convention (IN{1,2}_{POS,NEG}) — the
// datasheet's +/- prefixed names are not valid tscircuit pin labels.
// Pin 9 (EP, exposed thermal pad) MUST be tied to ground for thermal/EMI.
const pinLabels = {
  pin1: ["OUTA", "OUT1"],
  pin2: ["IN1_NEG"],
  pin3: ["IN1_POS"],
  pin4: ["V_NEG"],
  pin5: ["IN2_POS"],
  pin6: ["IN2_NEG"],
  pin7: ["OUTB", "OUT2"],
  pin8: ["V_POS"],
  pin9: ["EP"]
} as const

export const OPA2210IDRGR = (props: Omit<ChipProps<typeof pinLabels>, "pinAttributes">) => {
  return (
    <chip
      pinLabels={pinLabels}
      pinAttributes={{
        V_POS: { requiresPower: true },
        V_NEG: { requiresGround: true },
        EP:    { requiresGround: true },
      }}
      supplierPartNumbers={{
  "jlcpcb": [
    "C2866278"
  ]
}}
      manufacturerPartNumber="OPA2210IDRGR"
      footprint={<footprint>
        <smtpad portHints={["pin1"]} pcbX="-1.407414mm" pcbY="0.750062mm" width="0.7999984mm" height="0.2800096mm" shape="rect" />
<smtpad portHints={["pin2"]} pcbX="-1.407414mm" pcbY="0.249936mm" width="0.7999984mm" height="0.2800096mm" shape="rect" />
<smtpad portHints={["pin3"]} pcbX="-1.407414mm" pcbY="-0.249936mm" width="0.7999984mm" height="0.2800096mm" shape="rect" />
<smtpad portHints={["pin4"]} pcbX="-1.407414mm" pcbY="-0.750062mm" width="0.7999984mm" height="0.2800096mm" shape="rect" />
<smtpad portHints={["pin8"]} pcbX="1.407414mm" pcbY="0.750062mm" width="0.7999984mm" height="0.2800096mm" shape="rect" />
<smtpad portHints={["pin7"]} pcbX="1.407414mm" pcbY="0.249936mm" width="0.7999984mm" height="0.2800096mm" shape="rect" />
<smtpad portHints={["pin6"]} pcbX="1.407414mm" pcbY="-0.249936mm" width="0.7999984mm" height="0.2800096mm" shape="rect" />
<smtpad portHints={["pin5"]} pcbX="1.407414mm" pcbY="-0.750062mm" width="0.7999984mm" height="0.2800096mm" shape="rect" />
<smtpad portHints={["pin9"]} pcbX="0mm" pcbY="0mm" width="1.499997mm" height="2.3999952mm" shape="rect" />
<silkscreenpath route={[{"x":-1.5761462000000392,"y":1.5761970000000929},{"x":1.5763493999999127,"y":1.5761970000000929}]} />
<silkscreenpath route={[{"x":1.5763493999999127,"y":-1.576298599999859},{"x":-1.5761462000000392,"y":-1.576298599999859}]} />
<silkscreenpath route={[{"x":1.5763493999999127,"y":1.5761970000000929},{"x":1.5763493999999127,"y":1.1947652000000062}]} />
<silkscreenpath route={[{"x":1.5763493999999127,"y":-1.576298599999859},{"x":1.5763493999999127,"y":-1.194841399999973}]} />
<silkscreenpath route={[{"x":-1.5761462000000392,"y":1.5761970000000929},{"x":-1.5761462000000392,"y":1.1947652000000062}]} />
<silkscreenpath route={[{"x":-1.5761462000000392,"y":-1.576298599999859},{"x":-1.5761462000000392,"y":-1.194841399999973}]} />
<silkscreentext text="{NAME}" pcbX="-0.1651mm" pcbY="2.5748mm" anchorAlignment="center" fontSize="1mm" />
<courtyardoutline outline={[{"x":-2.3836000000000013,"y":1.8248000000000957},{"x":2.0534000000000106,"y":1.8248000000000957},{"x":2.0534000000000106,"y":-1.8248000000000957},{"x":-2.3836000000000013,"y":-1.8248000000000957},{"x":-2.3836000000000013,"y":1.8248000000000957}]} />
      </footprint>}
      cadModel={{
        objUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C2866278.obj?uuid=3e10f94a733347b9a043b7bede02f3b1",
        stepUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C2866278.step?uuid=3e10f94a733347b9a043b7bede02f3b1",
        pcbRotationOffset: 0,
        modelOriginPosition: { x: 0, y: 0, z: 0 },
      }}
      {...props}
    />
  )
}