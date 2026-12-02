/**
 * Typed capacitor / resistor helpers that bake JLCPCB PN + footprint into
 * one component. Cuts the 5-line `supplierPartNumbers` boilerplate at every
 * callsite down to one line.
 *
 * Use these only for the high-frequency duplicated patterns (100 nF
 * decoupling, 100 Ω terminations, etc.). Board-unique or precision-tier
 * parts (e.g. preamp RIAA caps with named tolerances and dielectric
 * constraints) stay inline so the rationale lives at the callsite.
 *
 * The props type intentionally accepts everything the underlying primitive
 * accepts, so anchor / connection / margin props pass through unchanged.
 */
import type { CapacitorProps, ResistorProps } from "@tscircuit/props"
import {
  JLC_C100N_0402,
  JLC_C1U_0402,
  JLC_C1U_0805,
  JLC_C1N_0603,
  JLC_R100_0603,
  JLC_R22K_0402,
  JLC_R10K_0402,
  JLC_R1M_0402,
} from "./jlc-parts"

type CapHelperProps = Omit<CapacitorProps, "capacitance" | "footprint" | "supplierPartNumbers">
type ResHelperProps = Omit<ResistorProps, "resistance"  | "footprint" | "supplierPartNumbers">

export const Cap100n0402 = (props: CapHelperProps) => (
  <capacitor capacitance="100nF" footprint="0402"
    supplierPartNumbers={{ jlcpcb: [JLC_C100N_0402] }} {...props} />
)

export const Cap1u0402 = (props: CapHelperProps) => (
  <capacitor capacitance="1uF" footprint="0402"
    supplierPartNumbers={{ jlcpcb: [JLC_C1U_0402] }} {...props} />
)

export const Cap1u0805 = (props: CapHelperProps) => (
  <capacitor capacitance="1uF" footprint="0805"
    supplierPartNumbers={{ jlcpcb: [JLC_C1U_0805] }} {...props} />
)

export const Cap1n0603 = (props: CapHelperProps) => (
  <capacitor capacitance="1nF" footprint="0603"
    supplierPartNumbers={{ jlcpcb: [JLC_C1N_0603] }} {...props} />
)

export const R100_0603 = (props: ResHelperProps) => (
  <resistor resistance="100" footprint="0603"
    supplierPartNumbers={{ jlcpcb: [JLC_R100_0603] }} {...props} />
)

export const R22k_0402 = (props: ResHelperProps) => (
  <resistor resistance="22k" footprint="0402"
    supplierPartNumbers={{ jlcpcb: [JLC_R22K_0402] }} {...props} />
)

export const R10k_0402 = (props: ResHelperProps) => (
  <resistor resistance="10k" footprint="0402"
    supplierPartNumbers={{ jlcpcb: [JLC_R10K_0402] }} {...props} />
)

export const R1M_0402 = (props: ResHelperProps) => (
  <resistor resistance="1M" footprint="0402"
    supplierPartNumbers={{ jlcpcb: [JLC_R1M_0402] }} {...props} />
)
