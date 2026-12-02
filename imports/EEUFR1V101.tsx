/**
 * Panasonic EEUFR1V101 — 100µF 35V radial aluminum electrolytic, FR series
 * (LCSC C407955, extended). D8 × L11.5 mm, 3.5 mm lead spacing, ESR 56 mΩ
 * @100 kHz, 0.95 A ripple, 6000 h @ 105 °C.
 * C_BULK on the V5 PSU: low-ESR aluminum in parallel with C_OUT (47 µF MLCC)
 * per Walt Jung mixed-dielectric practice (ADR-033 improvement set).
 * Pin1 = + (anode), pin2 = − (cathode), matching the EEUFR1V102 import.
 */
import type { CapacitorProps } from "@tscircuit/props"

export const EEUFR1V101 = (props: Omit<CapacitorProps, "capacitance">) => (
  <capacitor
      capacitance="100uF"
    polarized
    manufacturerPartNumber="EEUFR1V101"
    supplierPartNumbers={{ jlcpcb: ["C407955"] }}
    footprint={<footprint>
      <platedhole portHints={["pin1"]} pcbX="-1.75mm" pcbY="0mm"
        outerDiameter="2.1mm" holeDiameter="1.0mm" shape="circle" />
      <platedhole portHints={["pin2"]} pcbX="1.75mm" pcbY="0mm"
        outerDiameter="2.1mm" holeDiameter="1.0mm" shape="circle" />
      <silkscreencircle pcbX="0mm" pcbY="0mm" radius="4mm" />
      {/* Refdes outside the can circle (ACC-POWER-SUPPLY-7: C9 shipped with
          no refdes silk; the CAM placer only relocates, never synthesizes). */}
      <silkscreentext text="{NAME}" pcbX="0mm" pcbY="5.2mm" fontSize="1mm" />
      <courtyardrect pcbX="0mm" pcbY="0mm" width="8.6mm" height="8.6mm" />
    </footprint>}
    {...props}
  />
)
