// TE Connectivity 1-770166-0 — HEADER ASSEMBLY, 2 CKT, MINI UNIVERSAL MATE-N-LOK
// (J1 on the PSU). Replaces the WJ500V-5.08-2P screw terminal 2026-08-24; both
// imports stay (revert = re-point power-supply.circuit.tsx at WJ500V_5_08_2P).
//
// PROVENANCE: generated 2026-08-24 by `node_modules/.bin/tsci import --jlcpcb
// C211947`, run at the repo root. Footprint/silk/courtyard/cadModel blocks are
// the generator's output byte-for-byte — verified against TE customer drawing
// C-770166 rev M (22JUL2015) "RECOMMENDED LAYOUT FOR 1.57 THICK BOARD":
// Ø1.40±0.08 pin holes at 4.14 centres + Ø3.18 locating-boss hole 4.45 from the
// adjacent pin. The import's 4.1402 / 4.4498 reproduce both.
//
// HAND EDITS on top of the generated file (only these):
//   1. The generated <chip> is a <connector>, typed with ConnectorProps.
//   2. pinLabels pin1/pin2 -> L/N, below.
// The generated export name `A_1_770166_0` is KEPT (the importer prefixes "A_"
// to MPNs starting with a digit) — same convention as this board's F1 holder,
// imports/A_0031_8201.tsx.
import type { ConnectorProps } from "@tscircuit/props"

// Functional names match the PCB silkscreen — power-supply.circuit.tsx prints
// "L" and "N" on the north strip, each directly ABOVE its own pin (they used to
// flank the WJ500V body east/west, but this part's locating-boss hole occupies
// the east flank). Without them the schematic renders bare pin numbers and a
// loom installer cannot tell live from neutral (VIS-POWER-SUPPLY-9, 2026-08-06
// audit). Carried over from the WJ500V import this replaces.
//
// The L/N sense is NOT inherited — it is re-derived from the TE drawing. Its top
// view numbers the cavities 1 (far from the locating boss) and 2 (adjacent to
// it); the generated footprint agrees, pin2 being the pad 4.4498 from the Ø3.18
// hole. With pcbRotation 90deg the board places pin1 west at x=-39 (the straight
// vertical into F1.pin2 = the fused live leg) and pin2 east. So:
//   TE circuit 1 = L, TE circuit 2 = N, and the LOCATING BOSS IS ON THE NEUTRAL
//   SIDE — the keying fact the loom installer works from.
// pin1/pin2 remain valid selectors, so every trace/gate binding is unaffected.
const pinLabels = {
  pin1: ["L"],
  pin2: ["N"]
} as const

export const A_1_770166_0 = (props: ConnectorProps) => {
  return (
    <connector
      pinLabels={pinLabels}
      supplierPartNumbers={{
  "jlcpcb": [
    "C211947"
  ]
}}
      manufacturerPartNumber="A_1_770166_0"
      footprint={<footprint>
        <hole pcbX="0mm" pcbY="-4.8200119mm" diameter="3.1799784mm" solderMaskMargin="0.148mm" />
<platedhole  portHints={["pin1"]} pcbX="0mm" pcbY="3.7700141mm" outerDiameter="2.1999956mm" holeDiameter="1.3999972mm" shape="circle" />
<platedhole  portHints={["pin2"]} pcbX="0mm" pcbY="-0.3701859mm" outerDiameter="2.1999956mm" holeDiameter="1.3999972mm" shape="circle" />
<silkscreenpath route={[{"x":0.7414259999999331,"y":-3.200076099999933},{"x":2.7999944000000596,"y":-3.200076099999933},{"x":2.7999944000000596,"y":6.599904299999821},{"x":0.999998000000005,"y":6.649891499999853},{"x":0.999998000000005,"y":8.14988849999986},{"x":-0.999998000000005,"y":8.14988849999986}]} />
<silkscreenpath route={[{"x":0.8999982000000273,"y":6.649891499999853},{"x":-1.0999977999999828,"y":6.649891499999853}]} />
<silkscreenpath route={[{"x":-0.999998000000005,"y":8.14988849999986},{"x":-0.999998000000005,"y":6.649891499999853},{"x":-3.5499801999999363,"y":6.649891499999853},{"x":-3.5499801999999363,"y":5.699906099999907},{"x":-2.7999944000000596,"y":5.699906099999907},{"x":-2.7999944000000596,"y":2.4999124999999367},{"x":-3.5499801999999363,"y":2.4999124999999367},{"x":-3.5499801999999363,"y":1.549901699999964},{"x":-2.7999944000000596,"y":1.549901699999964},{"x":-2.7999944000000596,"y":-1.6500919000000067},{"x":-3.5499801999999363,"y":-1.6500919000000067},{"x":-3.5499801999999363,"y":-2.6000773000000663},{"x":-2.7999944000000596,"y":-2.6000773000000663},{"x":-2.7999944000000596,"y":-3.200076099999933},{"x":-1.4999970000000076,"y":-3.200076099999933},{"x":-0.7414259999999331,"y":-3.200076099999933}]} />
<silkscreentext text="{NAME}" pcbX="-0.3937mm" pcbY="9.1515141mm" anchorAlignment="center" fontSize="1mm" />
<courtyardoutline outline={[{"x":-3.8314000000000306,"y":8.401514099999872},{"x":3.0440000000000964,"y":8.401514099999872},{"x":3.0440000000000964,"y":-6.90668590000007},{"x":-3.8314000000000306,"y":-6.90668590000007},{"x":-3.8314000000000306,"y":8.401514099999872}]} />
      </footprint>}
      cadModel={{
        objUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C211947.obj?uuid=f8a1027edaa4476a92fb0970b9f1376c",
        stepUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C211947.step?uuid=f8a1027edaa4476a92fb0970b9f1376c",
        pcbRotationOffset: 0,
        modelOriginPosition: { x: -0.005007099999948084, y: -1.7109029999999668, z: -0.4500080000000004 },
      }}
      {...props}
    />
  )
}