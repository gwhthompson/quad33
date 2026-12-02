import type { DiodeProps } from "@tscircuit/props"

/* PART SUBSTITUTION 2026-08-03 (sourcing):
 *   PMEG6030EVPX  C489223  →  PMEG6030EVP-QX  C7261816
 * Same Nexperia trench Schottky in the same SOD-128 (CFP5) land pattern, so the
 * footprint below is unchanged and is fully self-contained (2 smtpads + silk +
 * courtyard — nothing is fetched by C-number at build time). Ratings re-checked
 * against the JLC catalogue on 2026-08-03: Vr 60 V, If(av) 3 A, Ifsm 70 A on both;
 * Vf 0.475 V vs 0.42 V @ 3 A and Ir 0.4 mA vs 0.115 mA — the QX is the slightly
 * "harder" (lower-leakage-tradeoff) bin, both far inside ADR-033's operating point
 * (~0.32 A conduction peaks).
 * The export name / file name stay PMEG6030EVPX so every import site is unchanged;
 * `world-rotation.ts` keys its canonical-footprint index on the basename, the MPN
 * AND the C-number, so all three routes still resolve.
 * cadModel objUrl/stepUrl still point at the C489223 EasyEDA assets: 3-D preview
 * only (never read by build/CAM/fab), same package body, and the QX variant's model
 * uuid is not derivable. */
/* Pad 1 is the cathode. "neg" and "pos" are the Schottky symbol's own port labels, so
 * core seats each pad on the correct end of the symbol by alias, not by pin number. */
const pinLabels = {
  pin1: ["K", "neg", "cathode"],
  pin2: ["A", "pos", "anode"],
} as const

export const PMEG6030EVPX = (props: DiodeProps) => {
  return (
    <diode
      variant="schottky"
      pinLabels={pinLabels}
      supplierPartNumbers={{
  "jlcpcb": [
    "C7261816"
  ]
}}
      manufacturerPartNumber="PMEG6030EVP-QX"
      footprint={<footprint>
        <smtpad portHints={["pin1"]} pcbX="-1.959991mm" pcbY="0mm" width="1.5999968mm" height="1.999996mm" shape="rect" />
<smtpad portHints={["pin2"]} pcbX="1.959991mm" pcbY="0mm" width="1.5999968mm" height="1.999996mm" shape="rect" />
<silkscreenpath route={[{"x":1.9991070000000946,"y":-1.1808460000000878},{"x":1.9991070000000946,"y":-1.3510260000001608},{"x":1.8263870000001816,"y":-1.3510260000001608}]} />
<silkscreenpath route={[{"x":1.8260314000001472,"y":1.3512799999998606},{"x":1.9999960000002375,"y":1.3512799999998606},{"x":1.9999960000002375,"y":1.1801347999997915}]} />
<silkscreenpath route={[{"x":-2.033168399999795,"y":-1.180134800000019},{"x":-2.2859999999999445,"y":-1.180134800000019}]} />
<silkscreenpath route={[{"x":-2.033168399999795,"y":-1.180134800000019},{"x":-2.033168399999795,"y":-1.3510768000001008}]} />
<silkscreenpath route={[{"x":-2.0319999999999254,"y":1.1429999999999154},{"x":-2.033168399999795,"y":1.1429999999999154},{"x":-2.033168399999795,"y":1.1429999999999154}]} />
<silkscreenpath route={[{"x":-2.1501099999998132,"y":-1.180134800000019},{"x":-2.1501099999998132,"y":-1.3510768000001008}]} />
<silkscreenpath route={[{"x":-2.158999999999878,"y":1.1429999999999154},{"x":-2.1501099999998132,"y":1.1429999999999154},{"x":-2.1501099999998132,"y":1.1429999999999154}]} />
<silkscreenpath route={[{"x":-1.826336199999787,"y":-1.3510768000001008},{"x":-2.2859999999999445,"y":-1.3510768000001008},{"x":-2.2859999999999445,"y":-1.180134800000019}]} />
<silkscreenpath route={[{"x":-2.0319999999999254,"y":1.1429999999999154},{"x":-2.158999999999878,"y":1.1429999999999154}]} />
<silkscreenpath route={[{"x":-2.0319999999999254,"y":1.1429999999999154},{"x":-2.0319999999999254,"y":1.3141451999998708}]} />
<silkscreenpath route={[{"x":-2.158999999999878,"y":1.1801347999997915},{"x":-2.0397215999998934,"y":1.1801347999997915}]} />
<silkscreenpath route={[{"x":-2.2859999999999445,"y":1.1801347999997915},{"x":-2.2859999999999445,"y":1.3512799999998606}]} />
<silkscreenpath route={[{"x":-2.2859999999999445,"y":1.3512799999998606},{"x":-2.2859999999999445,"y":1.1429999999999154},{"x":-2.158999999999878,"y":1.1429999999999154},{"x":-2.158999999999878,"y":1.1801347999997915}]} />
<silkscreenpath route={[{"x":-1.826336199999787,"y":1.3512799999998606},{"x":-2.2859999999999445,"y":1.3512799999998606},{"x":-2.2859999999999445,"y":1.2700000000000955},{"x":-2.158999999999878,"y":1.2700000000000955},{"x":-2.158999999999878,"y":1.1801347999997915}]} />
<silkscreenpath route={[{"x":-0.8919463999998243,"y":1.3512799999998606},{"x":-0.8919463999998243,"y":-1.3510768000001008}]} />
<silkscreenpath route={[{"x":-1.826336199999787,"y":1.3512799999998606},{"x":1.8260314000001472,"y":1.3512799999998606}]} />
<silkscreenpath route={[{"x":-1.826336199999787,"y":-1.3510768000001008},{"x":1.8260314000001472,"y":-1.3510768000001008}]} />
<silkscreentext text="{NAME}" pcbX="0.002667mm" pcbY="2.361694mm" anchorAlignment="center" fontSize="1mm" />
<courtyardoutline outline={[{"x":-3.0032329999999092,"y":1.6116939999999431},{"x":3.0085670000000846,"y":1.6116939999999431},{"x":3.0085670000000846,"y":-1.5807060000000774},{"x":-3.0032329999999092,"y":-1.5807060000000774},{"x":-3.0032329999999092,"y":1.6116939999999431}]} />
      </footprint>}
      cadModel={{
        objUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C489223.obj?uuid=b892756493ef47078c8430bee4520c93",
        stepUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C489223.step?uuid=b892756493ef47078c8430bee4520c93",
        pcbRotationOffset: 0,
        modelOriginPosition: { x: -0.000012700000297627412, y: -0.000012699999956566899, z: -0.21 },
      }}
      {...props}
    />
  )
}