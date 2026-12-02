import { afterAll, describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { stringify } from "yaml"
import { checkAmplifierNetlist } from "./check-amplifier-netlist"

// A frozen five-element design: wiper coupler, a 3-part bank, an op-amp with feedback, a
// polarised output cap. The board's net names differ from the design's on purpose: the proof is
// about the partition of pins, not about names.
const root = mkdtempSync(join(tmpdir(), "amplifier-netlist-"))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const design = join(root, "design")
mkdirSync(design)
const files: Record<string, string> = {
  "card.inc": [
    "* fixture card",
    "R_A n_in n_mid 1k",
    "C_B n_mid 0 300n",
    "X_U n_mid n_fb ht 0 n_out OPATRAN",
    "R_F n_outp n_fb",
    "+ 10k",
    "C_P n_out 0 10u",
    "V_H ht 0 DC 15",
  ].join("\n"),
  "models.inc": ".subckt OPATRAN inp inn vcc vee out\nR_x inp inn 1meg\n.ends\n.subckt BEAD2 pa pb\nR_b pa pb 1\n.ends\n",
}
const writeDesign = () => {
  for (const [f, text] of Object.entries(files)) writeFileSync(join(design, f), text)
  const sums = Object.keys(files).map((f) => `${createHash("sha256").update(files[f]!).digest("hex")}  ${f}`)
  writeFileSync(join(design, "SHA256SUMS"), `${sums.join("\n")}\n`)
}
writeDesign()

const baseMap = () => ({
  design_dir: design,
  netlist: ["card.inc"],
  merge_nodes: [["n_out", "n_outp"]],
  connector: { J1: { A1: "n_in", A2: "ht", A3: "0" } },
  parts: {
    R1: { element: "R_A", value: "1k", lcsc: "C1" },
    "C1..C3": { element: "C_B", bank: 3, each: "100n", lcsc: "C2" },
    U1: { mpn: "OPA", channels: { X_U: { model: "OPATRAN", pins: { inp: "IN_P", inn: "IN_N", vcc: "VP", vee: "VN", out: "OUT" } } } },
    R2: { element: "R_F", value: "10k", lcsc: "C1" },
    C4: { element: "C_P", value: "10u", mpn: "ELEC", polarity: { pin1: "n_out", pin2: "0" } },
  },
  not_parts: [{ file: "card.inc", globs: ["V_*"] }] as unknown[],
  board_only: {
    D1: { role: "TVS, do not fit", nodes: ["n_in", "0"], dnf: true },
    TP1: { node: "n_out" },
  },
})

type FxPart = { name: string; resistance?: number; capacitance?: number; jlc?: string; mpn?: string; dnp?: boolean; pins: [string, string][] }
const goodParts = (): FxPart[] => [
  { name: "J1", pins: [["A1", "IN"], ["A2", "HT"], ["A3", "GND"]] },
  { name: "R1", resistance: 1e3, jlc: "C1", pins: [["pin1", "IN"], ["pin2", "MID"]] },
  { name: "C1", capacitance: 100e-9, jlc: "C2", pins: [["pin1", "MID"], ["pin2", "GND"]] },
  { name: "C2", capacitance: 100e-9, jlc: "C2", pins: [["pin1", "MID"], ["pin2", "GND"]] },
  { name: "C3", capacitance: 100e-9, jlc: "C2", pins: [["pin1", "GND"], ["pin2", "MID"]] }, // either way round
  { name: "U1", mpn: "OPA", pins: [["IN_P", "MID"], ["IN_N", "FB"], ["VP", "HT"], ["VN", "GND"], ["OUT", "OUT"]] },
  { name: "R2", resistance: 10e3, jlc: "C1", pins: [["pin1", "FB"], ["pin2", "OUT"]] },
  { name: "C4", capacitance: 10e-6, mpn: "ELEC", pins: [["pin1", "OUT"], ["pin2", "GND"]] },
  { name: "D1", dnp: true, pins: [["pin1", "IN"], ["pin2", "GND"]] },
  { name: "TP1", pins: [["pin1", "OUT"]] },
  { name: "MARK1", pins: [["pin1", "GND"], ["pin2", ""]] }, // copper artwork: not a part
]

/** circuit.json from parts (pin label, board net) plus traces bridging two board nets. */
function circuit(parts: FxPart[], bridges: [string, string][] = []): unknown[] {
  const cj: any[] = []
  const nets = new Map<string, string>()
  const netId = (name: string) => {
    if (!nets.has(name)) {
      nets.set(name, `source_net_${nets.size}`)
      cj.push({ type: "source_net", source_net_id: nets.get(name), name })
    }
    return nets.get(name)!
  }
  parts.forEach((p, i) => {
    const id = `source_component_${i}`
    cj.push({
      type: "source_component", source_component_id: id, name: p.name, resistance: p.resistance, capacitance: p.capacitance,
      manufacturer_part_number: p.mpn, supplier_part_numbers: p.jlc ? { jlcpcb: [p.jlc] } : {},
    })
    cj.push({ type: "pcb_component", pcb_component_id: `pcb_component_${i}`, source_component_id: id, do_not_place: p.dnp ?? false })
    p.pins.forEach(([label, net], k) => {
      const port = `source_port_${i}_${k}`
      cj.push({ type: "source_port", source_port_id: port, source_component_id: id, name: label, pin_number: k + 1, port_hints: [label] })
      if (net) cj.push({ type: "source_trace", source_trace_id: `t_${port}`, connected_source_port_ids: [port], connected_source_net_ids: [netId(net)] })
    })
  })
  bridges.forEach(([a, b], i) =>
    cj.push({ type: "source_trace", source_trace_id: `bridge_${i}`, connected_source_port_ids: [], connected_source_net_ids: [netId(a), netId(b)] }))
  return cj
}

let run = 0
function check(parts: FxPart[], opts: { bridges?: [string, string][]; map?: ReturnType<typeof baseMap> } = {}) {
  const dir = join(root, `run${run++}`)
  mkdirSync(dir)
  writeFileSync(join(dir, "map.yaml"), stringify(opts.map ?? baseMap()))
  writeFileSync(join(dir, "circuit.json"), JSON.stringify(circuit(parts, opts.bridges)))
  return checkAmplifierNetlist({ mapPath: join(dir, "map.yaml"), circuitJsonPath: join(dir, "circuit.json"), throwOnHarnessError: true })
}
const rules = (r: ReturnType<typeof check>) => r.findings.map((f) => `${f.rule} ${f.subject}`).sort()
const edit = (name: string, change: (p: FxPart) => void) => goodParts().map((p) => (p.name === name ? (change(p), p) : p))

describe("check:amplifier-netlist on a synthetic board", () => {
  test("the correct board passes, whatever its net names and passive orientation", () => {
    const r = check(goodParts())
    expect(r.findings).toEqual([])
    expect(r.design).toMatchObject({ elements: 6, mapped: 5, notParts: 1, boardNodes: 6 })
    expect(r.board).toMatchObject({ parts: 10, pins: 23 })
  })

  test("a swapped pin: U1's inputs exchanged", () => {
    const r = check(edit("U1", (p) => { p.pins[0]![1] = "FB"; p.pins[1]![1] = "MID" }))
    expect(rules(r)).toEqual(["pin-wrong-node U1.IN_N (X_U inn)", "pin-wrong-node U1.IN_P (X_U inp)"])
    expect(r.findings.find((f) => f.subject.startsWith("U1.IN_P"))!.message).toContain("belongs on design node n_mid")
  })

  test("a polarised part fitted backwards", () => {
    const r = check(edit("C4", (p) => { p.pins = [["pin1", "GND"], ["pin2", "OUT"]] }))
    expect(rules(r)).toEqual(["pin-wrong-node C4.pin1 (C_P +)", "pin-wrong-node C4.pin2 (C_P -)"])
  })

  test("a wrong value", () => {
    const r = check(edit("R2", (p) => { p.resistance = 1e3 }))
    expect(rules(r)).toEqual(["value R2"])
    expect(r.findings[0]!.message).toBe("R_F is 10kΩ, the board carries 1kΩ")
  })

  test("a missing bank member", () => {
    const r = check(goodParts().filter((p) => p.name !== "C2"))
    expect(rules(r)).toEqual(["bank-sum C1..C3", "part-missing C1..C3"])
    expect(r.findings.find((f) => f.rule === "bank-sum")!.message).toContain("2 of 3 members carry a value, summing to 200nF")
  })

  test("two design nodes merged on one board net", () => {
    const r = check(goodParts(), { bridges: [["HT", "OUT"]] })
    expect(rules(r)).toEqual(["nodes-merged HT/OUT"])
    expect(r.findings[0]!.message).toContain("joins design nodes n_out and ht")
  })

  test("a floating pin, a do-not-fit part placed, a supplier code and an unexpected part", () => {
    const parts = edit("D1", (p) => { p.dnp = false })
    parts.find((p) => p.name === "U1")!.pins.push(["EP", ""])
    parts.find((p) => p.name === "R1")!.jlc = "C999"
    parts.find((p) => p.name === "C4")!.mpn = undefined // absent counts as wrong
    parts.push({ name: "R9", resistance: 1e3, pins: [["pin1", "IN"], ["pin2", "GND"]] })
    expect(rules(check(parts))).toEqual(["dnf-not-marked D1", "part-unexpected R9", "pin-uncovered U1", "supplier-code C4", "supplier-code R1"])
  })

  test("a chip's no-connect pin passes left open and fails when wired", () => {
    const map = baseMap()
    ;(map.parts.U1 as any).no_connect = ["NC1"]
    const parts = goodParts()
    const u1 = parts.find((p) => p.name === "U1")!
    u1.pins.push(["NC1", ""])
    expect(rules(check(parts, { map }))).toEqual([])
    u1.pins.find((q) => q[0] === "NC1")![1] = "GND"
    expect(rules(check(parts, { map }))).toEqual(["nc-connected U1"])
  })
})

describe("check:amplifier-netlist harness errors", () => {
  test("a frozen file edited after its SHA256SUMS", () => {
    writeFileSync(join(design, "card.inc"), `${files["card.inc"]}\n* edited\n`)
    expect(() => check(goodParts())).toThrow(/card\.inc: sha256 differs/)
    writeDesign()
  })

  test("channel pin keys that disagree with the model's .subckt", () => {
    const map = baseMap()
    map.parts.U1.channels.X_U.pins = { plus: "IN_P", inn: "IN_N", vcc: "VP", vee: "VN", out: "OUT" } as any
    expect(() => check(goodParts(), { map })).toThrow(/disagree with \.subckt OPATRAN's pins \(inp, inn, vcc, vee, out\)/)
  })

  test("a two-pin subcircuit part is mapped by its .subckt pins", () => {
    files["card.inc"] += "\nX_FB n_in n_inc BEAD2"
    writeDesign()
    try {
      const parts = [...goodParts(), { name: "FB1", pins: [["pin1", "IN"], ["pin2", "BC"]] as [string, string][] }]
      const map = baseMap()
      ;(map.parts as any).FB1 = { element: "X_FB", pins: { pa: "pin1", pb: "pin2" } }
      expect(rules(check(parts, { map }))).toEqual([])
      ;(map.parts as any).FB1.pins = { pa: "pin1", px: "pin2" }
      expect(() => check(parts, { map })).toThrow(/pins must name pa, pb/)
    } finally {
      files["card.inc"] = files["card.inc"]!.replace("\nX_FB n_in n_inc BEAD2", "")
      writeDesign()
    }
  })

  test("a netlist element in no map entry", () => {
    const map = baseMap()
    map.not_parts = []
    expect(() => check(goodParts(), { map })).toThrow(/element V_H \(card\.inc:8\) is in no map entry/)
  })
})
