import { describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { parse as parseYaml } from "yaml"
import { readFileSync } from "node:fs"
import {
  acceptanceFileSchema,
  acceptanceMetricSchema,
  acceptanceTestSchema,
  interfaceConstantSchema,
} from "./schemas/spice-acceptance.ts"
import {
  measureConsistencyError,
  parseMeasurements,
  computeMargin,
  isSoftWarn,
  classifyRegression,
  formatHz,
  metricLabel,
  marginEntriesFor,
  checkInterfaceConstants,
  DB_WARN_MARGIN,
  DB_REGRESS_DELTA,
} from "./check-spice-acceptance.ts"

const GATE = "check:spice-acceptance"
const ACCEPTANCE = join(process.cwd(), "simulation/spice/acceptance.yaml")

// ─── schema: real manifest round-trips ──────────────────────────────────────
describe("acceptance.yaml round-trips through the extended schema", () => {
  const raw = parseYaml(readFileSync(ACCEPTANCE, "utf8"))
  const r = acceptanceFileSchema.safeParse(raw)

  test("parses", () => {
    expect(r.success).toBe(true)
  })
  test("declares the expected test count (~18) and no phantom powersupply metric", () => {
    if (!r.success) throw new Error("did not parse")
    expect(r.data.tests.length).toBeGreaterThanOrEqual(18)
    const psu = r.data.tests.find((t) => t.file === "power-supply-rectifier.cir")
    expect(psu).toBeDefined()
    expect(psu!.metrics.length).toBe(0) // phantom psrr-min removed 2026-07-18
  })
  test("seeds three interface constants", () => {
    if (!r.success) throw new Error("did not parse")
    expect(r.data.interface_constants.map((c) => c.name).sort()).toEqual(
      ["ht_100hz_ripple", "ldo_psrr_floor", "output_noise_floor"],
    )
  })
  test("wires the C82 −20% corner on preamplifier-supply-rejection", () => {
    if (!r.success) throw new Error("did not parse")
    const rv = r.data.tests.find((t) => t.file === "preamplifier-supply-rejection.cir")!
    expect(rv.corners).toBeDefined()
    expect(rv.corners![0].name).toBe("C82-minus20pct")
    expect(rv.corners![0].expect).toBe("pass")
    expect(rv.corners![0].substitutions[0]).toEqual({ match: "C82 divmid 0 100u", replace: "C82 divmid 0 80u" })
  })
  test("THD is two single-pass decks sharing one parallelGroup", () => {
    if (!r.success) throw new Error("did not parse")
    const thd = r.data.tests.filter((t) => t.file.startsWith("preamplifier-distortion"))
    expect(thd.map((t) => t.file)).toEqual(["preamplifier-distortion-4mv.cir", "preamplifier-distortion-40mv.cir"])
    // Same group => the runner starts their solves concurrently.
    expect(new Set(thd.map((t) => t.parallelGroup))).toEqual(new Set(["thd-1k"]))
    // Exactly one amplitude per deck, and the thresholds are the pre-split ones.
    expect(thd.map((t) => t.metrics.length)).toEqual([1, 1])
    expect(thd.map((t) => (t.metrics[0] as { input_mv: number }).input_mv)).toEqual([4, 40])
    expect(thd.map((t) => (t.metrics[0] as { max_ratio: number }).max_ratio)).toEqual([0.00005, 0.0005])
  })
  test("parallelGroup is opt-in and absent everywhere else", () => {
    if (!r.success) throw new Error("did not parse")
    // Concurrency is only safe for stdout-only decks — the post_gain / post_noise
    // / post_psrr family write fixed /tmp .dat paths and would race a sibling.
    const grouped = r.data.tests.filter((t) => t.parallelGroup).map((t) => t.file)
    expect(grouped).toEqual(["preamplifier-distortion-4mv.cir", "preamplifier-distortion-40mv.cir"])
  })
  test("every measure.limit is consistent with its metric threshold", () => {
    if (!r.success) throw new Error("did not parse")
    const errs: string[] = []
    for (const t of r.data.tests) for (const m of t.metrics) {
      const e = measureConsistencyError(m)
      if (e) errs.push(`${t.file}: ${e}`)
    }
    expect(errs).toEqual([])
  })
})

// ─── schema: file-level defaults + backward compatibility ───────────────────
describe("acceptanceFileSchema defaults", () => {
  test("interface_constants defaults to [] when absent", () => {
    const r = acceptanceFileSchema.safeParse({
      version: 1,
      tests: [{ file: "x.cir", description: "d", category: "V5_REF" }],
    })
    expect(r.success).toBe(true)
    if (r.success) expect(r.data.interface_constants).toEqual([])
  })
  test("a metric without a measure block is still valid (backward compat)", () => {
    const r = acceptanceTestSchema.safeParse({
      file: "x.cir", description: "d", category: "V5_MUST",
      metrics: [{ kind: "psrr-min", min_db: 45, freq_hz: 1000, description: "d" }],
    })
    expect(r.success).toBe(true)
  })
  test("rejects version other than 1", () => {
    expect(acceptanceFileSchema.safeParse({ version: 2, tests: [] }).success).toBe(false)
  })
})

// ─── schema: measure block ──────────────────────────────────────────────────
describe("metric measure block", () => {
  const base = { kind: "psrr-min", min_db: 10, freq_hz: 100, description: "d" }

  test("accepts a well-formed measure block", () => {
    const r = acceptanceMetricSchema.safeParse({ ...base, measure: { var: "ht2out_100", compare: "le", limit: -10, unit: "dB" } })
    expect(r.success).toBe(true)
  })
  test("rejects an invalid compare direction", () => {
    const r = acceptanceMetricSchema.safeParse({ ...base, measure: { var: "v", compare: "lt", limit: -10, unit: "dB" } })
    expect(r.success).toBe(false)
  })
  test("rejects an empty var", () => {
    const r = acceptanceMetricSchema.safeParse({ ...base, measure: { var: "", compare: "le", limit: -10, unit: "dB" } })
    expect(r.success).toBe(false)
  })
  test("rejects an unknown key inside measure (strictObject)", () => {
    const r = acceptanceMetricSchema.safeParse({ ...base, measure: { var: "v", compare: "le", limit: -10, unit: "dB", bogus: 1 } })
    expect(r.success).toBe(false)
  })
})

// ─── schema: corners ────────────────────────────────────────────────────────
describe("corners schema", () => {
  const mk = (corners: unknown) => acceptanceTestSchema.safeParse({
    file: "x.cir", description: "d", category: "V5_MUST", metrics: [], corners,
  })
  test("accepts a corner and defaults expect to pass", () => {
    const r = mk([{ name: "c1", substitutions: [{ match: "a", replace: "b" }] }])
    expect(r.success).toBe(true)
    if (r.success) expect(r.data.corners![0].expect).toBe("pass")
  })
  test("accepts expect: fail", () => {
    expect(mk([{ name: "c1", substitutions: [{ match: "a", replace: "b" }], expect: "fail" }]).success).toBe(true)
  })
  test("rejects a corner with zero substitutions", () => {
    expect(mk([{ name: "c1", substitutions: [] }]).success).toBe(false)
  })
  test("rejects an empty match string", () => {
    expect(mk([{ name: "c1", substitutions: [{ match: "", replace: "b" }] }]).success).toBe(false)
  })
})

// ─── schema: interface constants ────────────────────────────────────────────
describe("interfaceConstantSchema", () => {
  test("accepts a numeric value with assertions", () => {
    const r = interfaceConstantSchema.safeParse({
      name: "n", value: 13, unit: "µV", source: "s",
      assertions: [{ file: "a.cir", pattern: "x" }],
    })
    expect(r.success).toBe(true)
  })
  test("accepts a string value", () => {
    const r = interfaceConstantSchema.safeParse({
      name: "n", value: "80/75/65/55", unit: "dB", source: "s",
      assertions: [{ file: "a.cir", pattern: "x" }],
    })
    expect(r.success).toBe(true)
  })
  test("rejects zero assertions", () => {
    const r = interfaceConstantSchema.safeParse({ name: "n", value: 1, unit: "u", source: "s", assertions: [] })
    expect(r.success).toBe(false)
  })
})

// ─── measureConsistencyError ────────────────────────────────────────────────
describe("measureConsistencyError", () => {
  test("psrr-min: |limit| == min_db is consistent (negative-transfer convention)", () => {
    expect(measureConsistencyError({ kind: "psrr-min", min_db: 10, freq_hz: 100, description: "d",
      measure: { var: "v", compare: "le", limit: -10, unit: "dB" } } as any)).toBeNull()
  })
  test("psrr-min: min_db == 0 with limit 0 is consistent", () => {
    expect(measureConsistencyError({ kind: "psrr-min", min_db: 0, freq_hz: 50, description: "d",
      measure: { var: "v", compare: "le", limit: 0, unit: "dB" } } as any)).toBeNull()
  })
  test("psrr-min: mismatched limit is flagged", () => {
    expect(measureConsistencyError({ kind: "psrr-min", min_db: 10, freq_hz: 100, description: "d",
      measure: { var: "v", compare: "le", limit: -40, unit: "dB" } } as any)).toContain("must equal min_db=10")
  })
  test("thd-max: limit must equal max_ratio", () => {
    expect(measureConsistencyError({ kind: "thd-max", max_ratio: 0.00005, input_mv: 4, freq_hz: 1000, description: "d",
      measure: { var: "v", compare: "le", limit: 0.0005, unit: "ratio" } } as any)).toContain("max_ratio")
  })
  test("dc-offset: limit must equal max_v", () => {
    expect(measureConsistencyError({ kind: "dc-offset", max_v: 0.05, node: "riaa_raw", ref_node: "VGND", description: "d",
      measure: { var: "v", compare: "le", limit: 0.1, unit: "V" } } as any)).toContain("max_v")
  })
  test("metric with no measure block is always consistent", () => {
    expect(measureConsistencyError({ kind: "psrr-min", min_db: 45, freq_hz: 1000, description: "d" } as any)).toBeNull()
  })
  test("kinds without a derivable single-sided limit are not checked", () => {
    expect(measureConsistencyError({ kind: "gain", expected_db: 32, tolerance_db: 0.3, freq_hz: 1000, description: "d",
      measure: { var: "v", compare: "ge", limit: 99, unit: "dB" } } as any)).toBeNull()
  })
})

// ─── parseMeasurements ──────────────────────────────────────────────────────
describe("parseMeasurements", () => {
  const stdout = [
    "=== HT->sk_out transfer ===",
    "ht2out_50           =  -7.65340e+00",
    "ht2out_100          =  -1.75741e+01",
    "v(sk_out) = 7.499982e+00",     // print line — parenthesised LHS, must be ignored
    "onoise_total = 2.22e-05",
    "** PASS: real-VGND HT->sk_out ...",
  ].join("\n")

  test("parses bare-identifier .meas lines with scientific notation", () => {
    const m = parseMeasurements(stdout)
    expect(m.ht2out_50).toBeCloseTo(-7.6534, 4)
    expect(m.ht2out_100).toBeCloseTo(-17.5741, 4)
    expect(m.onoise_total).toBeCloseTo(2.22e-5, 10)
  })
  test("ignores print/op lines whose LHS has parentheses", () => {
    expect(parseMeasurements(stdout)["v(sk_out)"]).toBeUndefined()
    expect(Object.keys(parseMeasurements(stdout))).not.toContain("v")
  })
})

// ─── computeMargin / isSoftWarn / classifyRegression ────────────────────────
describe("margin math", () => {
  test("computeMargin le: margin = limit - measured (100 Hz PSRR case)", () => {
    // measured −17.574 dB, gate ≤ −10 → 7.574 dB of headroom
    expect(computeMargin(-17.574, { var: "v", compare: "le", limit: -10, unit: "dB" })).toBeCloseTo(7.574, 3)
  })
  test("computeMargin ge: margin = measured - limit", () => {
    expect(computeMargin(49.3, { var: "v", compare: "ge", limit: 45, unit: "dB" })).toBeCloseTo(4.3, 3)
  })
  test("failing measurement yields negative margin", () => {
    expect(computeMargin(0.84, { var: "v", compare: "le", limit: 0, unit: "dB" })).toBeCloseTo(-0.84, 3)
  })

  test("isSoftWarn dB: warns below 3 dB, clears at/above", () => {
    const m = { var: "v", compare: "le", limit: -10, unit: "dB" } as const
    expect(isSoftWarn(1.0, m)).toBe(true)          // the collapsed C82=47µF case
    expect(isSoftWarn(7.574, m)).toBe(false)       // the healthy C82=100µF case
    expect(isSoftWarn(DB_WARN_MARGIN, m)).toBe(false)
  })
  test("isSoftWarn non-dB: warns below 20% of |limit|", () => {
    const m = { var: "v", compare: "le", limit: 0.05, unit: "V" } as const // 20% = 0.01
    expect(isSoftWarn(0.005, m)).toBe(true)
    expect(isSoftWarn(0.02, m)).toBe(false)
  })

  test("classifyRegression dB: > 2 dB degradation regresses", () => {
    expect(classifyRegression(7.574, 12.0, "dB")).toBe(true)   // Δ 4.43 dB — the C82 scenario
    expect(classifyRegression(7.574, 12.0, "dB")).toBe(true)
    expect(classifyRegression(7.4, 9.0, "dB")).toBe(false)     // Δ 1.6 dB, under 2
    expect(classifyRegression(9.0, 7.4, "dB")).toBe(false)     // improvement never regresses
    expect(classifyRegression(7.0, 7.0 + DB_REGRESS_DELTA, "dB")).toBe(false) // exactly 2 dB is not > 2
  })
  test("classifyRegression non-dB: > 25% relative degradation regresses", () => {
    expect(classifyRegression(0.7, 1.0, "V")).toBe(true)   // 30% worse
    expect(classifyRegression(0.8, 1.0, "V")).toBe(false)  // 20% worse
  })
})

// ─── formatHz / metricLabel ─────────────────────────────────────────────────
describe("labels", () => {
  test("formatHz", () => {
    expect(formatHz(50)).toBe("50Hz")
    expect(formatHz(1000)).toBe("1kHz")
    expect(formatHz(100000)).toBe("100kHz")
    expect(formatHz(1e6)).toBe("1MHz")
  })
  test("metricLabel includes freq for freq-bearing kinds and omits it otherwise", () => {
    expect(metricLabel({ kind: "psrr-min", min_db: 10, freq_hz: 100, description: "d" } as any)).toBe("psrr-min@100Hz")
    expect(metricLabel({ kind: "channel-balance", worst_case_db: 0.35, rss_db: 0.2, freqs_hz: [100], description: "d" } as any)).toBe("channel-balance")
  })
})

// ─── marginEntriesFor ───────────────────────────────────────────────────────
describe("marginEntriesFor", () => {
  const measuredMetric = { kind: "psrr-min", min_db: 10, freq_hz: 100, description: "d",
    measure: { var: "ht2out_100", compare: "le", limit: -10, unit: "dB" } } as any
  const unmappedMetric = { kind: "psrr-min", min_db: 45, freq_hz: 1000, description: "d" } as any

  test("produces a margin entry keyed by file::var for a mapped metric", () => {
    const [e] = marginEntriesFor("f.cir", "f.cir", [measuredMetric], { ht2out_100: -17.574 }, null)
    expect(e.gate).toBe("f.cir::ht2out_100")
    expect(e.measured).toBeCloseTo(-17.574, 3)
    expect(e.margin).toBeCloseTo(7.574, 3)
    expect(e.softWarn).toBe(false)
    expect(e.regressed).toBeUndefined()
  })
  test("records measured:null with a note for a metric with no measure mapping", () => {
    const [e] = marginEntriesFor("f.cir", "f.cir", [unmappedMetric], {}, null)
    expect(e.measured).toBeNull()
    expect(e.margin).toBeNull()
    expect(e.note).toContain("no measure mapping")
  })
  test("records measured:null when the measure var is absent from the output", () => {
    const [e] = marginEntriesFor("f.cir", "f.cir", [measuredMetric], { other: 1 }, null)
    expect(e.measured).toBeNull()
    expect(e.note).toContain("not found in output")
  })
  test("flags a regression against a healthier baseline (the C82 7.6→1.0 dB class)", () => {
    const baseline = { "f.cir::ht2out_100": { margin: 12.0, unit: "dB", limit: -10, measured: -22 } }
    const [e] = marginEntriesFor("f.cir", "f.cir", [measuredMetric], { ht2out_100: -17.574 }, baseline)
    expect(e.baselineMargin).toBe(12.0)
    expect(e.marginDelta).toBeCloseTo(-4.426, 3)
    expect(e.regressed).toBe(true)
  })
  test("no regression when the margin holds vs baseline", () => {
    const baseline = { "f.cir::ht2out_100": { margin: 7.5, unit: "dB", limit: -10, measured: -17.5 } }
    const [e] = marginEntriesFor("f.cir", "f.cir", [measuredMetric], { ht2out_100: -17.574 }, baseline)
    expect(e.regressed).toBe(false)
  })
})

// ─── checkInterfaceConstants ────────────────────────────────────────────────
describe("checkInterfaceConstants", () => {
  test("ok when every assertion pattern is present, absent otherwise", () => {
    const dir = mkdtempSync(join(tmpdir(), "ic-"))
    try {
      writeFileSync(join(dir, "deck.cir"), "header\n* ≈13 µV on HT\nbody\n")
      const results = checkInterfaceConstants([
        { name: "present", value: 13, unit: "µV", source: "s", assertions: [{ file: "deck.cir", pattern: "≈13 µV on HT" }] },
        { name: "absent", value: 99, unit: "µV", source: "s", assertions: [{ file: "deck.cir", pattern: "not there" }] },
        { name: "missing-file", value: 1, unit: "u", source: "s", assertions: [{ file: "nope.cir", pattern: "x" }] },
      ] as any, dir)
      expect(results.find((r) => r.name === "present")!.ok).toBe(true)
      expect(results.find((r) => r.name === "absent")!.ok).toBe(false)
      expect(results.find((r) => r.name === "missing-file")!.ok).toBe(false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test("the seeded interface-constant patterns exist in the real decks", () => {
    const raw = parseYaml(readFileSync(ACCEPTANCE, "utf8"))
    const parsed = acceptanceFileSchema.parse(raw)
    const results = checkInterfaceConstants(parsed.interface_constants)
    expect(results.every((r) => r.ok)).toBe(true)
  })
})

// ─── validation-only invocations must not destroy full-run evidence ─────────
// Regression for the 2026-07-27 clobber: a `--skip-run` (schema validation,
// seconds) overwrote dist/check-spice-acceptance-result.json and wiped the 19
// per-deck rows of the 00:33 green run. dist/ is gitignored, so it was
// unrecoverable. A mode that runs no simulation must write elsewhere.
// The gate runs from a temporary project root so the sentinel and both
// sidecars live there; the real dist/ is never written.
describe("--skip-run cannot clobber the full-run sidecar", () => {
  const SENTINEL = JSON.stringify({ sentinel: "last real run — must survive --skip-run" }, null, 2)

  test("a sentinel full-run sidecar survives --skip-run byte-for-byte", () => {
    const scratchRoot = mkdtempSync(join(tmpdir(), "spice-skip-run-"))
    const full = join(scratchRoot, "dist/check-spice-acceptance-result.json")
    const schemaOnly = join(scratchRoot, "dist/check-spice-acceptance-schema-result.json")
    try {
      mkdirSync(join(scratchRoot, "simulation"), { recursive: true })
      symlinkSync(join(process.cwd(), "simulation/spice"), join(scratchRoot, "simulation/spice"))
      mkdirSync(dirname(full), { recursive: true })
      writeFileSync(full, SENTINEL)
      const proc = Bun.spawnSync({
        cmd: ["bun", "run", join(process.cwd(), "scripts/check-spice-acceptance.ts"), "--skip-run"],
        cwd: scratchRoot, stdout: "pipe", stderr: "pipe",
      })
      expect(proc.exitCode).toBe(0)
      // The whole point: untouched.
      expect(readFileSync(full, "utf8")).toBe(SENTINEL)
      // And the validation output still lands, on its own path, self-labelled.
      expect(existsSync(schemaOnly)).toBe(true)
      const written = JSON.parse(readFileSync(schemaOnly, "utf8"))
      expect(written.validationOnly).toBe(true)
      expect(written.testsRun).toBe(0)
      expect(written.runResults).toEqual([])
    } finally {
      rmSync(scratchRoot, { recursive: true, force: true })
    }
  }, 60_000)
})

test(`${GATE} sanity: gate name constant`, () => {
  expect(GATE).toBe("check:spice-acceptance")
})
