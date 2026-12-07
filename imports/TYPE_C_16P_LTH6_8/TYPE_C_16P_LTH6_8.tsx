import type { ConnectorProps } from "@tscircuit/props"

// SHELL-LEG HOLES MUST STAY PILL SLOTS — do not "fix" the JLCDFM short-slot /
// slot-width warnings by converting to round holes. Tried 2026-08-03 (Ø0.80
// rounds): a probe coupon (disc-adapter carrier + Ø0.8/Ø1.2 replica
// at an engineered 0.60 mm gap) proved JLC's tht-to-smd check counts ANY
// standalone plated hole with its own pad — round legs would grade Danger
// against C63/R56/R57 (0.57-0.64 mm) AND against this connector's own GND pads
// (0.27 mm, intrinsic to the manufacturer land pattern → unfixable). Slots are
// excluded from that check (4 rounds of reports + the coupon control). The two
// slot Warnings (short-slot 0.3 W×4, slot-width 0.61 W×4) are this connector's
// floor.

// Second alias on each signal pin = USB-C receptacle function (schematic-side
// readability).
// Mechanical A/B row names stay FIRST (streamer.tsx connections + the
// pin-requirements manifest address the A/B names). Footprint untouched —
// the pill-slot geometry is frozen and coupon-verified (see block above).
const pinLabels = {
  pin1: ["EH4"],
  pin2: ["EH2"],
  pin3: ["EH3"],
  pin4: ["EH1"],
  pin5: ["B1", "GND3"],
  pin6: ["B4", "VBUS3"],
  pin7: ["B5", "CC2"],
  pin8: ["B6", "DP2"],
  pin9: ["B7", "DM2"],
  pin10: ["B8", "SBU2"],
  pin11: ["B9", "VBUS4"],
  pin12: ["A12", "GND2"],
  pin13: ["A9", "VBUS2"],
  pin14: ["A8", "SBU1"],
  pin15: ["A7", "DM1"],
  pin16: ["A6", "DP1"],
  pin17: ["A5", "CC1"],
  pin18: ["A4", "VBUS1"],
  pin19: ["B12", "GND4"],
  pin20: ["A1", "GND1"]
} as const

// Schematic symbol arrangement. Default was the
// numeric split pin1-10 west / pin11-20 east, which interleaved the four shell
// tabs, the four GND pins and the six live signals in mechanical order and put
// the widest labels (the four VBUS + two SBU dummy nets) hard against the SoC
// side. Here the six live signals face EAST toward the SoC, the six deliberately
// unused pins face WEST into open sheet, and GND + shell run along the bottom.
// Addressed by the functional aliases so the arrangement reads as USB, not as
// pad numbers; `showPinAliases` prints both names on the symbol.
const schPinArrangement = {
  // Only the four DATA pins face east toward the SoC. Everything else is
  // arranged for LABEL geometry: the six unused VBUS/SBU pins carry ~20-char
  // dummy-net names whose label box is ~0.25 tall, and chip pin pitch is a
  // fixed 0.2 — so any two of them on adjacent pins overprint no matter where
  // the connector sits. Interleaving them with GND and shell pins (whose rail
  // symbols are tiny) gives every wide name 0.4 of pitch. CC1/CC2 drop to the
  // bottom face so their 5.1k pull-downs sit south of J2 rather than in the
  // narrow corridor between J2 and U1's five-pin west face.
  leftSide: {
    pins: ["VBUS1", "GND1", "VBUS2", "GND2", "VBUS3", "GND3",
           "VBUS4", "GND4", "SBU1", "EH1", "SBU2", "EH2"],
    direction: "top-to-bottom",
  },
  rightSide: {
    pins: ["DP1", "DM1", "DP2", "DM2"],
    direction: "top-to-bottom",
  },
  bottomSide: {
    pins: ["CC1", "CC2", "EH3", "EH4"],
    direction: "left-to-right",
  },
} as const

export const TYPE_C_16P_LTH6_8 = (props: ConnectorProps) => {
  return (
    <connector
      pinLabels={pinLabels}
      schWidth={3.2}
      schHeight={2.6}
      showPinAliases
      schPinArrangement={schPinArrangement as any}
      supplierPartNumbers={{
  "jlcpcb": [
    "C5187468"
  ]
}}
      manufacturerPartNumber="TYPE_C_16P_LTH6_8"
      footprint={<footprint insertionDirection="from_above">
        <hole pcbX="3.7500559999999723mm" pcbY="0mm" diameter="0.7999983999999999mm" solderMaskMargin="0.148mm" />
<hole pcbX="-3.7500559999999723mm" pcbY="0mm" diameter="0.5999987999999999mm" solderMaskMargin="0.148mm" />
<platedhole  portHints={["pin4"]} pcbX="2.400045999999975mm" pcbY="-2.1501100000000406mm" holeWidth="0.9095994000000001mm" holeHeight="0.6095999999999999mm" outerWidth="1.499997mm" outerHeight="1.1999975999999999mm" shape="pill" solderMaskMargin="0.06mm" />
<platedhole  portHints={["pin2"]} pcbX="-2.400045999999975mm" pcbY="-2.1501100000000406mm" holeWidth="0.9095994000000001mm" holeHeight="0.6095999999999999mm" outerWidth="1.499997mm" outerHeight="1.1999975999999999mm" shape="pill" solderMaskMargin="0.06mm" />
<platedhole  portHints={["pin3"]} pcbX="2.400045999999975mm" pcbY="2.1501100000000406mm" holeWidth="0.9095994000000001mm" holeHeight="0.6095999999999999mm" outerWidth="1.499997mm" outerHeight="1.1999975999999999mm" shape="pill" solderMaskMargin="0.06mm" />
<platedhole  portHints={["pin1"]} pcbX="-2.400045999999975mm" pcbY="2.1501100000000406mm" holeWidth="0.9095994000000001mm" holeHeight="0.6095999999999999mm" outerWidth="1.499997mm" outerHeight="1.1999975999999999mm" shape="pill" solderMaskMargin="0.06mm" />
<smtpad portHints={["pin5"]} pcbX="2.74980400000004mm" pcbY="-0.8651240000000371mm" width="0.29999939999999997mm" height="0.8700007999999998mm" shape="rect" />
<smtpad portHints={["pin6"]} pcbX="1.2499339999999393mm" pcbY="-0.8651240000000371mm" width="0.29999939999999997mm" height="0.8700007999999998mm" shape="rect" />
<smtpad portHints={["pin7"]} pcbX="0.7498080000001437mm" pcbY="-0.8651240000000371mm" width="0.29999939999999997mm" height="0.8700007999999998mm" shape="rect" />
<smtpad portHints={["pin8"]} pcbX="0.2499360000000479mm" pcbY="-0.8651240000000371mm" width="0.29999939999999997mm" height="0.8700007999999998mm" shape="rect" />
<smtpad portHints={["pin9"]} pcbX="-0.25018999999997504mm" pcbY="-0.8651240000000371mm" width="0.29999939999999997mm" height="0.8700007999999998mm" shape="rect" />
<smtpad portHints={["pin10"]} pcbX="-0.7500619999999572mm" pcbY="-0.8651240000000371mm" width="0.29999939999999997mm" height="0.8700007999999998mm" shape="rect" />
<smtpad portHints={["pin11"]} pcbX="-1.2501879999998664mm" pcbY="-0.8651240000000371mm" width="0.29999939999999997mm" height="0.8700007999999998mm" shape="rect" />
<smtpad portHints={["pin12"]} pcbX="2.74980400000004mm" pcbY="0.8648699999999963mm" width="0.29999939999999997mm" height="0.8700007999999998mm" shape="rect" />
<smtpad portHints={["pin13"]} pcbX="1.2499339999999393mm" pcbY="0.8648699999999963mm" width="0.29999939999999997mm" height="0.8700007999999998mm" shape="rect" />
<smtpad portHints={["pin14"]} pcbX="0.7498080000001437mm" pcbY="0.8648699999999963mm" width="0.29999939999999997mm" height="0.8700007999999998mm" shape="rect" />
<smtpad portHints={["pin15"]} pcbX="0.2499360000000479mm" pcbY="0.8648699999999963mm" width="0.29999939999999997mm" height="0.8700007999999998mm" shape="rect" />
<smtpad portHints={["pin16"]} pcbX="-0.25018999999997504mm" pcbY="0.8648699999999963mm" width="0.29999939999999997mm" height="0.8700007999999998mm" shape="rect" />
<smtpad portHints={["pin17"]} pcbX="-0.7500619999999572mm" pcbY="0.8648699999999963mm" width="0.29999939999999997mm" height="0.8700007999999998mm" shape="rect" />
<smtpad portHints={["pin18"]} pcbX="-1.2501879999998664mm" pcbY="0.8648699999999963mm" width="0.29999939999999997mm" height="0.8700007999999998mm" shape="rect" />
<smtpad portHints={["pin19"]} pcbX="-2.7500579999999673mm" pcbY="-0.8651240000000371mm" width="0.29999939999999997mm" height="0.8700007999999998mm" shape="rect" />
<smtpad portHints={["pin20"]} pcbX="-2.7500579999999673mm" pcbY="0.8648699999999963mm" width="0.29999939999999997mm" height="0.8700007999999998mm" shape="rect" />
<silkscreenpath route={[{"x":3.2139382000000296,"y":-1.651050800000121},{"x":4.571898400000009,"y":-1.651050800000121},{"x":4.571898400000009,"y":1.5239491999999473},{"x":4.571898400000009,"y":1.6509491999999},{"x":4.571898400000009,"y":1.6509491999999},{"x":3.2139382000000296,"y":1.6509491999999}]} />
<silkscreenpath route={[{"x":-3.214141400000017,"y":1.6509491999999},{"x":-4.572101599999996,"y":1.6509491999999},{"x":-4.572101599999996,"y":1.3969491999998809}]} />
<silkscreenpath route={[{"x":1.5858489999999392,"y":1.6509491999999},{"x":-1.5860521999999264,"y":1.6509491999999}]} />
<silkscreenpath route={[{"x":-1.5860521999999264,"y":-1.651050800000121},{"x":1.5858489999999392,"y":-1.651050800000121}]} />
<silkscreenpath route={[{"x":-4.572101599999996,"y":1.5239491999999473},{"x":-4.572101599999996,"y":-1.651050800000121},{"x":-3.214141400000017,"y":-1.651050800000121}]} />
<courtyardoutline outline={[{"x":-4.829112000000009,"y":2.4087459999998373},{"x":4.814887999999996,"y":2.4087459999998373},{"x":4.814887999999996,"y":-2.383854000000156},{"x":-4.829112000000009,"y":-2.383854000000156},{"x":-4.829112000000009,"y":2.4087459999998373}]} />
      </footprint>}
      cadModel={{
        // Local-asset imports emit a bare fs path into circuit.json (Bun file
        // loader), which no viewer can fetch — keep these as URLs.
        objUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C5187468.obj",
        stepUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C5187468.step",
        pcbRotationOffset: 0,
        modelOriginPosition: { x: 0, y: 0, z: -3.550002 },
      }}
      {...props}
    />
  )
}