import type { CapacitorProps } from "@tscircuit/props"

export const ECWFD2W474J = (props: Omit<CapacitorProps, "capacitance">) => {
  return (
    <capacitor
      capacitance="470nF"
      supplierPartNumbers={{
  "jlcpcb": [
    "C242110"
  ]
}}
      manufacturerPartNumber="ECWFD2W474J"
      footprint={<footprint>
        <platedhole  portHints={["pin1"]} pcbX="-7.50062mm" pcbY="0mm" outerDiameter="1.7999964mm" holeDiameter="1.1999976mm" shape="circle" />
<platedhole  portHints={["pin2"]} pcbX="7.50062mm" pcbY="0mm" outerDiameter="1.7999964mm" holeDiameter="1.1999976mm" shape="circle" />
<silkscreenpath route={[{"x":-8.750300000000038,"y":2.8999688000000106},{"x":8.750299999999925,"y":2.8999942000000374}]} />
<silkscreenpath route={[{"x":8.750299999999925,"y":2.8999688000000106},{"x":8.750299999999925,"y":-2.8999942000000374}]} />
<silkscreenpath route={[{"x":8.750299999999925,"y":-2.899968799999897},{"x":-8.750300000000038,"y":-2.8999942000000374}]} />
<silkscreenpath route={[{"x":-8.750300000000038,"y":-2.899968799999897},{"x":-8.750300000000038,"y":2.8999942000000374}]} />
<silkscreentext text="{NAME}" pcbX="0.0127mm" pcbY="3.8956mm" anchorAlignment="center" fontSize="1mm" />
<courtyardoutline outline={[{"x":-8.987600000000157,"y":3.1456000000000586},{"x":9.01299999999992,"y":3.1456000000000586},{"x":9.01299999999992,"y":-3.145599999999945},{"x":-8.987600000000157,"y":-3.145599999999945},{"x":-8.987600000000157,"y":3.1456000000000586}]} />
      </footprint>}
      cadModel={{
        objUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C242110.obj?uuid=0e7f04b1e8d94fd7ab5a756793090a10",
        stepUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C242110.step?uuid=0e7f04b1e8d94fd7ab5a756793090a10",
        pcbRotationOffset: 0,
        modelOriginPosition: { x: 0, y: 0, z: -0.5000069999999996 },
      }}
      {...props}
    />
  )
}