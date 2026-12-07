/**
 * copper-model.test.ts — unit cover for the second most-depended-on module.
 *
 * `buildCopperModel` turns a circuit-json into the flat element list every
 * structural copper gate reasons over (check:copper, normalize-pours,
 * pour-sole-bond, pour-neck, gerber-antipads). Until now it had ZERO tests.
 *
 * Its own header names four modelling traps that are load-bearing — a
 * regression in any of them silently changes what every gate sees, without
 * failing anything. Each gets a test here:
 *
 *   1. polygon smtpads carry world-coord `points` and NO x/y — the NaN guard on
 *      those points is what stops a NaN box "overlapping everything";
 *   2. a trace's route via-points ALSO emit a standalone pcb_via element, so
 *      vias must be counted from pcb_via only (else every via is doubled);
 *   3. trace routes include appended pad-centre endpoints;
 *   4. vias and plated holes are FULL-STACK barrels — present on every layer
 *      regardless of what their `layers` field claims (the fixture's via
 *      lists only its end layers).
 */
import { describe, expect, test } from "bun:test"
import { buildCopperModel } from "./copper-model"

const build = (cj: any[]) => buildCopperModel(cj, "test", "b")

/** Minimal netlist scaffolding: one named net joining two component ports. */
const netlist = () => [
  { type: "source_net", source_net_id: "sn_gnd", name: "GND" },
  { type: "source_component", source_component_id: "sc1", name: "R1" },
  { type: "source_port", source_port_id: "sp1", source_component_id: "sc1", pin_number: 1, name: "pin1" },
  { type: "source_port", source_port_id: "sp2", source_component_id: "sc1", pin_number: 2, name: "pin2" },
  { type: "source_trace", source_trace_id: "st1", connected_source_port_ids: ["sp1", "sp2"], connected_source_net_ids: ["sn_gnd"] },
  { type: "pcb_port", pcb_port_id: "pp1", source_port_id: "sp1" },
  { type: "pcb_port", pcb_port_id: "pp2", source_port_id: "sp2" },
]

describe("net resolution", () => {
  test("pads joined by a source_trace share one net root and the net's name", () => {
    const { elements } = build([
      ...netlist(),
      { type: "pcb_smtpad", pcb_smtpad_id: "p1", pcb_port_id: "pp1", layer: "top", shape: "rect", width: 1, height: 1, x: 0, y: 0 },
      { type: "pcb_smtpad", pcb_smtpad_id: "p2", pcb_port_id: "pp2", layer: "top", shape: "rect", width: 1, height: 1, x: 5, y: 0 },
    ])
    const [a, b] = elements
    expect(a!.netRoot).toBe(b!.netRoot!)
    expect(a!.net).toBe("GND")
  })

  test("a pad with no resolvable port has a null root, and is NOT lumped with others", () => {
    const { elements } = build([
      { type: "pcb_smtpad", pcb_smtpad_id: "orphan", layer: "top", shape: "rect", width: 1, height: 1, x: 0, y: 0 },
    ])
    expect(elements[0]!.netRoot).toBeNull()
    expect(elements[0]!.net).toBeNull()
  })

  test("an unnamed net still gets a stable display label, not a blank", () => {
    const { elements } = build([
      { type: "source_component", source_component_id: "sc1", name: "R1" },
      { type: "source_port", source_port_id: "sp1", source_component_id: "sc1", pin_number: 1 },
      { type: "source_port", source_port_id: "sp2", source_component_id: "sc1", pin_number: 2 },
      { type: "source_trace", source_trace_id: "st1", connected_source_port_ids: ["sp1", "sp2"] },
      { type: "pcb_port", pcb_port_id: "pp1", source_port_id: "sp1" },
      { type: "pcb_smtpad", pcb_smtpad_id: "p1", pcb_port_id: "pp1", layer: "top", shape: "rect", width: 1, height: 1, x: 0, y: 0 },
    ])
    expect(elements[0]!.net).toMatch(/^unnamed:/)
  })
})

describe("trap 1 — polygon smtpads (world points, no x/y)", () => {
  test("a polygon pad is modelled from its points", () => {
    const { elements, skips } = build([
      { type: "pcb_smtpad", pcb_smtpad_id: "poly1", layer: "top", shape: "polygon",
        points: [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 1 }, { x: 0, y: 1 }] },
    ])
    expect(skips).toHaveLength(0)
    expect(elements).toHaveLength(1)
    expect(elements[0]!.shapes[0]!.kind).toBe("poly")
  })

  test("NaN GUARD: a polygon pad with a non-finite vertex is SKIPPED, not modelled", () => {
    // Without this, the NaN bbox compares true against everything and the pad
    // "overlaps" the whole board — manufacturing a short on every net at once.
    const { elements, skips } = build([
      { type: "pcb_smtpad", pcb_smtpad_id: "bad", layer: "top", shape: "polygon",
        points: [{ x: 0, y: 0 }, { x: NaN, y: 0 }, { x: 2, y: 1 }] },
    ])
    expect(elements).toHaveLength(0)
    expect(skips).toHaveLength(1)
    expect(skips[0]!.reason).toMatch(/non-finite|degenerate/)
  })

  test("a degenerate (<3 vertex) polygon is skipped", () => {
    const { elements, skips } = build([
      { type: "pcb_smtpad", pcb_smtpad_id: "thin", layer: "top", shape: "polygon", points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] },
    ])
    expect(elements).toHaveLength(0)
    expect(skips).toHaveLength(1)
  })

  test("non-finite x/y on a rect pad is skipped too, and surfaced", () => {
    const { elements, skips } = build([
      { type: "pcb_smtpad", pcb_smtpad_id: "nanpad", layer: "top", shape: "rect", width: 1, height: 1, x: NaN, y: 0 },
    ])
    expect(elements).toHaveLength(0)
    expect(skips[0]!.reason).toMatch(/non-finite/)
  })
})

describe("trap 2 — route via-points must not double-count vias", () => {
  test("a trace whose route contains a via point yields ONE via element", () => {
    const { elements } = build([
      ...netlist(),
      { type: "pcb_via", pcb_via_id: "v1", x: 2, y: 0, outer_diameter: 0.55, hole_diameter: 0.2, source_net_id: "sn_gnd" },
      { type: "pcb_trace", pcb_trace_id: "t1", source_trace_id: "st1", route: [
        { route_type: "wire", x: 0, y: 0, layer: "top", width: 0.15 },
        { route_type: "via", x: 2, y: 0, from_layer: "top", to_layer: "bottom" },
        { route_type: "wire", x: 4, y: 0, layer: "bottom", width: 0.15 },
      ] },
    ])
    expect(elements.filter((e) => e.kind === "via")).toHaveLength(1)
  })

  test("wire→via→wire does NOT emit a capsule spanning the layer change", () => {
    // Only wire→wire pairs on the SAME layer become copper; a segment that
    // straddles a via point would invent copper that was never drawn.
    const { elements } = build([
      ...netlist(),
      { type: "pcb_trace", pcb_trace_id: "t1", source_trace_id: "st1", route: [
        { route_type: "wire", x: 0, y: 0, layer: "top", width: 0.15 },
        { route_type: "via", x: 2, y: 0, from_layer: "top", to_layer: "bottom" },
        { route_type: "wire", x: 4, y: 0, layer: "bottom", width: 0.15 },
      ] },
    ])
    expect(elements.filter((e) => e.kind === "trace")).toHaveLength(0)
  })
})

describe("trap 3 — traces are split per layer", () => {
  test("a two-layer trace yields one element per layer with a precise layer set", () => {
    const { elements } = build([
      ...netlist(),
      { type: "pcb_trace", pcb_trace_id: "t1", source_trace_id: "st1", route: [
        { route_type: "wire", x: 0, y: 0, layer: "top", width: 0.2 },
        { route_type: "wire", x: 3, y: 0, layer: "top", width: 0.2 },
        { route_type: "wire", x: 3, y: 0, layer: "bottom", width: 0.2 },
        { route_type: "wire", x: 6, y: 0, layer: "bottom", width: 0.2 },
      ] },
    ])
    const traces = elements.filter((e) => e.kind === "trace")
    expect(traces).toHaveLength(2)
    expect(traces.map((t) => [...t.layers][0]).sort()).toEqual(["bottom", "top"])
    for (const t of traces) expect(t.layers.size).toBe(1)
  })

  test("trace half-width comes from the route width, not a default", () => {
    const { elements } = build([
      ...netlist(),
      { type: "pcb_trace", pcb_trace_id: "t1", source_trace_id: "st1", route: [
        { route_type: "wire", x: 0, y: 0, layer: "top", width: 0.6 },
        { route_type: "wire", x: 3, y: 0, layer: "top", width: 0.6 },
      ] },
    ])
    const cap = elements.find((e) => e.kind === "trace")!.shapes[0] as any
    expect(cap.kind).toBe("capsule")
    expect(cap.r).toBeCloseTo(0.3, 12)
  })
})

describe("trap 4 — barrels are FULL-STACK regardless of the layers field", () => {
  test("a via claiming only top/bottom is still modelled on all four layers", () => {
    // A via record listing only its end layers. Trusting it hides inner-plane
    // shorts.
    const { elements } = build([
      ...netlist(),
      { type: "pcb_via", pcb_via_id: "v1", x: 0, y: 0, outer_diameter: 0.55, hole_diameter: 0.2,
        layers: ["top", "bottom"], source_net_id: "sn_gnd" },
    ])
    const via = elements.find((e) => e.kind === "via")!
    expect([...via.layers].sort()).toEqual(["bottom", "inner1", "inner2", "top"])
  })

  test("a plated hole is likewise full-stack", () => {
    const { elements } = build([
      ...netlist(),
      { type: "pcb_plated_hole", pcb_plated_hole_id: "h1", pcb_port_id: "pp1", shape: "circle",
        outer_diameter: 0.8, hole_diameter: 0.4, x: 0, y: 0, layers: ["top", "bottom"] },
    ])
    const hole = elements.find((e) => e.kind === "plated_hole")!
    expect([...hole.layers].sort()).toEqual(["bottom", "inner1", "inner2", "top"])
    expect(hole.net).toBe("GND")
  })

  test("a pill plated hole becomes a capsule, a circular one a circle", () => {
    const { elements } = build([
      { type: "pcb_plated_hole", pcb_plated_hole_id: "pill", shape: "pill",
        outer_width: 3, outer_height: 1, hole_width: 2, hole_height: 0.5, x: 0, y: 0 },
      { type: "pcb_plated_hole", pcb_plated_hole_id: "rnd", shape: "circle",
        outer_diameter: 0.8, hole_diameter: 0.4, x: 10, y: 0 },
    ])
    expect(elements.find((e) => e.id === "pill")!.shapes[0]!.kind).toBe("capsule")
    expect(elements.find((e) => e.id === "rnd")!.shapes[0]!.kind).toBe("circle")
  })
})

describe("pours", () => {
  test("a brep pour is extracted with its layer and net", () => {
    const { pours } = build([
      { type: "source_net", source_net_id: "sn_gnd", name: "GND" },
      { type: "pcb_copper_pour", pcb_copper_pour_id: "pour1", layer: "inner1", source_net_id: "sn_gnd",
        brep_shape: { outer_ring: { vertices: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }] } } },
    ])
    expect(pours).toHaveLength(1)
    expect(pours[0]!.layer).toBe("inner1")
    expect(pours[0]!.net).toBe("GND")
  })

  test("a pour with no brep is SKIPPED and surfaced, never silently dropped", () => {
    const { pours, skips } = build([
      { type: "pcb_copper_pour", pcb_copper_pour_id: "bad", layer: "top", shape: "polygon", points: [] },
    ])
    expect(pours).toHaveLength(0)
    expect(skips).toHaveLength(1)
    expect(skips[0]!.reason).toMatch(/brep/)
  })
})
