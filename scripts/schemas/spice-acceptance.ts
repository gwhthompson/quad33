/**
 * Zod v4 schema for `simulation/spice/acceptance.yaml`.
 *
 * Per-test pass/fail thresholds keyed by .cir filename. Each test declares
 * one or more `metrics`; each metric is a discriminated-union variant with
 * its own validation logic.
 *
 * Loaded by `scripts/check-spice-acceptance.ts`.
 *
 * Mirrors `tools/board-query/jlc/schemas.ts` conventions:
 * z.strictObject, z.discriminatedUnion, z.infer.
 */
import { z } from "zod/v4"

/**
 * Margin-telemetry mapping for a metric (optional). Declares which ngspice
 * `.meas` result variable carries the measured value, the pass comparison, and
 * the threshold in that variable's units. The runner parses `var` out of the
 * deck's stdout (the `name = value` lines ngspice emits for each `.meas`),
 * computes the signed margin (distance to `limit` in the passing direction),
 * records it in the sidecar, soft-warns on a thin margin, and — against a
 * baseline — hard-fails on a margin that has degraded.
 *
 * `limit` is deliberately redundant with the metric's own threshold field
 * (e.g. `min_db`): it pins the *sign convention* of the measured variable,
 * which the metric kind alone cannot express (a psrr-min deck may report a raw
 * negative HT→out transfer with `compare: le, limit: -10`, or a positive PSRR
 * with `compare: ge, limit: 45`). The runner asserts `limit` is consistent
 * with the metric threshold at startup, so the two cannot silently drift.
 */
const metricMeasureSchema = z.strictObject({
  /** ngspice `.meas` result variable name, parsed from the `name = value` stdout line. */
  var: z.string().min(1),
  /** Pass condition: `measured <compare> limit`. */
  compare: z.enum(["le", "ge"]),
  /** Threshold in `var`'s units. Must match the deck's own gate (runner asserts consistency). */
  limit: z.number(),
  /** Units of `var`/`limit`. `"dB"` selects absolute-dB margin logic; anything else uses a relative-fraction margin. */
  unit: z.string().min(1),
})
export type MetricMeasure = z.infer<typeof metricMeasureSchema>

/** Optional margin-telemetry mapping shared by every metric variant. */
const measureField = { measure: metricMeasureSchema.optional() }

const metricRiaaDeviationSchema = z.strictObject({
  kind: z.literal("riaa-deviation"),
  /** Audio-band deviation from ideal RIAA curve, dB max-abs. V5.5 target = 0.087 dB. */
  max_db: z.number().positive(),
  band_hz: z.tuple([z.number().positive(), z.number().positive()]).default([20, 20000]),
  description: z.string(),
  ...measureField,
})

const metricPsrrMinSchema = z.strictObject({
  kind: z.literal("psrr-min"),
  /** Minimum PSRR in dB at the specified frequency. V5 spec ≥ 60 dB at 1 kHz. */
  min_db: z.number(),
  freq_hz: z.number().positive(),
  description: z.string(),
  ...measureField,
})

const metricThdMaxSchema = z.strictObject({
  kind: z.literal("thd-max"),
  /** Maximum THD ratio (e.g. 0.001 = 0.1%). V5 spec ≤ 0.001 at 4 mV input. */
  max_ratio: z.number().positive(),
  input_mv: z.number().positive(),
  freq_hz: z.number().positive(),
  description: z.string(),
  ...measureField,
})

const metricDcOffsetSchema = z.strictObject({
  kind: z.literal("dc-offset"),
  /** Maximum |V(node) − V(ref)| in volts. V5 spec |riaa_raw - VGND| < 50 mV. */
  max_v: z.number().positive(),
  node: z.string(),
  ref_node: z.string().default("VGND"),
  description: z.string(),
  ...measureField,
})

const metricSubsonicCornerSchema = z.strictObject({
  kind: z.literal("subsonic-corner"),
  /** -3 dB corner of the subsonic high-pass filter, Hz. V5.5 = 20 Hz. */
  expected_hz: z.number().positive(),
  tolerance_hz: z.number().positive().default(2),
  description: z.string(),
  ...measureField,
})

const metricGainSchema = z.strictObject({
  kind: z.literal("gain"),
  /** End-to-end gain at frequency, dB. V5 RIAA = +29.5 dB at 1 kHz. */
  expected_db: z.number(),
  tolerance_db: z.number().positive().default(0.5),
  freq_hz: z.number().positive(),
  description: z.string(),
  ...measureField,
})

const metricFreqResponseFlatnessSchema = z.strictObject({
  kind: z.literal("freq-response-flatness"),
  /** Max magnitude variation across the band, dB. Tape adaptor spec ≤ ±0.1 dB 50 Hz–20 kHz. */
  max_db: z.number().positive(),
  band_hz: z.tuple([z.number().positive(), z.number().positive()]),
  description: z.string(),
  ...measureField,
})

const metricVgndZoutSchema = z.strictObject({
  kind: z.literal("vgnd-zout"),
  /** VGND follower output impedance ceiling in Ω across the audio band. */
  max_ohm: z.number().positive(),
  band_hz: z.tuple([z.number().positive(), z.number().positive()]).default([20, 20000]),
  description: z.string(),
  ...measureField,
})

const metricSnrMinSchema = z.strictObject({
  kind: z.literal("snr-min"),
  /** Minimum A-weighted SNR in dB(A), output-referred, ref `ref_mv` cartridge EMF
      at `freq_hz`. Gated by scripts/post_noise.py against the integrated 20 Hz–20 kHz
      A-weighted output noise. V5 first run: 77.1 dB(A) ref 4 mV. */
  min_db_a: z.number(),
  ref_mv: z.number().positive(),
  freq_hz: z.number().positive(),
  description: z.string(),
  ...measureField,
})

const metricPsuHeadroomSchema = z.strictObject({
  kind: z.literal("psu-headroom"),
  /** Minimum LDO-input valley headroom ABOVE `floor_v`, in volts. ADR-033's
      accepted allowance for winding-R ±15% / C_RES −20% / diode-VF spread = 1.0 V. */
  min_v: z.number().positive(),
  /** Rail node whose transient valley is measured (deck-local node name). */
  node: z.string(),
  /** Dropout floor the headroom is referenced to, V. ADR-033 = 15.1 V
      (TPS7A4700 at 15 V out + ~100 mV dropout at the V5 load). */
  floor_v: z.number().positive(),
  description: z.string(),
  ...measureField,
})

const metricChannelBalanceSchema = z.strictObject({
  kind: z.literal("channel-balance"),
  /** Full-chain corner-sum bound over band_hz, dB (14 parts incl. per-R TCR).
      2026-08-09 rewrite (review U6/U7): gate = 0.50 dB — the listening criterion
      itself. Measured 0.247 after the 2026-08-09 all-thin Stage-1 bundle (was 0.514 all-thick, 0.464 R1/R2-only). */
  worst_case_db: z.number().positive(),
  /** Monte-Carlo P95 of band-worst interchannel mismatch, dB. Gate = 0.35
      (measured 0.122). REPLACED rss_db 2026-08-09 — the statistical companion to
      the corner bound. Chassis volume-pot tracking is EXCLUDED. */
  p95_db: z.number().positive(),
  /** Gated band [min, max] Hz; sub-band-min is reported ungated (post_balance.py). */
  band_hz: z.tuple([z.number().positive(), z.number().positive()]).default([100, 20000]),
  description: z.string(),
  ...measureField,
})

export const acceptanceMetricSchema = z.discriminatedUnion("kind", [
  metricRiaaDeviationSchema,
  metricPsrrMinSchema,
  metricThdMaxSchema,
  metricDcOffsetSchema,
  metricSubsonicCornerSchema,
  metricGainSchema,
  metricFreqResponseFlatnessSchema,
  metricVgndZoutSchema,
  metricSnrMinSchema,
  metricPsuHeadroomSchema,
  metricChannelBalanceSchema,
])
export type AcceptanceMetric = z.infer<typeof acceptanceMetricSchema>

/** One test entry in acceptance.yaml */
export const acceptanceTestSchema = z.strictObject({
  /** Path to the .cir file (relative from simulation/spice/) */
  file: z.string().regex(/\.cir$/),
  description: z.string(),
  category: z.enum(["V4", "V5_MUST", "V5_NOISE", "V5_REF", "V5_XFAIL", "V5_BROKEN"])
    .describe("The deck's acceptance category"),
  metrics: z.array(acceptanceMetricSchema).default([]),
  /** Decks that CANNOT execute standalone under check-spice-acceptance.ts because
      they are driven by an external per-frequency runner (power-supply-regulator-ripple.sh
      + a sed of @FREQ@/@TSTEP@ + scripts/post_psrr_tran.py). The acceptance runner
      SKIPs them (does not invoke ngspice) with this reason, so the stderr `Error:`
      gate is not tripped by an intentionally-unrunnable template. Their claim is
      enforced elsewhere (the external runner and/or the analytical bound in notes). */
  externalRunner: z.object({ reason: z.string() }).optional(),
  /** Decks that may have their ngspice run STARTED concurrently with the other
      members of the same group, instead of waiting their turn in the serial
      loop. Opt-in per deck because concurrency is only safe for decks whose
      only output is stdout — a deck that writes a fixed /tmp .dat path (the
      post_gain / post_noise / post_psrr family) would race a sibling. Verdict
      classification, post-processors, margins and corners still run serially in
      declaration order, so the sidecar is unchanged by grouping. Seed: the two
      preamplifier-distortion-* halves, whose ~50-min passes dominated the suite wall. */
  parallelGroup: z.string().min(1).optional(),
  /** Tolerance-corner variants of this deck. The runner copies the deck to a
      temp dir, applies each exact-string substitution (erroring if a `match`
      string is absent — a silent no-op substitution is how a tolerance bug
      hides), runs ngspice, and requires the deck's own PASS/FAIL echo to meet
      `expect`. Each corner is recorded as its own named gate in the sidecar,
      with margins from the parent test's `measure` mappings. */
  corners: z.array(z.strictObject({
    name: z.string().min(1),
    substitutions: z.array(z.strictObject({
      /** Exact substring the deck must contain (asserted present before substitution). */
      match: z.string().min(1),
      /** Replacement text. */
      replace: z.string(),
    })).min(1),
    /** Required verdict of the deck under this corner. */
    expect: z.enum(["pass", "fail"]).default("pass"),
  })).optional(),
  notes: z.string().optional(),
})
export type AcceptanceTest = z.infer<typeof acceptanceTestSchema>

/** A cross-deck interface constant. Pins a value that otherwise lives only in
    prose (deck headers / ADRs) to literal text the named deck(s) must contain,
    so drift in the shared assumption is caught. The runner greps each
    assertion's `file` for its literal `pattern` and fails if absent. */
export const interfaceConstantSchema = z.strictObject({
  name: z.string().min(1),
  value: z.union([z.number(), z.string()]),
  unit: z.string(),
  source: z.string(),
  assertions: z.array(z.strictObject({
    /** Deck filename (relative to simulation/spice/). */
    file: z.string(),
    /** Literal substring the file must contain. */
    pattern: z.string().min(1),
  })).min(1),
})
export type InterfaceConstant = z.infer<typeof interfaceConstantSchema>

/** Whole acceptance.yaml file */
export const acceptanceFileSchema = z.strictObject({
  version: z.literal(1),
  interface_constants: z.array(interfaceConstantSchema).default([]),
  tests: z.array(acceptanceTestSchema).min(1),
})
export type AcceptanceFile = z.infer<typeof acceptanceFileSchema>
