#!/usr/bin/env bun
/**
 * Datasheet pin-connection audit (2026-07-06).
 *
 * Walks each built board's circuit.json and checks every pin of every
 * manifested part against boards/tscircuit/pin-requirements.ts:
 *
 *   required   → the pin's source_port must appear in ≥1 source_trace
 *   must-float → the pin must appear in NO source_trace
 *   float-ok   → no constraint
 *
 * Fail-closed policy:
 *   - a pin of a manifested part matched by no rule        → HARD FAIL
 *   - a ≥MIN_PINS component whose MPN has no manifest and
 *     no AUDIT_EXEMPT justification                        → HARD FAIL
 *
 * Why this exists: netlist DRC only validates declared connections; a pin
 * the datasheet requires connected but that nobody declared is invisible
 * to it (found live: TPS7A4700 SENSE/OUT1/GND floating on a green board).
 *
 *   bun run check:pin-connections            # all boards
 *   bun run check:pin-connections amplifier  # one board
 */
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import {
  AUDIT_EXEMPT,
  COPPER_MARK_PART,
  PIN_MANIFESTS,
  type PartPinManifest,
} from "../boards/tscircuit/pin-requirements"
import { MARK_NAME_PREFIX } from "./lib/normalize-paste"
import { BOARD_NAMES } from "./lib/boards.ts"

const MIN_PINS_REQUIRING_MANIFEST = 3

const projectRoot = process.cwd()
const named = process.argv.slice(2).filter((a) => !a.startsWith("--"))
const targets: readonly string[] = named.length > 0 ? named : BOARD_NAMES

const manifestByPart = new Map<string, PartPinManifest>(
  PIN_MANIFESTS.map((m) => [m.part, m]),
)

interface Failure {
  board: string
  component: string
  part: string
  pin: string
  problem: string
  cite?: string
}

const failures: Failure[] = []
let checkedPins = 0
let checkedComponents = 0

for (const board of targets) {
  const cjPath = join(projectRoot, "dist", "boards", "tscircuit", board, "circuit.json")
  if (!existsSync(cjPath)) {
    console.error(`✗ ${board}: ${cjPath} not found — run \`bun run build\` first.`)
    process.exit(1)
  }
  const cj = JSON.parse(readFileSync(cjPath, "utf8")) as any[]

  // A pin is ELECTRICALLY connected only if it can reach at least one
  // OTHER pin through the trace/net graph. Membership in a source_trace
  // alone is not enough: a pin parked on a single-port net mints a trace but
  // no copper, so it is physically floating and is treated as such.
  // Union-find over ports+nets via source_traces:
  const parent = new Map<string, string>()
  const find = (x: string): string => {
    let r = x
    while (parent.get(r) !== undefined && parent.get(r) !== r) r = parent.get(r)!
    parent.set(x, r)
    return r
  }
  const union = (a: string, b: string) => {
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) parent.set(ra, rb)
  }
  for (const el of cj) {
    if (el.type !== "source_trace") continue
    const members = [
      ...(el.connected_source_port_ids ?? []),
      ...(el.connected_source_net_ids ?? []),
    ]
    for (const m of members) if (!parent.has(m)) parent.set(m, m)
    for (let i = 1; i < members.length; i++) union(members[0], members[i])
  }
  const portCountByRoot = new Map<string, number>()
  for (const el of cj) {
    if (el.type !== "source_port") continue
    if (!parent.has(el.source_port_id)) continue
    const root = find(el.source_port_id)
    portCountByRoot.set(root, (portCountByRoot.get(root) ?? 0) + 1)
  }
  const isElectricallyConnected = (portId: string): boolean =>
    parent.has(portId) && (portCountByRoot.get(find(portId)) ?? 0) >= 2

  const portsByComponent = new Map<string, any[]>()
  for (const el of cj) {
    if (el.type === "source_port") {
      const list = portsByComponent.get(el.source_component_id) ?? []
      list.push(el)
      portsByComponent.set(el.source_component_id, list)
    }
  }

  for (const el of cj) {
    if (el.type !== "source_component") continue
    const ports = portsByComponent.get(el.source_component_id) ?? []
    if (ports.length < MIN_PINS_REQUIRING_MANIFEST) continue

    const mpn: string | undefined = el.manufacturer_part_number
    // MARK* copper identity marks are etch artwork, not purchasable parts, so
    // they carry no MPN of their own — bind them to their manifest by name
    // prefix, or an MPN-keyed lookup could never reach them and the fail-closed
    // rule below would silently skip a multi-pin component (spec 2026-08-11 §6).
    const manifest =
      (mpn ? manifestByPart.get(mpn) : undefined) ??
      (String(el.name ?? "").startsWith(MARK_NAME_PREFIX) ? manifestByPart.get(COPPER_MARK_PART) : undefined)

    if (!manifest) {
      // Edge connectors etc. are generated groups without an MPN — the
      // netlist gate owns those. MPN'd multi-pin parts must opt in or out.
      if (!mpn) continue
      if (AUDIT_EXEMPT[mpn]) continue
      failures.push({
        board,
        component: el.name,
        part: mpn,
        pin: "*",
        problem: `no pin manifest and no AUDIT_EXEMPT entry (${ports.length} pins) — add one to boards/tscircuit/pin-requirements.ts`,
      })
      continue
    }

    checkedComponents++
    // A trailing "*" makes a rule pin a PREFIX match. Needed for parts whose pin
    // COUNT is data-dependent rather than fixed by a datasheet: a <CopperMark>'s
    // pins are one per copper ring, so the set changes with the drawing number
    // it spells (SLAB1…SLAB11, LTR1…LTR21, ISL1…ISL3 on the disc adaptor).
    // Fail-closed is preserved — a pin matching no rule prefix is still a hard
    // fail; the wildcard only lets ONE rule cover a whole declared class.
    const portMatchesRulePin = (port: any, rulePin: string) => {
      const names = [port.name, `pin${port.pin_number}`, ...(port.port_hints ?? [])]
      if (!rulePin.endsWith("*")) return names.includes(rulePin)
      const prefix = rulePin.slice(0, -1)
      return names.some((n: unknown) => typeof n === "string" && n.startsWith(prefix))
    }

    for (const port of ports) {
      checkedPins++
      const matching = manifest.requirements.filter((r) =>
        r.pins.some((p) => portMatchesRulePin(port, p)),
      )
      if (matching.length === 0) {
        failures.push({
          board,
          component: el.name,
          part: manifest.part,
          pin: port.name ?? `pin${port.pin_number}`,
          problem: "pin not covered by any manifest rule (fail-closed)",
        })
        continue
      }
      const isConnected = isElectricallyConnected(port.source_port_id)
      for (const rule of matching) {
        if (rule.rule === "required" && !isConnected) {
          failures.push({
            board,
            component: el.name,
            part: manifest.part,
            pin: port.name ?? `pin${port.pin_number}`,
            problem: `FLOATING but datasheet requires: ${rule.expect ?? "connected"}`,
            cite: rule.cite,
          })
        } else if (rule.rule === "must-float" && isConnected) {
          failures.push({
            board,
            component: el.name,
            part: manifest.part,
            pin: port.name ?? `pin${port.pin_number}`,
            problem: `CONNECTED but datasheet requires floating (${rule.expect ?? "open"})`,
            cite: rule.cite,
          })
        }
      }
    }
  }
}

console.log("")
if (failures.length === 0) {
  console.log(
    `✓ pin-connections: ${checkedPins} pins across ${checkedComponents} manifested components on ${targets.length} board(s) — all conform.`,
  )
  process.exit(0)
}

for (const f of failures) {
  console.error(`✗ ${f.board} ${f.component} (${f.part}) pin ${f.pin}: ${f.problem}`)
  if (f.cite) console.error(`    cite: ${f.cite}`)
}
console.error(`\n${failures.length} pin-connection failure(s).`)
process.exit(1)
