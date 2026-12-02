#!/usr/bin/env bun
/**
 * check:defect-registry — the meta-gate over `resources/dfm/defect-classes.yaml`.
 *
 * Every other gate answers "is this board defective?". This one answers "is any
 * defect class we know about NOT covered?" — the question that decides whether a
 * green suite means anything (user standard 2026-07-26: "gates that make all
 * relevant issues impossible").
 *
 * Each registry row is either
 *   caught_by — a gate catches the class, ideally with a fixture proving the gate
 *               can still fail; a row with no fixture must carry `unproven_reason`
 *               and surfaces as a SOFT finding so the residual stays visible, or
 *   accepted  — no structural gate is possible; a named human/process catch and
 *               the document that records the acceptance.
 *
 * The census is pinned in BOTH directions, which is what makes the registry
 * load-bearing rather than decorative:
 *   1. `census` must equal the row count           → no silent row deletion.
 *   2. every fixtures/dfm/<dir> must be referenced → no unregistered fixture.
 *   3. every check-gates-selftest.ts dispatch consumer must be referenced
 *                                                  → no unregistered checker.
 * So a new defect class cannot enter the tree without a row saying who catches it.
 *
 * Rows marked `status: in-flight` soften gate/fixture EXISTENCE to warnings (the
 * gate is still being written); everything else about them is enforced.
 *
 *   bun run scripts/check-defect-registry.ts [--registry <path>]
 *
 * Exit 0 pass / 1 hard fails / 2 harness error.
 * Sidecar: dist/check-defect-registry-result.json (Zod-validated).
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { dirname, isAbsolute, join, relative } from "node:path"
import { parse as parseYaml } from "yaml"
import { z } from "zod"

const projectRoot = process.cwd()
const distDir = join(projectRoot, "dist")
const sidecarPath = join(distDir, "check-defect-registry-result.json")
const fixturesRoot = join(projectRoot, "fixtures", "dfm")
const selftestPath = join(projectRoot, "scripts", "check-gates-selftest.ts")
const checkFabPath = join(projectRoot, "scripts", "check-fab.ts")
const packageJsonPath = join(projectRoot, "package.json")

const argIdx = process.argv.indexOf("--registry")
const argPath = argIdx >= 0 ? process.argv[argIdx + 1] : undefined
const registryPath = argPath
  ? (isAbsolute(argPath) ? argPath : join(projectRoot, argPath))
  : join(projectRoot, "resources", "dfm", "defect-classes.yaml")

// --------------------------------------------------------------------- schema
const nonEmpty = z.string().trim().min(1)

const caughtBySchema = z.strictObject({
  gate: nonEmpty,
  rule: nonEmpty.optional(),
  consumer: nonEmpty.optional(),
  fixture: nonEmpty.optional(),
  status: z.literal("in-flight").optional(),
  unproven_reason: nonEmpty.optional(),
})

const acceptedSchema = z.strictObject({
  catch: nonEmpty,
  reference: nonEmpty,
  rationale: nonEmpty,
})

const classSchema = z
  .strictObject({
    id: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "id must be kebab-case"),
    description: nonEmpty,
    first_seen: nonEmpty,
    caught_by: caughtBySchema.optional(),
    /**
     * Defence in depth: the SAME physical defect class covered at another point in the
     * pipeline. A class can legitimately be both PREVENTED at the point of mutation and
     * DETECTED downstream in the emitted artifact — recording only one would hide the other
     * and understate the coverage. Each entry is validated exactly like `caught_by`, and its
     * fixture + consumer count toward the census in both directions.
     */
    also_caught_by: z.array(caughtBySchema).optional(),
    accepted: acceptedSchema.optional(),
  })
  .refine((c) => !c.also_caught_by || c.caught_by, {
    message: "`also_caught_by` needs a primary `caught_by` — it records ADDITIONAL coverage",
  })
  .refine((c) => (c.caught_by ? 1 : 0) + (c.accepted ? 1 : 0) === 1, {
    message: "each class needs exactly one of `caught_by` or `accepted`",
  })
  .refine((c) => !c.caught_by || c.caught_by.fixture || c.caught_by.unproven_reason, {
    message: "a `caught_by` row with no `fixture` must carry `unproven_reason`",
  })

const registrySchema = z.strictObject({
  census: z.number().int().nonnegative(),
  classes: z.array(classSchema).min(1),
})

type Finding = { rule: string; severity: "hard" | "soft"; id: string; message: string }

const findings: Finding[] = []
const hard = (rule: string, id: string, message: string) => findings.push({ rule, severity: "hard", id, message })
const soft = (rule: string, id: string, message: string) => findings.push({ rule, severity: "soft", id, message })

function bail(message: string): never {
  console.error(`check:defect-registry harness error: ${message}`)
  process.exit(2)
}

// --------------------------------------------------------------------- inputs
if (!existsSync(registryPath)) bail(`registry not found: ${relative(projectRoot, registryPath)}`)

let registry: z.infer<typeof registrySchema>
try {
  const parsed = registrySchema.safeParse(parseYaml(readFileSync(registryPath, "utf8")))
  if (!parsed.success) {
    console.error(`✗ registry schema invalid (${relative(projectRoot, registryPath)}):`)
    for (const issue of parsed.error.issues) {
      console.error(`   ${issue.path.join(".") || "(root)"}: ${issue.message}`)
    }
    // A registry we cannot read is not a pass — but it is a config fault, not a
    // defect, so it exits 1 (fail) rather than 2 (harness) to stay actionable.
    process.exit(1)
  }
  registry = parsed.data
} catch (err) {
  bail(`YAML parse failed: ${err instanceof Error ? err.message : String(err)}`)
}

const selftestSrc = existsSync(selftestPath) ? readFileSync(selftestPath, "utf8") : bail("scripts/check-gates-selftest.ts missing")
const checkFabSrc = existsSync(checkFabPath) ? readFileSync(checkFabPath, "utf8") : bail("scripts/check-fab.ts missing")
const pkgScripts: Record<string, string> = (() => {
  try {
    return JSON.parse(readFileSync(packageJsonPath, "utf8")).scripts ?? {}
  } catch (err) {
    bail(`cannot read package.json: ${err instanceof Error ? err.message : String(err)}`)
  }
})()

/** Gate ids check-fab runs directly by script path (never package.json scripts). */
const checkFabGateIds = new Set(
  [...checkFabSrc.matchAll(/(?:runCli|gateOrNotImplemented)\(\s*\n?\s*"([^"]+)"/g)].map((m) => m[1]!),
)
checkFabGateIds.add("staleness") // emitted inline by stalenessGate(), not via runCli

/** Consumers the selftest dispatches on: `case "x":` plus the in-code panel records. */
const selftestConsumers = new Set<string>([
  ...[...selftestSrc.matchAll(/case\s+"([^"]+)":/g)].map((m) => m[1]!),
  ...[...selftestSrc.matchAll(/^\s*"([A-Za-z][^"]*?(?:→[^"]*)?)",\s*$/gm)]
    .map((m) => m[1]!)
    .filter((s) => /^[a-z]/.test(s) && !s.includes(" ")),
  ...[...selftestSrc.matchAll(/record\(\s*\n?\s*"[^"]*",\s*\n?\s*"([^"]+)"/g)].map((m) => m[1]!),
])

const fixtureDirs = existsSync(fixturesRoot)
  ? readdirSync(fixturesRoot, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort()
  : bail("fixtures/dfm missing")

// --------------------------------------------------------------------- checks
// 1. census pin.
if (registry.census !== registry.classes.length) {
  hard(
    "census-mismatch",
    "(registry)",
    `census: ${registry.census} but ${registry.classes.length} classes are listed. The census is pinned deliberately — update it in the same commit as the row, so a silently dropped class fails here.`,
  )
}

// 2. unique ids.
const seen = new Map<string, number>()
for (const c of registry.classes) seen.set(c.id, (seen.get(c.id) ?? 0) + 1)
for (const [id, n] of seen) if (n > 1) hard("duplicate-id", id, `id appears ${n} times`)

const referencedFixtureDirs = new Set<string>()
const referencedConsumers = new Set<string>()
let caughtRows = 0
let acceptedRows = 0
let unprovenRows = 0
let alsoCaughtRows = 0
let inFlightRows = 0

function gateExists(gate: string): boolean {
  if (pkgScripts[gate] !== undefined) return true
  if (checkFabGateIds.has(gate)) return true
  const asScript = gate.startsWith("scripts/") ? gate : `scripts/${gate.replace(/^check:/, "check-")}.ts`
  return existsSync(join(projectRoot, asScript))
}

for (const c of registry.classes) {
  if (c.accepted) {
    acceptedRows++
    const ref = c.accepted.reference.replace(/\s*§.*$/, "").trim()
    if (!existsSync(join(projectRoot, ref))) {
      hard("accepted-reference-missing", c.id, `accepted.reference names a file that does not exist: ${ref}`)
    }
    continue
  }

  validateCoverage(c.id, c.caught_by!, true)
  for (const extra of c.also_caught_by ?? []) validateCoverage(c.id, extra, false)
}

/** Validate one coverage claim: a primary `caught_by`, or an `also_caught_by` entry recording
 * the same class covered at another point in the pipeline. */
function validateCoverage(id: string, cb: z.infer<typeof caughtBySchema>, primary: boolean) {
  const c = { id }
  if (primary) caughtRows++
  else alsoCaughtRows++
  const inFlight = cb.status === "in-flight"
  if (inFlight) inFlightRows++

  if (!gateExists(cb.gate)) {
    const m = `caught_by.gate "${cb.gate}" is neither a package.json script, a check-fab gate id, nor a script on disk`
    inFlight ? soft("gate-missing-in-flight", c.id, `${m} (in-flight — expected to land)`) : hard("gate-missing", c.id, m)
  }

  if (cb.consumer) referencedConsumers.add(cb.consumer)

  if (!cb.fixture) {
    // A secondary coverage point without a fixture is not a residual — the primary claim is
    // what the class's coverage rests on.
    if (primary) {
      unprovenRows++
      soft("unproven", c.id, `gate ${cb.gate} has no defect fixture: ${cb.unproven_reason}`)
    }
    return
  }

  const fx = cb.fixture
  if (fx.startsWith("selftest:")) {
    const anchor = fx.slice("selftest:".length)
    if (!selftestSrc.includes(anchor)) {
      hard("selftest-anchor-missing", c.id, `selftest anchor not found in check-gates-selftest.ts: "${anchor}"`)
    }
  } else if (fx.startsWith("deck:")) {
    const deck = fx.slice("deck:".length)
    if (!existsSync(join(projectRoot, deck))) hard("deck-missing", c.id, `deck not on disk: ${deck}`)
  } else if (fx.startsWith("test:")) {
    // Executable-regression-test proof (form: test:<path>[#<test name>]) — for classes whose
    // subject is harness behaviour rather than board geometry (e.g. stale-dist-artifact,
    // validation-mode-clobbers-evidence-sidecar), where the defect fixture IS a bun test.
    // Machine-checked: the file must exist, and the named test string must appear in it, so
    // renaming or deleting the test breaks the claim instead of leaving it reading proven.
    const [testPath, testName] = fx.slice("test:".length).split("#", 2)
    if (!existsSync(join(projectRoot, testPath))) {
      hard("test-fixture-missing", c.id, `regression-test file not on disk: ${testPath}`)
    } else if (testName && !readFileSync(join(projectRoot, testPath), "utf8").includes(testName)) {
      hard("test-fixture-missing", c.id, `named test not found in ${testPath}: "${testName}"`)
    }
  } else if (fx === "live-snapshots") {
    referencedFixtureDirs.add("live-snapshots")
    if (!existsSync(join(fixturesRoot, "live-snapshots"))) hard("fixture-missing", c.id, "fixtures/dfm/live-snapshots missing")
  } else {
    // A fixtures/dfm directory: must exist and carry expect.json.
    const relPath = fx.replace(/^\.?\//, "")
    if (!relPath.startsWith("fixtures/dfm/")) {
      hard("fixture-path-invalid", c.id, `fixture must be fixtures/dfm/<dir>, live-snapshots, selftest:<anchor>, deck:<path> or test:<path>#<name>: ${fx}`)
      return
    }
    const dirName = relPath.slice("fixtures/dfm/".length).replace(/\/$/, "")
    referencedFixtureDirs.add(dirName)
    const full = join(projectRoot, relPath)
    if (!existsSync(full)) {
      const m = `fixture directory does not exist: ${relPath}`
      inFlight ? soft("fixture-missing-in-flight", c.id, `${m} (in-flight — expected to land)`) : hard("fixture-missing", c.id, m)
    } else if (!existsSync(join(full, "expect.json"))) {
      const m = `fixture ${relPath} has no expect.json — the selftest cannot consume it`
      inFlight ? soft("fixture-incomplete-in-flight", c.id, m) : hard("fixture-incomplete", c.id, m)
    }
  }
}

// 3. census pin, direction 2: every fixture dir on disk must be registered.
for (const dir of fixtureDirs) {
  if (!referencedFixtureDirs.has(dir)) {
    hard(
      "unregistered-fixture",
      dir,
      `fixtures/dfm/${dir} exists but no registry row references it — add a class row naming the defect it proves (and bump the census).`,
    )
  }
}

// 4. census pin, direction 3: every selftest dispatch consumer must be registered.
for (const consumer of [...selftestConsumers].sort()) {
  if (!referencedConsumers.has(consumer)) {
    hard(
      "unregistered-consumer",
      consumer,
      `check-gates-selftest.ts dispatches consumer "${consumer}" but no registry row names it — add caught_by.consumer to the class it checks.`,
    )
  }
}

// --------------------------------------------------------------------- report
const hardFails = findings.filter((f) => f.severity === "hard")
const softFails = findings.filter((f) => f.severity === "soft")

console.log("")
console.log("| Stat | Value |")
console.log("|---|---:|")
console.log(`| Classes registered | ${registry.classes.length} |`)
console.log(`| — gate-covered | ${caughtRows} |`)
console.log(`| — accepted (human catch) | ${acceptedRows} |`)
console.log(`| — extra coverage points (defence in depth) | ${alsoCaughtRows} |`)
console.log(`| — gate-covered but fixture-unproven (soft) | ${unprovenRows} |`)
console.log(`| — in-flight gates | ${inFlightRows} |`)
const unregisteredDirs = fixtureDirs.filter((d) => !referencedFixtureDirs.has(d)).length
const pendingDirs = [...referencedFixtureDirs].filter((d) => !fixtureDirs.includes(d)).length
console.log(`| Fixture dirs on disk (unregistered) | ${fixtureDirs.length} (${unregisteredDirs}) |`)
console.log(`| Fixture dirs referenced, not yet on disk (in-flight) | ${pendingDirs} |`)
console.log(`| Selftest consumers / referenced | ${selftestConsumers.size} / ${referencedConsumers.size} |`)
console.log(`| Hard failures | ${hardFails.length === 0 ? "0" : `**${hardFails.length}**`} |`)
console.log(`| Soft findings | ${softFails.length} |`)
console.log("")

if (hardFails.length > 0) {
  console.error("Hard failures:")
  for (const f of hardFails) console.error(`  ✗ [${f.rule}] ${f.id}: ${f.message}`)
  console.error("")
}
if (softFails.length > 0) {
  console.log(`Soft findings (visible residuals, non-blocking):`)
  for (const f of softFails) console.log(`  • [${f.rule}] ${f.id}: ${f.message.split("\n")[0]}`)
  console.log("")
}

// --------------------------------------------------------------------- sidecar
const sidecarSchema = z.strictObject({
  gate: z.literal("check:defect-registry"),
  generatedAt: z.string(),
  overallStatus: z.enum(["pass", "fail"]),
  registryPath: z.string(),
  census: z.number().int(),
  classCount: z.number().int(),
  caughtRows: z.number().int(),
  acceptedRows: z.number().int(),
  unprovenRows: z.number().int(),
  inFlightRows: z.number().int(),
  hardFails: z.number().int(),
  softFails: z.number().int(),
  waived: z.number().int(),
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
          gate: z.literal("check:defect-registry"),
          board: z.string(),
          rule: z.string(),
          severity: z.enum(["hard", "soft"]),
          status: z.enum(["fail", "warn"]),
          message: z.string(),
        }),
      ),
      skips: z.array(z.unknown()),
    }),
  ),
})

const sidecar = sidecarSchema.parse({
  gate: "check:defect-registry",
  generatedAt: new Date().toISOString(),
  overallStatus: hardFails.length > 0 ? "fail" : "pass",
  registryPath: relative(projectRoot, registryPath),
  census: registry.census,
  classCount: registry.classes.length,
  caughtRows,
  acceptedRows,
  unprovenRows,
  inFlightRows,
  hardFails: hardFails.length,
  softFails: softFails.length,
  waived: 0,
  boards: [
    {
      board: "registry",
      path: relative(projectRoot, registryPath),
      preCam: false,
      scanned: registry.classes.length,
      durationMs: 0,
      hardFails: hardFails.length,
      softFails: softFails.length,
      waived: 0,
      findings: findings.map((f) => ({
        gate: "check:defect-registry" as const,
        board: "registry",
        rule: f.rule,
        severity: f.severity,
        status: f.severity === "hard" ? ("fail" as const) : ("warn" as const),
        message: `${f.id}: ${f.message}`,
      })),
      skips: [],
    },
  ],
})
mkdirSync(dirname(sidecarPath), { recursive: true })
writeFileSync(sidecarPath, JSON.stringify(sidecar, null, 2))
console.log(`Sidecar: ${relative(projectRoot, sidecarPath)}`)

if (hardFails.length > 0) {
  console.error(`FAIL: ${hardFails.length} hard finding(s) — a defect class is unregistered or its coverage claim is broken.`)
  process.exit(1)
}
console.log(
  `✓ defect-registry: ${registry.classes.length} classes registered (${caughtRows} gated, ${acceptedRows} accepted), ` +
    `${fixtureDirs.length}/${fixtureDirs.length} fixture dirs and ${selftestConsumers.size}/${selftestConsumers.size} selftest consumers accounted for.`,
)
process.exit(0)
