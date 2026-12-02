import type { Finding } from "./gates/types"

const COPPER_ID_FIELD = {
  pcb_smtpad: "pcb_smtpad_id",
  pcb_plated_hole: "pcb_plated_hole_id",
  pcb_via: "pcb_via_id",
  pcb_trace: "pcb_trace_id",
  pcb_copper_pour: "pcb_copper_pour_id",
} as const

type CopperType = keyof typeof COPPER_ID_FIELD
type CircuitElement = Record<string, unknown>

const isCopperType = (type: unknown): type is CopperType => typeof type === "string" && type in COPPER_ID_FIELD

function describeElement(element: CircuitElement, index: number): string {
  const position = Number.isFinite(element.x) && Number.isFinite(element.y) ? ` at (${element.x}, ${element.y})` : ""
  const layer = typeof element.layer === "string" ? ` on ${element.layer}` : ""
  const port = typeof element.pcb_port_id === "string" ? ` (port ${element.pcb_port_id})` : ""
  return `${element.type} #${index}${position}${layer}${port}`
}

/** Net identity is keyed by element id here and in circuit-json-to-connectivity-map, which files
 *  every id-less element under one key: a copper element with no id, or a repeated one, would merge nets. */
export function unidentifiedCopper(circuitJson: readonly CircuitElement[]): string[] {
  const seenIds = new Set<string>()
  const problems: string[] = []
  circuitJson.forEach((element, index) => {
    if (!isCopperType(element.type)) return
    const field = COPPER_ID_FIELD[element.type]
    const id = element[field]
    if (typeof id !== "string" || id === "") problems.push(`${describeElement(element, index)} has no ${field}`)
    else if (seenIds.has(id)) problems.push(`${describeElement(element, index)} repeats ${field} "${id}"`)
    else seenIds.add(id)
  })
  return problems
}

export function copperIdentityFindings(circuitJson: readonly CircuitElement[], gate: string, board: string): Finding[] {
  return unidentifiedCopper(circuitJson).map((message) => ({
    gate,
    board,
    rule: "copper-id-missing",
    severity: "hard",
    status: "fail",
    message: `${message}; its net cannot be told apart from any other id-less copper`,
    citation: "circuit-json-to-connectivity-map keys id-less elements together",
  }))
}
