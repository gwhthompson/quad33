import type { FuseProps } from "@tscircuit/props"

export const A_0031_8201 = (props: FuseProps) => {
  return (
    <fuse
      supplierPartNumbers={{
  "jlcpcb": [
    "C3204125"
  ]
}}
      manufacturerPartNumber="A_0031_8201"
      footprint={<footprint>
        <platedhole  portHints={["pin1"]} pcbX="-11.249914mm" pcbY="0mm" outerDiameter="1.999996mm" holeDiameter="1.3000228mm" shape="circle" />
<platedhole  portHints={["pin2"]} pcbX="11.249914mm" pcbY="0mm" outerDiameter="1.999996mm" holeDiameter="1.3000228mm" shape="circle" />
<silkscreenpath route={[{"x":-11.299977399999989,"y":1.2301220000000512},{"x":-11.299977399999989,"y":5.399989199999936}]} />
<silkscreenpath route={[{"x":11.299977399999989,"y":-1.2301219999999375},{"x":11.299977399999989,"y":-5.399989199999936},{"x":-11.299977399999989,"y":-5.399989199999936},{"x":-11.299977399999989,"y":-1.2301219999999375}]} />
<silkscreenpath route={[{"x":-11.299977399999989,"y":5.399989199999936},{"x":11.299977399999989,"y":5.399989199999936},{"x":11.299977399999989,"y":1.2301220000000512}]} />
<silkscreentext text="{NAME}" pcbX="0.0127mm" pcbY="6.4102mm" anchorAlignment="center" fontSize="1mm" />
<courtyardoutline outline={[{"x":-12.543600000000083,"y":5.660200000000145},{"x":12.56899999999996,"y":5.660200000000145},{"x":12.56899999999996,"y":-5.660199999999918},{"x":-12.543600000000083,"y":-5.660199999999918},{"x":-12.543600000000083,"y":5.660200000000145}]} />
      </footprint>}
      cadModel={{
        objUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C3204125.obj?uuid=da21c1e8158849c99dd2e829d7645fbb",
        stepUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C3204125.step?uuid=da21c1e8158849c99dd2e829d7645fbb",
        pcbRotationOffset: 0,
        modelOriginPosition: { x: 0, y: -0.004999999999999893, z: -0.000008000000000230045 },
      }}
      {...props}
    />
  )
}