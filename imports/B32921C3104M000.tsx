// TDK (EPCOS) B32921C3104M000 — MKP X2 100 nF 305 VAC, 10 mm lead pitch (CX1 on
// the PSU). Replaces B32922C3104K189 (15 mm pitch) 2026-08-24; both imports stay
// (revert = re-point power-supply.circuit.tsx at B32922C3104K189).
//
// SAME SERIES, SAME DATASHEET: JLC serves one byte-identical PDF for both C#s
// (sha256 616d4ca5…c43f) — TDK "EMI Suppression Capacitors (MKP), Series/Type
// B32921C/D … B32928C/D, X2 / 305 V AC", June 2023. B32921 and B32922 differ only
// by lead spacing (datasheet p.2: 10 mm -> B32921 lead Ø0.6, 15 mm -> B32922
// lead Ø0.8, same Drawing 1 outline). Identical X2 class, 305 VAC / 310 VAC max
// continuous, MKP polypropylene, UL 94 V-0 case, ENEC10+ENEC15 / UL / cUL / CQC
// off the same certificates. Pulse rating is BETTER at 10 mm (p.11: dV/dt 475 vs
// 340 V/µs, k0 408500 vs 292400 V²/µs).
// Tolerance M = ±20 % is not a chosen downgrade: datasheet p.5 fixes the letter
// at M for 100 nF / 10 mm — TDK offers no ±10 % part at this pitch. Do NOT
// "normalise" the MPN to …K000; that is not a product.
//
// PROVENANCE: generated 2026-08-24 by `node_modules/.bin/tsci import --jlcpcb
// C361368`, run at the repo root. Pads/silk/courtyard/cadModel are the
// generator's output byte-for-byte.
//
// HAND EDITS on top of the generated file (only this one):
//   1. The generated <chip> is a <capacitor> declaring its 100 nF; its ports
//      keep the pin1/pin2 names the board's traces bind by.
import type { CapacitorProps } from "@tscircuit/props"

export const B32921C3104M000 = (props: Omit<CapacitorProps, "capacitance">) => {
  return (
    <capacitor
      capacitance="100nF"
      supplierPartNumbers={{
  "jlcpcb": [
    "C361368"
  ]
}}
      manufacturerPartNumber="B32921C3104M000"
      footprint={<footprint>
        <platedhole  portHints={["pin1"]} pcbX="-4.99999mm" pcbY="0mm" outerDiameter="1.7999964mm" holeDiameter="0.999998mm" shape="circle" />
<platedhole  portHints={["pin2"]} pcbX="4.99999mm" pcbY="0mm" outerDiameter="1.7999964mm" holeDiameter="0.999998mm" shape="circle" />
<silkscreenpath route={[{"x":-6.499859999999998,"y":2.999994000000001},{"x":6.500114000000011,"y":2.999994000000001}]} />
<silkscreenpath route={[{"x":6.500114000000011,"y":2.999994000000001},{"x":6.500114000000011,"y":-2.9999939999999867}]} />
<silkscreenpath route={[{"x":6.500114000000011,"y":-2.9999939999999867},{"x":-6.499859999999998,"y":-2.9999939999999867}]} />
<silkscreenpath route={[{"x":-6.499859999999998,"y":-2.9999939999999867},{"x":-6.499859999999998,"y":2.999994000000001}]} />
<silkscreentext text="{NAME}" pcbX="-0.0127mm" pcbY="3.9972mm" anchorAlignment="center" fontSize="1mm" />
<courtyardoutline outline={[{"x":-6.777799999999985,"y":3.2472000000000065},{"x":6.752400000000009,"y":3.2472000000000065},{"x":6.752400000000009,"y":-3.272599999999983},{"x":-6.777799999999985,"y":-3.272599999999983},{"x":-6.777799999999985,"y":3.2472000000000065}]} />
      </footprint>}
      cadModel={{
        objUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C361368.obj?uuid=7b8fd1bfdb33464dbed51855c078a6f9",
        stepUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C361368.step?uuid=7b8fd1bfdb33464dbed51855c078a6f9",
        pcbRotationOffset: 0,
        modelOriginPosition: { x: 0, y: 2.999999999999986, z: -6.000007 },
      }}
      {...props}
    />
  )
}