import type { AnyCircuitElement, PcbSmtPad, SourcePort } from "circuit-json"
import { getSourcePortConnectivityMapFromCircuitJson } from "circuit-json-to-connectivity-map"
import type { Constraint } from "../schemas/layout-requirement.ts"
import { minDist, pillCapsule, rectPoly, type Capsule, type Circle, type Poly } from "./geometry.ts"

export type DecouplingRule = Extract<Constraint, { kind: "decoupling-distance" }>

export type DecouplingResult =
  | {
      readonly status: "measured"
      readonly capacitor: string
      readonly pin: string
      readonly distanceMm: number
      readonly limitMm: number
      readonly marginMm: number
    }
  | { readonly status: "unmeasurable"; readonly reason: string }

export function smtpadShape(pad: PcbSmtPad): Circle | Capsule | Poly {
  switch (pad.shape) {
    case "circle":
      return { kind: "circle", c: { x: pad.x, y: pad.y }, r: pad.radius }
    case "polygon":
      return { kind: "poly", pts: pad.points }
    case "pill":
    case "rotated_pill":
      return pillCapsule(pad.x, pad.y, pad.width, pad.height, pad.shape === "rotated_pill" ? pad.ccw_rotation : 0)
    case "rect":
      return rectPoly(pad.x, pad.y, pad.width, pad.height)
    case "rotated_rect":
      return rectPoly(pad.x, pad.y, pad.width, pad.height, pad.ccw_rotation)
  }
}

/** Edge-to-edge distance from each capacitor matching the rule to the rule's pin, both on the pin's net. */
export function measureDecouplingDistance(
  rule: DecouplingRule,
  circuitJson: readonly AnyCircuitElement[],
  expectedMpn?: string,
): DecouplingResult[] {
  const unmeasurable = (reason: string): DecouplingResult[] => [{ status: "unmeasurable", reason }]
  const sourceComponents = circuitJson.filter((e) => e.type === "source_component")
  const sourcePorts = circuitJson.filter((e): e is SourcePort => e.type === "source_port")
  const pcbPortIdBySourcePortId = new Map(
    circuitJson.flatMap((e) => (e.type === "pcb_port" ? [[e.source_port_id, e.pcb_port_id] as const] : [])),
  )
  const smtpads = circuitJson.filter((e): e is PcbSmtPad => e.type === "pcb_smtpad")
  const padsOf = (port: SourcePort): PcbSmtPad[] => {
    const pcbPortId = pcbPortIdBySourcePortId.get(port.source_port_id)
    return pcbPortId === undefined ? [] : smtpads.filter((pad) => pad.pcb_port_id === pcbPortId)
  }

  const ic = sourceComponents.find((s) => s.name === rule.ic_component)
  if (!ic) return unmeasurable(`no component ${rule.ic_component}`)
  if (expectedMpn !== undefined && ic.manufacturer_part_number !== expectedMpn) {
    return unmeasurable(`${rule.ic_component} is ${ic.manufacturer_part_number ?? "a part with no MPN"}, not ${expectedMpn}`)
  }
  const pin = sourcePorts.find(
    (p) => p.source_component_id === ic.source_component_id && (p.name === rule.ic_pin || p.pin_number === Number(rule.ic_pin)),
  )
  if (!pin) return unmeasurable(`no pin ${rule.ic_component}.${rule.ic_pin}`)
  const pinPads = padsOf(pin)
  if (pinPads.length === 0) return unmeasurable(`${rule.ic_component}.${rule.ic_pin} has no SMD pad`)

  const connectivity = getSourcePortConnectivityMapFromCircuitJson([...circuitJson])
  const pinNet = connectivity.getNetConnectedToId(pin.source_port_id)
  if (pinNet === undefined) return unmeasurable(`${rule.ic_component}.${rule.ic_pin} is on no net`)

  const capacitors = sourceComponents.filter(
    (s) => s.ftype === "simple_capacitor" && new RegExp(rule.cap_pattern).test(s.name),
  )
  if (capacitors.length === 0) return unmeasurable(`no capacitor matches ${rule.cap_pattern}`)

  return capacitors.map((capacitor): DecouplingResult => {
    const capPort = sourcePorts.find(
      (p) => p.source_component_id === capacitor.source_component_id && connectivity.getNetConnectedToId(p.source_port_id) === pinNet,
    )
    if (!capPort) return { status: "unmeasurable", reason: `${capacitor.name} has no pin on the net of ${rule.ic_component}.${rule.ic_pin}` }
    const capPads = padsOf(capPort)
    if (capPads.length === 0) return { status: "unmeasurable", reason: `${capacitor.name}.${capPort.name} has no SMD pad` }
    const distanceMm = Math.max(
      0,
      Math.min(...pinPads.flatMap((a) => capPads.map((b) => minDist(smtpadShape(a), smtpadShape(b))))),
    )
    return {
      status: "measured",
      capacitor: `${capacitor.name}.${capPort.name}`,
      pin: `${rule.ic_component}.${rule.ic_pin}`,
      distanceMm,
      limitMm: rule.max_mm,
      marginMm: rule.max_mm - distanceMm,
    }
  })
}
