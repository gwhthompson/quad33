// TPSM82912RDUR — the 2 A sibling of TPSM82913RDUR (same TI datasheet SLVSGJ4C,
// same RDU B0QFN-28 4.5×5.5 package, same pinout, integrated 2.2 µH inductor).
// Swapped in 2026-08-23 (ADR-028 Amendment 1): C5987117 (82913) sat at ZERO JLC
// stock with a pre-order queue; C22456640 (82912) live 13 / MOQ 1 the same day.
// Design load is 120 mA cont / 375 mA peak -
// 6 % of the 2 A rating. Footprint below is the 82913 import verbatim: the
// EasyEDA C22456640 package (B0QFN-28_L5.5-W4.5-P0.50-TL) has a byte-identical
// 28-pad table and the same 3D-model uuid (checked 2026-08-23 against
// easyeda.com/api/products/C22456640/components). Revert = restore the
// TPSM82913RDUR import and import it in streamer.tsx when 82913 restocks.
import type { ChipProps } from "tscircuit"

const pinLabels = {
  pin1: ["PGND13"],
  pin2: ["PGND12"],
  pin3: ["PGND11"],
  pin4: ["SW"],
  pin5: ["PGND10"],
  pin6: ["PGND9"],
  pin7: ["PGND8"],
  pin8: ["PGND7"],
  pin9: ["PGND6"],
  pin10: ["VOUT7"],
  pin11: ["VOUT6"],
  pin12: ["VOUT5"],
  pin13: ["VOUT3"],
  pin14: ["VOUT2"],
  pin15: ["VOUT4"],
  pin16: ["PGND5"],
  pin17: ["PGND4"],
  pin18: ["VIN"],
  pin19: ["PG"],
  pin20: ["PSNS"],
  pin21: ["NR_SS"],
  pin22: ["FB"],
  pin23: ["SCONF"],
  pin24: ["EN_SYNC"],
  pin25: ["PGND3"],
  pin26: ["PGND1"],
  pin27: ["VOUT1"],
  pin28: ["PGND2"]
} as const

// Schematic symbol arrangement (VIS-TAPE-ADAPTER-1, 2026-08-06 audit): the
// default numeric layout interleaved left/right labels on 9 of 14 rows
// (symbol body narrower than the label pair). Control/input pins left, output
// + sense pins right, all 13 PGND lands along the bottom; schWidth wide
// enough that no left/right label pair shares ink. SW floats by design
// (integrated-inductor module) — kept on the left under the inputs.
export const TPSM82912RDUR = (props: ChipProps<typeof pinLabels>) => {
  return (
    <chip
      pinLabels={pinLabels}
      schWidth={6}
      schPinArrangement={{
        leftSide: {
          pins: ["VIN", "EN_SYNC", "SCONF", "NR_SS", "FB", "SW"],
          direction: "top-to-bottom",
        },
        rightSide: {
          pins: ["VOUT1", "VOUT2", "VOUT3", "VOUT4", "VOUT5", "VOUT6", "VOUT7", "PSNS", "PG"],
          direction: "top-to-bottom",
        },
        bottomSide: {
          pins: [
            "PGND1", "PGND2", "PGND3", "PGND4", "PGND5", "PGND6", "PGND7",
            "PGND8", "PGND9", "PGND10", "PGND11", "PGND12", "PGND13",
          ],
          direction: "left-to-right",
        },
      }}
      supplierPartNumbers={{
  "jlcpcb": [
    "C22456640"
  ]
}}
      manufacturerPartNumber="TPSM82912RDUR"
      footprint={<footprint>
        <smtpad portHints={["pin27"]} pcbX="0.7150861999998597mm" pcbY="-0.9750361500000508mm" width="1.1500103999999998mm" height="1.6500093999999998mm" shape="rect" />
<smtpad portHints={["pin26"]} pcbX="-0.7349998000000824mm" pcbY="-0.9750361500000508mm" width="1.1500103999999998mm" height="1.6500093999999998mm" shape="rect" />
<smtpad portHints={["pin28"]} pcbX="0.7150861999998597mm" pcbY="0.7249858499999391mm" width="1.1500103999999998mm" height="1.1500103999999998mm" shape="rect" />
<smtpad portHints={["pin25"]} pcbX="-0.7349998000000824mm" pcbY="0.7249858499999391mm" width="1.1500103999999998mm" height="1.1500103999999998mm" shape="rect" />
<smtpad portHints={["pin18"]} points={[{x: "2.4599645999998074mm", y: "1.63001324999982mm"}, {x: "1.740001599999914mm", y: "1.63001324999982mm"}, {x: "1.740001599999914mm", y: "0.8700706500000024mm"}, {x: "2.4599645999998074mm", y: "0.8700706500000024mm"}, {x: "2.4599645999998074mm", y: "1.120006649999823mm"}, {x: "2.1500083999998196mm", y: "1.120006649999823mm"}, {x: "2.1500083999998196mm", y: "1.3700188499999513mm"}, {x: "2.4599645999998074mm", y: "1.3700188499999513mm"}]} shape="polygon" solderPasteMargin={0} />
<smtpad portHints={["pin14"]} points={[{x: "2.4599645999998074mm", y: "-0.8699817499999654mm"}, {x: "1.740001599999914mm", y: "-0.8699817499999654mm"}, {x: "1.740001599999914mm", y: "-1.6299243500000102mm"}, {x: "2.4599645999998074mm", y: "-1.6299243500000102mm"}, {x: "2.4599645999998074mm", y: "-1.3799629500000492mm"}, {x: "2.1500083999998196mm", y: "-1.3799629500000492mm"}, {x: "2.1500083999998196mm", y: "-1.1299761500000614mm"}, {x: "2.4599645999998074mm", y: "-1.1299761500000614mm"}]} shape="polygon" solderPasteMargin={0} />
<smtpad portHints={["pin19"]} points={[{x: "2.4599645999998074mm", y: "2.030037849999985mm"}, {x: "1.5400273999999854mm", y: "2.030037849999985mm"}, {x: "1.5400273999999854mm", y: "2.950127449999968mm"}, {x: "1.800021799999854mm", y: "2.950127449999968mm"}, {x: "1.800021799999854mm", y: "2.6201560499998777mm"}, {x: "2.1400008000000525mm", y: "2.6201560499998777mm"}, {x: "2.1400008000000525mm", y: "2.2801008500000535mm"}, {x: "2.4599645999998074mm", y: "2.2801008500000535mm"}, {x: "2.4599645999998074mm", y: "2.2699916500000654mm"}]} shape="polygon" solderPasteMargin={0} />
<smtpad portHints={["pin13"]} points={[{x: "2.459989999999948mm", y: "-2.0300505499999417mm"}, {x: "1.5400273999999854mm", y: "-2.0300505499999417mm"}, {x: "1.5400273999999854mm", y: "-2.9501147500000116mm"}, {x: "1.800021799999854mm", y: "-2.9501147500000116mm"}, {x: "1.800021799999854mm", y: "-2.620168749999948mm"}, {x: "2.140026199999852mm", y: "-2.620168749999948mm"}, {x: "2.140026199999852mm", y: "-2.28011355000001mm"}, {x: "2.459989999999948mm", y: "-2.28011355000001mm"}, {x: "2.459989999999948mm", y: "-2.270004350000022mm"}]} shape="polygon" solderPasteMargin={0} />
<smtpad portHints={["pin24"]} pcbX="-1.0100818000001937mm" pcbY="2.600013849999982mm" width="0.25001219999999996mm" height="0.6999986mm" shape="rect" />
<smtpad portHints={["pin23"]} pcbX="-0.509955800000057mm" pcbY="2.600013849999982mm" width="0.25001219999999996mm" height="0.6999986mm" shape="rect" />
<smtpad portHints={["pin22"]} pcbX="-0.010083800000074916mm" pcbY="2.600013849999982mm" width="0.25001219999999996mm" height="0.6999986mm" shape="rect" />
<smtpad portHints={["pin21"]} pcbX="0.49004219999983434mm" pcbY="2.600013849999982mm" width="0.25001219999999996mm" height="0.6999986mm" shape="rect" />
<smtpad portHints={["pin20"]} pcbX="0.9899142000000438mm" pcbY="2.600013849999982mm" width="0.25001219999999996mm" height="0.6999986mm" shape="rect" />
<smtpad portHints={["pin17"]} pcbX="2.0899881999998797mm" pcbY="0.49994184999991376mm" width="0.6999986mm" height="0.25001219999999996mm" shape="rect" />
<smtpad portHints={["pin16"]} pcbX="2.0899881999998797mm" pcbY="0.00006985000004533504mm" width="0.6999986mm" height="0.25001219999999996mm" shape="rect" />
<smtpad portHints={["pin15"]} pcbX="2.0899881999998797mm" pcbY="-0.5000561499999776mm" width="0.6999986mm" height="0.25001219999999996mm" shape="rect" />
<smtpad portHints={["pin12"]} pcbX="0.9899142000000438mm" pcbY="-2.600128150000046mm" width="0.25001219999999996mm" height="0.6999986mm" shape="rect" />
<smtpad portHints={["pin11"]} pcbX="0.49004219999983434mm" pcbY="-2.600128150000046mm" width="0.25001219999999996mm" height="0.6999986mm" shape="rect" />
<smtpad portHints={["pin10"]} pcbX="-0.009829800000034083mm" pcbY="-2.600128150000046mm" width="0.25001219999999996mm" height="0.6999986mm" shape="rect" />
<smtpad portHints={["pin9"]} pcbX="-0.509955800000057mm" pcbY="-2.600128150000046mm" width="0.25001219999999996mm" height="0.6999986mm" shape="rect" />
<smtpad portHints={["pin8"]} pcbX="-1.0098278000000391mm" pcbY="-2.600128150000046mm" width="0.25001219999999996mm" height="0.6999986mm" shape="rect" />
<smtpad portHints={["pin7"]} points={[{x: "-2.4599392000001217mm", y: "-2.0300505499999417mm"}, {x: "-1.5399512000000186mm", y: "-2.0300505499999417mm"}, {x: "-1.5399512000000186mm", y: "-2.9501147500000116mm"}, {x: "-1.7999456000001146mm", y: "-2.9501147500000116mm"}, {x: "-1.7999456000001146mm", y: "-2.620168749999948mm"}, {x: "-2.1399500000001126mm", y: "-2.620168749999948mm"}, {x: "-2.1399500000001126mm", y: "-2.28016434999995mm"}, {x: "-2.4599392000001217mm", y: "-2.28016434999995mm"}, {x: "-2.4599392000001217mm", y: "-2.270004350000022mm"}]} shape="polygon" solderPasteMargin={0} />
<smtpad portHints={["pin6"]} points={[{x: "-2.4599646000001485mm", y: "-0.8699817499999654mm"}, {x: "-1.7400016000000278mm", y: "-0.8699817499999654mm"}, {x: "-1.7400016000000278mm", y: "-1.6299243500000102mm"}, {x: "-2.4599646000001485mm", y: "-1.6299243500000102mm"}, {x: "-2.4599646000001485mm", y: "-1.3799883499999623mm"}, {x: "-2.1500084000001607mm", y: "-1.3799883499999623mm"}, {x: "-2.1500084000001607mm", y: "-1.1299761500000614mm"}, {x: "-2.4599646000001485mm", y: "-1.1299761500000614mm"}]} shape="polygon" solderPasteMargin={0} />
<smtpad portHints={["pin5"]} pcbX="-2.1099017999999887mm" pcbY="-0.5000561499999776mm" width="0.6999986mm" height="0.25001219999999996mm" shape="rect" />
<smtpad portHints={["pin4"]} pcbX="-2.1099017999999887mm" pcbY="0.00006985000004533504mm" width="0.6999986mm" height="0.25001219999999996mm" shape="rect" />
<smtpad portHints={["pin3"]} pcbX="-2.1099017999999887mm" pcbY="0.49994184999991376mm" width="0.6999986mm" height="0.25001219999999996mm" shape="rect" />
<smtpad portHints={["pin2"]} points={[{x: "-2.459989999999948mm", y: "1.6299878500000204mm"}, {x: "-1.7400016000000278mm", y: "1.6299878500000204mm"}, {x: "-1.7400016000000278mm", y: "0.8699944499999219mm"}, {x: "-2.459989999999948mm", y: "0.8699944499999219mm"}, {x: "-2.459989999999948mm", y: "1.1199812500000235mm"}, {x: "-2.1500084000001607mm", y: "1.1199812500000235mm"}, {x: "-2.1500084000001607mm", y: "1.3699934500000381mm"}, {x: "-2.459989999999948mm", y: "1.3699934500000381mm"}]} shape="polygon" solderPasteMargin={0} />
<smtpad portHints={["pin1"]} points={[{x: "-2.459989999999948mm", y: "2.0299870499999315mm"}, {x: "-1.540002000000186mm", y: "2.0299870499999315mm"}, {x: "-1.540002000000186mm", y: "2.949975049999921mm"}, {x: "-1.7999964000000546mm", y: "2.949975049999921mm"}, {x: "-1.7999964000000546mm", y: "2.619978250000031mm"}, {x: "-2.1400008000000525mm", y: "2.619978250000031mm"}, {x: "-2.1400008000000525mm", y: "2.279999249999946mm"}, {x: "-2.459989999999948mm", y: "2.279999249999946mm"}, {x: "-2.459989999999948mm", y: "2.2699916500000654mm"}]} shape="polygon" solderPasteMargin={0} />
<silkscreenpath route={[{"x":-1.9801332000000684,"y":2.799988049999911},{"x":-2.3100030000000515,"y":2.799988049999911}]} />
<silkscreenpath route={[{"x":-1.315135800000121,"y":2.799988049999911},{"x":-1.3598652000000584,"y":2.799988049999911}]} />
<silkscreenpath route={[{"x":1.3598905999999715,"y":2.799988049999911},{"x":1.2951205999999047,"y":2.799988049999911}]} />
<silkscreenpath route={[{"x":2.289987799999949,"y":2.717793649999976},{"x":2.289987799999949,"y":2.799988049999911},{"x":1.9801585999999816,"y":2.799988049999911}]} />
<silkscreenpath route={[{"x":1.9801585999999816,"y":-2.800000749999981},{"x":2.289987799999949,"y":-2.800000749999981},{"x":2.289987799999949,"y":-2.717857149999986}]} />
<silkscreenpath route={[{"x":1.2951205999999047,"y":-2.800000749999981},{"x":1.3598905999999715,"y":-2.800000749999981}]} />
<silkscreenpath route={[{"x":-1.3598144000001184,"y":-2.800000749999981},{"x":-1.31493260000002,"y":-2.800000749999981}]} />
<silkscreenpath route={[{"x":-2.3100030000000515,"y":-2.6739405499999975},{"x":-2.3100030000000515,"y":-2.800000749999981},{"x":-1.9800824000001285,"y":-2.800000749999981}]} />
<silkscreenpath route={[{"x":-2.3100030000000515,"y":2.799988049999911},{"x":-2.3100030000000515,"y":2.6739024499999005}]} />
<courtyardoutline outline={[{"x":-3.1693998000001784,"y":3.210185850000016},{"x":2.690000199999872,"y":3.210185850000016},{"x":2.690000199999872,"y":-3.1826141499999494},{"x":-3.1693998000001784,"y":-3.1826141499999494},{"x":-3.1693998000001784,"y":3.210185850000016}]} />
      </footprint>}
      cadModel={{
        objUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C22456640.obj?uuid=97ebe00aba2a428796010ada4b279de8",
        stepUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C22456640.step?uuid=97ebe00aba2a428796010ada4b279de8",
        pcbRotationOffset: 0,
        modelOriginPosition: { x: 0, y: 0, z: -0.02 },
      }}
      {...props}
    />
  )
}