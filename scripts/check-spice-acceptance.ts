#!/usr/bin/env bun
/**
 * SPICE acceptance gate.
 *
 *   Phase 1 (was): schema-validation only — confirms acceptance.yaml parses
 *                  and every declared .cir file exists.
 *   Phase 2 (was): runs each declared .cir, parses its self-reported
 *                  PASS/FAIL verdict from stdout, tallies, exits non-zero
 *                  on any FAIL. The acceptance recipe is encoded INSIDE
 *                  each .cir's `.control` block (or post-processor for
 *                  Python-aided tests like preamplifier-phase-margin).
 *   Phase 3 (now): three drift-detection mechanisms layered on top —
 *                  (1) MARGIN TELEMETRY: for every metric carrying a `measure`
 *                      mapping the runner parses the measured value out of
 *                      ngspice's `.meas` stdout, records measured/threshold/
 *                      margin in the sidecar, soft-warns on a thin margin, and
 *                      — against simulation/spice/margins-baseline.json — hard-
 *                      fails on a margin that has degraded (a gate can no longer
 *                      slide silently from 7.6 dB to 1.0 dB of headroom).
 *                      `--update-baseline` (re)writes the baseline.
 *                  (2) TOLERANCE CORNERS: acceptance.yaml `corners` apply exact-
 *                      string substitutions to a temp copy of the deck (erroring
 *                      if a match is absent) and require the deck verdict to meet
 *                      `expect`. Each corner is its own named gate + margins.
 *                  (3) INTERFACE CONSTANTS: acceptance.yaml `interface_constants`
 *                      pin cross-deck prose constants to literal deck text; the
 *                      runner greps and fails on absence.
 *
 *   bun run check:spice-acceptance
 *   bun run check:spice-acceptance --skip-run          (schema + interface consts, fast)
 *   bun run check:spice-acceptance --only preamplifier-supply-rejection   (subset by filename)
 *   bun run check:spice-acceptance --update-baseline   (rewrite margins baseline)
 *
 * Exit codes:
 *   0  schema valid + all run-able files PASS + no interface-constant/margin fail
 *   1  schema valid but at least one declared file is MISSING
 *   2  schema error in acceptance.yaml (incl. a measure.limit inconsistent with
 *      its metric threshold)
 *   3  at least one .cir/corner test FAILED, an interface-constant assertion was
 *      absent, or a margin regressed vs the baseline
 *
 * Pure helpers are exported for scripts/check-spice-acceptance.test.ts; the
 * side-effecting run flow is guarded by `import.meta.main` so importing the
 * module does not execute the gate.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { dirname, join, relative } from "node:path"
import { tmpdir } from "node:os"
import { parse as parseYaml } from "yaml"
import { z } from "zod/v4"
import { acceptanceFileSchema } from "./schemas/spice-acceptance.ts"
import type { AcceptanceMetric, AcceptanceTest, InterfaceConstant, MetricMeasure } from "./schemas/spice-acceptance.ts"

const projectRoot = process.cwd()
const acceptancePath = join(projectRoot, "simulation/spice/acceptance.yaml")
const spiceDir = join(projectRoot, "simulation/spice")
const sidecarPath = join(projectRoot, "dist/check-spice-acceptance-result.json")
/** Where a no-simulation invocation writes instead, so it cannot clobber the
 *  full-run sidecar above. Exported for the regression test. */
export const schemaSidecarPath = join(projectRoot, "dist/check-spice-acceptance-schema-result.json")
const baselinePath = join(spiceDir, "margins-baseline.json")

// Margin thresholds (documented per the assignment):
//   soft-warn  — dB metric margin < 3 dB, or non-dB margin < 20% of |threshold|
//   regression — dB metric margin degraded > 2 dB, or non-dB margin degraded
//                > 25% (relative to the baseline margin) vs margins-baseline.json
export const DB_WARN_MARGIN = 3
export const DB_REGRESS_DELTA = 2
export const NONDB_WARN_FRACTION = 0.2
export const NONDB_REGRESS_FRACTION = 0.25

export const round = (x: number) => Math.round(x * 1000) / 1000

interface RunResult {
  file: string
  category: string
  kind: "deck" | "corner"
  verdict: "PASS" | "FAIL" | "ERROR" | "SKIP"
  detail: string
  durationMs: number
}

interface MarginEntry {
  gate: string
  file: string
  metric: string
  measured: number | null
  limit: number | null
  compare: "le" | "ge" | null
  unit: string | null
  margin: number | null
  softWarn: boolean
  note?: string
  baselineMargin?: number
  marginDelta?: number
  regressed?: boolean
}

interface BaselineMargin { margin: number; unit: string | null; limit: number | null; measured: number | null }

// ── Pure helpers (exported, unit-tested) ────────────────────────────────────

/** measure.limit ↔ metric-threshold consistency (guards yaml drift). The
 *  `measure` block's `limit` is intentionally redundant with the metric's own
 *  threshold (it pins the sign convention the kind alone cannot). Return a
 *  message when they disagree so the two can never silently diverge. */
export function measureConsistencyError(m: AcceptanceMetric): string | null {
  if (!("measure" in m) || !m.measure) return null
  const lim = m.measure.limit
  const near = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) <= eps * Math.max(1, Math.abs(b))
  switch (m.kind) {
    case "psrr-min":
      return near(Math.abs(lim), m.min_db) ? null
        : `psrr-min@${m.freq_hz}Hz: |measure.limit|=${Math.abs(lim)} must equal min_db=${m.min_db}`
    case "thd-max":
      return near(lim, m.max_ratio) ? null
        : `thd-max@${m.input_mv}mV: measure.limit=${lim} must equal max_ratio=${m.max_ratio}`
    case "dc-offset":
      return near(lim, m.max_v) ? null
        : `dc-offset(${m.node}): measure.limit=${lim} must equal max_v=${m.max_v}`
    case "snr-min":
      return near(lim, m.min_db_a) ? null
        : `snr-min: measure.limit=${lim} must equal min_db_a=${m.min_db_a}`
    case "psu-headroom":
      return near(lim, m.min_v) ? null
        : `psu-headroom(${m.node}): measure.limit=${lim} must equal min_v=${m.min_v}`
    default:
      return null // gain/riaa/flatness/vgnd/balance/subsonic: no single-sided derivable limit
  }
}

/** Parse ngspice `.meas` results out of stdout. Each `.meas` echoes a line like
 *  `ht2out_100          =  -1.75741e+01`. The LHS must be a bare identifier,
 *  which rejects `print`/`op` lines such as `v(sk_out) = 7.49e+00`. */
export function parseMeasurements(stdout: string): Record<string, number> {
  const out: Record<string, number> = {}
  for (const line of stdout.split("\n")) {
    const m = line.match(/^\s*([A-Za-z_]\w*)\s*=\s*([-+]?\d[\d.]*(?:[eE][-+]?\d+)?)\s*$/)
    if (m) out[m[1]] = Number(m[2])
  }
  return out
}

export function formatHz(hz: number): string {
  if (hz >= 1e6) return `${hz / 1e6}MHz`
  if (hz >= 1e3) return `${hz / 1e3}kHz`
  return `${hz}Hz`
}
export function metricLabel(m: AcceptanceMetric): string {
  const f = "freq_hz" in m ? `@${formatHz((m as { freq_hz: number }).freq_hz)}` : ""
  return `${m.kind}${f}`
}

/** Signed margin: distance from `measured` to `limit` in the passing direction
 *  (positive = passing, negative = failing). */
export function computeMargin(measured: number, m: MetricMeasure): number {
  return m.compare === "le" ? m.limit - measured : measured - m.limit
}
/** Thin-margin soft-warn test. */
export function isSoftWarn(margin: number, m: MetricMeasure): boolean {
  return m.unit === "dB" ? margin < DB_WARN_MARGIN : margin < NONDB_WARN_FRACTION * Math.abs(m.limit)
}
/** Regression test vs a baseline margin (true = degraded beyond threshold). */
export function classifyRegression(margin: number, baselineMargin: number, unit: string): boolean {
  const degradation = baselineMargin - margin // positive = worse
  return unit === "dB"
    ? degradation > DB_REGRESS_DELTA
    : (Math.abs(baselineMargin) > 1e-12 ? degradation / Math.abs(baselineMargin) > NONDB_REGRESS_FRACTION : degradation > 0)
}

/** Build margin entries for one run (deck or corner) from its parsed .meas map,
 *  then fold in the baseline comparison. Metrics without a measure mapping are
 *  still recorded (measured:null) so a telemetry gap is visible, never hidden. */
export function marginEntriesFor(
  file: string,
  gatePrefix: string,
  metrics: AcceptanceMetric[],
  measurements: Record<string, number>,
  baseline: Record<string, BaselineMargin> | null,
): MarginEntry[] {
  const entries: MarginEntry[] = []
  metrics.forEach((m, i) => {
    const label = metricLabel(m)
    if (!("measure" in m) || !m.measure) {
      entries.push({
        gate: `${gatePrefix}::${m.kind}#${i}`, file, metric: label,
        measured: null, limit: null, compare: null, unit: null, margin: null,
        softWarn: false, note: "no measure mapping (verdict-gated or post-processor)",
      })
      return
    }
    const meas = m.measure
    const gate = `${gatePrefix}::${meas.var}`
    const measured = measurements[meas.var]
    if (measured === undefined) {
      entries.push({
        gate, file, metric: label, measured: null, limit: meas.limit,
        compare: meas.compare, unit: meas.unit, margin: null, softWarn: false,
        note: `measure var '${meas.var}' not found in output`,
      })
      return
    }
    const margin = computeMargin(measured, meas)
    const e: MarginEntry = {
      gate, file, metric: label, measured: round(measured), limit: meas.limit,
      compare: meas.compare, unit: meas.unit, margin: round(margin), softWarn: isSoftWarn(margin, meas),
    }
    if (baseline && baseline[gate]) {
      const b = baseline[gate]
      e.baselineMargin = b.margin
      e.marginDelta = round(margin - b.margin)
      e.regressed = classifyRegression(margin, b.margin, meas.unit)
    }
    entries.push(e)
  })
  return entries
}

// ── ngspice / classification helpers ────────────────────────────────────────
/** Per-PROCESS cap, so a deck in a `parallelGroup` is capped independently of
 *  its siblings rather than sharing one budget. */
const NGSPICE_TIMEOUT_MS = 10_800_000

/** Same invocation as runNgspice, started asynchronously so `parallelGroup`
 *  decks can overlap. Returns the solve duration for duration accounting. */
async function runNgspiceAsync(ngspice: string, cir: string, cwd = spiceDir):
  Promise<{ stdout: string; stderr: string; ok: boolean; durationMs: number }> {
  const start = Date.now()
  const proc = Bun.spawn({
    cmd: [ngspice, "-b", cir], cwd, stdout: "pipe", stderr: "pipe", timeout: NGSPICE_TIMEOUT_MS,
  })
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ])
  const code = await proc.exited
  return { stdout, stderr, ok: code === 0, durationMs: Date.now() - start }
}

function runNgspice(ngspice: string, cir: string, cwd = spiceDir): { stdout: string; stderr: string; ok: boolean } {
  const proc = Bun.spawnSync({
    cmd: [ngspice, "-b", cir],
    cwd,
    stdout: "pipe",
    stderr: "pipe",
    // 10800 s: the distortion decks run TWO full tran 100n/200m passes (~780 s each on
    // a good day) now that the 40 mV alter actually executes (fixed 2026-07-10
    // — the old deck fit a 900 s cap only because its second pass silently
    // never ran). Cap history: 300/600 s flaked under host load (2026-07-07);
    // 2_400_000 flaked 2026-07-26 morning; 5_400_000 flaked TWICE the same
    // evening — sustained ngspice ran ~4× slower than 2026-07-18 (~45 min/pass)
    // on a quiet AC-powered machine with QoS/low-power ruled out by benchmark
    // (suspect: sustained-load thermal soak). The deck PASSes whenever given
    // room (uncapped rerun at the documented floor). The cap only exists to
    // catch a hung ngspice — size it ≥2× the worst OBSERVED pass, not the
    // good-day pass. (Post-2026-07-27 pass-split: each preamplifier-distortion-* half is ONE
    // pass, so this cap is now ≥4× a half's worst observed time.)
    timeout: NGSPICE_TIMEOUT_MS,
  })
  return { stdout: proc.stdout.toString(), stderr: proc.stderr.toString(), ok: proc.success }
}

/** ngspice prints fatal diagnostics to stderr as `Error: ...` lines, but keeps
 * executing the rest of the .control block — so a bare stdout `** PASS` echo can
 * still print after a mid-script failure (e.g. an invalid `alter`, which is how
 * the THD deck silently re-ran at the wrong amplitude for its whole life). Any
 * `Error:` line means the run is untrustworthy. */
export function ngspiceErrors(stderr: string): string[] {
  return stderr.split("\n").filter(l => /^\s*Error:/i.test(l)).map(l => l.trim())
}

function runLtspice(cir: string): { stdout: string; stderr: string; ok: boolean } {
  const logPath = cir.replace(/\.cir$/, ".log")
  const rawPath = cir.replace(/\.cir$/, ".raw")
  // Clear stale outputs
  for (const p of [logPath, rawPath]) {
    Bun.spawnSync({ cmd: ["rm", "-f", p] })
  }
  // Launch detached
  Bun.spawnSync({ cmd: ["open", "-a", "LTspice", "--args", "-b", cir] })
  // Poll for log + LTspice process exit
  const deadline = Date.now() + 300_000
  while (Date.now() < deadline) {
    if (existsSync(logPath)) {
      const pgrep = Bun.spawnSync({ cmd: ["pgrep", "-f", `LTspice -b ${cir}`] })
      if (!pgrep.success) break  // pgrep returns 1 when no process found = LTspice done
    }
    Bun.sleepSync(1000)
  }
  if (!existsSync(logPath)) return { stdout: "", stderr: "", ok: false }
  // LTspice writes UTF-16LE
  const proc = Bun.spawnSync({
    cmd: ["iconv", "-f", "UTF-16LE", logPath],
    stdout: "pipe",
  })
  return { stdout: proc.stdout.toString(), stderr: "", ok: proc.success }
}

function runPostProcessor(cmd: string[]): { verdict: RunResult["verdict"]; detail: string } {
  const proc = Bun.spawnSync({
    cmd,
    cwd: projectRoot,
    stdout: "pipe",
    stderr: "pipe",
    timeout: 60_000,
  })
  const out = proc.stdout.toString()
  const firstLine = out.split("\n")[0] ?? ""
  if (firstLine.startsWith("PASS")) return { verdict: "PASS", detail: firstLine }
  if (firstLine.startsWith("WARN")) return { verdict: "PASS", detail: `WARN ${firstLine}` }
  if (firstLine.startsWith("FAIL")) return { verdict: "FAIL", detail: firstLine }
  const err = proc.stderr.toString().slice(0, 200)
  return { verdict: "ERROR", detail: `unexpected post-processor output: ${out.slice(0, 200)} | stderr: ${err}` }
}

export function classify(stdout: string, hasMetrics: boolean): { verdict: RunResult["verdict"]; detail: string } {
  if (stdout.includes("** PASS")) {
    return {
      verdict: "PASS",
      detail: stdout.split("\n").find(l => l.includes("** PASS"))?.trim() ?? "PASS",
    }
  }
  if (stdout.includes("!! FAIL")) {
    return {
      verdict: "FAIL",
      detail: stdout.split("\n").find(l => l.includes("!! FAIL"))?.trim() ?? "FAIL",
    }
  }
  if (!hasMetrics) {
    return { verdict: "PASS", detail: "informational (no metrics declared)" }
  }
  return { verdict: "ERROR", detail: "no PASS/FAIL marker in output" }
}

// ── Corner runner ───────────────────────────────────────────────────────────
interface CornerRun { verdict: RunResult["verdict"]; detail: string; measurements: Record<string, number> }

function runCorner(ngspice: string, test: AcceptanceTest, sub: { match: string; replace: string }[]): CornerRun {
  let text = readFileSync(join(spiceDir, test.file), "utf8")
  for (const s of sub) {
    if (!text.includes(s.match)) {
      // A silent no-op substitution is exactly how a tolerance bug hides — error loudly.
      return { verdict: "ERROR", detail: `substitution match not found: ${JSON.stringify(s.match)}`, measurements: {} }
    }
    text = text.split(s.match).join(s.replace)
  }
  const dir = mkdtempSync(join(tmpdir(), "spice-corner-"))
  try {
    // ngspice resolves `.include models/…` and reads `.spiceinit` relative to cwd
    // (ngspice-manual-46 §.include: "default is the current directory"). Symlink
    // both into the temp cwd so the corner sees the identical model + ngbehavior.
    symlinkSync(join(spiceDir, "models"), join(dir, "models"))
    symlinkSync(join(spiceDir, ".spiceinit"), join(dir, ".spiceinit"))
    writeFileSync(join(dir, "corner.cir"), text)
    const { stdout, stderr, ok } = runNgspice(ngspice, "corner.cir", dir)
    if (!ok && stdout.length === 0) return { verdict: "ERROR", detail: "ngspice run failed (no output)", measurements: {} }
    const c = classify(stdout, test.metrics.length > 0)
    let verdict = c.verdict
    let detail = c.detail
    const errs = ngspiceErrors(stderr)
    if (errs.length > 0 && verdict !== "ERROR") {
      detail = `ngspice Error: ${errs.join(" | ").slice(0, 200)} || (reported: ${verdict} — ${detail})`
      verdict = "FAIL"
    }
    return { verdict, detail, measurements: parseMeasurements(stdout) }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// ── Interface-constant grep pass ────────────────────────────────────────────
interface IcAssertResult { file: string; pattern: string; present: boolean }
interface IcResult { name: string; value: number | string; unit: string; ok: boolean; assertions: IcAssertResult[] }

export function checkInterfaceConstants(consts: InterfaceConstant[], dir = spiceDir): IcResult[] {
  return consts.map((c) => {
    const assertions: IcAssertResult[] = c.assertions.map((a) => {
      const p = join(dir, a.file)
      const present = existsSync(p) && readFileSync(p, "utf8").includes(a.pattern)
      return { file: a.file, pattern: a.pattern, present }
    })
    return { name: c.name, value: c.value, unit: c.unit, ok: assertions.every((x) => x.present), assertions }
  })
}

// ── Main run flow ────────────────────────────────────────────────────────────
if (import.meta.main) {
  const skipRun = process.argv.includes("--skip-run")
  const updateBaseline = process.argv.includes("--update-baseline")
  const onlyIdx = process.argv.indexOf("--only")
  const only = onlyIdx >= 0 ? process.argv[onlyIdx + 1] : null

  if (!existsSync(acceptancePath)) {
    console.error(`✗ ${acceptancePath} does not exist`)
    process.exit(2)
  }

  const raw = parseYaml(readFileSync(acceptancePath, "utf8"))
  const r = acceptanceFileSchema.safeParse(raw)
  if (!r.success) {
    console.error(`✗ schema error in simulation/spice/acceptance.yaml:`)
    console.error(z.prettifyError ? z.prettifyError(r.error) : JSON.stringify(r.error.issues, null, 2))
    process.exit(2)
  }

  const tests = r.data.tests
  const interfaceConstants = r.data.interface_constants

  const consistencyErrors: string[] = []
  for (const t of tests) for (const m of t.metrics) {
    const e = measureConsistencyError(m)
    if (e) consistencyErrors.push(`${t.file}: ${e}`)
  }
  if (consistencyErrors.length > 0) {
    console.error(`✗ measure.limit inconsistent with metric threshold in acceptance.yaml:`)
    for (const e of consistencyErrors) console.error(`  ${e}`)
    process.exit(2)
  }

  const presentFiles: string[] = []
  const missingFiles: string[] = []
  let metricCount = 0
  for (const t of tests) {
    metricCount += t.metrics.length
    const fullPath = join(spiceDir, t.file)
    if (existsSync(fullPath)) presentFiles.push(t.file); else missingFiles.push(t.file)
  }

  console.log(`\n--- SPICE acceptance: schema ---`)
  console.log(`Tests declared:      ${tests.length}`)
  console.log(`Metrics declared:    ${metricCount}`)
  console.log(`Interface constants: ${interfaceConstants.length}`)
  console.log(`.cir files present:  ${presentFiles.length}`)
  console.log(`.cir files missing:  ${missingFiles.length}`)

  if (missingFiles.length > 0) {
    console.error(`\n✗ Missing .cir files:`)
    for (const f of missingFiles) console.error(`  ${f}`)
    process.exit(1)
  }

  const icResults = checkInterfaceConstants(interfaceConstants)
  const icFailures = icResults.filter((c) => !c.ok)
  if (interfaceConstants.length > 0) {
    console.log(`\n--- Interface constants (${icResults.length}) ---`)
    for (const c of icResults) {
      const icon = c.ok ? "✓" : "✗"
      console.log(`  ${icon} ${c.name} = ${c.value} ${c.unit}`)
      for (const a of c.assertions) if (!a.present) console.log(`      MISSING in ${a.file}: ${JSON.stringify(a.pattern)}`)
    }
  }

  let selectedTests = tests
  if (only) {
    const exact = tests.filter((t) => t.file === only || t.file === `${only}.cir`)
    selectedTests = exact.length > 0 ? exact : tests.filter((t) => t.file.includes(only))
    if (selectedTests.length === 0) {
      console.error(`\n✗ --only ${only} matched no declared tests`)
      process.exit(2)
    }
    console.log(`\n--only ${only}: ${selectedTests.length} of ${tests.length} test(s) selected`)
  }

  let baseline: Record<string, BaselineMargin> | null = null
  if (!updateBaseline && existsSync(baselinePath)) {
    try {
      baseline = JSON.parse(readFileSync(baselinePath, "utf8")).margins ?? null
      console.log(`\nMargin baseline: ${relative(projectRoot, baselinePath)} (${Object.keys(baseline ?? {}).length} gates)`)
    } catch (e) {
      console.error(`⚠ could not read margin baseline (${e instanceof Error ? e.message : e}) — regression gate disabled`)
      baseline = null
    }
  }

  const results: RunResult[] = []
  const margins: MarginEntry[] = []

  const reportEntries = (entries: MarginEntry[]) => {
    margins.push(...entries)
    for (const e of entries) {
      if (e.regressed) console.log(`      ↓ MARGIN REGRESSION ${e.metric}: ${e.margin}${e.unit} vs baseline ${e.baselineMargin}${e.unit} (Δ${e.marginDelta})`)
      else if (e.softWarn) console.log(`      ⚠ thin margin ${e.metric}: ${e.margin} ${e.unit} (measured ${e.measured}, limit ${e.limit})`)
    }
  }

  if (!skipRun) {
    const ngspice = Bun.which("ngspice")
    if (ngspice === null) {
      console.error("ngspice not found on PATH")
      process.exit(2)
    }
    console.log(`\n--- Running ${selectedTests.length} test(s) ---`)

    // Decks carrying a `parallelGroup` get their ngspice STARTED up-front, all
    // at once, so the two ~50-min THD halves overlap instead of serialising.
    // Only the solve overlaps — the loop below still classifies, post-processes,
    // records margins and runs corners in declaration order, so the sidecar is
    // byte-for-byte the shape it was before grouping existed.
    const prefetched = new Map<string, Awaited<ReturnType<typeof runNgspiceAsync>>>()
    const parallel = selectedTests.filter(t => t.parallelGroup && !t.externalRunner && !t.file.includes("_ltspice"))
    if (parallel.length > 1) {
      const groups = [...new Set(parallel.map(t => t.parallelGroup))].join(", ")
      console.log(`  ⇉ ${parallel.length} deck(s) started concurrently (group: ${groups}) — ${parallel.map(t => t.file).join(", ")}`)
      const cStart = Date.now()
      const runs = await Promise.all(parallel.map(t => runNgspiceAsync(ngspice, join(spiceDir, t.file))))
      parallel.forEach((t, i) => prefetched.set(t.file, runs[i]))
      const each = runs.map(r => `${(r.durationMs / 1000).toFixed(1)}s`).join(" + ")
      console.log(`  ⇉ concurrent solve finished in ${((Date.now() - cStart) / 1000).toFixed(1)}s wall (per-deck ${each})`)
    }

    for (const t of selectedTests) {
      const start = Date.now()
      const cir = join(spiceDir, t.file)
      let verdict: RunResult["verdict"]
      let detail = ""
      let stdout = ""

      // External-runner decks (e.g. @FREQ@/@TSTEP@ template PSRR-transient decks run
      // by power-supply-regulator-ripple.sh + post_psrr_tran.py) cannot execute raw here — the
      // literal template tokens make ngspice fatal-error, which the stderr Error gate
      // would (correctly) FAIL. Skip them explicitly with the documented reason.
      if (t.externalRunner) {
        const durationMs = Date.now() - start
        results.push({
          file: t.file, category: t.category, kind: "deck", verdict: "SKIP",
          detail: `external runner: ${t.externalRunner.reason}`, durationMs,
        })
        console.log(`  ○ ${t.file} (SKIP) — external runner: ${t.externalRunner.reason}`)
        continue
      }

      let ngErrors: string[] = []
      let solveMs = 0
      try {
        const isLtspice = t.file.includes("_ltspice")
        const pre = prefetched.get(t.file)
        if (pre) solveMs = pre.durationMs
        const run = pre ?? (isLtspice ? runLtspice(cir) : runNgspice(ngspice, cir))
        stdout = run.stdout
        const { stderr, ok } = run
        ngErrors = isLtspice ? [] : ngspiceErrors(stderr)
        if (!ok && stdout.length === 0) {
          verdict = "ERROR"
          detail = `${isLtspice ? "LTspice" : "ngspice"} run failed (no output)`
        } else if (t.file === "preamplifier-phase-margin.cir") {
          // Phase margin uses Python post-processor
          const c = runPostProcessor(["uv", "run", "scripts/post_phase_margin.py"])
          verdict = c.verdict; detail = c.detail
        } else if (t.file === "preamplifier-riaa-response.cir") {
          // End-to-end deck drives TWO post-processors against the same
          // /tmp/v5_endtoend_real.dat: gain (vs ADR-019 spec) and
          // RIAA-deviation (vs ideal IEC RIAA × 3rd-order Butterworth).
          // ngspice must have just produced the dat file via wrdata.
          const gain = runPostProcessor(["uv", "run", "scripts/post_gain.py"])
          const riaa = runPostProcessor(["uv", "run", "scripts/post_riaa_deviation.py"])
          if (gain.verdict === "PASS" && riaa.verdict === "PASS") {
            verdict = "PASS"; detail = `gain: ${gain.detail} || riaa: ${riaa.detail}`
          } else {
            verdict = "FAIL"
            detail = `gain[${gain.verdict}]: ${gain.detail} || riaa[${riaa.verdict}]: ${riaa.detail}`
          }
        } else if (t.file === "preamplifier-distortion-4mv.cir" || t.file === "preamplifier-distortion-40mv.cir") {
          // .fourier output is on stdout — capture it for the parser. Each split
          // half gates its OWN amplitude, and post_thd.py additionally checks the
          // fundamental magnitude, so a half cannot pass on the wrong level (the
          // failure mode the monolithic deck hid for its whole life).
          const passName = t.file === "preamplifier-distortion-4mv.cir" ? "4mv" : "40mv"
          const stdoutPath = join(tmpdir(), `${t.file.replace(/\.cir$/, "")}.stdout`)
          writeFileSync(stdoutPath, stdout)
          const c = runPostProcessor(["uv", "run", "scripts/post_thd.py", "--pass", passName, stdoutPath])
          verdict = c.verdict; detail = c.detail
        } else if (t.file === "preamplifier-noise.cir") {
          // ngspice wrote /tmp/v5_noise.dat + /tmp/v5_noise_ac.dat; post_noise.py
          // integrates the A-weighted output noise and gates SNR + the inoise tripwire.
          const c = runPostProcessor(["uv", "run", "scripts/post_noise.py"])
          verdict = c.verdict; detail = c.detail
        } else if (t.file === "preamplifier-channel-balance.cir") {
          // ngspice wrote /tmp/v5_channel_balance.dat (nominal ideal-op-amp AC);
          // post_balance.py cross-checks it and gates the E96/C0G interchannel
          // gain-mismatch envelope (worst-case + RSS) analytically.
          const c = runPostProcessor(["uv", "run", "scripts/post_balance.py"])
          verdict = c.verdict; detail = c.detail
        } else {
          const c = classify(stdout, t.metrics.length > 0)
          verdict = c.verdict
          detail = c.detail
        }
      } catch (e) {
        verdict = "ERROR"
        detail = e instanceof Error ? e.message.slice(0, 200) : String(e)
      }

      // A fatal ngspice `Error:` invalidates the run even if a stdout marker or a
      // post-processor reported PASS (the latter can read a stale /tmp .dat).
      if (ngErrors.length > 0 && verdict !== "ERROR") {
        const errs = ngErrors.join(" | ").slice(0, 200)
        detail = `ngspice Error: ${errs} || (reported: ${verdict} — ${detail})`
        verdict = "FAIL"
      }

      // For a prefetched deck the solve already happened before the loop, so add
      // it back — durationMs stays "how long this deck's work took", and the
      // concurrent halves therefore still report their real (overlapping) cost.
      const durationMs = Date.now() - start + solveMs
      results.push({ file: t.file, category: t.category, kind: "deck", verdict, detail, durationMs })

      const icon = verdict === "PASS" ? "✓" : verdict === "FAIL" ? "✗" : "?"
      console.log(`  ${icon} ${t.file} (${(durationMs / 1000).toFixed(1)}s) — ${detail || verdict}`)

      // Margin telemetry for this deck (skipped when the run itself errored — the
      // .meas values would be stale/absent).
      if (verdict !== "ERROR") {
        reportEntries(marginEntriesFor(t.file, t.file, t.metrics, parseMeasurements(stdout), baseline))
      }

      // Tolerance-corner gates for this deck.
      for (const corner of t.corners ?? []) {
        const cStart = Date.now()
        const cr = runCorner(ngspice, t, corner.substitutions)
        const desired: RunResult["verdict"] = corner.expect === "pass" ? "PASS" : "FAIL"
        let cVerdict: RunResult["verdict"]
        let cDetail: string
        if (cr.verdict === "ERROR") {
          cVerdict = "ERROR"; cDetail = cr.detail
        } else if (cr.verdict === desired) {
          cVerdict = "PASS"; cDetail = `expect=${corner.expect} met (deck ${cr.verdict}) — ${cr.detail}`
        } else {
          cVerdict = "FAIL"; cDetail = `expect=${corner.expect} NOT met (deck ${cr.verdict}) — ${cr.detail}`
        }
        const cDur = Date.now() - cStart
        const label = `${t.file} [corner:${corner.name}]`
        results.push({ file: label, category: t.category, kind: "corner", verdict: cVerdict, detail: cDetail, durationMs: cDur })
        const cIcon = cVerdict === "PASS" ? "✓" : cVerdict === "FAIL" ? "✗" : "?"
        console.log(`  ${cIcon} ${label} (${(cDur / 1000).toFixed(1)}s) — ${cDetail}`)
        if (cr.verdict !== "ERROR") {
          reportEntries(marginEntriesFor(label, `${t.file}[corner:${corner.name}]`, t.metrics, cr.measurements, baseline))
        }
      }
    }
  } else {
    console.log(`\n--skip-run: schema + interface-constant validation only`)
  }

  const passed = results.filter(x => x.verdict === "PASS").length
  const failed = results.filter(x => x.verdict === "FAIL").length
  const errored = results.filter(x => x.verdict === "ERROR").length
  const skipped = results.filter(x => x.verdict === "SKIP").length
  const marginWarnings = margins.filter(m => m.softWarn && !m.regressed)
  const marginRegressions = margins.filter(m => m.regressed)

  console.log(`\n--- Summary ---`)
  console.log(`PASS: ${passed}/${results.length - skipped}${skipped > 0 ? ` (+${skipped} SKIP)` : ""}`)
  if (failed > 0) console.log(`FAIL: ${failed}`)
  if (errored > 0) console.log(`ERROR: ${errored}`)
  if (skipped > 0) console.log(`SKIP: ${skipped} (external runner)`)
  if (icFailures.length > 0) console.log(`INTERFACE-CONSTANT FAIL: ${icFailures.length}`)
  if (marginRegressions.length > 0) console.log(`MARGIN REGRESSION: ${marginRegressions.length}`)
  if (marginWarnings.length > 0) console.log(`MARGIN WARN (thin): ${marginWarnings.length}`)

  // Margin baseline write (merge; never truncates gates not in this run).
  if (updateBaseline) {
    const existing: Record<string, BaselineMargin> =
      existsSync(baselinePath) ? (JSON.parse(readFileSync(baselinePath, "utf8")).margins ?? {}) : {}
    let written = 0
    for (const e of margins) {
      if (e.margin === null) continue
      existing[e.gate] = { margin: e.margin, unit: e.unit, limit: e.limit, measured: e.measured }
      written++
    }
    writeFileSync(baselinePath, JSON.stringify({
      generatedAt: new Date().toISOString(),
      note: "Margin baseline for scripts/check-spice-acceptance.ts regression gate. Regenerate via --update-baseline on a FULL run.",
      margins: existing,
    }, null, 2))
    console.log(`\n✎ baseline updated: ${relative(projectRoot, baselinePath)} (${written} gate(s) this run, ${Object.keys(existing).length} total)`)
  }

  // A run that executed NO simulation must never overwrite the full-run sidecar:
  // that file is the evidence of the last real run, and `--skip-run` (schema +
  // interface-constant validation, seconds) would otherwise destroy hours of it
  // — which is exactly what happened on 2026-07-27, wiping the 00:33 green run's
  // 19 per-deck rows. Validation-only output still gets written, to its OWN path,
  // so the mode stays useful without being able to erase evidence.
  const ranNoSims = skipRun || results.length === 0
  const outPath = ranNoSims ? schemaSidecarPath : sidecarPath
  mkdirSync(dirname(outPath), { recursive: true })
  writeFileSync(outPath, JSON.stringify({
    generatedAt: new Date().toISOString(),
    testsDeclared: tests.length,
    testsRun: skipRun ? 0 : selectedTests.length,
    metricsDeclared: metricCount,
    only: only ?? null,
    baselineUsed: baseline ? relative(projectRoot, baselinePath) : null,
    baselineUpdated: updateBaseline,
    presentFiles,
    missingFiles,
    schemaValid: true,
    interfaceConstants: icResults,
    runResults: results,
    margins,
    marginWarnings: marginWarnings.map(m => m.gate),
    marginRegressions: marginRegressions.map(m => ({ gate: m.gate, margin: m.margin, baselineMargin: m.baselineMargin, delta: m.marginDelta })),
    passed, failed, errored, skipped,
    interfaceConstantFailures: icFailures.length,
    /** True when no simulation ran, so a reader can never mistake this for a gate result. */
    validationOnly: ranNoSims,
  }, null, 2))
  console.log(`\nSidecar: ${relative(projectRoot, outPath)}${ranNoSims ? " (validation-only — full-run sidecar left untouched)" : ""}`)

  if (failed + errored + icFailures.length + marginRegressions.length > 0) process.exit(3)
  process.exit(0)
}
