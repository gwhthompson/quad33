import type { CapacitorProps } from "@tscircuit/props"

export const CL31A226KAHNNNE = (props: Omit<CapacitorProps, "capacitance">) => {
  return (
    <capacitor
      capacitance="22uF"
      supplierPartNumbers={{
  "jlcpcb": [
    "C12891"
  ]
}}
      manufacturerPartNumber="CL31A226KAHNNNE"
      footprint={<footprint>
        <smtpad portHints={["pin2"]} pcbX="1.5925799999998844mm" pcbY="0mm" width="1.4850109999999999mm" height="1.7279873999999997mm" shape="rect" />
<smtpad portHints={["pin1"]} pcbX="-1.592579999999998mm" pcbY="0mm" width="1.4850109999999999mm" height="1.7279873999999997mm" shape="rect" />
<silkscreenpath route={[{"x":2.4111966000000393,"y":1.0926064000000224},{"x":0.9262109999999666,"y":1.0926064000000224}]} />
<silkscreenpath route={[{"x":0.9262109999999666,"y":-1.0926063999999087},{"x":2.4111966000000393,"y":-1.0926063999999087}]} />
<silkscreenpath route={[{"x":2.5635965999999826,"y":-0.9402063999999655},{"x":2.5635965999999826,"y":0.9402063999999655}]} />
<silkscreenpath route={[{"x":-2.411196600000153,"y":1.0926064000000224},{"x":-0.9262109999999666,"y":1.0926064000000224}]} />
<silkscreenpath route={[{"x":-0.9262109999999666,"y":-1.0926063999999087},{"x":-2.411196600000153,"y":-1.0926063999999087}]} />
<silkscreenpath route={[{"x":-2.5635966000000963,"y":-0.9402063999999655},{"x":-2.5635966000000963,"y":0.9402063999999655}]} />
<silkscreenpath route={[{"x":2.4111966000000393,"y":-1.092606399999795},{"x":2.5189596734527413,"y":-1.0479694734526674},{"x":2.5635965999999826,"y":-0.9402063999999655}]} />
<silkscreenpath route={[{"x":2.5635965999999826,"y":0.9402063999999655},{"x":2.5189596734527413,"y":1.0479694734527811},{"x":2.4111966000000393,"y":1.092606399999795}]} />
<silkscreenpath route={[{"x":-2.411196600000153,"y":-1.092606399999795},{"x":-2.518959673452855,"y":-1.0479694734526674},{"x":-2.5635966000000963,"y":-0.9402063999999655}]} />
<silkscreenpath route={[{"x":-2.5635966000000963,"y":0.9402063999999655},{"x":-2.518959673452855,"y":1.0479694734527811},{"x":-2.411196600000153,"y":1.092606399999795}]} />
<courtyardoutline outline={[{"x":-2.815400000000068,"y":1.342200000000048},{"x":2.815399999999954,"y":1.342200000000048},{"x":2.815399999999954,"y":-1.3421999999999343},{"x":-2.815400000000068,"y":-1.3421999999999343},{"x":-2.815400000000068,"y":1.342200000000048}]} />
      </footprint>}
      cadModel={{
        objUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C12891.obj?uuid=c6790e9475e1483991d2c64340b24e96",
        stepUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C12891.step?uuid=c6790e9475e1483991d2c64340b24e96",
        pcbRotationOffset: 0,
        modelOriginPosition: { x: 0, y: 0, z: -0.65 },
      }}
      {...props}
    />
  )
}