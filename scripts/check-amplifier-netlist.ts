#!/usr/bin/env bun
/**
 * check:amplifier-netlist - proves the laid-out v2-lite amp card IS the frozen design the map names.
 *
 * The v2-lite card was designed and validated in SPICE (simulation/spice/amp-v2-lite/final-vN,
 * frozen under its SHA256SUMS; board-map.yaml's design_dir names which, and reports carry its
 * folder name as the label). There is no bench verification before fabrication, so the
 * simulation certifies the board only if the board is that netlist: every part present with the
 * value and supplier code the design names, and every pin on the node the netlist puts it on.
 * Both halves have failed here before on green builds: a floating pin on a real part
 * (TPS7A4700 SENSE, check:pin-connections) and decks modelling values the board did not carry
 * (check:deck-values). This gate closes both for this card, part for part, against the frozen
 * netlist rather than a hand-kept list.
 *
 * WHAT IT PROVES, through simulation/spice/amp-v2-lite/board-map.yaml (design notation to refdes):
 *   1. Parts: the board's electrical parts are exactly the mapped parts, the board-only parts and
 *      the connector (MARK* copper identity marks are etch art, not parts, and are skipped).
 *   2. Values: each part's resistance or capacitance equals its netlist element (0.5 %); a bank
 *      of parallel parts has its member count, each member's value and the element's total. JLC
 *      and manufacturer part numbers equal the map's.
 *   3. Nets: with the harness sources in merge_nodes shorted, the partition of board pins into
 *      board nets (source traces, source nets and internal connections, union-find) equals their
 *      partition into design nodes. A pin on the wrong node, two design nodes merged on one board
 *      net, a design node split over several board nets, a connected no-connect pin and a board
 *      pin the map does not cover are each a finding. Polarised parts are held to pin1 / pin2.
 *   4. Do not fit: a dnf part is marked do-not-place on the board (pcb_component.do_not_place,
 *      from the doNotPlace prop), and no other part is.
 *
 * The design side is checked before the board is read: every file against SHA256SUMS, every
 * netlist element accounted for (mapped or in not_parts), each map value against its element and
 * each op-amp / comparator channel's pin keys against the model's .subckt pin list. Any of those
 * failing is a harness error, because the proof cannot be made.
 *
 *   bun run scripts/check-amplifier-netlist.ts [--map <yaml>] [--circuit-json <path>]
 *
 * Exit 0 pass / 1 findings / 2 harness error.
 * Sidecar: dist/check-amplifier-netlist-result.json (Zod-validated, the check:deck-values shape).
 */
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { basename, dirname, isAbsolute, join, relative } from "node:path"
import { getSourcePortConnectivityMapFromCircuitJson } from "circuit-json-to-connectivity-map"
import { parse as parseYaml } from "yaml"
import { z } from "zod"
import { MARK_NAME_PREFIX } from "./lib/normalize-paste"
import { formatValue, parseSpiceValue, valuesMatch } from "./lib/spice-value.ts"

const GATE = "check:amplifier-netlist"
const projectRoot = process.cwd()
const sidecarPath = join(projectRoot, "dist", "check-amplifier-netlist-result.json")
const abs = (p: string) => (isAbsolute(p) ? p : join(projectRoot, p))

// --------------------------------------------------------------------- map schema
const node = z.union([z.string().min(1), z.number()]).transform(String)
const value = z.union([z.string().min(1), z.number()]).transform(String)
const codes = { lcsc: z.string().optional(), mpn: z.string().optional(), fit: z.literal("hand").optional() }
const polarity = z.strictObject({ pin1: node, pin2: node })

/** One part per netlist element: an R or C, optionally held to a polarity. */
const twoTerminalSchema = z.strictObject({ element: z.string(), value, ...codes, polarity: polarity.optional() })
/** Key "C9..C20": several parts that together make one element (parallel capacitors, sum). */
const bankSchema = z.strictObject({ element: z.string(), bank: z.number().int().min(2), each: value, ...codes })
/** A D, Q or X element with its terminals named: {anode, cathode}, {collector, base, emitter} or the X model's .subckt pins. */
const pinnedSchema = z.strictObject({
  element: z.string(),
  ...codes,
  pins: z.record(z.string(), z.string()),
  no_connect: z.array(z.string()).optional(),
})
/** An IC carrying subcircuit instances; a list of board pins means all of them sit on that node. */
const chipSchema = z.strictObject({
  ...codes,
  channels: z.record(
    z.string(),
    z.strictObject({ model: z.string(), pins: z.record(z.string(), z.union([z.string(), z.array(z.string()).min(1)])) }),
  ),
  extra_pins: z.record(z.string(), node).optional(),
  no_connect: z.array(z.string()).optional(),
})
/** A photorelay: one LED of the string (a D element) and one bidirectional switch (an S element). */
const relaySchema = z.strictObject({
  ...codes,
  led: z.strictObject({ element: z.string(), anode: z.string(), cathode: z.string() }),
  switch: z.strictObject({ element: z.string(), pins: z.tuple([z.string(), z.string()]) }),
})
const testPointSchema = z.strictObject({ node })
const boardOnlySchema = z.strictObject({
  role: z.string(),
  nodes: z.tuple([node, node]),
  value: value.optional(),
  ...codes,
  polarity: polarity.optional(),
  dnf: z.boolean().optional(),
})

const mapSchema = z.strictObject({
  design_dir: z.string(),
  netlist: z.array(z.string()).min(1),
  merge_nodes: z.array(z.array(node).min(2)),
  connector: z.record(z.string(), z.record(z.string(), node)),
  parts: z.record(z.string(), z.record(z.string(), z.unknown())),
  not_parts: z.array(z.union([
    z.string(),
    z.array(z.string()),
    z.strictObject({ file: z.string(), globs: z.array(z.string().min(1)).min(1) }),
  ])),
  board_only: z.record(z.string(), z.record(z.string(), z.unknown())),
})

// --------------------------------------------------------------------- netlist
type Element = { name: string; file: string; line: number; nodes: string[]; value?: string; model?: string }

/** SPICE logical lines: `+` continuations joined, comments and `;` tails dropped. */
function logicalLines(text: string): { text: string; line: number }[] {
  const out: { text: string; line: number }[] = []
  text.split(/\r?\n/).forEach((raw, i) => {
    const t = raw.replace(/;.*$/, "").trim()
    if (t.startsWith("+") && out.length > 0) out[out.length - 1]!.text += ` ${t.slice(1).trim()}`
    else if (t && !t.startsWith("*")) out.push({ text: t, line: i + 1 })
  })
  return out
}

/** `.subckt NAME pins... [params: ...]` definitions: the pin order an X line's nodes follow. */
function subcktPins(text: string): [string, string[]][] {
  return logicalLines(text)
    .map((l) => l.text.split(/\s+/))
    .filter((t) => t[0]!.toLowerCase() === ".subckt")
    .map((t) => {
      const args = t.slice(2)
      const end = args.findIndex((a) => a.includes("=") || a.toLowerCase() === "params:")
      return [t[1]!, end < 0 ? args : args.slice(0, end)]
    })
}

/** Top-level element lines; .subckt bodies and dot-cards skipped. Q is the 3-node form (every Q here). */
function parseElements(text: string, file: string): Element[] {
  const out: Element[] = []
  let depth = 0
  for (const { text: t, line } of logicalLines(text)) {
    const [name, ...rest] = t.split(/\s+/) as [string, ...string[]]
    const card = name.toLowerCase()
    if (card === ".subckt") depth++
    else if (card === ".ends") depth--
    if (depth > 0 || card.startsWith(".")) continue
    const base = { name, file, line }
    switch (name[0]!.toUpperCase()) {
      case "R": case "C": case "L": out.push({ ...base, nodes: rest.slice(0, 2), value: rest[2] }); break
      case "D": out.push({ ...base, nodes: rest.slice(0, 2), model: rest[2] }); break
      case "Q": out.push({ ...base, nodes: rest.slice(0, 3), model: rest[3] }); break
      case "S": out.push({ ...base, nodes: rest.slice(0, 4), model: rest[4] }); break
      case "X": {
        const end = rest.findIndex((a) => a.includes("=") || a.toLowerCase() === "params:")
        const args = end < 0 ? rest : rest.slice(0, end)
        out.push({ ...base, nodes: args.slice(0, -1), model: args.at(-1) })
        break
      }
      default: out.push({ ...base, nodes: rest.slice(0, 2), value: rest.slice(2).join(" ") })
    }
  }
  return out
}

// --------------------------------------------------------------------- expected board
type PinSpec = { label: string; node: string; role: string }
type PairSpec = { labels: [string, string]; nodes: [string, string]; role: string }
type Expected = {
  refdes: string
  what: string
  value?: { want: number; field: "resistance" | "capacitance"; unit: string; element: string }
  lcsc?: string
  mpn?: string
  dnf: boolean
  fixed: PinSpec[]
  pairs: PairSpec[]
  noConnect: string[]
}
type Bank = { key: string; element: string; members: string[]; want: number; field: "resistance" | "capacitance"; unit: string }

const VALUE_FIELD: Record<string, { field: "resistance" | "capacitance"; unit: string }> = {
  R: { field: "resistance", unit: "Ω" },
  C: { field: "capacitance", unit: "F" },
}
const TERMINALS: Record<string, string[]> = { D: ["anode", "cathode"], Q: ["collector", "base", "emitter"] }

export type Section = "parts" | "values" | "pins" | "nets" | "dnf"
export type Finding = { section: Section; rule: string; subject: string; message: string }
export type V2liteResult = {
  findings: Finding[]
  notes: string[]
  circuitJsonPath: string
  design: { label: string; elements: number; mapped: number; notParts: number; nodes: number; boardNodes: number; merges: string[] }
  board: { parts: number; pins: number; nets: number }
}
export type V2liteOptions = {
  mapPath?: string
  circuitJsonPath?: string
  /** Throw instead of process.exit, so tests can assert on harness errors. */
  throwOnHarnessError?: boolean
}

export function checkAmplifierNetlist(opts: V2liteOptions = {}): V2liteResult {
  const mapPath = abs(opts.mapPath ?? "simulation/spice/amp-v2-lite/board-map.yaml")
  const cjPath = abs(opts.circuitJsonPath ?? "dist/boards/tscircuit/amplifier/circuit.json")
  const rel = (p: string) => relative(projectRoot, p)

  function bail(lines: string[]): never {
    const msg = lines.join("\n  ")
    if (opts.throwOnHarnessError) throw new Error(`${GATE}: ${msg}`)
    console.error(`${GATE} harness error:\n  ${msg}`)
    process.exit(2)
  }

  // ------------------------------------------------------------- map + frozen design
  if (!existsSync(mapPath)) bail([`map not found: ${rel(mapPath)}`])
  const parsed = mapSchema.safeParse(parseYaml(readFileSync(mapPath, "utf8")))
  if (!parsed.success) bail(parsed.error.issues.map((i) => `${rel(mapPath)} ${i.path.join(".") || "(root)"}: ${i.message}`))
  const map = parsed.data
  const designDir = abs(map.design_dir)

  const sumsPath = join(designDir, "SHA256SUMS")
  if (!existsSync(sumsPath)) bail([`${rel(sumsPath)} not found: the design is not frozen`])
  const sums = new Map<string, string>()
  for (const l of readFileSync(sumsPath, "utf8").split(/\r?\n/)) {
    const m = /^([0-9a-f]{64})\s+\*?(.+)$/.exec(l.trim())
    if (m) sums.set(m[2]!, m[1]!)
  }
  const shaErrors: string[] = []
  for (const [file, want] of sums) {
    const p = join(designDir, file)
    if (!existsSync(p)) shaErrors.push(`${file}: listed in SHA256SUMS but missing`)
    else if (createHash("sha256").update(readFileSync(p)).digest("hex") !== want)
      shaErrors.push(`${file}: sha256 differs from SHA256SUMS (the frozen design was edited)`)
  }
  for (const f of map.netlist) if (!sums.has(f)) shaErrors.push(`${f}: a netlist file the map names is not in SHA256SUMS`)
  if (shaErrors.length) bail(shaErrors)

  // Subcircuit pin orders from every frozen file (models_fade.inc carries OPFOL / OPATRAN).
  const subckts = new Map<string, string[]>()
  const errors: string[] = []
  for (const file of sums.keys()) {
    for (const [name, pins] of subcktPins(readFileSync(join(designDir, file), "utf8"))) {
      const seen = subckts.get(name.toUpperCase())
      if (seen && seen.join(" ") !== pins.join(" ")) errors.push(`.subckt ${name} is defined twice with different pins`)
      subckts.set(name.toUpperCase(), pins)
    }
  }

  const elements = map.netlist.flatMap((f) => parseElements(readFileSync(join(designDir, f), "utf8"), f))
  const byName = new Map<string, Element>()
  for (const e of elements) {
    if (byName.has(e.name)) errors.push(`element ${e.name} appears twice (${byName.get(e.name)!.file}, ${e.file})`)
    byName.set(e.name, e)
  }

  // Harness sources that are copper on the board: each group is one node, "0" wins the name.
  const canon = new Map<string, string>()
  for (const group of map.merge_nodes) {
    const c = group.includes("0") ? "0" : group[0]!
    for (const n of group) {
      if (canon.has(n)) errors.push(`merge_nodes lists ${n} twice`)
      canon.set(n, c)
    }
  }
  const N = (n: string) => canon.get(n) ?? n
  const designNodes = new Set(elements.flatMap((e) => e.nodes.map(N)))
  for (const n of canon.keys()) if (!elements.some((e) => e.nodes.includes(n)))
    errors.push(`merge_nodes names ${n}, which no netlist element uses`)

  const claimed = new Map<string, string>()
  function claim(name: string, by: string, kinds: string): Element | undefined {
    const e = byName.get(name)
    if (!e) return void errors.push(`${by} maps element ${name}, which the netlist does not have`)
    if (claimed.has(name)) return void errors.push(`${by} and ${claimed.get(name)} both map element ${name}`)
    if (!kinds.includes(name[0]!.toUpperCase())) return void errors.push(`${by} maps ${name}, which is not a ${kinds} element`)
    claimed.set(name, by)
    return e
  }
  const knownNode = (n: string, where: string) => {
    if (!designNodes.has(N(n))) errors.push(`${where} names node ${n}, which no netlist element uses`)
    return N(n)
  }
  /** The map's value against the element's; a harness-parameter element takes the map's, as a note. */
  const notes: string[] = []
  function valueOf(e: Element, want: number | null, shownWant: string, refdes: string): number | undefined {
    if (want === null) return void errors.push(`${refdes}: map value ${shownWant} is not a number`)
    const own = parseSpiceValue(e.value ?? "")
    if (own === null) notes.push(`${refdes}: ${e.name}'s value is ${e.value} in ${e.file}, a harness parameter; the board is held to the map's ${shownWant}`)
    else if (!valuesMatch(own, want)) errors.push(`${refdes}: the map makes ${e.name} ${shownWant} but the netlist has ${e.value} (${e.file}:${e.line})`)
    return want
  }
  const sameNodes = (a: string[], b: string[]) => [...a].map(N).sort().join(" ") === [...b].map(N).sort().join(" ")

  const expected: Expected[] = []
  const banks: Bank[] = []
  const blank = (refdes: string, what: string, c: { lcsc?: string; mpn?: string }): Expected =>
    ({ refdes, what, lcsc: c.lcsc, mpn: c.mpn, dnf: false, fixed: [], pairs: [], noConnect: [] })

  for (const [key, raw] of Object.entries(map.parts)) {
    const where = `parts.${key}`
    const schema = key.includes("..") ? bankSchema : "channels" in raw ? chipSchema : "led" in raw ? relaySchema
      : "pins" in raw ? pinnedSchema : twoTerminalSchema
    const r = schema.safeParse(raw)
    if (!r.success) {
      errors.push(...r.error.issues.map((i) => `${where}.${i.path.join(".")}: ${i.message}`))
      continue
    }
    const p = r.data as any
    if (key.includes("..")) {
      const b = p as z.infer<typeof bankSchema>
      const m = /^([A-Z]+)(\d+)\.\.([A-Z]+)(\d+)$/.exec(key)
      if (!m || m[1] !== m[3] || Number(m[2]) > Number(m[4])) { errors.push(`${where}: not a refdes range`); continue }
      const members = Array.from({ length: Number(m[4]) - Number(m[2]) + 1 }, (_, i) => `${m[1]}${Number(m[2]) + i}`)
      if (members.length !== b.bank) errors.push(`${where}: the range holds ${members.length} parts but bank says ${b.bank}`)
      const e = claim(b.element, key, "RC")
      const each = parseSpiceValue(b.each)
      if (!e) continue
      if (each === null) { errors.push(`${where}: each ${b.each} is not a number`); continue }
      const vf = VALUE_FIELD[e.name[0]!.toUpperCase()]!
      const want = valueOf(e, each * members.length, `${members.length} x ${b.each}`, key)
      if (want === undefined) continue
      banks.push({ key, element: e.name, members, want, ...vf })
      members.forEach((refdes, i) => {
        const x = blank(refdes, `bank ${e.name}, ${i + 1} of ${members.length}`, b)
        x.value = { want: each, ...vf, element: `each member of ${e.name}` }
        x.pairs.push({ labels: ["pin1", "pin2"], nodes: [N(e.nodes[0]!), N(e.nodes[1]!)], role: `${e.name} bank` })
        expected.push(x)
      })
    } else if ("channels" in p) {
      const c = p as z.infer<typeof chipSchema>
      const x = blank(key, Object.keys(c.channels).join(" + "), c)
      for (const [inst, ch] of Object.entries(c.channels)) {
        const e = claim(inst, key, "X")
        const pins = subckts.get(ch.model.toUpperCase())
        if (!e) continue
        if (e.model?.toUpperCase() !== ch.model.toUpperCase()) { errors.push(`${where}: ${inst} is model ${e.model} in the netlist, not ${ch.model}`); continue }
        if (!pins) { errors.push(`${where}: no .subckt ${ch.model} in the frozen design`); continue }
        if (pins.length !== e.nodes.length) { errors.push(`${inst} has ${e.nodes.length} nodes but .subckt ${ch.model} has ${pins.length} pins`); continue }
        if (Object.keys(ch.pins).sort().join(" ") !== [...pins].sort().join(" ")) {
          errors.push(`${where}.channels.${inst}: the map's pin keys (${Object.keys(ch.pins).join(", ")}) disagree with .subckt ${ch.model}'s pins (${pins.join(", ")})`)
          continue
        }
        pins.forEach((pin, i) => {
          for (const label of [ch.pins[pin]!].flat()) x.fixed.push({ label, node: N(e.nodes[i]!), role: `${inst} ${pin}` })
        })
      }
      for (const [label, n] of Object.entries(c.extra_pins ?? {})) x.fixed.push({ label, node: knownNode(n, where), role: "extra pin" })
      x.noConnect.push(...(c.no_connect ?? []))
      expected.push(x)
    } else if ("led" in p) {
      const k = p as z.infer<typeof relaySchema>
      const x = blank(key, `${k.led.element} + ${k.switch.element}`, k)
      const led = claim(k.led.element, key, "D")
      const sw = claim(k.switch.element, key, "S")
      if (led) {
        x.fixed.push({ label: k.led.anode, node: N(led.nodes[0]!), role: `${led.name} anode` })
        x.fixed.push({ label: k.led.cathode, node: N(led.nodes[1]!), role: `${led.name} cathode` })
      }
      if (sw) x.pairs.push({ labels: k.switch.pins, nodes: [N(sw.nodes[0]!), N(sw.nodes[1]!)], role: `${sw.name} switch` })
      expected.push(x)
    } else if ("pins" in p) {
      const d = p as z.infer<typeof pinnedSchema>
      const e = claim(d.element, key, "DQX")
      if (!e) continue
      const terms = e.name[0]!.toUpperCase() === "X" ? subckts.get((e.model ?? "").toUpperCase()) : TERMINALS[e.name[0]!.toUpperCase()]
      if (!terms) { errors.push(`${where}: no .subckt ${e.model} in the frozen design`); continue }
      if (terms.length !== e.nodes.length) { errors.push(`${e.name} has ${e.nodes.length} nodes but .subckt ${e.model} has ${terms.length} pins`); continue }
      if (Object.keys(d.pins).sort().join(" ") !== [...terms].sort().join(" ")) {
        errors.push(`${where}: pins must name ${terms.join(", ")} for a ${e.name[0]} element, got ${Object.keys(d.pins).join(", ")}`)
        continue
      }
      const x = blank(key, `${e.name} ${e.model ?? ""}`.trim(), d)
      terms.forEach((t, i) => x.fixed.push({ label: d.pins[t]!, node: N(e.nodes[i]!), role: `${e.name} ${t}` }))
      x.noConnect.push(...(d.no_connect ?? []))
      expected.push(x)
    } else {
      const t = p as z.infer<typeof twoTerminalSchema>
      const e = claim(t.element, key, "RC")
      if (!e) continue
      const want = valueOf(e, parseSpiceValue(t.value), t.value, key)
      const x = blank(key, `${e.name} ${e.value}`, t)
      if (want !== undefined) x.value = { want, ...VALUE_FIELD[e.name[0]!.toUpperCase()]!, element: e.name }
      if (t.polarity) {
        if (!sameNodes([t.polarity.pin1, t.polarity.pin2], e.nodes)) errors.push(`${where}: polarity nodes are not ${e.name}'s (${e.nodes.join(", ")})`)
        x.fixed.push({ label: "pin1", node: N(t.polarity.pin1), role: `${e.name} +` })
        x.fixed.push({ label: "pin2", node: N(t.polarity.pin2), role: `${e.name} -` })
      } else {
        x.pairs.push({ labels: ["pin1", "pin2"], nodes: [N(e.nodes[0]!), N(e.nodes[1]!)], role: e.name })
      }
      expected.push(x)
    }
  }

  for (const [refdes, pins] of Object.entries(map.connector)) {
    const x = blank(refdes, "edge connector", {})
    for (const [label, n] of Object.entries(pins)) x.fixed.push({ label, node: knownNode(n, `connector.${refdes}`), role: "finger" })
    expected.push(x)
  }

  for (const [refdes, raw] of Object.entries(map.board_only)) {
    const where = `board_only.${refdes}`
    if ("node" in raw) {
      const r = testPointSchema.safeParse(raw)
      if (!r.success) { errors.push(`${where}: ${r.error.issues[0]!.message}`); continue }
      const x = blank(refdes, "test point", {})
      x.fixed.push({ label: "pin1", node: knownNode(r.data.node, where), role: "test point" })
      expected.push(x)
      continue
    }
    const r = boardOnlySchema.safeParse(raw)
    if (!r.success) { errors.push(...r.error.issues.map((i) => `${where}.${i.path.join(".")}: ${i.message}`)); continue }
    const b = r.data
    const x = blank(refdes, `board-only: ${b.role}`, b)
    x.dnf = b.dnf ?? false
    const [n1, n2] = b.nodes.map((n) => knownNode(n, where)) as [string, string]
    const vf = VALUE_FIELD[refdes[0]!]
    if (b.value !== undefined) {
      const want = parseSpiceValue(b.value)
      if (want === null || !vf) errors.push(`${where}: value ${b.value} is not a number for an R or C refdes`)
      else x.value = { want, ...vf, element: b.role }
    }
    if (b.polarity) {
      if (!sameNodes([b.polarity.pin1, b.polarity.pin2], b.nodes)) errors.push(`${where}: polarity nodes are not its nodes`)
      x.fixed.push({ label: "pin1", node: N(b.polarity.pin1), role: "board-only +" })
      x.fixed.push({ label: "pin2", node: N(b.polarity.pin2), role: "board-only -" })
    } else {
      x.pairs.push({ labels: ["pin1", "pin2"], nodes: [n1, n2], role: "board-only" })
    }
    expected.push(x)
  }

  // Every element is a part or declared not one. A {file, globs} entry matches in that file only:
  // photorelays_c.inc's C_MS* is not mute_c1822.inc's C_MS.
  const notParts = new Set<string>()
  for (const entry of map.not_parts.flat()) {
    if (typeof entry === "string") {
      if (!byName.has(entry)) errors.push(`not_parts names ${entry}, which the netlist does not have`)
      notParts.add(entry)
      continue
    }
    if (!map.netlist.includes(entry.file)) { errors.push(`not_parts scopes globs to ${entry.file}, which is not a netlist file`); continue }
    for (const glob of entry.globs) {
      const re = new RegExp(`^${glob.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`)
      const hits = elements.filter((e) => e.file === entry.file && re.test(e.name))
      if (hits.length === 0) errors.push(`not_parts glob ${glob} matches nothing in ${entry.file}`)
      for (const e of hits) notParts.add(e.name)
    }
  }
  for (const e of elements) {
    if (claimed.has(e.name) && notParts.has(e.name)) errors.push(`${e.name} is mapped to ${claimed.get(e.name)} and listed in not_parts`)
    if (!claimed.has(e.name) && !notParts.has(e.name)) errors.push(`netlist element ${e.name} (${e.file}:${e.line}) is in no map entry and not in not_parts`)
  }
  if (errors.length) bail([`the map does not describe the frozen design (${rel(mapPath)}):`, ...errors])

  // ------------------------------------------------------------- board
  if (!existsSync(cjPath)) bail([`${rel(cjPath)} not found: build it with \`bun run build:board amplifier\``])
  let cj: any[]
  try {
    cj = JSON.parse(readFileSync(cjPath, "utf8"))
  } catch (err) {
    bail([`${rel(cjPath)} is not JSON: ${err instanceof Error ? err.message : String(err)}`])
  }
  const findings: Finding[] = []
  const add = (section: Section, rule: string, subject: string, message: string) => findings.push({ section, rule, subject, message })

  const sources = cj.filter((e) => e.type === "source_component" && typeof e.name === "string")
  const parts = new Map<string, any>(sources.filter((e) => !e.name.startsWith(MARK_NAME_PREFIX)).map((e) => [e.name, e]))
  const pcbOf = new Map<string, any>(cj.filter((e) => e.type === "pcb_component").map((e) => [e.source_component_id, e]))
  const allPorts = cj.filter((e) => e.type === "source_port")
  const portsOf = new Map<string, any[]>()
  for (const p of allPorts) portsOf.set(p.source_component_id, [...(portsOf.get(p.source_component_id) ?? []), p])

  const cmap = getSourcePortConnectivityMapFromCircuitJson(cj)
  const netOf = (portId: string) => cmap.getNetConnectedToId(portId) ?? `lone:${portId}`
  const netNames = new Map<string, string[]>()
  for (const n of cj.filter((e) => e.type === "source_net")) {
    const id = netOf(n.source_net_id)
    netNames.set(id, [...(netNames.get(id) ?? []), n.name])
  }
  const netPortCount = new Map<string, number>()
  for (const p of allPorts) netPortCount.set(netOf(p.source_port_id), (netPortCount.get(netOf(p.source_port_id)) ?? 0) + 1)

  const pinName = new Map<string, string>()   // port id to "R8.pin1"
  for (const sc of sources) for (const p of portsOf.get(sc.source_component_id) ?? []) pinName.set(p.source_port_id, `${sc.name}.${p.name}`)
  const listPins = (ids: string[], max = 6) =>
    ids.length <= max ? ids.map((i) => pinName.get(i)).join(", ") : `${ids.slice(0, max).map((i) => pinName.get(i)).join(", ")} and ${ids.length - max} more`
  const netPorts = (net: string) => allPorts.filter((p) => netOf(p.source_port_id) === net).map((p) => p.source_port_id)
  const netLabel = (net: string) =>
    net.startsWith("lone:") ? "no net" : netNames.has(net) ? [...new Set(netNames.get(net))].join("/") : `unnamed net (${listPins(netPorts(net), 3)})`

  // 1. parts
  const expectedBy = new Map(expected.map((x) => [x.refdes, x]))
  const bankOf = new Map(banks.flatMap((b) => b.members.map((m) => [m, b] as const)))
  for (const x of expected) if (!parts.has(x.refdes) && !bankOf.has(x.refdes)) add("parts", "part-missing", x.refdes, `not on the board (${x.what})`)
  for (const b of banks) {
    const missing = b.members.filter((m) => !parts.has(m))
    if (missing.length) add("parts", "part-missing", b.key, `${missing.length} of ${b.members.length} members of bank ${b.element} not on the board: ${missing.join(", ")}`)
  }
  for (const [name, sc] of parts) if (!expectedBy.has(name))
    add("parts", "part-unexpected", name, `on the board (${sc.ftype}${sc.manufacturer_part_number ? `, ${sc.manufacturer_part_number}` : ""}) but in no map entry`)

  // 2. values and supplier codes
  for (const x of expected) {
    const sc = parts.get(x.refdes)
    if (!sc) continue
    if (x.value) {
      const got = sc[x.value.field]
      const want = `${x.value.element} is ${formatValue(x.value.want, x.value.unit)}`
      if (typeof got !== "number") add("values", "value", x.refdes, `${want}, the board part carries no ${x.value.field}`)
      else if (!valuesMatch(got, x.value.want)) add("values", "value", x.refdes, `${want}, the board carries ${formatValue(got, x.value.unit)}`)
    }
    if (x.lcsc) {
      const jlc: string[] = sc.supplier_part_numbers?.jlcpcb ?? []
      if (!jlc.includes(x.lcsc)) add("values", "supplier-code", x.refdes, `JLC ${x.lcsc} expected, the board carries ${jlc.length ? jlc.join(", ") : "no JLC code"}`)
    }
    if (x.mpn && sc.manufacturer_part_number !== x.mpn)
      add("values", "supplier-code", x.refdes, `MPN ${x.mpn} expected, the board carries ${sc.manufacturer_part_number ?? "no MPN"}`)
  }
  for (const b of banks) {
    const present = b.members.filter((m) => typeof parts.get(m)?.[b.field] === "number")
    const sum = present.reduce((s, m) => s + parts.get(m)[b.field], 0)
    if (present.length > 0 && (present.length !== b.members.length || !valuesMatch(sum, b.want)))
      add("values", "bank-sum", b.key, `${b.element} is ${formatValue(b.want, b.unit)}; ${present.length} of ${b.members.length} members carry a value, summing to ${formatValue(sum, b.unit)}`)
  }

  // 3. pins: resolve each map label to one port of its part
  const assigned = new Map<string, { node: string; shown: string }>()
  const covered = new Set<string>()
  function resolve(x: Expected, label: string, role: string): any | undefined {
    const sc = parts.get(x.refdes)
    if (!sc) return undefined
    const hits = (portsOf.get(sc.source_component_id) ?? []).filter((p: any) =>
      p.name === label || (p.port_hints ?? []).includes(label) || `pin${p.pin_number}` === label)
    if (hits.length === 1) {
      covered.add(hits[0].source_port_id)
      return hits[0]
    }
    add("pins", hits.length ? "pin-label-ambiguous" : "pin-label-missing", x.refdes,
      hits.length ? `pin label ${label} (${role}) matches ${hits.length} pins` : `has no pin labelled ${label} (${role})`)
  }
  const votes = new Map<string, Map<string, number>>()   // board net to design node to pins
  function assign(port: any, node: string, shown: string) {
    const prior = assigned.get(port.source_port_id)
    if (prior && prior.node !== node) {
      add("pins", "pin-double-mapped", shown.split(" ")[0]!, `the map puts this pin on ${prior.node} (${prior.shown}) and on ${node} (${shown})`)
      return
    }
    assigned.set(port.source_port_id, { node, shown })
    const net = netOf(port.source_port_id)
    const v = votes.get(net) ?? new Map<string, number>()
    v.set(node, (v.get(node) ?? 0) + 1)
    votes.set(net, v)
  }
  const pending: { x: Expected; pair: PairSpec; ports: [any, any] }[] = []
  const noConnects: { x: Expected; label: string; port: any }[] = []
  for (const x of expected) {
    for (const f of x.fixed) {
      const port = resolve(x, f.label, f.role)
      if (port) assign(port, f.node, `${x.refdes}.${f.label} (${f.role})`)
    }
    for (const pair of x.pairs) {
      const ports = pair.labels.map((l) => resolve(x, l, pair.role))
      if (ports[0] && ports[1]) pending.push({ x, pair, ports: ports as [any, any] })
    }
    for (const label of x.noConnect) {
      const port = resolve(x, label, "no connect")
      if (port) noConnects.push({ x, label, port })
    }
  }
  // Unpolarised two-terminal parts fit either way round: orient each by the nodes its board nets
  // already carry, anchored on the fixed pins (chips, connector, test points, polarised parts).
  const score = (p: (typeof pending)[number], a: string, b: string) =>
    (votes.get(netOf(p.ports[0].source_port_id))?.get(a) ?? 0) + (votes.get(netOf(p.ports[1].source_port_id))?.get(b) ?? 0)
  const orient = (p: (typeof pending)[number], straight: boolean) => {
    const [a, b] = straight ? p.pair.nodes : [p.pair.nodes[1], p.pair.nodes[0]]
    assign(p.ports[0], a, `${p.x.refdes}.${p.pair.labels[0]} (${p.pair.role})`)
    assign(p.ports[1], b, `${p.x.refdes}.${p.pair.labels[1]} (${p.pair.role})`)
  }
  let todo = pending
  while (todo.length) {
    const before = todo.length
    todo = todo.filter((p) => {
      const s = score(p, p.pair.nodes[0], p.pair.nodes[1])
      const c = score(p, p.pair.nodes[1], p.pair.nodes[0])
      if (s === c) return true
      orient(p, s > c)
      return false
    })
    if (todo.length === before) orient(todo.shift()!, true)
  }
  for (const [name, sc] of parts) {
    if (!expectedBy.has(name)) continue
    for (const p of portsOf.get(sc.source_component_id) ?? []) if (!covered.has(p.source_port_id))
      add("pins", "pin-uncovered", name, `pin ${p.name} (pin ${p.pin_number}) is in no map entry, so it has no design node; it sits on ${netLabel(netOf(p.source_port_id))}`)
  }

  // 4. nets: the board-net partition against the design-node partition
  const cells = new Map<string, Map<string, string[]>>()   // board net to design node to port ids
  const nodePorts = new Map<string, string[]>()
  for (const [id, a] of assigned) {
    const net = netOf(id)
    const cell = cells.get(net) ?? new Map<string, string[]>()
    cell.set(a.node, [...(cell.get(a.node) ?? []), id])
    cells.set(net, cell)
    nodePorts.set(a.node, [...(nodePorts.get(a.node) ?? []), id])
  }
  // A board net's home node: the one with most pins there, then the one most wholly there.
  const home = new Map<string, string>()
  for (const [net, cell] of cells) {
    const rank = ([n, ids]: [string, string[]]) => [ids.length, ids.length / nodePorts.get(n)!.length]
    home.set(net, [...cell].sort((a, b) => {
      const [ca, fa] = rank(a), [cb, fb] = rank(b)
      return cb! - ca! || fb! - fa! || a[0].localeCompare(b[0])
    })[0]![0])
  }
  const netsOfNode = (node: string, except: string) =>
    [...new Set(nodePorts.get(node)!.map(netOf))].filter((n) => n !== except).map(netLabel).join(", ")
  for (const [net, cell] of cells) {
    const h = home.get(net)!
    const merged: string[] = []
    for (const [n, ids] of cell) {
      if (n === h) continue
      if (ids.length === nodePorts.get(n)!.length) merged.push(n)
      else for (const id of ids)
        add("nets", "pin-wrong-node", assigned.get(id)!.shown,
          `belongs on design node ${n}, whose other pins are on ${netsOfNode(n, net)}, but sits on board net ${netLabel(net)} (design node ${h})`)
    }
    if (merged.length) {
      const detail = [h, ...merged].map((n) => `${n} (${listPins(cell.get(n)!)})`).join("; ")
      add("nets", "nodes-merged", netLabel(net), `joins design nodes ${[h, ...merged].join(" and ")}: ${detail}`)
    }
  }
  for (const [n] of nodePorts) {
    const homes = [...cells].filter(([net, cell]) => home.get(net) === n && cell.has(n))
    if (homes.length > 1)
      add("nets", "node-split", n, `design node ${n} is split over ${homes.length} board nets: ${homes.map(([net, cell]) => `${netLabel(net)} (${listPins(cell.get(n)!)})`).join("; ")}`)
  }
  for (const { x, label, port } of noConnects) {
    const net = netOf(port.source_port_id)
    if ((netPortCount.get(net) ?? 0) > 1)
      add("nets", "nc-connected", x.refdes, `pin ${label} must be left unconnected but sits on board net ${netLabel(net)} with ${listPins(netPorts(net).filter((i) => i !== port.source_port_id))}`)
  }

  // 5. do not fit
  for (const [name, sc] of parts) {
    const dnp = pcbOf.get(sc.source_component_id)?.do_not_place === true
    const x = expectedBy.get(name)
    if (x?.dnf && !dnp) add("dnf", "dnf-not-marked", name, `${x.what} is do-not-fit, but the board places it (set doNotPlace on the part)`)
    if (x && !x.dnf && dnp) add("dnf", "dnp-unexpected", name, `the board marks it do-not-place, but the design fits it (${x.what})`)
  }

  const boardNodes = new Set(expected.flatMap((x) => [...x.fixed.map((f) => f.node), ...x.pairs.flatMap((p) => p.nodes)]))
  const partPorts = [...parts.values()].flatMap((sc) => portsOf.get(sc.source_component_id) ?? [])
  return {
    findings,
    notes,
    circuitJsonPath: cjPath,
    design: {
      label: basename(designDir),
      elements: elements.length,
      mapped: claimed.size,
      notParts: notParts.size,
      nodes: designNodes.size,
      boardNodes: boardNodes.size,
      merges: map.merge_nodes.map((g) => g.join(" = ")),
    },
    board: { parts: parts.size, pins: partPorts.length, nets: new Set(partPorts.map((p) => netOf(p.source_port_id))).size },
  }
}

// --------------------------------------------------------------------- CLI
const cliArg = (flag: string): string | undefined => {
  const k = process.argv.indexOf(flag)
  return k >= 0 ? process.argv[k + 1] : undefined
}

if (import.meta.main) {
  const t0 = performance.now()
  const result = checkAmplifierNetlist({ mapPath: cliArg("--map"), circuitJsonPath: cliArg("--circuit-json") })
  const { findings, notes, design, board } = result
  const boardPath = relative(projectRoot, result.circuitJsonPath)

  console.log(`${GATE}: ${boardPath} against ${design.label}`)
  console.log(`  design: ${design.elements} elements (${design.mapped} on board parts, ${design.notParts} not parts); ${design.nodes} nodes after merging ${design.merges.join(", ")}; ${design.boardNodes} reach board pins`)
  console.log(`  board:  ${board.parts} electrical parts, ${board.pins} pins, ${board.nets} nets`)
  const titles: Record<Section, string> = { parts: "Parts", values: "Values and supplier codes", pins: "Pins", nets: "Nets", dnf: "Do not fit" }
  for (const section of Object.keys(titles) as Section[]) {
    const fs_ = findings.filter((f) => f.section === section)
    if (fs_.length === 0) continue
    console.log(`\n${titles[section]} (${fs_.length})`)
    for (const f of fs_) console.log(`  ✗ ${f.subject}: ${f.message}`)
  }
  if (notes.length) {
    console.log(`\nNotes`)
    for (const n of notes) console.log(`  ~ ${n}`)
  }

  const sidecarSchema = z.strictObject({
    gate: z.literal(GATE),
    generatedAt: z.string(),
    overallStatus: z.enum(["pass", "fail"]),
    hardFails: z.number().int(),
    softFails: z.number().int(),
    waived: z.number().int(),
    designElements: z.number().int(),
    designNodes: z.number().int(),
    boardParts: z.number().int(),
    boardPins: z.number().int(),
    boards: z.array(
      z.strictObject({
        board: z.string(),
        path: z.string(),
        preCam: z.boolean(),
        scanned: z.number().int(),
        durationMs: z.number(),
        hardFails: z.number().int(),
        softFails: z.number().int(),
        waived: z.number().int(),
        findings: z.array(
          z.strictObject({
            gate: z.literal(GATE),
            board: z.string(),
            rule: z.string(),
            severity: z.enum(["hard", "soft"]),
            status: z.enum(["fail", "warn"]),
            message: z.string(),
          }),
        ),
        skips: z.array(z.strictObject({ gate: z.literal(GATE), board: z.string(), reason: z.string() })),
      }),
    ),
  })
  const sidecar = sidecarSchema.parse({
    gate: GATE,
    generatedAt: new Date().toISOString(),
    overallStatus: findings.length ? "fail" : "pass",
    hardFails: findings.length,
    softFails: 0,
    waived: 0,
    designElements: design.elements,
    designNodes: design.boardNodes,
    boardParts: board.parts,
    boardPins: board.pins,
    boards: [{
      board: "amplifier",
      path: boardPath,
      preCam: !boardPath.endsWith("fab.circuit.json"),
      scanned: 1,
      durationMs: performance.now() - t0,
      hardFails: findings.length,
      softFails: 0,
      waived: 0,
      findings: findings.map((f) => ({
        gate: GATE, board: "amplifier", rule: f.rule, severity: "hard" as const, status: "fail" as const, message: `${f.subject}: ${f.message}`,
      })),
      skips: notes.map((n) => ({ gate: GATE, board: "amplifier", reason: n })),
    }],
  })
  mkdirSync(dirname(sidecarPath), { recursive: true })
  writeFileSync(sidecarPath, JSON.stringify(sidecar, null, 2))
  console.log(`\nSidecar: ${relative(projectRoot, sidecarPath)}`)

  if (findings.length) {
    console.error(`FAIL: ${findings.length} finding(s); the board is not ${design.label}.`)
    process.exit(1)
  }
  console.log(`✓ amplifier-netlist: ${board.parts} parts and ${board.pins} pins match ${design.label} (${design.boardNodes} design nodes).`)
  process.exit(0)
}
