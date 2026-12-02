import type { ChipProps } from "tscircuit"

const pinLabels = {
  pin1: ["GND1"],
  pin2: ["3V3"],
  pin3: ["EN"],
  pin4: ["IO4"],
  pin5: ["IO5"],
  pin6: ["IO6"],
  pin7: ["IO7"],
  pin8: ["IO15"],
  pin9: ["IO16"],
  pin10: ["IO17"],
  pin11: ["IO18"],
  pin12: ["IO8"],
  pin13: ["IO19"],
  pin14: ["IO20"],
  pin15: ["IO3"],
  pin16: ["IO46"],
  pin17: ["IO9"],
  pin18: ["IO10"],
  pin19: ["IO11"],
  pin20: ["IO12"],
  pin21: ["IO13"],
  pin22: ["IO14"],
  pin23: ["IO21"],
  pin24: ["IO47"],
  pin25: ["IO48"],
  pin26: ["IO45"],
  pin27: ["IO0"],
  pin28: ["IO35"],
  pin29: ["IO36"],
  pin30: ["IO37"],
  pin31: ["IO38"],
  pin32: ["IO39"],
  pin33: ["IO40"],
  pin34: ["IO41"],
  pin35: ["IO42"],
  pin36: ["RXD0"],
  pin37: ["TXD0"],
  pin38: ["IO2"],
  pin39: ["IO1"],
  pin40: ["GND2"],
  pin41: ["GND3"],
  pin42: ["GND4"],
  pin43: ["GND5"],
  pin44: ["GND6"],
  pin45: ["GND7"],
  pin46: ["GND8"],
  pin47: ["GND9"],
  pin48: ["GND10"],
  pin49: ["GND11"]
} as const

// Schematic symbol arrangement (the signal flow ran backwards). The default numeric split put pins 1-25 west
// and 26-49 east, which (a) landed the three I²S pins IO5/IO6/IO7 on the WEST
// face so they ran right-to-left into a DAC drawn to their east, and (b) piled
// eleven GND pins down the east face, walling off the corridor between the SoC
// and the DAC. Here: supplies + USB in on the west, the three I²S outputs alone
// on the east (so I²S reads left → right into U3), all eleven GNDs along the
// bottom, and the thirty unconnected GPIOs along the top where they document
// the module without crossing anything. All 49 pins are listed — core needs a
// complete arrangement.
const schPinArrangement = {
  leftSide: { pins: ["3V3", "EN", "IO0", "IO19", "IO20"], direction: "top-to-bottom" },
  rightSide: { pins: ["IO7", "IO6", "IO5"], direction: "top-to-bottom" },
  bottomSide: {
    pins: [
      "GND1", "GND2", "GND3", "GND4", "GND5", "GND6",
      "GND7", "GND8", "GND9", "GND10", "GND11",
    ],
    direction: "left-to-right",
  },
  topSide: {
    pins: [
      "IO1", "IO2", "TXD0", "RXD0", "IO42", "IO41", "IO40", "IO39", "IO38",
      "IO37", "IO36", "IO35", "IO45", "IO48", "IO47", "IO21", "IO14", "IO13",
      "IO12", "IO11", "IO10", "IO9", "IO46", "IO3", "IO8", "IO18", "IO17",
      "IO16", "IO15", "IO4",
    ],
    direction: "left-to-right",
  },
} as const

export const ESP32_S3_WROOM_1_N16R8 = (props: ChipProps<typeof pinLabels>) => {
  return (
    <chip
      pinLabels={pinLabels}
      schWidth={6.6}
      schHeight={1.8}
      schPinArrangement={schPinArrangement as any}
      supplierPartNumbers={{
  "jlcpcb": [
    "C2913202"
  ]
}}
      manufacturerPartNumber="ESP32_S3_WROOM_1_N16R8"
      footprint={<footprint>
        <smtpad portHints={["pin1"]} pcbX="-8.750045999999998mm" pcbY="9.044952700000067mm" width="1.499997mm" height="0.8999982mm" shape="rect" />
<smtpad portHints={["pin2"]} pcbX="-8.750045999999998mm" pcbY="7.774952700000085mm" width="1.499997mm" height="0.8999982mm" shape="rect" />
<smtpad portHints={["pin3"]} pcbX="-8.750045999999998mm" pcbY="6.5049527000001035mm" width="1.499997mm" height="0.8999982mm" shape="rect" />
<smtpad portHints={["pin4"]} pcbX="-8.750045999999998mm" pcbY="5.234952700000122mm" width="1.499997mm" height="0.8999982mm" shape="rect" />
<smtpad portHints={["pin5"]} pcbX="-8.750045999999998mm" pcbY="3.96495270000014mm" width="1.499997mm" height="0.8999982mm" shape="rect" />
<smtpad portHints={["pin6"]} pcbX="-8.750045999999998mm" pcbY="2.6949527000000444mm" width="1.499997mm" height="0.8999982mm" shape="rect" />
<smtpad portHints={["pin7"]} pcbX="-8.750045999999998mm" pcbY="1.4249527000000626mm" width="1.499997mm" height="0.8999982mm" shape="rect" />
<smtpad portHints={["pin8"]} pcbX="-8.750045999999998mm" pcbY="0.15495270000008077mm" width="1.499997mm" height="0.8999982mm" shape="rect" />
<smtpad portHints={["pin9"]} pcbX="-8.750045999999998mm" pcbY="-1.115047299999901mm" width="1.499997mm" height="0.8999982mm" shape="rect" />
<smtpad portHints={["pin10"]} pcbX="-8.750045999999998mm" pcbY="-2.385047299999883mm" width="1.499997mm" height="0.8999982mm" shape="rect" />
<smtpad portHints={["pin11"]} pcbX="-8.750045999999998mm" pcbY="-3.6550472999998647mm" width="1.499997mm" height="0.8999982mm" shape="rect" />
<smtpad portHints={["pin12"]} pcbX="-8.750045999999998mm" pcbY="-4.9250472999998465mm" width="1.499997mm" height="0.8999982mm" shape="rect" />
<smtpad portHints={["pin13"]} pcbX="-8.750045999999998mm" pcbY="-6.195047299999942mm" width="1.499997mm" height="0.8999982mm" shape="rect" />
<smtpad portHints={["pin14"]} pcbX="-8.750045999999998mm" pcbY="-7.465047299999924mm" width="1.499997mm" height="0.8999982mm" shape="rect" />
<smtpad portHints={["pin15"]} pcbX="-6.985000000000014mm" pcbY="-8.74495330000002mm" width="0.8999982mm" height="1.499997mm" shape="rect" />
<smtpad portHints={["pin16"]} pcbX="-5.715000000000032mm" pcbY="-8.74495330000002mm" width="0.8999982mm" height="1.499997mm" shape="rect" />
<smtpad portHints={["pin17"]} pcbX="-4.44500000000005mm" pcbY="-8.74495330000002mm" width="0.8999982mm" height="1.499997mm" shape="rect" />
<smtpad portHints={["pin18"]} pcbX="-3.175000000000068mm" pcbY="-8.74495330000002mm" width="0.8999982mm" height="1.499997mm" shape="rect" />
<smtpad portHints={["pin19"]} pcbX="-1.9050000000000864mm" pcbY="-8.74495330000002mm" width="0.8999982mm" height="1.499997mm" shape="rect" />
<smtpad portHints={["pin20"]} pcbX="-0.6349999999999909mm" pcbY="-8.74495330000002mm" width="0.8999982mm" height="1.499997mm" shape="rect" />
<smtpad portHints={["pin21"]} pcbX="0.6349999999998772mm" pcbY="-8.74495330000002mm" width="0.8999982mm" height="1.499997mm" shape="rect" />
<smtpad portHints={["pin22"]} pcbX="1.904999999999859mm" pcbY="-8.74495330000002mm" width="0.8999982mm" height="1.499997mm" shape="rect" />
<smtpad portHints={["pin23"]} pcbX="3.174999999999841mm" pcbY="-8.74495330000002mm" width="0.8999982mm" height="1.499997mm" shape="rect" />
<smtpad portHints={["pin24"]} pcbX="4.44500000000005mm" pcbY="-8.74495330000002mm" width="0.8999982mm" height="1.499997mm" shape="rect" />
<smtpad portHints={["pin25"]} pcbX="5.715000000000032mm" pcbY="-8.74495330000002mm" width="0.8999982mm" height="1.499997mm" shape="rect" />
<smtpad portHints={["pin26"]} pcbX="6.985000000000014mm" pcbY="-8.714981299999863mm" width="0.8999982mm" height="1.499997mm" shape="rect" />
<smtpad portHints={["pin27"]} pcbX="8.750045999999998mm" pcbY="-7.465047299999924mm" width="1.499997mm" height="0.8999982mm" shape="rect" />
<smtpad portHints={["pin28"]} pcbX="8.750045999999998mm" pcbY="-6.195047299999942mm" width="1.499997mm" height="0.8999982mm" shape="rect" />
<smtpad portHints={["pin29"]} pcbX="8.750045999999998mm" pcbY="-4.9250472999998465mm" width="1.499997mm" height="0.8999982mm" shape="rect" />
<smtpad portHints={["pin30"]} pcbX="8.750045999999998mm" pcbY="-3.6550472999998647mm" width="1.499997mm" height="0.8999982mm" shape="rect" />
<smtpad portHints={["pin31"]} pcbX="8.750045999999998mm" pcbY="-2.385047299999883mm" width="1.499997mm" height="0.8999982mm" shape="rect" />
<smtpad portHints={["pin32"]} pcbX="8.750045999999998mm" pcbY="-1.115047299999901mm" width="1.499997mm" height="0.8999982mm" shape="rect" />
<smtpad portHints={["pin33"]} pcbX="8.750045999999998mm" pcbY="0.15495270000008077mm" width="1.499997mm" height="0.8999982mm" shape="rect" />
<smtpad portHints={["pin34"]} pcbX="8.750045999999998mm" pcbY="1.4249527000000626mm" width="1.499997mm" height="0.8999982mm" shape="rect" />
<smtpad portHints={["pin35"]} pcbX="8.750045999999998mm" pcbY="2.6949527000000444mm" width="1.499997mm" height="0.8999982mm" shape="rect" />
<smtpad portHints={["pin36"]} pcbX="8.750045999999998mm" pcbY="3.96495270000014mm" width="1.499997mm" height="0.8999982mm" shape="rect" />
<smtpad portHints={["pin37"]} pcbX="8.750045999999998mm" pcbY="5.234952700000122mm" width="1.499997mm" height="0.8999982mm" shape="rect" />
<smtpad portHints={["pin38"]} pcbX="8.750045999999998mm" pcbY="6.5049527000001035mm" width="1.499997mm" height="0.8999982mm" shape="rect" />
<smtpad portHints={["pin39"]} pcbX="8.750045999999998mm" pcbY="7.774952700000085mm" width="1.499997mm" height="0.8999982mm" shape="rect" />
<smtpad portHints={["pin40"]} pcbX="8.750045999999998mm" pcbY="9.044952700000067mm" width="1.499997mm" height="0.8999982mm" shape="rect" />
<smtpad portHints={["pin41"]} pcbX="-0.10007599999994454mm" pcbY="-0.07517129999985173mm" width="0.8999982mm" height="0.8999982mm" shape="rect" />
<smtpad portHints={["pin42"]} pcbX="-1.500124000000028mm" pcbY="-0.07517129999985173mm" width="0.8999982mm" height="0.8999982mm" shape="rect" />
<smtpad portHints={["pin43"]} pcbX="-2.9001719999999978mm" pcbY="-0.07517129999985173mm" width="0.8999982mm" height="0.8999982mm" shape="rect" />
<smtpad portHints={["pin44"]} pcbX="-2.9001719999999978mm" pcbY="2.724924700000088mm" width="0.8999982mm" height="0.8999982mm" shape="rect" />
<smtpad portHints={["pin45"]} pcbX="-1.500124000000028mm" pcbY="2.724924700000088mm" width="0.8999982mm" height="0.8999982mm" shape="rect" />
<smtpad portHints={["pin46"]} pcbX="-0.10007599999994454mm" pcbY="2.724924700000088mm" width="0.8999982mm" height="0.8999982mm" shape="rect" />
<smtpad portHints={["pin47"]} pcbX="-0.10007599999994454mm" pcbY="1.324876700000118mm" width="0.8999982mm" height="0.8999982mm" shape="rect" />
<smtpad portHints={["pin48"]} pcbX="-2.9001719999999978mm" pcbY="1.324876700000118mm" width="0.8999982mm" height="0.8999982mm" shape="rect" />
<smtpad portHints={["pin49"]} pcbX="-1.500124000000028mm" pcbY="1.324876700000118mm" width="0.8999982mm" height="0.8999982mm" shape="rect" />
<silkscreenpath route={[{"x":7.297165999999947,"y":10.505351100000212},{"x":7.297165999999947,"y":15.38994890000015},{"x":5.061966000000098,"y":15.38994890000015}]} />
<silkscreenpath route={[{"x":5.265165999999795,"y":10.505351100000212},{"x":5.265165999999795,"y":15.38994890000015},{"x":2.4129999999998972,"y":15.38994890000015},{"x":2.4129999999998972,"y":13.230948900000158},{"x":-0.1270000000000664,"y":13.230948900000158},{"x":-0.1270000000000664,"y":15.38994890000015},{"x":-2.66700000000003,"y":15.38994890000015},{"x":-2.66700000000003,"y":13.230948900000158},{"x":-4.953000000000088,"y":13.230948900000158},{"x":-4.953000000000088,"y":15.38994890000015},{"x":-7.239000000000033,"y":15.38994890000015},{"x":-7.239000000000033,"y":11.706948900000157}]} />
<silkscreenpath route={[{"x":-9.000007400000186,"y":10.505351100000212},{"x":9.016999999999939,"y":10.505351100000212}]} />
<silkscreenpath route={[{"x":9.016999999999939,"y":9.726104500000133},{"x":9.016999999999939,"y":16.53294890000018}]} />
<silkscreenpath route={[{"x":7.666151799999966,"y":-8.994051099999865},{"x":9.016999999999939,"y":-8.994051099999865},{"x":9.016999999999939,"y":-8.14619909999999}]} />
<silkscreenpath route={[{"x":-9.000007400000186,"y":-8.14619909999999},{"x":-9.000007400000186,"y":-8.994051099999865},{"x":-7.66615180000008,"y":-8.994051099999865}]} />
<silkscreenpath route={[{"x":-9.000007400000186,"y":16.544963100000018},{"x":-9.000007400000186,"y":9.726104500000133}]} />
<silkscreenpath route={[{"x":9.000007400000072,"y":16.544963100000018},{"x":-9.000007400000186,"y":16.544963100000018}]} />
<courtyardoutline outline={[{"x":-9.7496000000001,"y":16.813352699999996},{"x":9.749599999999987,"y":16.813352699999996},{"x":9.749599999999987,"y":-9.74704729999985},{"x":-9.7496000000001,"y":-9.74704729999985},{"x":-9.7496000000001,"y":16.813352699999996}]} />
      </footprint>}
      cadModel={{
        objUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C2913202.obj?uuid=ff306e3ed51d4ebc94ebabcd1b4d8906",
        stepUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C2913202.step?uuid=ff306e3ed51d4ebc94ebabcd1b4d8906",
        pcbRotationOffset: 0,
        modelOriginPosition: { x: 0, y: -3.650479999999972, z: -0.01 },
      }}
      {...props}
    />
  )
}