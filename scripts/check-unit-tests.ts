#!/usr/bin/env bun
/**
 * check:unit-tests — run the repo's own unit suite, and prove the round-trip
 * independence boundary is intact.
 *
 * WHY THIS EXISTS. As of 2026-07-27 this repo had 9 unit-test files carrying
 * 422 tests and 1476 assertions, and NOT ONE of them was executed by any gate:
 * no `test` script in package.json, no runner config, nothing in check:fab.
 * Four of the nine had been written that same day. A test nobody runs is a
 * comment with a confusing file extension.
 *
 * WHY IT ENUMERATES INSTEAD OF SHELLING OUT TO `bun test`. An unscoped
 * `bun test` in this tree discovers ~2 889 test files: 1 064 in the vendored
 * upstream tscircuit sources, 856 in a local upstream checkout, 792 in
 * node_modules, 168 in the board query server's own node_modules. Those are
 * other people's suites; running them proves nothing about this board and
 * would take hours. So the gate walks the tree itself, subtracts exactly
 * three vendor/fork roots by name, and passes what is left to `bun test`
 * explicitly.
 *
 * The subtraction is DEFAULT-INCLUDE: a new `*.test.ts` anywhere in the repo
 * outside those roots is picked up and run automatically, with no manifest to
 * bump. That is the fail-closed direction — the failure mode this design
 * refuses is a test file that exists but silently never runs.
 *
 * FAIL-CLOSED PROOF (all four MEASURED on bun 1.3.13, 2026-07-27 — recorded
 * here rather than assumed, because check:fab's aggregator treats a gate's
 * green as load-bearing and a gate that can hang or silently skip is worse
 * than no gate at all):
 *   · a FAILING test → `bun test` exits **1**.
 *   · a HANGING test → bun's **default 5 000 ms per-test timeout** fires, the
 *     test is counted as a FAILURE, and the process exits **1** after ~5 s.
 *     So a wedged test fails this gate instead of wedging check:fab, and no
 *     external timeout wrapper is needed. (`TEST_TIMEOUT_MS` below raises that
 *     ceiling to 20 s for slow-but-legitimate suites; the fail-on-timeout
 *     behaviour is unchanged.)
 *   · TEST ISOLATION: every suite that touches the filesystem writes via
 *     `mkdtempSync(join(tmpdir(), …))` and cleans up after itself, and the two
 *     that spawn a gate (vacuity, check-spice-acceptance) run it with such a
 *     directory as cwd, because gates write their sidecar to `<cwd>/dist/`. Nothing
 *     writes into `dist/`, so running this gate in stage 0 cannot clobber a
 *     later gate's sidecar or fixture. Re-verify this claim before adding any
 *     suite that writes to a fixed path.
 *   · no suite invokes ngspice or any binary other than bun itself (the two
 *     gate runs above), so runtime is bounded by bun alone.
 * Plus, by construction: an unparseable summary, or a mismatch between the
 * files handed to bun and the files bun reports running, is a HARNESS ERROR
 * (exit 2) — a green verdict is never inferred from an unreadable report.
 * Environment-gated suites are declared by name with a reason and reported as
 * SKIPS in the sidecar — visible, never silent.
 *
 *   bun run scripts/check-unit-tests.ts
 *
 * exit 0 = pass · 1 = a test failed or the firewall was breached · 2 = harness error
 */

import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join, relative } from "node:path"

const projectRoot = process.cwd()

/** Vendored upstream trees carrying their own package.json and suites. */
const EXCLUDED_ROOTS = [
  "node_modules",
  join("scripts", "tscircuit-source"),
  join("upstream", "repro"),
  "dist",
]

/** Suites with a hard external prerequisite. Declared, not hidden. */
const ENV_GATED: Record<string, string> = {
  "tools/board-query/jlc/golden-set.test.ts":
    "requires the local JLC parametric cache (build it with tools/board-query/jlc/refresh.ts); " +
    "it is a board query server regression suite, not a fab prerequisite",
}

/** Per-test timeout (ms). Explicit rather than inherited so the value is
 *  visible here; bun's own default is 5 000. */
const TEST_TIMEOUT_MS = 20_000

// ───────────────────────────────────────────────── the independence firewall

/**
 * scripts/lib/gerber-erc/** re-reads the shipped gerber+Excellon bytes with an
 * implementation deliberately independent of the one that WROTE them. That
 * independence is the entire round-trip guarantee: if the verifier ever shares
 * a parser or a geometry kernel with the emitter, a bug in the shared code
 * validates itself and no test fails. So the allowed import set is a
 * whitelist — anything new must be justified here, in the open.
 */
const FIREWALL_DIR = join("scripts", "lib", "gerber-erc")
const ALLOWED_IMPORT = /^(node:|\.\/(rs274x|excellon|scanline|netmap|erc)$|\.\.\/gates\/types$)/

function checkImportFirewall(): string[] {
  const breaches: string[] = []
  const dir = join(projectRoot, FIREWALL_DIR)
  if (!existsSync(dir)) return [`${FIREWALL_DIR} is missing — the round-trip verifier has moved or been deleted`]
  for (const entry of readdirSync(dir)) {
    if (!entry.endsWith(".ts") || entry.endsWith(".test.ts")) continue
    const src = readFileSync(join(dir, entry), "utf8")
    for (const m of src.matchAll(/^\s*import\s[^"']*["']([^"']+)["']/gm)) {
      const spec = m[1]!
      if (!ALLOWED_IMPORT.test(spec))
        breaches.push(
          `${FIREWALL_DIR}/${entry} imports "${spec}" — crossing the round-trip independence boundary. ` +
            `If this is genuinely safe, add it to ALLOWED_IMPORT in scripts/check-unit-tests.ts with a written argument.`,
        )
    }
  }
  return breaches
}

// ─────────────────────────────────────────────────────────── test discovery

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, e.name)
    const rel = relative(projectRoot, abs)
    if (EXCLUDED_ROOTS.some((r) => rel === r || rel.startsWith(r + "/"))) continue
    if (e.isDirectory()) {
      if (e.name === "node_modules" || e.name === ".git") continue
      walk(abs, out)
    } else if (e.name.endsWith(".test.ts") || e.name.endsWith(".test.tsx")) {
      out.push(rel)
    }
  }
  return out
}

// ─────────────────────────────────────────────────────────────────── main

const t0 = Date.now()
const discovered = walk(projectRoot).sort()
const gated = discovered.filter((f) => ENV_GATED[f] !== undefined)
const toRun = discovered.filter((f) => ENV_GATED[f] === undefined)

console.log(`check:unit-tests — ${discovered.length} test file(s) discovered outside ${EXCLUDED_ROOTS.length} vendor/fork roots`)
for (const f of toRun) console.log(`  · ${f}`)
for (const f of gated) console.log(`  ~ ${f} (env-gated: ${ENV_GATED[f]})`)

if (toRun.length === 0) {
  console.error(`\n✗ check:unit-tests HARNESS ERROR: discovered no runnable test files. ` +
    `Either the walker is broken or every suite has been deleted — both are gate failures, not a pass.`)
  process.exit(2)
}

const firewall = checkImportFirewall()

const res = spawnSync("bun", ["test", ...toRun.map((file) => `./${file}`), "--timeout", String(TEST_TIMEOUT_MS)], {
  cwd: projectRoot,
  encoding: "utf8",
  stdio: ["ignore", "pipe", "pipe"],
})
const output = `${res.stdout ?? ""}${res.stderr ?? ""}`
if (res.error) {
  console.error(`\n✗ check:unit-tests HARNESS ERROR: could not spawn bun test — ${res.error.message}`)
  process.exit(2)
}

// bun's summary: " N pass", " M fail", "Ran X tests across Y files."
const pass = Number(/^\s*(\d+)\s+pass\s*$/m.exec(output)?.[1] ?? NaN)
const fail = Number(/^\s*(\d+)\s+fail\s*$/m.exec(output)?.[1] ?? NaN)
const ran = /Ran (\d+) tests? across (\d+) files?/.exec(output)

if (!Number.isFinite(pass) || !Number.isFinite(fail) || !ran) {
  console.error(output)
  console.error(`\n✗ check:unit-tests HARNESS ERROR: could not parse bun's summary. ` +
    `A green verdict is never inferred from an unreadable report.`)
  process.exit(2)
}
const filesRan = Number(ran[2])
if (filesRan !== toRun.length) {
  console.error(output)
  console.error(`\n✗ check:unit-tests HARNESS ERROR: handed bun ${toRun.length} file(s) but it ran ${filesRan}. ` +
    `A file that silently did not run is exactly the failure this gate exists to prevent.`)
  process.exit(2)
}

const durationMs = Date.now() - t0
const hardFails = fail + firewall.length
const findings = [
  ...(fail > 0
    ? [{
        gate: "check:unit-tests", board: "unit-suite", rule: "test-failure",
        severity: "hard" as const, status: "fail" as const,
        message: `${fail} unit test(s) failed across ${filesRan} file(s) — see the captured output above`,
      }]
    : []),
  ...firewall.map((m) => ({
    gate: "check:unit-tests", board: "gerber-erc-firewall", rule: "independence-breach",
    severity: "hard" as const, status: "fail" as const, message: m,
    citation: "The round-trip ERC's guarantee is that it shares no parsing or geometry with the emission/CAM path.",
  })),
]

const sidecar = {
  gate: "check:unit-tests",
  generatedAt: new Date().toISOString(),
  overallStatus: hardFails > 0 ? "fail" : "pass",
  hardFails,
  softFails: 0,
  waived: 0,
  pending: gated.length,
  boards: [
    {
      board: "unit-suite", path: toRun.join(" "), preCam: false,
      scanned: pass + fail, durationMs,
      hardFails: fail, softFails: 0, waived: 0,
      findings: findings.filter((f) => f.board === "unit-suite"),
      skips: gated.map((f) => ({ gate: "check:unit-tests", board: "unit-suite", reason: `${f} — ${ENV_GATED[f]}` })),
    },
    {
      board: "gerber-erc-firewall", path: FIREWALL_DIR, preCam: false,
      scanned: 1, durationMs: 0,
      hardFails: firewall.length, softFails: 0, waived: 0,
      findings: findings.filter((f) => f.board === "gerber-erc-firewall"),
      skips: [],
    },
  ],
}
const sidecarPath = join(projectRoot, "dist", "check-unit-tests-result.json")
mkdirSync(dirname(sidecarPath), { recursive: true })
writeFileSync(sidecarPath, JSON.stringify(sidecar, null, 2))

console.log("")
console.log(output.trimEnd())
console.log("")
console.log(`| Suite | Status | Tests | Files | Skipped | Time |`)
console.log(`|---|---|---:|---:|---:|---:|`)
console.log(`| repo unit tests | ${fail > 0 ? "✗ **fail**" : "✓ pass"} | ${pass + fail} | ${filesRan} | ${gated.length || "—"} | ${durationMs}ms |`)
console.log(`| gerber-erc independence firewall | ${firewall.length ? "✗ **fail**" : "✓ pass"} | — | — | — | — |`)
for (const m of firewall) console.log(`  ✗ [independence-breach] ${m}`)
console.log(`\nSidecar: ${relative(projectRoot, sidecarPath)}`)

if (hardFails > 0) {
  console.error(`\n✗ check:unit-tests: ${fail} test failure(s), ${firewall.length} firewall breach(es).`)
  process.exit(1)
}
console.log(`\n✓ check:unit-tests: ${pass} tests across ${filesRan} files, independence firewall intact.`)
process.exit(0)
