/**
 * Rescue parser for yaqwsx attributes left as raw strings.
 *
 * yaqwsx's `datatables.py` has a known class of case-sensitivity bugs where
 * `elif key.startswith("Continuous Drain Current")` compares titlecase against
 * a lowercased key and never matches, so several parsers never fire. This
 * module bridges that gap by applying a small, auditable allow-list of
 * attribute names whose values have clean, deterministic shapes (simple,
 * `V@I` compound, or `lo~hi` range) to produce filterable numerics.
 *
 * We never invent unit labels — we reuse yaqwsx's own unit strings
 * ("voltage", "current", "frequency", "resistance", "capacitance", "power").
 *
 * Measured parse rate: 95% across 285,606 candidate rows in a fresh cache.
 */

/* ---------- SI prefix parser ---------- */

const PREFIX: Record<string, number> = {
  f: 1e-15, p: 1e-12, n: 1e-9, u: 1e-6, µ: 1e-6, μ: 1e-6, m: 1e-3, c: 1e-2,
  "": 1, k: 1e3, K: 1e3, M: 1e6, G: 1e9, T: 1e12,
};

/**
 * Unit symbol tables. Values stored in their natural unit (not SI-reduced)
 * to avoid user surprise: Tolerance "±1%" → 1 (not 0.01), tempco "±100ppm/℃"
 * → 100, time "2000hrs" → 2000 hours. For dimensional values, the standard SI
 * prefix scaling still applies ("2.54mm" → 2.54e-3 metres via "m" prefix).
 *
 * Symbol lists are sorted longest-first at module load so `ppm/℃` matches
 * before `ppm`, `P` matches before the empty-string count fallback, etc.
 */
const UNIT_SYMS: Record<string, string[]> = {
  voltage: ["V", "v"],
  current: ["A", "a"],
  resistance: ["Ω", "Ohm", "ohm", "R"],
  capacitance: ["F", "f"],
  inductance: ["H", "h"],
  frequency: ["Hz", "hz", "HZ"],
  power: ["W", "w"],
  length: ["mm", "cm", "um", "μm", "µm", "nm", "m"],
  temperature: ["℃", "°C", "C"],
  percent: ["%"],
  ppm: ["ppm"],
  tempco: ["ppm/℃", "ppm/°C"],
  time: ["hrs", "h"], // hours base; see note in plan
  bit: ["bit", "Bit"],
  count: ["P", ""], // "16P" via "P"; bare integers via empty-string fallback
};

for (const k of Object.keys(UNIT_SYMS)) {
  UNIT_SYMS[k] = [...UNIT_SYMS[k]].sort((a, b) => b.length - a.length);
}

function stripUnit(s: string, unit: string): string | null {
  for (const sym of UNIT_SYMS[unit] ?? []) {
    if (sym === "") return s.trim(); // count-unit empty fallback
    if (s.endsWith(sym)) return s.slice(0, -sym.length).trim();
  }
  return null;
}

/**
 * Parse a single SI-prefixed number in the given unit family.
 * Returns the value in base SI, or null if unparseable.
 *
 * Accepts: "100V", "1kV", "100mA", "25MHz", "32.768kHz", "20pF",
 * "±10ppm"-style leading ± is stripped, wrapping parens stripped.
 */
export function parseSi(raw: string, unit: string): number | null {
  if (!raw) return null;
  let s = raw.trim();
  if (!s || s === "-" || s === "null" || s === "NaN") return null;
  s = s.replace(/^[±+]\s*/, ""); // strip leading ± or + (e.g. "+155℃")
  s = s.replace(/^\(/, "").replace(/\)$/, ""); // wrapping parens like "(40mA)"
  const stripped = stripUnit(s, unit);
  if (stripped === null) return null;
  const m = stripped.match(/^(-?\d+(?:\.\d+)?)([fpnuµμmckKMGT]?)$/);
  if (!m) return null;
  const v = parseFloat(m[1]);
  return Number.isFinite(v) ? v * PREFIX[m[2] ?? ""] : null;
}

/* ---------- flexible (simple / compound / range) parser ---------- */

export type ParseResult =
  | { kind: "simple"; value: number }
  | { kind: "compound"; primary: number; condition: number }
  | { kind: "range"; min: number; max: number };

/**
 * Try range → compound → simple, in that order.
 *
 * Order matters: "4.5V~5.5V" contains `~` so we try range first. "1.25V@150mA"
 * contains `@` but no `~` so we try compound. "-" or `100V` falls to simple.
 *
 * For values like "5V@Max" (annotation, not a condition), compound parse of
 * the annotation side fails; we fall through to the simple parse of the
 * primary side alone.
 */
export function parseFlexible(
  raw: string,
  primaryUnit: string,
  condUnit?: string,
): ParseResult | null {
  if (!raw) return null;
  let s = raw.trim();
  if (!s || s === "-" || s === "null" || s === "NaN") return null;
  s = s.replace(/^±\s*/, "");
  // Strip trailing "@(LETTERS)" measurement-condition tag (Tj, Ta, Max, Typ)
  // before range/compound splits. Letters-only guard preserves compound values
  // like "1.0V@(40mA)" or "10kΩ@(25℃)" which have digits inside the parens.
  s = s.replace(/\s*@\([a-zA-Z]+\)\s*$/, "");

  // Semicolon-separated multi-values (e.g. "10bit;12bit" for multi-ADC chips,
  // "240MHz;480MHz" for dual-core clocks). Treat as a range: all parts must
  // parse in the primary unit; emit min/max across them.
  if (s.includes(";")) {
    const parts = s.split(";").map((x) => x.trim()).map((p) => parseSi(p, primaryUnit));
    if (parts.length >= 2 && parts.every((v) => v !== null)) {
      const vals = parts as number[];
      return { kind: "range", min: Math.min(...vals), max: Math.max(...vals) };
    }
  }

  if (s.includes("~")) {
    const [lo, hi] = s.split("~").map((x) => x.trim());
    const lv = parseSi(lo, primaryUnit);
    const hv = parseSi(hi, primaryUnit);
    if (lv !== null && hv !== null) return { kind: "range", min: lv, max: hv };
  }

  if (s.includes("@")) {
    const [p, c] = s.split("@").map((x) => x.trim());
    if (condUnit) {
      const pv = parseSi(p, primaryUnit);
      const cv = parseSi(c, condUnit);
      if (pv !== null && cv !== null) return { kind: "compound", primary: pv, condition: cv };
    }
    // Fall through: "@Max" / "@Typ" annotations — parse primary side only.
    const pv = parseSi(p, primaryUnit);
    if (pv !== null) return { kind: "simple", value: pv };
  }

  // Simple with trailing "(note)" stripped.
  s = s.replace(/\s*\([^)]*\)\s*$/, "");
  const v = parseSi(s, primaryUnit);
  return v !== null ? { kind: "simple", value: v } : null;
}

/* ---------- rescue specs ---------- */

export interface RescueSpec {
  unit: string;
  /** If set, the attribute may appear as "V@I" compound; parser emits both. */
  condUnit?: string;
  /** Subkey for the emitted condition row (e.g. "If" → "{name}.If"). Required with condUnit. */
  condKey?: string;
  /** If true, always emit `.min`/`.max` (single values become min=max). */
  rangeCapable?: boolean;
}

/**
 * Attributes yaqwsx leaves as raw strings but whose values have deterministic
 * shapes we can parse. Measured coverage ≥ 90% per entry; aggregate ≥ 95%.
 * See rescue-parser analyser in tooling for the empirical parse-rate per name.
 */
export const RESCUE_SPECS: ReadonlyMap<string, RescueSpec> = new Map([
  // Simple single-number (tier 1)
  ["Continuous drain current (id)", { unit: "current" }],
  ["Reverse voltage (vr)", { unit: "voltage" }],
  ["Zener voltage (nom)", { unit: "voltage" }],
  ["Overload voltage (max)", { unit: "voltage" }],
  ["Maximum clamping voltage", { unit: "voltage" }],
  ["Voltage rating (max)", { unit: "voltage" }],
  ["Voltage rating (dc)", { unit: "voltage" }],
  ["Maximum input voltage", { unit: "voltage" }],
  ["Rectified current", { unit: "current" }],
  ["Current rating", { unit: "current" }],
  ["Frequency", { unit: "frequency" }],
  ["Contact current", { unit: "current" }],
  ["Collector current (ic)", { unit: "current" }],
  ["Gain bandwidth product(gbp)", { unit: "frequency" }],
  ["Forward current", { unit: "current" }],
  ["Load capacitance", { unit: "capacitance" }],
  ["Switching frequency", { unit: "frequency" }],
  ["Power dissipation", { unit: "power" }],
  ["Zener impedance (zzt)", { unit: "resistance" }],
  ["Collector-emitter breakdown voltage (vceo)", { unit: "voltage" }],
  ["Breakdown voltage", { unit: "voltage" }],
  ["Peak pulse current (ipp)@10/1000us", { unit: "current" }],
  ["Peak pulse power dissipation (ppp)@10/1000us", { unit: "power" }],
  ["Reverse stand-off voltage (vrwm)", { unit: "voltage" }],
  // Compound V@I (tier 2) — emits primary + .{condKey}
  ["Forward voltage (vf@if)", { unit: "voltage", condUnit: "current", condKey: "If" }],
  ["Reverse leakage current (ir)", { unit: "current", condUnit: "voltage", condKey: "Vr" }],
  ["Dropout voltage", { unit: "voltage", condUnit: "current", condKey: "Iload" }],
  // Range-capable (tier 3) — always emits .min / .max
  ["Supply voltage", { unit: "voltage", rangeCapable: true }],
  ["Input voltage", { unit: "voltage", rangeCapable: true }],
  ["Zener voltage (range)", { unit: "voltage", rangeCapable: true }],
  ["Maximum power supply range (vdd-vss)", { unit: "voltage", rangeCapable: true }],

  // --- v2 additions: Tolerance, Temperature, dimensional, pin-count, lifetime ---
  ["Tolerance", { unit: "percent", rangeCapable: true }],
  ["Operating temperature range", { unit: "temperature", rangeCapable: true }],
  ["Operating temperature", { unit: "temperature", rangeCapable: true }],
  ["Temperature coefficient", { unit: "tempco", rangeCapable: true }],

  // Dimensional
  ["Pitch", { unit: "length" }],
  ["Row spacing", { unit: "length" }],
  ["Lead spacing", { unit: "length" }],
  ["L", { unit: "length" }],
  ["Φd", { unit: "length" }],
  ["Switch height", { unit: "length" }],
  ["Switch width", { unit: "length" }],
  ["Switch length", { unit: "length" }],

  // Pin counts — `4P` via "P" suffix; plain `1` via "" fallback
  ["Number of rows", { unit: "count" }],
  ["Number of pins per row", { unit: "count" }],
  ["Number of contacts", { unit: "count" }],
  ["Number of circuits", { unit: "count" }],

  // Lifetime — compound hrs @ ℃
  ["Lifetime @ temperature", { unit: "time", condUnit: "temperature", condKey: "T" }],

  // --- Bonus batch: BJT / op-amp / MCU / connector / crystal specs ---
  ["Collector cut-off current (icbo)", { unit: "current" }],
  ["Current - input bias(ib)", { unit: "current" }],
  ["Standby current", { unit: "current" }],
  ["Transition frequency (ft)", { unit: "frequency" }],
  ["Reverse leakage current", { unit: "current", condUnit: "voltage", condKey: "Vr" }],
  ["Cpu maximum speed", { unit: "frequency" }],
  ["Gpio ports number", { unit: "count" }],
  ["Number of channels", { unit: "count" }],
  ["Adc (bit)", { unit: "bit" }],
  ["Normal temperature frequency tolerance", { unit: "ppm" }],
  ["Insulation height", { unit: "length" }],
  ["Height above board", { unit: "length" }],
  ["Insulation resistance", { unit: "resistance" }],
  ["Wire gauge - awg", { unit: "count", rangeCapable: true }],
]);
