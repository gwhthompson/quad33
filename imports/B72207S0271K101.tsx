import type { ChipProps } from "tscircuit"

const pinLabels = {
  pin1: ["pin1"],
  pin2: ["pin2"]
} as const

export const B72207S0271K101 = (props: ChipProps<typeof pinLabels>) => {
  return (
    <chip
      pinLabels={pinLabels}
      pinAttributes={{
        pin1: { isPassive: true, requiresGround: false },
        pin2: { isPassive: true, requiresGround: false },
      }}
      supplierPartNumbers={{
  "jlcpcb": [
    "C125493"
  ]
}}
      manufacturerPartNumber="B72207S0271K101"
      footprint={<footprint>
        <platedhole  portHints={["pin1"]} pcbX="-2.49936mm" pcbY="1.699006mm" outerDiameter="1.499997mm" holeDiameter="0.9000236mm" shape="circle" />
<platedhole  portHints={["pin2"]} pcbX="2.49936mm" pcbY="-1.699006mm" outerDiameter="1.499997mm" holeDiameter="0.9000236mm" shape="circle" />
<silkscreenpath route={[{"x":1.7245075999999244,"y":-2.2999953999999434},{"x":-4.499838600000089,"y":-2.2999953999999434},{"x":-4.499864000000116,"y":-2.299969999999803}]} />
<silkscreenpath route={[{"x":-1.7244822000000113,"y":2.2999699999999166},{"x":4.499965599999996,"y":2.2999699999999166},{"x":4.499990999999909,"y":2.299995400000057},{"x":4.499990999999909,"y":-2.2999953999999434},{"x":3.2742124000000103,"y":-2.2999953999999434}]} />
<silkscreenpath route={[{"x":-4.499864000000116,"y":2.2999699999999166},{"x":-3.2742377999999235,"y":2.2999699999999166}]} />
<silkscreenpath route={[{"x":-4.499864000000116,"y":-2.299969999999803},{"x":-4.499864000000116,"y":2.2999699999999166}]} />
<silkscreentext text="{NAME}" pcbX="0mm" pcbY="3.4892mm" anchorAlignment="center" fontSize="1mm" />
<courtyardoutline outline={[{"x":-4.771200000000135,"y":2.7392000000000962},{"x":4.771199999999908,"y":2.7392000000000962},{"x":4.771199999999908,"y":-2.7645999999998594},{"x":-4.771200000000135,"y":-2.7645999999998594},{"x":-4.771200000000135,"y":2.7392000000000962}]} />
      </footprint>}
      cadModel={{
        objUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C125493.obj?uuid=1cc3d24bb05d462b82e1403fd40bf4fc",
        stepUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C125493.step?uuid=1cc3d24bb05d462b82e1403fd40bf4fc",
        pcbRotationOffset: 0,
        modelOriginPosition: { x: 0, y: 0, z: -6.0000100000000005 },
      }}
      {...props}
    />
  )
}