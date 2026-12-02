/**
 * run-cli.ts — one CLI wrapper shared by every structural gate.
 *
 * A gate supplies (1) how to resolve which boards + input files to read from
 * argv, (2) a pure per-board `check(circuitJson, waivers, ctx) => GateResult`,
 * and (3) the path to its waiver file. This wrapper does the rest identically
 * for all gates: load inputs, run the check, apply waivers, print a human
 * markdown summary, write a Zod-validated sidecar to
 * dist/check-<gate>-result.json, and exit (hard fails > 0 ? 1 : 0; 2 on harness
 * error). Mirrors the sidecar + summary conventions of check-fab / check-crossings.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join, relative } from "node:path"
import { z } from "zod"
import type { GateResult, SkipRecord } from "./types"
import { applyWaivers, loadWaivers, type Waiver } from "./waivers"

export interface BoardInput {
  board: string
  path: string
  /** true when we fell back to pre-CAM dist/boards geometry (no fab.circuit.json). */
  preCam: boolean
}

export interface GateCliSpec {
  /** gate id, e.g. "check:copper" — names the sidecar + tags findings. */
  gate: string
  resolveInputs: (argv: string[]) => BoardInput[]
  check: (
    circuitJson: any[],
    waivers: Waiver[],
    ctx: { board: string; gate: string; preCam: boolean },
  ) => GateResult | Promise<GateResult>
  /** path (relative to cwd) of the gate's waiver YAML. */
  waiverFile: string
  /** Skips recorded before any board is read — e.g. an explicitly-accepted
   *  stale fab export (see gates/export-freshness.ts). Folded into the FIRST
   *  board row's skips so the sidecar can never look clean when the gate was
   *  knowingly told to grade untrustworthy inputs. */
  extraSkips?: SkipRecord[]
}

// ------------------------------------------------------------------ sidecar schema
const locationSchema = z.strictObject({
  x: z.number(),
  y: z.number(),
  layer: z.string().optional(),
})
const findingSchema = z.strictObject({
  gate: z.string(),
  board: z.string(),
  rule: z.string(),
  severity: z.enum(["hard", "soft"]),
  status: z.enum(["fail", "waived"]),
  message: z.string(),
  elementIds: z.array(z.string()).optional(),
  netA: z.string().optional(),
  netB: z.string().optional(),
  gapMm: z.number().optional(),
  location: locationSchema.optional(),
  citation: z.string().optional(),
})
const skipSchema = z.strictObject({
  gate: z.string(),
  board: z.string(),
  reason: z.string(),
  elementIds: z.array(z.string()).optional(),
})
const boardResultSchema = z.strictObject({
  board: z.string(),
  path: z.string(),
  preCam: z.boolean(),
  scanned: z.number().int().nonnegative(),
  durationMs: z.number().nonnegative(),
  hardFails: z.number().int().nonnegative(),
  softFails: z.number().int().nonnegative(),
  waived: z.number().int().nonnegative(),
  findings: z.array(findingSchema),
  skips: z.array(skipSchema),
})
const sidecarSchema = z.strictObject({
  gate: z.string(),
  generatedAt: z.string(),
  overallStatus: z.enum(["pass", "fail", "no-input"]),
  hardFails: z.number().int().nonnegative(),
  softFails: z.number().int().nonnegative(),
  waived: z.number().int().nonnegative(),
  boards: z.array(boardResultSchema),
})
export type GateSidecar = z.infer<typeof sidecarSchema>

const isHardFail = (f: { severity?: string; status?: string }) =>
  f.severity === "hard" && f.status === "fail"
const isSoftFail = (f: { severity?: string; status?: string }) =>
  f.severity === "soft" && f.status === "fail"

export async function runGateCli(spec: GateCliSpec): Promise<never> {
  const projectRoot = process.cwd()
  const argv = process.argv.slice(2)
  const waivers = loadWaivers(join(projectRoot, spec.waiverFile))
  const inputs = spec.resolveInputs(argv)

  const sidecarPath = join(projectRoot, "dist", `${spec.gate.replace(/[:/]/g, "-")}-result.json`)

  const boards: z.infer<typeof boardResultSchema>[] = []
  for (const input of inputs) {
    if (!existsSync(input.path)) {
      console.log(`SKIP:  ${input.board} (no circuit.json at ${relative(projectRoot, input.path)})`)
      continue
    }
    if (input.preCam)
      console.warn(
        `WARN:  ${input.board} — checking PRE-CAM geometry (${relative(projectRoot, input.path)}); ` +
          `fab.circuit.json not found, plated-hole antipads not yet carved.`,
      )
    const cj = JSON.parse(readFileSync(input.path, "utf8")) as any[]
    const t0 = performance.now()
    const raw: GateResult = await spec.check(cj, waivers, {
      board: input.board,
      gate: spec.gate,
      preCam: input.preCam,
    })
    const durationMs = performance.now() - t0
    const findings = applyWaivers(raw.findings, waivers)
    boards.push({
      board: input.board,
      path: relative(projectRoot, input.path),
      preCam: input.preCam,
      scanned: raw.scanned,
      durationMs,
      hardFails: findings.filter(isHardFail).length,
      softFails: findings.filter(isSoftFail).length,
      waived: findings.filter((f) => f.status === "waived").length,
      findings,
      skips: [...(boards.length === 0 ? (spec.extraSkips ?? []) : []), ...raw.skips],
    })
  }

  const totalHard = boards.reduce((s, b) => s + b.hardFails, 0)
  const totalSoft = boards.reduce((s, b) => s + b.softFails, 0)
  const totalWaived = boards.reduce((s, b) => s + b.waived, 0)
  const overall: "pass" | "fail" | "no-input" =
    boards.length === 0 ? "no-input" : totalHard > 0 ? "fail" : "pass"

  // ----- markdown summary -----
  console.log("")
  console.log(`| Board | Status | Hard | Soft | Waived | Scanned | Skips | Time |`)
  console.log(`|---|---|---:|---:|---:|---:|---:|---:|`)
  for (const b of boards) {
    const glyph = b.hardFails > 0 ? "✗ **fail**" : b.preCam ? "✓ pass (pre-CAM)" : "✓ pass"
    console.log(
      `| ${b.board} | ${glyph} | ${b.hardFails || "—"} | ${b.softFails || "—"} | ` +
        `${b.waived || "—"} | ${b.scanned} | ${b.skips.length || "—"} | ${b.durationMs.toFixed(0)}ms |`,
    )
  }
  console.log("")

  // ----- offender detail -----
  for (const b of boards) {
    const live = b.findings.filter((f) => f.status === "fail")
    if (live.length === 0 && b.skips.length === 0) continue
    console.log(`Board ${b.board}:`)
    for (const f of live.filter(isHardFail))
      console.log(`  ✗ [${f.rule}] ${f.message}`)
    for (const f of live.filter(isSoftFail))
      console.log(`  ~ [${f.rule}] ${f.message}`)
    for (const f of b.findings.filter((f) => f.status === "waived"))
      console.log(`  · [${f.rule}] WAIVED: ${f.message}`)
    for (const s of b.skips) console.log(`  ! skipped: ${s.reason}`)
  }

  // ----- sidecar -----
  const sidecar = sidecarSchema.parse({
    gate: spec.gate,
    generatedAt: new Date().toISOString(),
    overallStatus: overall,
    hardFails: totalHard,
    softFails: totalSoft,
    waived: totalWaived,
    boards,
  })
  mkdirSync(dirname(sidecarPath), { recursive: true })
  writeFileSync(sidecarPath, JSON.stringify(sidecar, null, 2))
  console.log(
    `\n${overall === "pass" ? "✓" : overall === "fail" ? "✗" : "—"} ${spec.gate}: ` +
      `${totalHard} hard, ${totalSoft} soft, ${totalWaived} waived across ${boards.length} board(s).`,
  )
  console.log(`Sidecar: ${relative(projectRoot, sidecarPath)}`)

  // no-input is NOT a pass (verify-pipeline claim 4, 2026-07-28): a gate that
  // resolved zero boards graded nothing — exit 2 so the aggregator reports
  // harness-error instead of rendering "✓ pass across 0 board(s)".
  process.exit(overall === "fail" ? 1 : overall === "no-input" ? 2 : 0)
}
