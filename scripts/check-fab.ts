#!/usr/bin/env bun
/**
 * check:fab runs every manufacturing gate in stages, reads each gate's exit code and sidecar JSON,
 * and prints one markdown summary with a pass or fail for each.
 *
 *   bun run check:fab
 *   bun run check:fab --no-bom    # the stock check is not run and is reported as skipped
 *   bun run check:fab --skip check:citations --skip check:spice-acceptance,check:amplifier-netlist
 *
 * --skip takes gate names, comma-separated or repeated; --no-bom is --skip check:bom.
 * A skipped gate is reported as skipped, never as a pass, and its sidecar is deleted.
 * staleness and the two export writers cannot be skipped, because later gates judge
 * their outputs. An unknown or unskippable name exits 2 with the valid names.
 *
 * check:fab does not build: it reads whatever dist/ holds, so every later gate trusts that build.
 * Stage 0 therefore checks that the build is fresh and that the gates themselves work, and the
 * rest run in dependency order:
 *
 *   Stage 0  (serial, preconditions)
 *     · staleness           — hard-fail if any board's recorded build inputs (content
 *                             hashes: boards/**, imports/**, tscircuit.config.*) differ
 *                             from what dist/boards/<board>/circuit.json was built from
 *     · check:gates-selftest — trust precondition for the structural gates
 *     · check:defect-registry · check:unit-tests
 *   Stage 1  (Promise.all — independent, each writes its own sidecar)
 *     · check:bom · check:layout · check:citations · check:drc
 *     · check:pin-connections · check:octilinear · check:routing · check:crossings
 *     · check:connectivity · check:deck-values
 *     · check:amplifier-netlist (the amp card against its frozen design)
 *   Stage 2  (serial prerequisite for Stage 3)
 *     · export:gerbers      — writes dist/fab/<board>/fab.circuit.json and the Gerber files,
 *                             and checks the inner-plane antipads
 *     · export:assembly     — the JLC BOM and CPL that check:panel cross-checks
 *   Stage 3  (Promise.all — consume Stage 2's outputs)
 *     · check:copper · check:fabdfm · check:panel · check:gerber-erc · check:drill-labels
 *   Stage 4  (serial)
 *     · check:spice-acceptance, alone, because its distortion decks need about 290 s of ngspice
 *       and timed out when they shared the machine with other gates
 *
 * check:routing exists because every board sets `routingDisabled`, which switches off tscircuit's
 * routing DRC at build. This gate and the Stop hook run that tier through scripts/lib/gates/routing-tier.ts.
 *
 * Each declared sidecar is deleted before its gate runs, so a gate that returns without writing
 * one, or writes one that does not parse, is a harness error, never a pass judged on an earlier
 * run's file.
 *
 * Exit 0 iff all running gates pass; 1 on any hard failure; 2 on harness error.
 * Side effect: dist/check-fab-result.json sidecar (Zod-validated).
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, relative } from "node:path"
import { z } from "zod"
import { checkStaleness, type Issue, type StalenessReport } from "./lib/staleness"
import { BOARD_NAMES } from "./lib/boards.ts"

const projectRoot = process.cwd()
const distDir = join(projectRoot, "dist")
const sidecarPath = join(distDir, "check-fab-result.json")

export const FAB_GATES = [
  "staleness",
  "check:gates-selftest",
  "check:defect-registry",
  "check:unit-tests",
  "check:bom",
  "check:layout",
  "check:citations",
  "check:drc",
  "check:pin-connections",
  "check:octilinear",
  "check:routing",
  "check:crossings",
  "check:connectivity",
  "check:deck-values",
  "check:amplifier-netlist",
  "export:gerbers",
  "export:assembly",
  "check:copper",
  "check:fabdfm",
  "check:panel",
  "check:gerber-erc",
  "check:drill-labels",
  "check:spice-acceptance",
] as const
export type FabGate = (typeof FAB_GATES)[number]

const GATES_LATER_GATES_DEPEND_ON: ReadonlySet<FabGate> = new Set<FabGate>(["staleness", "export:gerbers", "export:assembly"])
export const SKIPPABLE_GATES: readonly FabGate[] = FAB_GATES.filter((gate) => !GATES_LATER_GATES_DEPEND_ON.has(gate))

/** Each gate asked to be skipped, with the flag that asked, as the summary reports it. */
export type SkipRequests = ReadonlyMap<FabGate, string>

const isSkippableGate = (name: string): name is FabGate => (SKIPPABLE_GATES as readonly string[]).includes(name)

export function parseSkipRequests(args: readonly string[]): SkipRequests {
  const requests = new Map<FabGate, string>()
  const requestSkip = (name: string, flag: string) => {
    if (!isSkippableGate(name)) {
      throw new Error(`check:fab cannot skip "${name}". Gates that can be skipped: ${SKIPPABLE_GATES.join(", ")}`)
    }
    requests.set(name, flag)
  }
  const remaining = [...args]
  while (remaining.length > 0) {
    const arg = remaining.shift()!
    if (arg === "--no-bom") {
      requestSkip("check:bom", "--no-bom")
      continue
    }
    const value = arg === "--skip" ? remaining.shift() : arg.startsWith("--skip=") ? arg.slice("--skip=".length) : undefined
    if (arg !== "--skip" && value === undefined) continue
    const names = (value ?? "").split(",").map((name) => name.trim()).filter((name) => name.length > 0)
    if (names.length === 0) throw new Error(`--skip needs a gate name. Gates that can be skipped: ${SKIPPABLE_GATES.join(", ")}`)
    for (const name of names) requestSkip(name, `--skip ${name}`)
  }
  return requests
}

type Status = "pass" | "fail" | "skipped" | "harness-error"
type GateRow = {
  gate: string
  status: Status
  exitCode: number
  durationMs: number
  hardFails: number
  softFails: number
  detail: string
  sidecarPath?: string
}
type GateResult = GateRow & { stage: number }

const gateResultSchema = z.strictObject({
  gate: z.string(),
  stage: z.number().int().nonnegative(),
  status: z.enum(["pass", "fail", "skipped", "harness-error"]),
  exitCode: z.number().int(),
  durationMs: z.number().nonnegative(),
  hardFails: z.number().int().nonnegative(),
  softFails: z.number().int().nonnegative(),
  detail: z.string(),
  sidecarPath: z.string().optional(),
})

const sidecarSchema = z.strictObject({
  generatedAt: z.string(),
  overallStatus: z.enum(["pass", "fail", "harness-error"]),
  skipped: z.array(z.string()),
  gates: z.array(gateResultSchema),
})

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e))
const withStage = (stage: number, r: GateRow): GateResult => ({ ...r, stage })

// --------------------------------------------------------------------- gate runners
async function runGateProcess(gate: FabGate, cmd: string[], sidecar?: string): Promise<GateRow> {
  if (sidecar) rmSync(sidecar, { force: true })
  const t0 = Date.now()
  const proc = Bun.spawn(cmd, {
    cwd: projectRoot,
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, JLC_NO_AUTO_REFRESH: "1" },
  })
  const exitCode = await proc.exited
  const durationMs = Date.now() - t0
  // Each gate's output is kept in dist/logs, because the CAM passes print there what they removed and why.
  try {
    const logDir = join(projectRoot, "dist", "logs")
    mkdirSync(logDir, { recursive: true })
    const out = await new Response(proc.stdout).text()
    const err = await new Response(proc.stderr).text()
    writeFileSync(join(logDir, `${gate.replace(/[^a-z0-9-]+/gi, "_")}.log`), out + (err ? `\n--- stderr ---\n${err}` : ""))
  } catch {
    /* log persistence must never fail the gate */
  }
  const sidecarRel = sidecar ? relative(projectRoot, sidecar) : undefined

  let hardFails = 0
  let softFails = 0
  let detail = exitCode === 0 ? "passed" : `failed (exit ${exitCode})`

  if (sidecar) {
    // Fail-closed hole #1: a gate that declares a sidecar but doesn't write one
    // cannot be trusted — its exit code alone (even 0) is an unverifiable pass.
    if (!existsSync(sidecar)) {
      return {
        gate,
        status: "harness-error",
        exitCode,
        durationMs,
        hardFails: 0,
        softFails: 0,
        detail: `declared sidecar not written: ${sidecarRel} (gate exited ${exitCode})`,
        sidecarPath: sidecarRel,
      }
    }
    let r: any
    try {
      r = JSON.parse(readFileSync(sidecar, "utf8"))
    } catch (err) {
      // Fail-closed hole #2: an unparseable sidecar is a harness fault surfaced
      // with detail, never swallowed back to defaults.
      return {
        gate,
        status: "harness-error",
        exitCode,
        durationMs,
        hardFails: 0,
        softFails: 0,
        detail: `sidecar parse failed (${sidecarRel}): ${msg(err)}`,
        sidecarPath: sidecarRel,
      }
    }
    // BOM sidecar: r.boards[].failures[].severity = "hard"|"soft" (+ .status —
    // waived rows are NOT live hard fails; counting them as such rendered
    // "42 hard | pass").
    if (Array.isArray(r.boards) && r.boards.length > 0 && Array.isArray(r.boards[0].failures)) {
      const flat = r.boards.flatMap((b: any) => b.failures)
      const waived = flat.filter((f: any) => f.status === "waived").length
      hardFails = flat.filter((f: any) => f.severity === "hard" && f.status !== "waived").length
      softFails = flat.filter((f: any) => f.severity === "soft" && f.status !== "waived").length
      detail = `${hardFails} hard, ${softFails} soft${waived > 0 ? `, ${waived} waived` : ""} across ${r.boards.length} board(s)`
    }
    // Layout sidecar: r.failures[].status = "fail"|"warn"|"uncheckable", .severity
    else if (Array.isArray(r.failures)) {
      hardFails = r.failures.filter((f: any) => f.severity === "must-do" && f.status === "fail").length
      softFails = r.failures.filter((f: any) => f.severity !== "must-do" && (f.status === "fail" || f.status === "warn-no-manifest")).length
      const unch = r.failures.filter((f: any) => f.status === "uncheckable").length
      detail = `${hardFails} hard, ${softFails} soft${unch > 0 ? `, ${unch} uncheckable` : ""}`
    }
    // Uniform structural-gate sidecar (run-cli.ts): check:copper, check:routing.
    else if (typeof r.overallStatus === "string" && typeof r.hardFails === "number" && Array.isArray(r.boards)) {
      hardFails = r.hardFails
      softFails = typeof r.softFails === "number" ? r.softFails : 0
      const waived = typeof r.waived === "number" ? r.waived : 0
      detail = `${hardFails} hard, ${softFails} soft${waived > 0 ? `, ${waived} waived` : ""} across ${r.boards.length} board(s)`
    }
  }

  // A gate that exits 0 while its sidecar records unwaived hard findings is a harness fault, so an
  // exit code can never pass over recorded hard findings.
  let status: GateRow["status"] = exitCode === 0 ? "pass" : exitCode === 2 ? "harness-error" : "fail"
  if (status === "pass" && hardFails > 0) {
    status = "harness-error"
    detail = `exit 0 but sidecar records ${hardFails} unwaived hard finding(s) — ${detail}`
  }
  return {
    gate,
    status,
    exitCode,
    durationMs,
    hardFails,
    softFails,
    detail,
    sidecarPath: sidecarRel,
  }
}

export function skippedByRequest(gate: FabGate, flag: string): GateRow {
  return { gate, status: "skipped", exitCode: 0, durationMs: 0, hardFails: 0, softFails: 0, detail: `not run by request (${flag})` }
}

export function summaryVerdict(overall: "pass" | "fail" | "harness-error", skipped: readonly string[]): string {
  return skipped.length > 0 ? `${overall}, ${skipped.length} skipped (${skipped.join(", ")}, by request)` : overall
}

// --------------------------------------------------------------------- staleness gate
/**
 * Content-hash freshness (C4). Replaces the mtime gate, which was defeated live on
 * 2026-07-26 by an `export:gerbers` run without a rebuild — it refreshed dist mtimes and
 * one suite run verified stale geometry. mtime also only ever watched boards/tscircuit/**,
 * so the 26 imports/*.tsx JLC part definitions were never treated as build inputs.
 *
 * Every build and export now records the sha256 of what it consumed
 * (scripts/lib/staleness.ts → build-manifest.json / export-manifest.json); this gate
 * recomputes those hashes from the board's live transitive import graph.
 *
 *   HARD  design → build: any input changed/added/removed, circuit.json not matching its
 *         manifest, or NO manifest (a raw `tscircuit-cli build` writes none — rebuild with
 *         `bun run build:board <board>`). This is the one hop check:fab never regenerates
 *         for itself, so nothing downstream can compensate for it.
 *   SOFT  build → export, and the panel merge: stage 2 re-runs export:gerbers (which
 *         re-merges the panel) inside this same run, so a stale dist/fab here is refreshed
 *         before the stage-3 gates read it. `bun run scripts/lib/staleness.ts --strict`
 *         promotes those to hard — that is the pre-upload question, not the suite question.
 */
export function stalenessGate(): GateRow {
  const t0 = Date.now()
  const gate = "staleness"
  let report: StalenessReport
  try {
    report = checkStaleness({ projectRoot, boards: BOARD_NAMES, derived: ["panel"] })
  } catch (err) {
    return { gate, status: "harness-error", exitCode: 2, durationMs: Date.now() - t0, hardFails: 0, softFails: 0, detail: `staleness check failed: ${msg(err)}` }
  }

  const fmt = (list: Issue[], cap: number) =>
    [...list.slice(0, cap).map((i) => `${i.board}: ${i.message}`), ...(list.length > cap ? [`(+${list.length - cap} more)`] : [])].join("; ")

  const detail =
    report.hard.length > 0
      ? fmt(report.hard, 4)
      : `${report.boardsChecked.length} artifact(s) content-fresh${report.soft.length > 0 ? ` — soft: ${fmt(report.soft, 2)}` : ""}`

  return {
    gate,
    status: report.hard.length > 0 ? "fail" : "pass",
    exitCode: report.hard.length > 0 ? 1 : 0,
    durationMs: Date.now() - t0,
    hardFails: report.hard.length,
    softFails: report.soft.length,
    detail,
  }
}

function sidecarsOf(rows: GateResult[]): string[] {
  return rows.flatMap((r) => (r.sidecarPath ? [r.sidecarPath] : []))
}

// --------------------------------------------------------------------- main
async function main() {
  const t0 = Date.now()
  let skipRequests: SkipRequests
  try {
    skipRequests = parseSkipRequests(process.argv.slice(2))
  } catch (err) {
    console.error(msg(err))
    process.exit(2)
  }
  const runCli = async (gate: FabGate, cmd: string[], sidecar?: string): Promise<GateRow> => {
    const flag = skipRequests.get(gate)
    if (flag === undefined) return runGateProcess(gate, cmd, sidecar)
    if (sidecar) rmSync(sidecar, { force: true })
    return skippedByRequest(gate, flag)
  }

  // Stage 0 — preconditions (serial).
  const staleness = stalenessGate()
  const selftest = await runCli("check:gates-selftest", ["bun", "run", "scripts/check-gates-selftest.ts"], join(distDir, "check-gates-selftest-result.json"))
  const defectRegistry = await runCli("check:defect-registry", ["bun", "run", "scripts/check-defect-registry.ts"], join(distDir, "check-defect-registry-result.json"))
  const unitTests = await runCli("check:unit-tests", ["bun", "run", "scripts/check-unit-tests.ts"], join(distDir, "check-unit-tests-result.json"))

  // Stage 1 — independent gates in parallel (each writes its own sidecar).
  const [bom, layout, citations, drc, pinConnections, octilinear, routing, crossings, connectivity, deckValues, amplifierNetlist] =
    await Promise.all([
      runCli("check:bom",             ["bun", "run", "scripts/check-bom.ts"],             join(distDir, "check-bom-result.json")),
      runCli("check:layout",          ["bun", "run", "scripts/check-layout.ts"],          join(distDir, "check-layout-result.json")),
      runCli("check:citations",       ["bun", "run", "scripts/check-citations.ts"],       join(distDir, "check-citations-result.json")),
      runCli("check:drc",             ["bun", "run", "scripts/drc.ts"]),
      runCli("check:pin-connections", ["bun", "run", "scripts/check-pin-connections.ts"]),
      runCli("check:octilinear",      ["bun", "run", "scripts/check-octilinear.ts"]),
      runCli("check:routing",         ["bun", "run", "scripts/check-routing.ts"],         join(distDir, "check-routing-result.json")),
      runCli("check:crossings",       ["bun", "run", "scripts/check-crossings.ts"]),
      runCli("check:connectivity",    ["bun", "run", "scripts/check-connectivity.ts"],    join(distDir, "check-connectivity-result.json")),
      runCli("check:deck-values",     ["bun", "run", "scripts/check-deck-values.ts"],     join(distDir, "check-deck-values-result.json")),
      // The amp card v2-lite, part for part against its frozen SPICE design, so every later edit is re-proved.
      runCli("check:amplifier-netlist",  ["bun", "run", "scripts/check-amplifier-netlist.ts"],  join(distDir, "check-amplifier-netlist-result.json")),
    ])

  // Stage 2 — the exports (fab.circuit.json + panel merge/CAM for Stage 3;
  // runs the F0 assertion). export:assembly emits the JLC BOM/CPL that
  // check:panel cross-checks.
  const exportGerbers = await runCli("export:gerbers", ["bun", "run", "export:gerbers"])
  const exportAssembly = await runCli("export:assembly", ["bun", "run", "scripts/export-assembly.ts"])

  // Stage 3 — copper + fabdfm + panel consume Stage 2's outputs.
  const [copper, fabdfm, panel, gerberErc, drillLabels] = await Promise.all([
    runCli("check:copper", ["bun", "run", "scripts/check-copper.ts"], join(distDir, "check-copper-result.json")),
    runCli("check:fabdfm", ["bun", "run", "scripts/check-fabdfm.ts"], join(distDir, "check-fabdfm-result.json")),
    runCli("check:panel", ["bun", "run", "scripts/check-panel.ts"], join(distDir, "check-panel-result.json")),
    runCli("check:gerber-erc", ["bun", "run", "scripts/check-gerber-erc.ts"], join(distDir, "check-gerber-erc-result.json")),
    runCli("check:drill-labels", ["bun", "run", "scripts/check-drill-labels.ts"], join(distDir, "check-drill-labels-result.json")),
  ])

  // Stage 4 — heavy SPICE, serial.
  const spiceAcceptance = await runCli("check:spice-acceptance", ["bun", "run", "scripts/check-spice-acceptance.ts"])

  const elapsedMs = Date.now() - t0

  const gates: GateResult[] = [
    withStage(0, staleness),
    withStage(0, selftest),
    withStage(0, defectRegistry),
    withStage(0, unitTests),
    withStage(1, bom),
    withStage(1, layout),
    withStage(1, citations),
    withStage(1, drc),
    withStage(1, pinConnections),
    withStage(1, octilinear),
    withStage(1, routing),
    withStage(1, crossings),
    withStage(1, connectivity),
    withStage(1, deckValues),
    withStage(1, amplifierNetlist),
    withStage(2, exportGerbers),
    withStage(2, exportAssembly),
    withStage(3, copper),
    withStage(3, fabdfm),
    withStage(3, panel),
    withStage(3, gerberErc),
    withStage(3, drillLabels),
    withStage(4, spiceAcceptance),
  ]

  const failed = gates.filter((g) => g.status === "fail")
  const harnessErrors = gates.filter((g) => g.status === "harness-error")
  const overall: "pass" | "fail" | "harness-error" =
    harnessErrors.length > 0 ? "harness-error" : failed.length > 0 ? "fail" : "pass"

  // ----- markdown table -----
  console.log("")
  console.log(`| Stage | Gate | Status | Hard | Soft | Detail | Time |`)
  console.log(`|---:|---|---|---:|---:|---|---:|`)
  for (const g of gates) {
    const glyph =
      g.status === "pass" ? "✓ pass" :
      g.status === "fail" ? "✗ **fail**" :
      g.status === "harness-error" ? "‼ harness-error" :
      "skipped"
    const tStr = g.durationMs > 0 ? `${(g.durationMs / 1000).toFixed(1)}s` : "—"
    console.log(`| ${g.stage} | ${g.gate} | ${glyph} | ${g.hardFails || "—"} | ${g.softFails || "—"} | ${g.detail} | ${tStr} |`)
  }
  console.log("")
  const skipped = gates.filter((g) => g.status === "skipped").map((g) => g.gate)
  console.log(`Total time: ${(elapsedMs / 1000).toFixed(1)}s. Overall: **${summaryVerdict(overall, skipped).toUpperCase()}**.`)
  console.log("")

  if (harnessErrors.length > 0) {
    console.error("Harness errors (unverifiable gates — fix before trusting this run):")
    for (const h of harnessErrors) console.error(`  ‼ ${h.gate}: ${h.detail}`)
  }
  if (failed.length > 0) {
    console.error("Failed gates:")
    for (const f of failed) console.error(`  ✗ ${f.gate}: ${f.detail}`)
    const scs = sidecarsOf(failed)
    if (scs.length > 0) {
      console.error("  Inspect sidecars for detail:")
      for (const p of scs) console.error(`    ${p}`)
    }
  }

  // ----- sidecar -----
  const result = sidecarSchema.parse({
    generatedAt: new Date().toISOString(),
    overallStatus: overall,
    skipped,
    gates,
  })
  mkdirSync(dirname(sidecarPath), { recursive: true })
  writeFileSync(sidecarPath, JSON.stringify(result, null, 2))
  console.log(`Sidecar: ${relative(projectRoot, sidecarPath)}`)

  if (overall === "harness-error") process.exit(2)
  if (overall === "fail") process.exit(1)
  process.exit(0)
}

if (import.meta.main) {
  main().catch((err) => {
    console.error("check:fab harness error:", err)
    process.exit(2)
  })
}
