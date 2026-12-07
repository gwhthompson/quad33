import type { ChipProps } from "tscircuit"
import { pinAttributesFromManifest } from "../../boards/tscircuit/pin-requirements"

const pinLabels = {
  pin1: ["OUT1"],
  pin2: ["NC1"],
  pin3: ["SENSE"], // datasheet §5: must be tied to OUT (was unlabelled "pin3" — VIS-POWER-SUPPLY-10)
  pin4: ["6P4V2"],
  pin5: ["6P4V1"],
  pin6: ["3P2V"],
  pin7: ["GND"],
  pin8: ["1P6V"],
  pin9: ["0P8V"],
  pin10: ["0P4V"],
  pin11: ["0P2V"],
  pin12: ["0P1V"],
  pin13: ["EN"],
  pin14: ["NR"],
  pin15: ["IN1"],
  pin16: ["IN2"],
  pin17: ["NC2"],
  pin18: ["NC3"],
  pin19: ["NC4"],
  pin20: ["OUT2"],
  pin21: ["EP"]
} as const

// Schematic symbol arrangement (VIS-POWER-SUPPLY-11, 2026-08-06 audit):
// inputs left / outputs right / grounds down — the default numeric order put
// OUT1 and OUT2 (one node) on opposite sides and the inputs on the right.
//
// The bottom row carries ONLY the pins that are strapped to GND on this board:
// GND, EP and the three ANY-OUT bits that program 15 V (6P4V1 + 6P4V2 + 0P8V
// + the 1.4 V floor). The five ANY-OUT bits left OPEN (3P2V, 1P6V, 0P4V, 0P2V,
// 0P1V) sit on the top row with the NCs, so "which straps set the voltage" is
// answerable by looking at the symbol instead of by tracing ten near-identical
// stubs — the audit's actual complaint. Order within each row is descending
// weight, EXCEPT that GND is deliberately the CENTRE pin of the five. The
// auto-placed ground symbol anchors on the centre of the bottom strap rail
// (= the chip's centre x); with GND at the row's left end that centre fell on
// pin 5 (6P4V1), so an unbroken lead ran from a voltage-programming strap into
// the ground stem. Binding an explicit GND netlabel ADDS a second symbol rather
// than moving the automatic one, so the fix has to be the pin order.
// Both rows are exhaustive: all 21 pins are present, so no pin can
// vanish from the sheet the way T1's secondary did (VIS-POWER-SUPPLY-1).
export const TPS7A4700RGWR = (props: ChipProps<typeof pinLabels>) => {
  return (
    <chip
      pinLabels={pinLabels}
      pinAttributes={pinAttributesFromManifest("TPS7A4700RGWR", {
        IN1: "power",
        IN2: "power",
        GND: "ground",
        EP: "ground",
      })}
      schPinArrangement={{
        leftSide: { pins: ["IN1", "IN2", "EN", "NR"], direction: "top-to-bottom" },
        rightSide: { pins: ["OUT1", "OUT2", "SENSE"], direction: "top-to-bottom" },
        bottomSide: {
          pins: ["EP", "6P4V1", "GND", "6P4V2", "0P8V"],
          direction: "left-to-right",
        },
        topSide: {
          pins: ["NC1", "NC2", "NC3", "NC4", "3P2V", "1P6V", "0P4V", "0P2V", "0P1V"],
          direction: "left-to-right",
        },
      }}
      supplierPartNumbers={{
  "jlcpcb": [
    "C114839"
  ]
}}
      manufacturerPartNumber="TPS7A4700RGWR"
      footprint={<footprint>
        <smtpad portHints={["pin1"]} pcbX="-2.4684990000000653mm" pcbY="1.3000990000000456mm" width="1.0869929999999999mm" height="0.3640074mm" shape="rect" />
<smtpad portHints={["pin2"]} pcbX="-2.4684990000000653mm" pcbY="0.6501130000001467mm" width="1.0869929999999999mm" height="0.3640074mm" shape="rect" />
<smtpad portHints={["pin3"]} pcbX="-2.4684990000000653mm" pcbY="0.00012700000002041634mm" width="1.0869929999999999mm" height="0.3640074mm" shape="rect" />
<smtpad portHints={["pin4"]} pcbX="-2.4684990000000653mm" pcbY="-0.6498589999999922mm" width="1.0869929999999999mm" height="0.3640074mm" shape="rect" />
<smtpad portHints={["pin5"]} pcbX="-2.4684990000000653mm" pcbY="-1.2998450000000048mm" width="1.0869929999999999mm" height="0.3640074mm" shape="rect" />
<smtpad portHints={["pin6"]} pcbX="-1.3000990000000456mm" pcbY="-2.4684989999999516mm" width="0.3640074mm" height="1.0869929999999999mm" shape="rect" />
<smtpad portHints={["pin7"]} pcbX="-0.6501130000001467mm" pcbY="-2.4684989999999516mm" width="0.3640074mm" height="1.0869929999999999mm" shape="rect" />
<smtpad portHints={["pin8"]} pcbX="-0.00012700000002041634mm" pcbY="-2.4684989999999516mm" width="0.3640074mm" height="1.0869929999999999mm" shape="rect" />
<smtpad portHints={["pin9"]} pcbX="0.6498589999999922mm" pcbY="-2.4684989999999516mm" width="0.3640074mm" height="1.0869929999999999mm" shape="rect" />
<smtpad portHints={["pin10"]} pcbX="1.2998449999998911mm" pcbY="-2.4684989999999516mm" width="0.3640074mm" height="1.0869929999999999mm" shape="rect" />
<smtpad portHints={["pin11"]} pcbX="2.4684989999999516mm" pcbY="-1.2998450000000048mm" width="1.0869929999999999mm" height="0.3640074mm" shape="rect" />
<smtpad portHints={["pin12"]} pcbX="2.4684989999999516mm" pcbY="-0.6498589999999922mm" width="1.0869929999999999mm" height="0.3640074mm" shape="rect" />
<smtpad portHints={["pin13"]} pcbX="2.4684989999999516mm" pcbY="0.00012700000002041634mm" width="1.0869929999999999mm" height="0.3640074mm" shape="rect" />
<smtpad portHints={["pin14"]} pcbX="2.4684989999999516mm" pcbY="0.6501130000001467mm" width="1.0869929999999999mm" height="0.3640074mm" shape="rect" />
<smtpad portHints={["pin15"]} pcbX="2.4684989999999516mm" pcbY="1.3000990000000456mm" width="1.0869929999999999mm" height="0.3640074mm" shape="rect" />
<smtpad portHints={["pin16"]} pcbX="1.2998449999998911mm" pcbY="2.4684990000000653mm" width="0.3640074mm" height="1.0869929999999999mm" shape="rect" />
<smtpad portHints={["pin17"]} pcbX="0.6498589999999922mm" pcbY="2.4684990000000653mm" width="0.3640074mm" height="1.0869929999999999mm" shape="rect" />
<smtpad portHints={["pin18"]} pcbX="-0.00012700000002041634mm" pcbY="2.4684990000000653mm" width="0.3640074mm" height="1.0869929999999999mm" shape="rect" />
<smtpad portHints={["pin19"]} pcbX="-0.6501130000001467mm" pcbY="2.4684990000000653mm" width="0.3640074mm" height="1.0869929999999999mm" shape="rect" />
<smtpad portHints={["pin20"]} pcbX="-1.3000990000000456mm" pcbY="2.4684990000000653mm" width="0.3640074mm" height="1.0869929999999999mm" shape="rect" />
<smtpad portHints={["pin21"]} pcbX="-0.00012700000002041634mm" pcbY="0.00012700000002041634mm" width="3.1500064mm" height="3.1500064mm" shape="rect" />
<silkscreenpath route={[{"x":1.672335999999973,"y":2.576347400000145},{"x":2.576042599999937,"y":2.576347400000145},{"x":2.576042599999937,"y":1.6726662000000942}]} />
<silkscreenpath route={[{"x":1.672335999999973,"y":-2.57606799999985},{"x":2.576042599999937,"y":-2.57606799999985},{"x":2.576042599999937,"y":-1.672386799999913}]} />
<silkscreenpath route={[{"x":-1.6726916000000074,"y":2.576347400000145},{"x":-2.5763728000000583,"y":2.576347400000145},{"x":-2.5763728000000583,"y":1.6726662000000942}]} />
<silkscreenpath route={[{"x":-1.6726916000000074,"y":-2.57606799999985},{"x":-2.5763728000000583,"y":-2.57606799999985},{"x":-2.5763728000000583,"y":-1.672386799999913}]} />
{/* Refdes outside the courtyard (ACC-POWER-SUPPLY-7: U1 shipped with no
    refdes silk; the CAM placer only relocates, never synthesizes). */}
<silkscreentext text="{NAME}" pcbX="0mm" pcbY="3.9mm" fontSize="1mm" />
<courtyardoutline outline={[{"x":-3.6283270000001266,"y":3.2727270000000317},{"x":3.2724729999997635,"y":3.2727270000000317},{"x":3.2724729999997635,"y":-3.2470730000000003},{"x":-3.6283270000001266,"y":-3.2470730000000003},{"x":-3.6283270000001266,"y":3.2727270000000317}]} />
      </footprint>}
      cadModel={{
        objUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C114839.obj",
        stepUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C114839.step",
        pcbRotationOffset: 0,
        modelOriginPosition: { x: 0, y: 0, z: -0.02 },
      }}
      {...props}
    />
  )
}