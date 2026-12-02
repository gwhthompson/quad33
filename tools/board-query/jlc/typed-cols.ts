/**
 * Typed columns extracted from the parts.attrs JSONB BLOB.
 *
 * Each entry maps a yaqwsx attribute name (the LUT key, exactly as it appears
 * after the rescue parser splits ranges like "Operating temperature.min")
 * to a stored REAL/INTEGER/TEXT column on the parts table. Each column gets
 * a partial index `WHERE col IS NOT NULL` so filter queries on these
 * attributes go directly to a covering index seek (sub-ms) rather than
 * scanning JSONB.
 *
 * Selection rule: top numeric attributes by row count in a fresh build (run
 * `bun bench.ts` to produce the ranking). Long-tail attributes (~1600
 * names, mostly category-specific) stay accessible via
 * `jsonb_extract(attrs, '$.<name>')` — slower (5-50 ms scoped to subcategory)
 * but always correct.
 *
 * Adding a new typed column requires a refresh to populate it; existing rows
 * stay NULL until rebuilt. Removing a column requires `ALTER TABLE … DROP
 * COLUMN` (SQLite supports this since 3.35) and dropping its index.
 */

export type TypedColKind = "real" | "int" | "text";

export interface TypedColSpec {
  /** SQL column name on the parts table */
  col: string;
  /** SQL storage type */
  kind: TypedColKind;
  /** yaqwsx unit family ("voltage" | "current" | …) — used by filter resolution + search_help */
  unit: string | null;
}

/**
 * Source-of-truth attribute-name → column-name map. Both refresh-time
 * insert and query-time filter codegen consult this.
 *
 * Names are exact LUT keys (case-sensitive), refreshed for the v4 feed
 * (2026-07-09): v4 Title-Cases display names and publishes range attributes
 * as structured sub-values — the base name IS the range minimum (LUT
 * `primary` points at e.g. "temperature min") and the maximum arrives as a
 * `.“<sub-key>”` row (e.g. "Operating Temperature.temperature max"), so the
 * old rescue-parser ".min"/".max" split no longer applies here. Several
 * columns intentionally map MULTIPLE v4 names (v4 kept vendor-flavoured
 * duplicates, e.g. both "Drain to Source Voltage" and
 * "Drain-Source Voltage (VdsS)"); rows rarely carry both, last-wins.
 *
 * `unit` uses the v4 unit-tag vocabulary ("percentage",
 * "temperature_coefficient", …).
 */
export const TYPED_COLS: ReadonlyMap<string, TypedColSpec> = new Map([
  // Universal (every part has these — top of bench's row-count ranking)
  ["Operating Temperature",                     { col: "oper_temp_min", kind: "real", unit: "temperature" }],
  ["Operating Temperature.temperature max",     { col: "oper_temp_max", kind: "real", unit: "temperature" }],
  ["Operating Junction Temperature Range",      { col: "oper_temp_range_min", kind: "real", unit: "temperature" }],
  ["Operating Junction Temperature Range.temperature max", { col: "oper_temp_range_max", kind: "real", unit: "temperature" }],
  ["Tolerance",                                 { col: "tol_min", kind: "real", unit: "percentage" }],
  ["Tolerance.tolerance max",                   { col: "tol_max", kind: "real", unit: "percentage" }],
  ["Temperature Coefficient",                   { col: "tempco_min", kind: "real", unit: "temperature_coefficient" }],
  ["Temperature Coefficient.coefficient max",   { col: "tempco_max", kind: "real", unit: "temperature_coefficient" }],

  // Passives (resistors / capacitors / inductors)
  ["Resistance",                                { col: "resistance", kind: "real", unit: "resistance" }],
  ["DC Resistance",                             { col: "dc_resistance", kind: "real", unit: "resistance" }],
  ["Capacitance",                               { col: "capacitance", kind: "real", unit: "capacitance" }],
  ["Inductance",                                { col: "inductance", kind: "real", unit: "inductance" }],
  ["Equivalent Series Resistance (ESR)",        { col: "esr", kind: "real", unit: "resistance" }],
  ["ESR",                                       { col: "esr", kind: "real", unit: "resistance" }],
  ["Power",                                     { col: "power", kind: "real", unit: "power" }],
  ["Power Dissipation",                         { col: "power_dissipation", kind: "real", unit: "power" }],
  ["Power Dissipation (Pd)",                    { col: "power_dissipation_pd", kind: "real", unit: "power" }],

  // Voltage / current ratings (universal numeric axes)
  ["Allowable Voltage (DC)",                    { col: "allowable_voltage", kind: "real", unit: "voltage" }],
  ["Overload Voltage (Max)",                    { col: "overload_voltage_max", kind: "real", unit: "voltage" }],
  ["Rated Voltage",                             { col: "voltage_rating_max", kind: "real", unit: "voltage" }],
  ["Rated Voltage (Max)",                       { col: "voltage_rating_max", kind: "real", unit: "voltage" }],
  ["Rated Current",                             { col: "rated_current", kind: "real", unit: "current" }],
  ["Output Current",                            { col: "output_current", kind: "real", unit: "current" }],
  ["Output Voltage",                            { col: "output_voltage", kind: "real", unit: "voltage" }],
  ["Supply Voltage",                            { col: "supply_voltage_min", kind: "real", unit: "voltage" }],
  ["Supply Voltage Range",                      { col: "supply_voltage_min", kind: "real", unit: "voltage" }],
  ["Supply Voltage (Max)",                      { col: "supply_voltage_max", kind: "real", unit: "voltage" }],
  ["Supply Voltage Range.voltage max",          { col: "supply_voltage_max", kind: "real", unit: "voltage" }],

  // MOSFETs
  ["Drain to Source Voltage",                   { col: "vdss", kind: "real", unit: "voltage" }],
  ["Drain-Source Voltage (VdsS)",               { col: "vdss", kind: "real", unit: "voltage" }],
  ["Drain-Source On Resistance (RDS(on))",      { col: "rds_on", kind: "real", unit: "resistance" }],
  ["Drain-Source On Resistance (RDS(on) @ Vgs, Id)", { col: "rds_on", kind: "real", unit: "resistance" }],
  ["Continuous Drain Current (Id)",             { col: "id_cont", kind: "real", unit: "current" }],
  ["Gate Threshold Voltage (Vgs(th) @ Id)",     { col: "vgs_th", kind: "real", unit: "voltage" }],
  ["Input Capacitance (Ciss @ Vds)",            { col: "ciss", kind: "real", unit: "capacitance" }],
  ["Reverse Transfer Capacitance (Crss @ Vds)", { col: "crss", kind: "real", unit: "capacitance" }],

  // Diodes / TVS / Zeners
  ["Reverse Leakage Current (Ir)",              { col: "ir_leak", kind: "real", unit: "current" }],
  ["Reverse Stand-Off Voltage (VRWM)",          { col: "vrwm", kind: "real", unit: "voltage" }],
  ["DC Reverse Voltage(Vr)",                    { col: "vr_max", kind: "real", unit: "voltage" }],
  // v2's "Voltage - forward (vf) (max) @ if" (col vf_max) has no v4
  // equivalent — its entry is removed, which drops the column from the
  // schema (TYPED_COL_NAMES derives from this map).
  ["Forward Voltage (Vf @ If)",                 { col: "vf", kind: "real", unit: "voltage" }],
  ["Diode Forward Voltage (Vf@IF)",             { col: "vf", kind: "real", unit: "voltage" }],
  ["Clamping Voltage@IPP",                      { col: "clamping_voltage", kind: "real", unit: "voltage" }],
  ["Clamping Voltage (Max)",                    { col: "clamping_voltage_max", kind: "real", unit: "voltage" }],
  ["Breakdown Voltage",                         { col: "breakdown_voltage", kind: "real", unit: "voltage" }],
  ["Reverse Voltage (Vr)",                      { col: "vr", kind: "real", unit: "voltage" }],
  ["Zener Voltage (Nom)",                       { col: "vz_nom", kind: "real", unit: "voltage" }],
  ["Zener Impedance (ZZT)",                     { col: "zzt", kind: "real", unit: "resistance" }],
  ["Rectified Current",                         { col: "rectified_current", kind: "real", unit: "current" }],

  // Crystals / oscillators
  ["Frequency",                                 { col: "freq", kind: "real", unit: "frequency" }],

  // Connectors / mechanical
  ["Pitch",                                     { col: "pitch", kind: "real", unit: "length" }],
  ["Row Spacing",                               { col: "row_spacing", kind: "real", unit: "length" }],
  ["Number of Rows",                            { col: "num_rows", kind: "int", unit: "count" }],
  ["Number of Pins Per Row",                    { col: "pins_per_row", kind: "int", unit: "count" }],
  ["Number of Contacts",                        { col: "num_contacts", kind: "int", unit: "count" }],

  // Active analog (ICs)
  ["Number of Channels",                        { col: "num_channels", kind: "int", unit: "count" }],
  ["Number of Outputs",                         { col: "num_outputs", kind: "int", unit: "count" }],
  ["Standby Current",                           { col: "standby_current", kind: "real", unit: "current" }],
]);

/** All distinct typed-column names — used by refresh.ts to build the INSERT statement. */
export const TYPED_COL_NAMES: ReadonlyArray<string> =
  Array.from(new Set(Array.from(TYPED_COLS.values()).map((s) => s.col)));

/** Build the CREATE TABLE column fragment for the typed columns. */
export function typedColsCreateFragment(): string {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const spec of TYPED_COLS.values()) {
    if (seen.has(spec.col)) continue;
    seen.add(spec.col);
    const sqlType = spec.kind === "int" ? "INTEGER" : spec.kind === "text" ? "TEXT" : "REAL";
    lines.push(`  ${spec.col} ${sqlType}`);
  }
  return lines.join(",\n");
}

/** Emit `CREATE INDEX … WHERE col IS NOT NULL` for every typed column. */
export function typedColsIndexStatements(): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const spec of TYPED_COLS.values()) {
    if (seen.has(spec.col)) continue;
    seen.add(spec.col);
    out.push(`CREATE INDEX parts_${spec.col} ON parts(${spec.col}) WHERE ${spec.col} IS NOT NULL`);
  }
  return out;
}
