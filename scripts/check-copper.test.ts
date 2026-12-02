import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { checkCopper } from "./check-copper"
import { applyWaivers, loadWaivers } from "./lib/gates/waivers"
import type { Finding } from "./lib/gates/types"

const waivers = loadWaivers(join(import.meta.dir, "..", "resources", "dfm", "waivers.yaml"))

const port = (id: string, component: string, pin: number) => [
  { type: "source_port", source_port_id: `sp_${id}`, source_component_id: component, name: `pin${pin}`, pin_number: pin, port_hints: [`pin${pin}`, String(pin)] },
  { type: "pcb_port", pcb_port_id: `pp_${id}`, source_port_id: `sp_${id}` },
]

const pad = (id: string, portId: string, x: number, y: number, outerDiameter: number) => ({
  type: "pcb_plated_hole", pcb_plated_hole_id: id, pcb_port_id: `pp_${portId}`, pcb_component_id: `pcb_${portId}`,
  shape: "circle", x, y, outer_diameter: outerDiameter, hole_diameter: 1.4, layers: ["top", "bottom"],
})

/** J1 as built on the power supply: the line and neutral pads, 1.9402 mm apart, and the
 *  peg hole 1.7598 mm from the neutral pad, under the ids and coordinates the build gives them. */
const j1 = () => [
  { type: "source_net", source_net_id: "sn_l", name: "L" },
  { type: "source_net", source_net_id: "sn_n", name: "N" },
  { type: "source_component", source_component_id: "sc_j1", name: "J1" },
  { type: "source_component", source_component_id: "sc_f1", name: "F1" },
  { type: "source_component", source_component_id: "sc_cx1", name: "CX1" },
  ...port("j1_l", "sc_j1", 1),
  ...port("j1_n", "sc_j1", 2),
  ...port("f1_l", "sc_f1", 2),
  ...port("cx1_n", "sc_cx1", 1),
  { type: "source_trace", source_trace_id: "st_l", connected_source_port_ids: ["sp_j1_l", "sp_f1_l"], connected_source_net_ids: ["sn_l"] },
  { type: "source_trace", source_trace_id: "st_n", connected_source_port_ids: ["sp_j1_n", "sp_cx1_n"], connected_source_net_ids: ["sn_n"] },
  pad("pcb_plated_hole_0", "j1_l", -32.4799859, -19.306, 2.1999956),
  pad("pcb_plated_hole_1", "j1_n", -36.6201859, -19.306, 2.1999956),
  { type: "pcb_hole", pcb_hole_id: "pcb_hole_0", hole_shape: "circle", hole_diameter: 3.1799784, x: -41.0700119, y: -19.306 },
]

const graded = (circuit: any[]): Finding[] =>
  applyWaivers(checkCopper(circuit, [], { board: "power-supply", includeOpen: false }).findings, waivers)

const live = (findings: Finding[], rule: string) => findings.filter((f) => f.rule === rule && f.status === "fail")

describe("the J1 mains waivers cover J1's own pads and nothing else", () => {
  test("J1's line-to-neutral and neutral-to-peg-hole gaps are waived", () => {
    const findings = graded(j1())
    expect(findings.filter((f) => f.rule.startsWith("mains-") && f.status === "waived")).toHaveLength(2)
    expect(findings.filter((f) => f.rule.startsWith("mains-") && f.severity === "hard" && f.status === "fail")).toHaveLength(0)
  })

  test("a second neutral pad 2.0 mm from the peg hole is a hard finding the waiver does not cover", () => {
    const secondNeutral = pad("pcb_plated_hole_4", "cx1_n", -41.0700119, -14.6160225, 2.1999956)
    const findings = live(graded([...j1(), secondNeutral]), "mains-npth-clearance")
    expect(findings.map((f) => [f.elementIds, f.severity, Number(f.gapMm?.toFixed(4))])).toEqual([
      [["pcb_plated_hole_4"], "hard", 2.0],
    ])
  })

  test("a line track leaving J1.L 2.34 mm from J1.N is a hard finding the waiver does not cover", () => {
    const wideLineTrack = {
      type: "pcb_trace", pcb_trace_id: "pcb_trace_0", source_trace_id: "st_l",
      route: [
        { route_type: "wire", x: -32.4799859, y: -19.306, width: 1.4, layer: "top" },
        { route_type: "wire", x: -32.4799859, y: -14.076, width: 1.4, layer: "top" },
      ],
    }
    const findings = live(graded([...j1(), wideLineTrack]), "mains-clearance")
    expect(findings.map((f) => [f.elementIds, f.severity, Number(f.gapMm?.toFixed(4))])).toEqual([
      [["pcb_plated_hole_1", "pcb_trace_0@top"], "hard", 2.3402],
    ])
  })
})
