import type { SwitchProps } from "@tscircuit/props"

const pinLabels = {
  pin1: ["A"],
  pin2: ["B"],
  pin3: ["C"],
  pin4: ["EH1"],
  pin5: ["EH2"],
  pin6: ["EH3"],
  pin7: ["EH4"]
} as const

export const MSS3_V_T_R = (props: Omit<SwitchProps, "type">) => {
  return (
    <switch
      type="spdt"
      pinLabels={pinLabels}
      supplierPartNumbers={{
  "jlcpcb": [
    "C495932"
  ]
}}
      manufacturerPartNumber="MSS3_V_T_R"
      footprint={<footprint>
        <hole pcbX="-1.49987mm" pcbY="-0.49999265mm" diameter="1.1000232mm" solderMaskMargin="0.148mm" />
<hole pcbX="1.500124mm" pcbY="-0.49999265mm" diameter="1.1000232mm" solderMaskMargin="0.148mm" />
<smtpad portHints={["pin4"]} pcbX="-3.683mm" pcbY="0.55004335mm" width="0.999998mm" height="0.7999984mm" shape="rect" />
<smtpad portHints={["pin5"]} pcbX="3.700018mm" pcbY="-1.55002865mm" width="0.999998mm" height="0.7999984mm" shape="rect" />
<smtpad portHints={["pin6"]} pcbX="3.683mm" pcbY="0.55004335mm" width="0.999998mm" height="0.7999984mm" shape="rect" />
<smtpad portHints={["pin1"]} pcbX="-2.249932mm" pcbY="1.20002935mm" width="0.6999986mm" height="1.499997mm" shape="rect" />
<smtpad portHints={["pin2"]} pcbX="0.750062mm" pcbY="1.20002935mm" width="0.6999986mm" height="1.499997mm" shape="rect" />
<smtpad portHints={["pin3"]} pcbX="2.249932mm" pcbY="1.20002935mm" width="0.6999986mm" height="1.499997mm" shape="rect" />
<smtpad portHints={["pin7"]} pcbX="-3.700018mm" pcbY="-1.55002865mm" width="0.999998mm" height="0.7999984mm" shape="rect" />
<silkscreenpath route={[{"x":3.399993199999926,"y":-0.918864049999911},{"x":3.399993199999926,"y":-0.0811212499999101}]} />
<silkscreenpath route={[{"x":0.7077455999999529,"y":-3.300012450000054},{"x":0.7077455999999529,"y":-1.7999900500000194}]} />
<silkscreenpath route={[{"x":2.007743000000005,"y":-3.300012450000054},{"x":0.7077455999999529,"y":-3.300012450000054}]} />
<silkscreenpath route={[{"x":2.007743000000005,"y":-1.7999900500000194},{"x":2.007743000000005,"y":-3.300012450000054}]} />
<silkscreenpath route={[{"x":-2.9688536000001022,"y":-1.7999900500000194},{"x":2.9688535999999885,"y":-1.7999900500000194}]} />
<silkscreenpath route={[{"x":-3.3999932000001536,"y":-0.0811212499999101},{"x":-3.3999932000001536,"y":-0.918864049999911}]} />
<silkscreenpath route={[{"x":-2.8311347999999725,"y":0.8000047500000846},{"x":-2.9518610000001217,"y":0.8000047500000846}]} />
<silkscreenpath route={[{"x":0.16885920000004262,"y":0.8000047500000846},{"x":-1.6688561999999365,"y":0.8000047500000846}]} />
<silkscreenpath route={[{"x":1.6688815999999633,"y":0.8000047500000846},{"x":1.331137799999965,"y":0.8000047500000846}]} />
<silkscreenpath route={[{"x":2.951861000000008,"y":0.8000047500000846},{"x":2.8311601999998857,"y":0.8000047500000846}]} />
<silkscreentext text="{NAME}" pcbX="0.0127mm" pcbY="2.93840735mm" anchorAlignment="center" fontSize="1mm" />
<courtyardoutline outline={[{"x":-4.441000000000031,"y":2.1884073500001477},{"x":4.466399999999908,"y":2.1884073500001477},{"x":4.466399999999908,"y":-3.569392649999827},{"x":-4.441000000000031,"y":-3.569392649999827},{"x":-4.441000000000031,"y":2.1884073500001477}]} />
      </footprint>}
      cadModel={{
        objUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C495932.obj?uuid=6ace87759515487999698f5c7a78f840",
        stepUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C495932.step?uuid=6ace87759515487999698f5c7a78f840",
        pcbRotationOffset: 0,
        modelOriginPosition: { x: 0.000012700000070253736, y: 0.4919910499998652, z: -0.0000010000000000287557 },
      }}
      {...props}
    />
  )
}