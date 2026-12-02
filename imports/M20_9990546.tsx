import type { ConnectorProps } from "@tscircuit/props"

// Chassis-loom output header (J2 on the PSU). Functional names match the PCB
// silkscreen (power-supply.circuit.tsx:695-705 — 0V / HT+ / 0V / LED / 0V,
// pin1 south through pin5 north): the schematic rendered bare pin numbers, so
// the 15 V rail was indistinguishable from 0 V on the page
// (VIS-POWER-SUPPLY-9, 2026-08-06 audit). pin1..pin5 remain valid selectors,
// so the board's `connections` and hand-routed traces are unaffected.
const pinLabels = {
  pin1: ["GND1"],
  pin2: ["HT2"],
  pin3: ["GND2"],
  pin4: ["LED"],
  pin5: ["GND3"]
} as const

export const M20_9990546 = (props: ConnectorProps) => {
  return (
    <connector
      pinLabels={pinLabels}
      supplierPartNumbers={{
  "jlcpcb": [
    "C3328227"
  ]
}}
      manufacturerPartNumber="M20_9990546"
      footprint={<footprint insertionDirection="from_above">
        <platedhole  portHints={["pin1"]} pcbX="-5.08mm" pcbY="0mm" outerDiameter="1.6999966mm" holeDiameter="1.1000232mm" shape="circle" />
<platedhole  portHints={["pin2"]} pcbX="-2.54mm" pcbY="0mm" outerDiameter="1.6999966mm" holeDiameter="1.1000232mm" shape="circle" />
<platedhole  portHints={["pin3"]} pcbX="-0mm" pcbY="0mm" outerDiameter="1.6999966mm" holeDiameter="1.1000232mm" shape="circle" />
<platedhole  portHints={["pin4"]} pcbX="2.54mm" pcbY="0mm" outerDiameter="1.6999966mm" holeDiameter="1.1000232mm" shape="circle" />
<platedhole  portHints={["pin5"]} pcbX="5.08mm" pcbY="0mm" outerDiameter="1.6999966mm" holeDiameter="1.1000232mm" shape="circle" />
<silkscreenpath route={[{"x":6.349999999999909,"y":1.2700000000000955},{"x":6.349999999999909,"y":-1.2699999999999818},{"x":-6.350000000000023,"y":-1.2699999999999818},{"x":-6.350000000000023,"y":1.2700000000000955},{"x":6.349999999999909,"y":1.2700000000000955}]} />
<silkscreenpath route={[{"x":-3.7864796000001206,"y":1.2700000000000955},{"x":-3.7864796000001206,"y":-1.2699999999999818}]} />
<silkscreentext text="{NAME}" pcbX="-0.0127mm" pcbY="2.27mm" anchorAlignment="center" fontSize="1mm" />
<courtyardoutline outline={[{"x":-6.625400000000013,"y":1.5200000000000955},{"x":6.599999999999909,"y":1.5200000000000955},{"x":6.599999999999909,"y":-1.5453999999999724},{"x":-6.625400000000013,"y":-1.5453999999999724},{"x":-6.625400000000013,"y":1.5200000000000955}]} />
      </footprint>}
      cadModel={{
        objUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C3328227.obj?uuid=6331f645d89e4b919bdba0cb4f3544ce",
        stepUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C3328227.step?uuid=6331f645d89e4b919bdba0cb4f3544ce",
        pcbRotationOffset: 0,
        modelOriginPosition: { x: 0, y: 0, z: -0.000005999999999950489 },
      }}
      {...props}
    />
  )
}