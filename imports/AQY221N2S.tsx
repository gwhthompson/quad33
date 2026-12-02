import type { ChipProps } from "tscircuit"

// Panasonic AQY221N2S — PhotoMOS RF, 1 Form A (normally open), SOP 4-pin, JLC C425153.
// Pads start from Panasonic's recommended mounting pad: ASCTB156E 202206 p.5 "Recommended
// mounting pad (TOP VIEW)", tolerance ±0.1 — four pads 0.8 × 1.2 mm, 2.54 mm pitch, 6.0 mm
// between the pad-row centre lines, so the inner (heel) edges sit at ±2.4 mm. That heel
// and the 0.8 mm width are kept; each pad is extended OUTWARD to 2.0 mm long (outer edge
// ±4.4, centre ±3.4) so an iron can reach the toe for rework, the reason the leaded SOP
// was kept. Lead tips sit at ±3.4 ±0.2, so the toe is about
// 1.0 mm of bare pad. (EasyEDA's C425153 land is 0.9 × 2.0 mm on a 7.0 mm row span;
// copper-bbox IoU against it is 0.949.) Orientation is the EasyEDA one (pin 1 bottom-left,
// counter-clockwise from the top), matching p.5's external-dimensions top view with the
// index mark beside pin 1. Pins (p.5 schematic): 1 LED anode, 2 LED cathode, 3 and 4 the
// MOSFET output (bidirectional, AC/DC). Body 4.3 × 4.4 mm ±0.2, 6.8 ±0.4 mm tip to tip,
// 2.0 ±0.2 mm high (p.5).
const pinLabels = {
  pin1: ["LED_A"],
  pin2: ["LED_K"],
  pin3: ["LOAD_A"],
  pin4: ["LOAD_B"]
} as const

export const AQY221N2S = (props: ChipProps<typeof pinLabels>) => {
  return (
    <chip
      pinLabels={pinLabels}
      supplierPartNumbers={{
  "jlcpcb": [
    "C425153"
  ]
}}
      manufacturerPartNumber="AQY221N2S"
      footprint={<footprint>
        <smtpad portHints={["pin1"]} pcbX="-1.27mm" pcbY="-3.4mm" width="0.8mm" height="2mm" shape="rect" />
<smtpad portHints={["pin2"]} pcbX="1.27mm" pcbY="-3.4mm" width="0.8mm" height="2mm" shape="rect" />
<smtpad portHints={["pin3"]} pcbX="1.27mm" pcbY="3.4mm" width="0.8mm" height="2mm" shape="rect" />
<smtpad portHints={["pin4"]} pcbX="-1.27mm" pcbY="3.4mm" width="0.8mm" height="2mm" shape="rect" />
<silkscreenpath route={[{"x":-2.3,"y":-2.25},{"x":-2.3,"y":2.25}]} />
<silkscreenpath route={[{"x":2.3,"y":-2.25},{"x":2.3,"y":2.25}]} />
{/* Pin-1 mark: drawn by the board file as a silk dot beside pin 1, outside the body (JLC's
    marking). */}
<silkscreentext text="{NAME}" pcbX="0mm" pcbY="5.4mm" anchorAlignment="center" fontSize="1mm" />
<courtyardrect pcbX="0mm" pcbY="0mm" width="5mm" height="9.3mm" />
      </footprint>}
      cadModel={{
        objUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C425153.obj?uuid=2825dae6be8d4973bbe59a3d6aeaf026",
        stepUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C425153.step?uuid=2825dae6be8d4973bbe59a3d6aeaf026",
        pcbRotationOffset: 0,
        modelOriginPosition: { x: 0, y: -0.00012699999999199463, z: -0.049425 },
      }}
      {...props}
    />
  )
}
