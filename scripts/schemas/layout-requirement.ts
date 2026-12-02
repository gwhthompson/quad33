/**
 * Zod v4 schemas for `requirements/<MPN>.yaml` and `requirements/board-level.yaml`.
 *
 * Mirrors `tools/board-query/jlc/schemas.ts` conventions:
 *  - z.strictObject at boundaries (catches accidental key drift)
 *  - z.discriminatedUnion for tagged variants (faster than z.union, gives
 *    cleaner Zod errors per zod.dev/api)
 *  - z.infer for type derivation
 *
 * Loaded by `scripts/check-layout.ts` via:
 *   const parsed = LayoutRequirementsFileSchema.safeParse(yaml.parse(text));
 *   if (!parsed.success) console.error(z.prettifyError(parsed.error));
 *
 * Constraint kinds derived from the existing requirements/<MPN>.md corpus
 * (TPSM82913, OPA2210, TAD5242, TPS7A4700, ESP32-S3, BLE18, DF06S, etc.).
 */
import { z } from "zod/v4"
import { BOARD_NAMES } from "../lib/boards.ts"

/** Datasheet citation OR ADR citation OR design-note citation. At least one
 *  must be present so failures are self-explanatory. */
const citationSchema = z.strictObject({
  datasheet_section: z.string().optional().describe("e.g. '§8.4.1' for TPSM82913 layout"),
  datasheet_page: z.number().int().optional().describe("page in the original PDF"),
  adr_number: z.number().int().optional().describe("e.g. 28 for ADR-028"),
  memory_entry: z.string().optional().describe("name of the design note that sets the rule"),
  quote: z.string().optional().describe("verbatim ≤30-word quote of the rule, optional but recommended"),
  handbook_section: z.string().optional().describe("section of the grounding and EMI handbook that sets the figure"),
  handbook_quote: z.string().optional().describe("verbatim handbook line carrying the figure"),
}).refine(
  c => c.datasheet_section || c.adr_number || c.memory_entry || c.handbook_section,
  { message: "citation must reference at least one of: datasheet_section, adr_number, memory_entry, handbook_section" },
)

/** Severity: must-do blocks fab; should-do is
 *  recommended; could-do is quality improvement; watch is "monitor at bench
 *  bring-up". `must-do` failures = HARD. Others = SOFT. */
const severitySchema = z.enum(["must-do", "should-do", "could-do", "watch"])

/** A string that MUST compile as a JS RegExp. An uncompilable pattern in a
 *  manifest is a hard config error (safeParse fails → check-layout exits 2),
 *  never a silent fall-back to literal equality (the old matchesPattern catch,
 *  which let a typo'd pattern quietly match nothing and pass). */
const regexPattern = z.string().refine(
  (p) => { try { new RegExp(p); return true } catch { return false } },
  { message: "must be a valid regular expression" },
)

/* ─── Constraint variants (discriminated on `kind`) ────────────────────── */

/** A decoupling capacitor's pad on the pin's net must lie within N mm, edge to
 *  edge, of the IC pin's pad. Measured by scripts/lib/decoupling-distance.ts. */
const decouplingDistanceSchema = z.strictObject({
  kind: z.literal("decoupling-distance"),
  id: z.string(),
  severity: severitySchema,
  board: z.enum(BOARD_NAMES).optional().describe("the one board this rule binds to, when the file applies to several"),
  cap_pattern: regexPattern.describe("regex/glob to match the cap component name (e.g. 'C_VIN_BYP', '^C_BYP_U[1-3]$')"),
  ic_component: z.string().describe("source_component name (e.g. 'U_BUCK')"),
  ic_pin: z.string().describe("port name on the IC (e.g. 'VIN', 'V_POS', or pin number '18')"),
  max_mm: z.number().positive().describe("max pad-to-pin distance in mm"),
  citation: citationSchema,
  description: z.string(),
})

/** A specific component (or class) must have a specific value.
 *  Verified by reading source_component.value or source_resistor.resistance, etc. */
const componentValueSchema = z.strictObject({
  kind: z.literal("component-value"),
  id: z.string(),
  severity: severitySchema,
  component_pattern: regexPattern.describe("regex matching component name(s)"),
  field: z.enum(["resistance", "capacitance", "inductance", "value"]),
  /** Closed-form constraint: `<= 5e3` for "≤ 5 kΩ", `>= 10e-6` for "≥ 10 µF",
   *  `== 7.5e3` for exact, or `[lo, hi]` for inclusive range. SI base units. */
  expected: z.union([
    z.strictObject({ op: z.enum(["<=", "<", ">=", ">", "=="]), value: z.number() }),
    z.strictObject({ op: z.literal("range"), min: z.number(), max: z.number() }),
  ]),
  citation: citationSchema,
  description: z.string(),
})

/** Pin must NOT have any net connection (left floating per datasheet).
 *  Verified by checking source_port has no source_trace edges. */
const pinFloatingSchema = z.strictObject({
  kind: z.literal("pin-floating"),
  id: z.string(),
  severity: severitySchema,
  ic_component: z.string(),
  ic_pin: z.string(),
  citation: citationSchema,
  description: z.string(),
})

/** Pin must connect directly (≤ N mm trace) to a specific net (e.g. PSNS → GND
 *  via under the pad). Verified via describe_net + max-trace-length math. */
const pinDirectToNetSchema = z.strictObject({
  kind: z.literal("pin-direct-to-net"),
  id: z.string(),
  severity: severitySchema,
  ic_component: z.string(),
  ic_pin: z.string(),
  net_name: z.string().describe("e.g. 'GND', 'VGND'"),
  max_mm: z.number().positive().describe("max trace length pin → net via"),
  via_required: z.boolean().default(false).describe("does the connection require a via under the pad (e.g. PSNS → inner GND)"),
  citation: citationSchema,
  description: z.string(),
})

/** Net trace length must be ≤ N mm (sensitive analog/feedback nets). */
const traceLengthMaxSchema = z.strictObject({
  kind: z.literal("trace-length-max"),
  id: z.string(),
  severity: severitySchema,
  net_pattern: regexPattern.describe("regex matching net name(s)"),
  max_mm: z.number().positive(),
  citation: citationSchema,
  description: z.string(),
})

/** A component matching the pattern must exist on the board (per-MPN scope).
 *  Use case: TPSM82913 §8.2.2.4 mandates a 2.2 nF X7R bypass cap at VIN —
 *  if no cap matching pattern exists, fail. */
const componentPresenceSchema = z.strictObject({
  kind: z.literal("component-presence"),
  id: z.string(),
  severity: severitySchema,
  /** Component name regex OR LCSC PN OR JLC value pattern. */
  component_pattern: regexPattern,
  count_min: z.number().int().nonnegative().default(1),
  citation: citationSchema,
  description: z.string(),
})

/** Thermal vias under EP / thermal pad — minimum count. */
const thermalViaCountSchema = z.strictObject({
  kind: z.literal("thermal-via-count"),
  id: z.string(),
  severity: severitySchema,
  ic_component: z.string(),
  ep_pin: z.string().default("EP").describe("EP / thermal pad name"),
  count_min: z.number().int().positive(),
  citation: citationSchema,
  description: z.string(),
})

/** Board-level component required by ADR (no MPN scope) — e.g. ADR-023
 *  chassis bond pad at preamp mounting screw, ADR-027 RC roofing filter at J1.A4. */
const boardLevelComponentSchema = z.strictObject({
  kind: z.literal("board-level-component"),
  id: z.string(),
  severity: severitySchema,
  /** Which board this rule applies to. */
  board: z.enum(BOARD_NAMES),
  /** Component name regex (e.g. 'CHASSIS_BOND', '^R_ROOF_J1A4_[LR]$'). */
  component_pattern: regexPattern,
  count_min: z.number().int().positive().default(1),
  citation: citationSchema,
  description: z.string(),
})

/** Discriminated-union root: any constraint variant. Per zod.dev/api,
 *  discriminated unions check the `kind` literal first then dispatch — much
 *  faster than z.union for the per-board-per-rule walker in check-layout.ts. */
export const constraintSchema = z.discriminatedUnion("kind", [
  decouplingDistanceSchema,
  componentValueSchema,
  pinFloatingSchema,
  pinDirectToNetSchema,
  traceLengthMaxSchema,
  componentPresenceSchema,
  thermalViaCountSchema,
  boardLevelComponentSchema,
])
export type Constraint = z.infer<typeof constraintSchema>

/* ─── File schemas (per-MPN and board-level) ───────────────────────────── */

/** Per-MPN file: requirements/<MPN>.yaml */
export const layoutRequirementsFileSchema = z.strictObject({
  mpn: z.string().describe("e.g. 'TPSM82913RDUR'"),
  lcsc: z.string().regex(/^C\d+$/).describe("e.g. 'C5987117'"),
  /** Boards on which the IC instance lives. The rule walker looks up
   *  source_components by MPN OR LCSC OR explicit `ic_component` reference. */
  applies_to_boards: z.array(z.enum(BOARD_NAMES)).min(1),
  source_doc: z.string().describe("e.g. 'TI SLVSGJ4C — October 2022, Revised July 2023'"),
  constraints: z.array(constraintSchema).min(1),
})
export type LayoutRequirementsFile = z.infer<typeof layoutRequirementsFileSchema>

/** Board-level file: requirements/board-level.yaml. Constraints with
 *  `kind: "board-level-component"` only — these don't tie to one MPN.
 *  Empty constraints array is allowed: when ADR-derived constraints are
 *  rescinded the file remains as documentation of WHY (see comments in
 *  the file itself). */
export const boardLevelRequirementsFileSchema = z.strictObject({
  source_doc: z.string().default("ADR-derived; see per-constraint citation"),
  constraints: z.array(z.strictObject({
    ...boardLevelComponentSchema.shape,
  })),
})
export type BoardLevelRequirementsFile = z.infer<typeof boardLevelRequirementsFileSchema>

/* ─── Failure-row schema (the output of check-layout.ts) ───────────────── */

export const layoutFailureSchema = z.strictObject({
  board: z.string(),
  rule_id: z.string(),
  kind: z.string(),
  severity: severitySchema,
  status: z.enum(["fail", "warn", "uncheckable"]).describe("uncheckable = e.g. component not on board so the rule didn't fire"),
  expected: z.unknown().describe("rule-specific expected state"),
  actual: z.unknown().describe("rule-specific observed state"),
  citation: citationSchema,
  description: z.string(),
  hint: z.string().optional().describe("one-line fix hint for the failure"),
})
export type LayoutFailure = z.infer<typeof layoutFailureSchema>
