import type { CapacitorProps } from "@tscircuit/props"

// Panasonic EEE-FT series 47 µF / 25 V polar SMD aluminium electrolytic bulk cap.
// Registers as ftype=simple_capacitor with `polarized: true` so DRC knows
// pin1 is the anode (positive terminal) and silkscreen polarity markers
// resolve correctly.
type EEEFT1E470ARProps = Omit<CapacitorProps, "capacitance" | "manufacturerPartNumber" | "footprint" | "supplierPartNumbers" | "cadModel" | "polarized">

export const EEEFT1E470AR = (props: EEEFT1E470ARProps) => {
  return (
    <capacitor
      capacitance="47uF"
      polarized
      manufacturerPartNumber="EEEFT1E470AR"
      supplierPartNumbers={{ jlcpcb: ["C336270"] }}
      footprint={<footprint>
        <smtpad portHints={["pin1"]} pcbX="-2.1000720000000683mm" pcbY="0mm" width="2.7999944mm" height="1.0999978mm" shape="rect" />
<smtpad portHints={["pin2"]} pcbX="2.1000719999999546mm" pcbY="0mm" width="2.7999944mm" height="1.0999978mm" shape="rect" />
<silkscreenpath route={[{"x":2.659379999999828,"y":0.6070599999999331},{"x":2.659379999999828,"y":2.649220000000014},{"x":-1.3487400000000207,"y":2.649220000000014},{"x":-2.659379999999942,"y":1.34112000000016},{"x":-2.659379999999942,"y":0.6070599999999331}]} />
<silkscreenpath route={[{"x":2.6492199999999,"y":-0.6070600000000468},{"x":2.6492199999999,"y":-2.618739999999889},{"x":-1.371599999999944,"y":-2.618739999999889},{"x":-2.659379999999942,"y":-1.3309600000000046},{"x":-2.659379999999942,"y":-0.6070600000000468}]} />
<courtyardoutline outline={[{"x":-3.755200000000059,"y":2.8916000000000395},{"x":3.7551999999998316,"y":2.8916000000000395},{"x":3.7551999999998316,"y":-2.9424000000000206},{"x":-3.755200000000059,"y":-2.9424000000000206},{"x":-3.755200000000059,"y":2.8916000000000395}]} />
      </footprint>}
      cadModel={{
        objUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C336270.obj?uuid=f456c8d8d68c459ba60c1ae3a143feff",
        stepUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C336270.step?uuid=f456c8d8d68c459ba60c1ae3a143feff",
        pcbRotationOffset: 0,
        modelOriginPosition: { x: 0, y: 0, z: -0.1 },
      }}
      {...props}
    />
  )
}
