#!/usr/bin/env bun
/**
 * check:drc: tscircuit's netlist and placement checks on every board, or on the boards named.
 *
 *   bun run check:drc                          every board in scripts/lib/boards.ts
 *   bun run check:drc power-supply             one board, by name or .circuit.tsx path
 *   bun run check:drc --build [board ...]      adds the routing-difficulty report (printed, not gated)
 *                                             and the manifest-writing build for each board
 *   bun run check:drc --report [...]           prints the same and exits 0 when the only failures are found issues
 *
 * Fails if either check exits non-zero, prints "Errors: N" with N above 0, or prints no error line, or if the board
 * rendered at the placement tier raises any warning or error that lib/gates/drc-gate.ts does not accept by name,
 * or the list there names a warning the board no longer raises. The CLI counts errors only, and only some kinds,
 * so the render reads every diagnostic, through the same screen as the session-start and Stop hooks.
 * The CLI's own page calls these subcommands under development, so the error line is read as well
 * as the exit code. The one exception is a placement exit whose every analysis issue is a kind
 * another gate measures properly (COVERED_ANALYSIS_ISSUE).
 */
import { spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import { basename, join, resolve } from "node:path"
import type { Issue } from "../.claude/hooks/lib/cache.ts"
import { checkBoard } from "../.claude/hooks/lib/drc.ts"
import { BOARD_NAMES } from "./lib/boards.ts"

interface CheckCounts {
  exitCode: number
  errors: number | null
  warnings: number | null
  analysisIssues: string[]
}

interface BoardReport {
  board: string
  netlist: CheckCounts
  placement: CheckCounts
  screened: Issue[]
}

// The CLI 0.1.2490 placement analysis takes a connector's whole footprint box as its body, so a part
// in a notch of that box (tape-adapter R57 between J2's shell tabs) reads as an intrusion and sets
// the exit code. check:routing's courtyard-overlap, component-overlap and pad-clearance checks
// measure the real defect on the outlines themselves.
const COVERED_ANALYSIS_ISSUE = /^\d+ connector-body intrusions?$/

const COURTYARD_ROTATION_NOTE =
  "note: the CLI builds courtyard boxes without their rotation, so its courtyard-collision count is not a measure of the board"

const args = process.argv.slice(2)
const FLAGS = ["--build", "--report"]
const withBuild = args.includes("--build")
const reportOnly = args.includes("--report")
const named = args.filter((arg) => !FLAGS.includes(arg) && arg.trim() !== "")

const boardFile = (target: string): string =>
  target.endsWith(".circuit.tsx") ? target : join("boards", "tscircuit", `${target}.circuit.tsx`)
const boardName = (target: string): string => basename(target).replace(/\.circuit\.tsx$/, "")

const targets = named.length > 0 ? named : [...BOARD_NAMES]
const missing = targets.filter((target) => !existsSync(boardFile(target)))
if (missing.length > 0) {
  console.error(`drc: no board file for ${missing.join(", ")} (boards: ${BOARD_NAMES.join(", ")})`)
  process.exit(2)
}

const countOf = (output: string, label: string): number | null => {
  const matches = [...output.matchAll(new RegExp(`^${label}: (\\d+)\\s*$`, "gm"))]
  return matches.length > 0 ? Math.max(...matches.map((m) => Number(m[1]))) : null
}

const tscircuitCli = (subcommand: string[]): { exitCode: number; output: string } => {
  const result = spawnSync("bun", ["x", "tscircuit-cli", ...subcommand], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
  return { exitCode: result.status ?? 1, output: `${result.stdout ?? ""}${result.stderr ?? ""}` }
}

const echo = (output: string): void => {
  for (const line of output.split("\n")) {
    console.log(line)
    if (line.startsWith("placement summary:") && line.includes("courtyard")) console.log(COURTYARD_ROTATION_NOTE)
  }
}

const analysisIssuesOf = (output: string): string[] => {
  const summary = output.match(/^placement summary: (.*)$/m)?.[1]
  return summary === undefined || summary === "no placement issues" ? [] : summary.split(", ")
}

const runCheck = (check: "netlist" | "placement", file: string): CheckCounts => {
  const { exitCode, output } = tscircuitCli(["check", check, file])
  echo(output)
  return {
    exitCode,
    errors: countOf(output, "Errors"),
    warnings: countOf(output, "Warnings"),
    analysisIssues: analysisIssuesOf(output),
  }
}

const exitIsCoveredAnalysis = (counts: CheckCounts): boolean =>
  counts.errors === 0 &&
  counts.analysisIssues.length > 0 &&
  counts.analysisIssues.every((issue) => COVERED_ANALYSIS_ISSUE.test(issue))

const failed = (counts: CheckCounts): boolean =>
  (counts.exitCode !== 0 && !exitIsCoveredAnalysis(counts)) || counts.errors === null || counts.errors > 0

const reports: BoardReport[] = []
let buildFailed = false
for (const target of targets) {
  const file = boardFile(target)
  const board = boardName(target)
  console.log(`\n=== ${board}: netlist (${file})`)
  const netlist = runCheck("netlist", file)
  console.log(`\n=== ${board}: placement`)
  const placement = runCheck("placement", file)
  console.log(`\n=== ${board}: every diagnostic, screened by the accepted-warning list`)
  const screened = await checkBoard(resolve(file), "placement", process.cwd())
  for (const issue of screened) console.log(`${issue.component ?? "-"}: ${issue.type} — ${issue.message}`)
  if (screened.length === 0) console.log("none")
  reports.push({ board, netlist, placement, screened })

  if (withBuild) {
    console.log(`\n=== ${board}: routing difficulty (printed, not gated)`)
    echo(tscircuitCli(["check", "routing-difficulty", file]).output)
    console.log(`\n=== ${board}: build`)
    const build = spawnSync("bun", ["scripts/build-board.ts", board], { stdio: "inherit" })
    if (build.status !== 0) {
      console.error(`drc: build failed for ${board} (exit ${build.status})`)
      buildFailed = true
    }
  }
}

const shown = (n: number | null): string => (n === null ? "?" : String(n))
const boardFailed = (r: BoardReport): boolean => failed(r.netlist) || failed(r.placement) || r.screened.length > 0
console.log("\n| Board | Netlist errors | Netlist warnings | Placement errors | Placement warnings | Unaccepted issues | Result |")
console.log("|---|---:|---:|---:|---:|---:|---|")
for (const r of reports) {
  const { board, netlist, placement, screened } = r
  console.log(
    `| ${board} | ${shown(netlist.errors)} | ${shown(netlist.warnings)} | ${shown(placement.errors)} | ${shown(placement.warnings)} | ${screened.length} | ${boardFailed(r) ? "fail" : "pass"} |`,
  )
}
const failures = reports.filter(boardFailed)
console.log(`\ndrc: ${reports.length - failures.length} of ${reports.length} board(s) pass`)
const issuesFound = failures.length > 0 || buildFailed
process.exit(issuesFound && !reportOnly ? 1 : 0)
