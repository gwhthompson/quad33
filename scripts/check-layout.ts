#!/usr/bin/env bun
/**
 * Gap N — Datasheet §10 layout audit gate.
 *
 * Walks `resources/datasheets/requirements/*.yaml`, validates each via the
 * Zod schemas at `scripts/schemas/layout-requirement.ts`, then evaluates
 * each constraint against the board's evaluated circuit.json. Failures
 * surface at build time, not at the next literature review.
 *
 * Empirical anchor: TPSM82913 R2 ≤ 5 kΩ violation lived in the V5 BOM for
 * an unknown duration before the 2026-05-07 review caught it (incident I-1
 * in the Opus transcript audit). Documentation alone didn't prevent it
 * because of "convention drift" (Vibe Physics, 2026-03-23): the model
 * reverts to plausible defaults like "10 kΩ feels normal" on subsequent
 * edits. Declarative YAML rules + this script close the loop.
 *
 *   bun run check:layout                  # all boards × all rules
 *   bun run check:layout tape-adapter     # one board
 *
 * Exits 0 iff zero must-do violations; 1 if any must-do fails; 2 on harness
 * error. Soft (should-do / could-do / watch) violations surface but don't
 * block.
 *
 * Side effects: writes Zod-validated JSON sidecar to dist/check-layout-result.json.
 *
 * Implementation status (2026-11-30):
 *   FULLY CHECKED: component-value, component-presence, pin-floating,
 *                  board-level-component, decoupling-distance (pad edge to
 *                  pad edge, scripts/lib/decoupling-distance.ts; a rule whose
 *                  part, pin or capacitor is missing fails hard)
 *   PENDING GEOMETRIC ENGINE: pin-direct-to-net, trace-length-max,
 *                  thermal-via-count. Rules ARE in active use (in
 *                  `requirements/TPSM82913RDUR.yaml`), so the
 *                  schema can't be dropped without losing real datasheet
 *                  citations. Surfaced as `status: "uncheckable"` in the
 *                  dashboard count line; tracked for a Tier-3 follow-up that
 *                  walks pcb_smtpad / pcb_via / pcb_trace geometry.
 */
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs"
import { dirname, join, relative } from "node:path"
import { CircuitRunner } from "@tscircuit/eval"
import { parse as parseYaml } from "yaml"
import { z } from "zod/v4"
import {
  layoutRequirementsFileSchema,
  boardLevelRequirementsFileSchema,
  layoutFailureSchema,
  type Constraint,
  type LayoutFailure,
} from "./schemas/layout-requirement.ts"
import { BOARD_NAMES } from "./lib/boards.ts"
import { measureDecouplingDistance, type DecouplingResult, type DecouplingRule } from "./lib/decoupling-distance.ts"

const projectRoot = process.cwd()
const boardsDir = join(projectRoot, "boards/tscircuit")
const requirementsDir = join(projectRoot, "resources/datasheets/requirements")
const distDir = join(projectRoot, "dist")
const sidecarPath = join(distDir, "check-layout-result.json")


// --------------------------------------------------------------------- fsMap
const fsMap: Record<string, string> = {}
const walkSource = (dir: string) => {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    const st = statSync(full)
    if (st.isDirectory()) { walkSource(full); continue }
    if (!/\.(tsx?|json|obj|step)$/.test(name)) continue
    fsMap[relative(projectRoot, full)] = readFileSync(full, "utf8")
  }
}
for (const r of ["boards", "imports"]) {
  try { walkSource(join(projectRoot, r)) } catch {}
}

// --------------------------------------------------------------------- load YAML rules
function loadRequirements(): { perMpn: { mpn: string; lcsc: string; boards: string[]; constraints: Constraint[] }[]; boardLevel: { constraints: Constraint[] } } {
  const perMpn: { mpn: string; lcsc: string; boards: string[]; constraints: Constraint[] }[] = []
  const boardLevel: { constraints: Constraint[] } = { constraints: [] }
  if (!statSync(requirementsDir).isDirectory()) {
    console.error(`requirements dir not found: ${requirementsDir}`)
    process.exit(2)
  }
  for (const name of readdirSync(requirementsDir)) {
    if (!name.endsWith(".yaml")) continue
    const path = join(requirementsDir, name)
    const text = readFileSync(path, "utf8")
    let raw: unknown
    try { raw = parseYaml(text) } catch (e: any) {
      console.error(`✗ ${name}: YAML parse error: ${e?.message ?? e}`)
      process.exit(2)
    }

    if (name === "board-level.yaml") {
      const r = boardLevelRequirementsFileSchema.safeParse(raw)
      if (!r.success) {
        console.error(`✗ ${name}: schema error:`)
        console.error(z.prettifyError(r.error))
        process.exit(2)
      }
      boardLevel.constraints.push(...(r.data.constraints as Constraint[]))
    } else {
      const r = layoutRequirementsFileSchema.safeParse(raw)
      if (!r.success) {
        console.error(`✗ ${name}: schema error:`)
        console.error(z.prettifyError(r.error))
        process.exit(2)
      }
      perMpn.push({
        mpn: r.data.mpn,
        lcsc: r.data.lcsc,
        boards: r.data.applies_to_boards,
        constraints: r.data.constraints,
      })
    }
  }
  return { perMpn, boardLevel }
}

// --------------------------------------------------------------------- helpers
const matchesPattern = (s: string, pattern: string): boolean => {
  // Fail-closed: an uncompilable pattern is a hard config error, not a silent
  // fall-back to literal equality (which quietly matched nothing and passed).
  // The schema's regexPattern refine rejects bad patterns at load; this throw is
  // defense-in-depth for any pattern that reaches here unvalidated. The main
  // IIFE's .catch maps the throw to exit 2 (harness error).
  let re: RegExp
  try { re = new RegExp(pattern) } catch (e: any) {
    throw new Error(`invalid regex in requirement manifest: ${JSON.stringify(pattern)} — ${e?.message ?? e}`)
  }
  return re.test(s)
}

function evalNumericExpected(actual: number, expected: Extract<Constraint, { kind: "component-value" }>["expected"]): boolean {
  if (expected.op === "range") return actual >= expected.min && actual <= expected.max
  switch (expected.op) {
    case "<=": return actual <= expected.value
    case "<":  return actual <  expected.value
    case ">=": return actual >= expected.value
    case ">":  return actual >  expected.value
    case "==": return actual === expected.value
  }
}

// --------------------------------------------------------------------- decoupling distance
type DecouplingRow = { board: string; rule_id: string } & DecouplingResult

function gradeDecoupling(c: DecouplingRule, cj: any[], boardName: string, mpn: string): { rows: DecouplingRow[]; failures: LayoutFailure[] } {
  const rows = measureDecouplingDistance(c, cj, mpn).map(r => ({ board: boardName, rule_id: c.id, ...r }))
  const base = { board: boardName, rule_id: c.id, kind: c.kind, citation: c.citation, description: c.description } as const
  const failures = rows.flatMap((r): LayoutFailure[] => {
    if (r.status === "unmeasurable") {
      return [{ ...base, severity: "must-do", status: "fail", expected: c, actual: null,
                hint: `cannot measure ${c.id} on ${boardName}: ${r.reason}` }]
    }
    if (r.distanceMm <= r.limitMm) return []
    return [{ ...base, severity: c.severity, status: "fail", expected: { max_mm: r.limitMm }, actual: { capacitor: r.capacitor, pin: r.pin, distance_mm: r.distanceMm },
              hint: `${r.capacitor} is ${r.distanceMm.toFixed(3)} mm from ${r.pin}, over the ${r.limitMm} mm limit` }]
  })
  return { rows, failures }
}

// --------------------------------------------------------------------- per-constraint check
function checkConstraint(c: Exclude<Constraint, { kind: "decoupling-distance" }>, cj: any[], boardName: string): LayoutFailure | null {
  const sourceComponents = cj.filter(e => e.type === "source_component")
  const base = {
    board: boardName,
    rule_id: c.id,
    kind: c.kind,
    severity: c.severity,
    citation: c.citation,
    description: c.description,
  } as const

  switch (c.kind) {
    // ─────────────────────────────────────────────────────────────────────
    case "component-value": {
      const matches = sourceComponents.filter(s => matchesPattern(s.name, c.component_pattern))
      if (matches.length === 0) {
        return { ...base, status: "uncheckable", expected: c.expected, actual: null,
                 hint: `no component matched pattern '${c.component_pattern}'` }
      }
      for (const s of matches) {
        const fieldVal: number | undefined = (s as any)[c.field]
        if (fieldVal == null) {
          return { ...base, status: "uncheckable", expected: c.expected, actual: null,
                   hint: `component ${s.name} has no '${c.field}' field on its source_component row` }
        }
        if (!evalNumericExpected(fieldVal, c.expected)) {
          return { ...base, status: "fail", expected: c.expected, actual: { component: s.name, [c.field]: fieldVal, display: (s as any)[`display_${c.field}`] },
                   hint: `${s.name}.${c.field}=${fieldVal} violates ${JSON.stringify(c.expected)}` }
        }
      }
      return null
    }

    // ─────────────────────────────────────────────────────────────────────
    case "component-presence": {
      const matches = sourceComponents.filter(s => matchesPattern(s.name, c.component_pattern))
      if (matches.length < c.count_min) {
        return { ...base, status: "fail", expected: { count_min: c.count_min, pattern: c.component_pattern }, actual: { count: matches.length },
                 hint: `expected ≥ ${c.count_min} component(s) matching '${c.component_pattern}', found ${matches.length}` }
      }
      return null
    }

    // ─────────────────────────────────────────────────────────────────────
    case "pin-floating": {
      const ic = sourceComponents.find(s => s.name === c.ic_component)
      if (!ic) {
        return { ...base, status: "uncheckable", expected: { ic_component: c.ic_component, ic_pin: c.ic_pin }, actual: null,
                 hint: `IC component '${c.ic_component}' not on board ${boardName}` }
      }
      const port = cj.find(e => e.type === "source_port" && e.source_component_id === ic.source_component_id && (e.name === c.ic_pin || e.pin_number === Number(c.ic_pin)))
      if (!port) {
        return { ...base, status: "uncheckable", expected: { ic_component: c.ic_component, ic_pin: c.ic_pin }, actual: null,
                 hint: `pin '${c.ic_pin}' not found on ${c.ic_component}` }
      }
      // A floating pin should have no source_trace and no source_net (other than a no-net dummy).
      const traces = cj.filter(e => e.type === "source_trace" &&
        ((e.connected_source_port_ids ?? []) as string[]).includes(port.source_port_id))
      // Strip dummy "no-connect" nets — convention in tscircuit is `_*_nc` pattern.
      const realTraces = traces.filter(t => {
        const netIds = (t.connected_source_net_ids ?? []) as string[]
        const nets = netIds.map(id => cj.find(n => n.type === "source_net" && n.source_net_id === id)).filter(Boolean)
        return nets.some((n: any) => !/_nc(_|$)|^N\.swnc$|sw_nc$/i.test(n.name ?? ""))
      })
      if (realTraces.length > 0) {
        return { ...base, status: "fail", expected: "no net connection", actual: { trace_count: realTraces.length },
                 hint: `${c.ic_component}.${c.ic_pin} should be floating but has ${realTraces.length} real trace(s)` }
      }
      return null
    }

    // ─────────────────────────────────────────────────────────────────────
    case "board-level-component": {
      // applies_to_boards filtering is done before this point; only matching boards reach here
      const matches = sourceComponents.filter(s => matchesPattern(s.name, c.component_pattern))
      if (matches.length < c.count_min) {
        return { ...base, status: "fail", expected: { count_min: c.count_min, pattern: c.component_pattern }, actual: { count: matches.length },
                 hint: `expected ≥ ${c.count_min} component(s) matching '${c.component_pattern}', found ${matches.length}. ${c.description}` }
      }
      return null
    }

    // ─────────────────────────────────────────────────────────────────────
    case "pin-direct-to-net":
    case "trace-length-max":
    case "thermal-via-count": {
      // Geometric reasoning over pcb_smtpad / pcb_via / pcb_trace deferred
      // to a Tier-3 follow-up. The rule still has value as a WIP citation:
      // the YAML carries the datasheet anchor; the dashboard surfaces the
      // pending-implementation count.
      return { ...base, status: "uncheckable", expected: c, actual: null,
               hint: `geometric check (${c.kind}) pending implementation — rule citation still load-bearing` }
    }
  }
}

// --------------------------------------------------------------------- per-board eval
async function evalBoard(boardName: string): Promise<any[]> {
  const entrypoint = `boards/tscircuit/${boardName}.circuit.tsx`
  if (!fsMap[entrypoint]) throw new Error(`missing entrypoint ${entrypoint}`)
  const runner = new CircuitRunner()
  try {
    await runner.executeWithFsMap({ mainComponentPath: entrypoint, fsMap })
    await runner.renderUntilSettled()
    return (await runner.getCircuitJson()) as any[]
  } finally {
    await runner.kill()
  }
}

// --------------------------------------------------------------------- main
const argBoard = process.argv[2]
const boardsToCheck = argBoard ? [argBoard] : [...BOARD_NAMES]

if (argBoard && !BOARD_NAMES.includes(argBoard as any)) {
  console.error(`unknown board: ${argBoard}`)
  console.error(`known: ${BOARD_NAMES.join(", ")}`)
  process.exit(2)
}

;(async () => {
  const { perMpn, boardLevel } = loadRequirements()
  console.log(`Loaded ${perMpn.length} per-MPN requirement file(s) + ${boardLevel.constraints.length} board-level constraint(s)`)

  const allFailures: LayoutFailure[] = []
  const decouplingRows: DecouplingRow[] = []

  for (const board of boardsToCheck) {
    let cj: any[]
    try { cj = await evalBoard(board) } catch (e: any) {
      console.error(`✗ ${board}: build failed: ${e?.message ?? e}`)
      allFailures.push({
        board, rule_id: "EVAL", kind: "eval-failure", severity: "must-do", status: "fail",
        expected: "circuit.json", actual: null,
        citation: { quote: "evaluation harness must succeed before any rule fires" },
        description: `Board failed to evaluate: ${e?.message ?? e}`,
      } as any)
      continue
    }

    // Per-MPN constraints (only those whose applies_to_boards includes this board)
    for (const file of perMpn) {
      if (!file.boards.includes(board as any)) continue
      for (const c of file.constraints) {
        if (c.kind === "decoupling-distance") {
          if (c.board !== undefined && c.board !== board) continue
          const graded = gradeDecoupling(c, cj, board, file.mpn)
          decouplingRows.push(...graded.rows)
          allFailures.push(...graded.failures)
          continue
        }
        const f = checkConstraint(c, cj, board)
        if (f) allFailures.push(f)
      }
    }

    // Board-level constraints (filtered by per-constraint board field)
    for (const c of boardLevel.constraints) {
      if (c.kind !== "board-level-component") continue
      if (c.board !== board) continue
      const f = checkConstraint(c, cj, board)
      if (f) allFailures.push(f)
    }
  }

  // ----- markdown table -----
  const byBoard = new Map<string, LayoutFailure[]>()
  for (const f of allFailures) {
    if (!byBoard.has(f.board)) byBoard.set(f.board, [])
    byBoard.get(f.board)!.push(f)
  }
  const hardFails = allFailures.filter(f => f.severity === "must-do" && f.status === "fail")
  const softFails = allFailures.filter(f => (f.severity !== "must-do") && f.status === "fail")
  const uncheckable = allFailures.filter(f => f.status === "uncheckable")

  console.log("")
  console.log(`| Board | Hard fails | Soft fails | Uncheckable |`)
  console.log(`|---|---:|---:|---:|`)
  for (const b of boardsToCheck) {
    const rows = byBoard.get(b) ?? []
    const hard = rows.filter(r => r.severity === "must-do" && r.status === "fail").length
    const soft = rows.filter(r => r.severity !== "must-do" && r.status === "fail").length
    const unch = rows.filter(r => r.status === "uncheckable").length
    const hardCell = hard === 0 ? "0" : `**${hard}**`
    console.log(`| ${b} | ${hardCell} | ${soft} | ${unch} |`)
  }
  console.log("")

  if (decouplingRows.length > 0) {
    console.log("Decoupling distance, capacitor pad edge to pin pad edge:")
    console.log("")
    console.log(`| Board | Rule | Capacitor | Pin | Limit mm | Measured mm | Margin mm |`)
    console.log(`|---|---|---|---|---:|---:|---:|`)
    for (const r of decouplingRows) {
      console.log(r.status === "measured"
        ? `| ${r.board} | ${r.rule_id} | ${r.capacitor} | ${r.pin} | ${r.limitMm} | ${r.distanceMm.toFixed(3)} | ${r.marginMm.toFixed(3)} |`
        : `| ${r.board} | ${r.rule_id} | cannot measure: ${r.reason} | | | | |`)
    }
    console.log("")
  }

  if (hardFails.length > 0) {
    console.log("Hard failures (block fab):")
    for (const f of hardFails) {
      console.log(`  ✗ ${f.board}: ${f.rule_id} — ${f.hint ?? f.description}`)
    }
    console.log("")
  }
  if (softFails.length > 0) {
    console.log("Soft failures (recommended):")
    for (const f of softFails) {
      console.log(`  ⚠ ${f.board}: ${f.rule_id} (${f.severity}) — ${f.hint ?? f.description}`)
    }
    console.log("")
  }
  if (uncheckable.length > 0) {
    console.log(`Uncheckable: ${uncheckable.length} rule(s) couldn't fire (component not on board, or geometric check not yet implemented).`)
    console.log("")
  }

  // ----- sidecar -----
  const sidecarSchema = z.strictObject({
    generatedAt: z.string(),
    boards: z.array(z.string()),
    requirementFiles: z.array(z.strictObject({ mpn: z.string(), constraintCount: z.number().int() })),
    boardLevelConstraintCount: z.number().int(),
    failures: z.array(layoutFailureSchema),
    decoupling: z.array(z.record(z.string(), z.unknown())),
  })
  const result = sidecarSchema.parse({
    generatedAt: new Date().toISOString(),
    boards: boardsToCheck,
    requirementFiles: perMpn.map(f => ({ mpn: f.mpn, constraintCount: f.constraints.length })),
    boardLevelConstraintCount: boardLevel.constraints.length,
    failures: allFailures,
    decoupling: decouplingRows,
  })
  mkdirSync(dirname(sidecarPath), { recursive: true })
  writeFileSync(sidecarPath, JSON.stringify(result, null, 2))
  console.log(`Sidecar: ${relative(projectRoot, sidecarPath)}`)

  if (hardFails.length === 0) {
    if (softFails.length === 0) {
      console.log(`OK: zero hard failures across ${boardsToCheck.length} board(s).`)
    } else {
      console.log(`OK: zero hard failures across ${boardsToCheck.length} board(s); ${softFails.length} soft warning(s) above.`)
    }
    process.exit(0)
  }
  console.error(`FAIL: ${hardFails.length} hard layout-rule failure(s) across ${boardsToCheck.length} board(s).`)
  process.exit(1)
})().catch((err) => {
  console.error("check:layout harness error:", err)
  process.exit(2)
})
