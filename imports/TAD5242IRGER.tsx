import type { ChipProps } from "tscircuit"

const pinLabels = {
  pin1: ["DREG"],
  pin2: ["BCLK"],
  pin3: ["FSYNC"],
  pin4: ["MD6"],
  pin5: ["DIN"],
  pin6: ["IOVDD"],
  pin7: ["MD1"],
  pin8: ["MD2"],
  pin9: ["MD3"],
  pin10: ["MD4"],
  pin11: ["GPO"],
  pin12: ["MD5"],
  pin13: ["MD0"],
  pin14: ["VSSA1"],
  pin15: ["VSSA2"],
  pin16: ["VSSA3"],
  pin17: ["VSSA4"],
  pin18: ["VSSA5"],
  pin19: ["OUT1M"],
  pin20: ["OUT1P"],
  pin21: ["OUT2P"],
  pin22: ["OUT2M"],
  pin23: ["AVDD"],
  pin24: ["VREF"],
  pin25: ["EP"],
  pin26: ["A1"],
  pin27: ["A2"],
  pin28: ["A3"],
  pin29: ["A4"]
} as const

export const TAD5242IRGER = (props: ChipProps<typeof pinLabels>) => {
  return (
    <chip
      pinLabels={pinLabels}
      supplierPartNumbers={{
  "jlcpcb": [
    "C42414591"
  ]
}}
      manufacturerPartNumber="TAD5242IRGER"
      footprint={<footprint>
        <smtpad portHints={["pin1"]} pcbX="-1.8999200000000656mm" pcbY="1.244854000000032mm" width="0.5999987999999999mm" height="0.24000459999999998mm" shape="rect" />
<smtpad portHints={["pin2"]} pcbX="-1.8999200000000656mm" pcbY="0.7442200000000412mm" width="0.5999987999999999mm" height="0.24000459999999998mm" shape="rect" />
<smtpad portHints={["pin3"]} pcbX="-1.8999200000000656mm" pcbY="0.2438399999999774mm" width="0.5999987999999999mm" height="0.24000459999999998mm" shape="rect" />
<smtpad portHints={["pin4"]} pcbX="-1.8999200000000656mm" pcbY="-0.2565399999999727mm" width="0.5999987999999999mm" height="0.24000459999999998mm" shape="rect" />
<smtpad portHints={["pin5"]} pcbX="-1.8999200000000656mm" pcbY="-0.7543800000000829mm" width="0.5999987999999999mm" height="0.24000459999999998mm" shape="rect" />
<smtpad portHints={["pin6"]} pcbX="-1.8999200000000656mm" pcbY="-1.254760000000033mm" width="0.5999987999999999mm" height="0.24000459999999998mm" shape="rect" />
<smtpad portHints={["pin7"]} pcbX="-1.2539980000002515mm" pcbY="-1.8999199999999519mm" width="0.24000459999999998mm" height="0.5999987999999999mm" shape="rect" />
<smtpad portHints={["pin8"]} pcbX="-0.7564120000000685mm" pcbY="-1.8999199999999519mm" width="0.24000459999999998mm" height="0.5999987999999999mm" shape="rect" />
<smtpad portHints={["pin9"]} pcbX="-0.2560320000002321mm" pcbY="-1.8999199999999519mm" width="0.24000459999999998mm" height="0.5999987999999999mm" shape="rect" />
<smtpad portHints={["pin10"]} pcbX="0.2443479999999454mm" pcbY="-1.8999199999999519mm" width="0.24000459999999998mm" height="0.5999987999999999mm" shape="rect" />
<smtpad portHints={["pin11"]} pcbX="0.7447279999998955mm" pcbY="-1.8999199999999519mm" width="0.24000459999999998mm" height="0.5999987999999999mm" shape="rect" />
<smtpad portHints={["pin12"]} pcbX="1.2451079999997319mm" pcbY="-1.8999199999999519mm" width="0.24000459999999998mm" height="0.5999987999999999mm" shape="rect" />
<smtpad portHints={["pin13"]} pcbX="1.8999199999999519mm" pcbY="-1.25501399999996mm" width="0.5999987999999999mm" height="0.24000459999999998mm" shape="rect" />
<smtpad portHints={["pin14"]} pcbX="1.8999199999999519mm" pcbY="-0.7543800000000829mm" width="0.5999987999999999mm" height="0.24000459999999998mm" shape="rect" />
<smtpad portHints={["pin15"]} pcbX="1.8999199999999519mm" pcbY="-0.2565399999999727mm" width="0.5999987999999999mm" height="0.24000459999999998mm" shape="rect" />
<smtpad portHints={["pin16"]} pcbX="1.8999199999999519mm" pcbY="0.2438399999999774mm" width="0.5999987999999999mm" height="0.24000459999999998mm" shape="rect" />
<smtpad portHints={["pin17"]} pcbX="1.8999199999999519mm" pcbY="0.7442200000000412mm" width="0.5999987999999999mm" height="0.24000459999999998mm" shape="rect" />
<smtpad portHints={["pin18"]} pcbX="1.8999199999999519mm" pcbY="1.2445999999999913mm" width="0.5999987999999999mm" height="0.24000459999999998mm" shape="rect" />
<smtpad portHints={["pin19"]} pcbX="1.2451079999997319mm" pcbY="1.8999199999999519mm" width="0.24000459999999998mm" height="0.5999987999999999mm" shape="rect" />
<smtpad portHints={["pin20"]} pcbX="0.7447279999998955mm" pcbY="1.8999199999999519mm" width="0.24000459999999998mm" height="0.5999987999999999mm" shape="rect" />
<smtpad portHints={["pin21"]} pcbX="0.2443479999999454mm" pcbY="1.8999199999999519mm" width="0.24000459999999998mm" height="0.5999987999999999mm" shape="rect" />
<smtpad portHints={["pin22"]} pcbX="-0.2560320000002321mm" pcbY="1.8999199999999519mm" width="0.24000459999999998mm" height="0.5999987999999999mm" shape="rect" />
<smtpad portHints={["pin23"]} pcbX="-0.7564120000000685mm" pcbY="1.8999199999999519mm" width="0.24000459999999998mm" height="0.5999987999999999mm" shape="rect" />
<smtpad portHints={["pin24"]} pcbX="-1.2539980000002515mm" pcbY="1.8999199999999519mm" width="0.24000459999999998mm" height="0.5999987999999999mm" shape="rect" />
<smtpad portHints={["pin25"]} pcbX="0.0005079999999679785mm" pcbY="0mm" width="2.0999958mm" height="2.0999958mm" shape="rect" />
<smtpad portHints={["pin26"]} pcbX="-1.7249140000000125mm" pcbY="1.7249140000000125mm" width="0.25001219999999996mm" height="0.25001219999999996mm" shape="rect" />
<smtpad portHints={["pin27"]} pcbX="-1.7249140000000125mm" pcbY="-1.7249140000000125mm" width="0.25001219999999996mm" height="0.25001219999999996mm" shape="rect" />
<smtpad portHints={["pin28"]} pcbX="1.7249139999997851mm" pcbY="-1.7249140000000125mm" width="0.25001219999999996mm" height="0.25001219999999996mm" shape="rect" />
<smtpad portHints={["pin29"]} pcbX="1.7249139999997851mm" pcbY="1.7249140000000125mm" width="0.25001219999999996mm" height="0.25001219999999996mm" shape="rect" />
<silkscreenpath route={[{"x":-1.6354298000001108,"y":2.133676199999968},{"x":-1.8058384000000842,"y":2.133676199999968},{"x":-2.1649944000000687,"y":1.772996199999966},{"x":-2.1649944000000687,"y":1.6459962000000132}]} />
{/* Pin-1 "1" as TEXT (verify-silk 2026-07-28): the chamfer path above is the
    one corner the CAM clip deleted on the shipped panel (TAU3 path_110) —
    text is never clipped, so orientation stays verifiable post-assembly. */}
<silkscreentext text="1" pcbX="-2.7mm" pcbY="2.7mm" anchorAlignment="center" fontSize="0.8mm" />
<silkscreenpath route={[{"x":1.620824799999923,"y":-2.1563584000000446},{"x":2.14406479999991,"y":-2.1563584000000446},{"x":2.14406479999991,"y":-1.6305783999998766}]} />
<silkscreenpath route={[{"x":-1.6303244000000632,"y":-2.1563584000000446},{"x":-2.1561298000001443,"y":-2.1563584000000446},{"x":-2.1561298000001443,"y":-1.6305783999998766}]} />
<silkscreenpath route={[{"x":1.620824799999923,"y":2.1438362000001234},{"x":2.14406479999991,"y":2.1438362000001234},{"x":2.14406479999991,"y":1.6206469999999626}]} />
<courtyardoutline outline={[{"x":-2.7889840000001414,"y":2.439480000000117},{"x":2.4354159999999183,"y":2.439480000000117},{"x":2.4354159999999183,"y":-2.454719999999952},{"x":-2.7889840000001414,"y":-2.454719999999952},{"x":-2.7889840000001414,"y":2.439480000000117}]} />
      </footprint>}
      cadModel={{
        objUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C42414591.obj?uuid=637b8bc6ba3641c2a14ace335a1712ac",
        stepUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C42414591.step?uuid=637b8bc6ba3641c2a14ace335a1712ac",
        pcbRotationOffset: 0,
        modelOriginPosition: { x: 0, y: 0, z: -0.02 },
      }}
      {...props}
    />
  )
}