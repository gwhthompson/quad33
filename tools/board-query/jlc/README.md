# JLC parts search

Three MCP tools for searching JLCPCB parts offline. Backed by a local SQLite cache (~370 MB) derived from `yaqwsx/jlcparts`' published v4 manifest+JSONL+LUT feed.

## Setup

```bash
cd tools/board-query
bun run jlc-refresh
```

Downloads ~30 MB of gzipped JSON (manifest + attributes LUT + ~1300 per-category JSONL shards) from `yaqwsx.github.io/jlcparts/data/`, transforms in-process via `Bun.JSONL.parseChunk` + `Bun.gunzipSync`, writes a ~370 MB SQLite. Takes ~1-2 min.

**Disk requirements:** ~400 MB during refresh, ~370 MB after.

**Dependencies:** just `bun`. No 7z, no transient multi-GB extract. Manifest schema is Zod-validated at the boundary so any future feed migration (v3+) surfaces as a clear field-level error rather than a downstream TypeError.

Re-run whenever you want fresh stock/price data. yaqwsx rebuilds their snapshot daily.

### Auto-refresh

The MCP server self-manages cache freshness. On the first tool call after the cache becomes stale (>6 h since last refresh), the server spawns `refresh.ts --incremental` as a detached child (`Bun.spawn` + `proc.unref()` — survives Claude Code exit) and returns the current query result immediately. Subsequent tool calls in the same session are no-ops via an in-process flag; across N concurrent Claude Code sessions, an `O_EXCL` lockfile (`cache/.refresh.lock`) ensures exactly one refresh runs at a time. Stale locks (>1 h mtime) are auto-reclaimed.

Incremental refresh diffs the manifest's per-shard SHA256s against `meta.shard_hashes` and applies only changed shards — typically 0–50 of 1297, ~5–25 MB of network — inside a single WAL transaction. Readers see a consistent pre-COMMIT snapshot throughout, then transparently pick up the new state on their next autocommit query. Falls back to `--full` automatically when:

- the cache file is missing (first-run);
- `meta.schema_version` doesn't match the running code (`SCHEMA_VERSION` constant in `refresh.ts`);
- `attributes-lut.json.gz` SHA changed (LUT shifts attribute IDs globally — every cached attrId is invalid).

A failure-safety check inside the transaction aborts and ROLLBACKs if `parts_count` would drop by >50% (catches catastrophic upstream regressions like empty-shard publication). Refresh logs land at `cache/refresh.log`.

Disable with `JLC_NO_AUTO_REFRESH=1`. Manual full rebuild remains `bun run jlc-refresh` (default mode is full, same as before).

Tool output appends a `Cache last refreshed N days ago — run \`bun run jlc-refresh\`` hint when `built_at` is more than 14 days old (auto-refresh disabled, network down, lock stuck) so the model can surface the staleness instead of silently returning old data.

## Architecture

**JSONB blob + typed-column hybrid** (Phase 1+2). One row per part; attributes carried in a single `attrs BLOB` JSONB column whose top-level keys are exact yaqwsx attribute names (post rescue-parser splits like `Operating temperature.min`/`.max`). The top ~50 numeric attributes are simultaneously projected into typed `parts` columns with per-column partial indexes — so range filters on `Vds`, `Rds(on)`, `Capacitance`, `Resistance`, etc. are sub-ms covering-index seeks. Long-tail attributes (~1600 names, mostly category-specific) stay accessible via `jsonb_extract(attrs, '$.<name>')` — slower but always correct (5–80 ms when subcategory-scoped).

```
parts:                lcsc PK, mpn, manufacturer_id, category_id, package_id, library_type,
                      stock, price, datasheet, description, attrs (JSONB),
                      <~50 typed numeric/text columns: vdss, rds_on, resistance, capacitance,
                       inductance, freq, oper_temp_min, oper_temp_max, …>
attr_units:           per-name {kind: "numeric"|"text", unit: "voltage"|…|null} — populates
                      the search tool's unit enum at registration time
category_attrs:       (category_id, name, count) — pre-aggregated at refresh from
                      json_each(parts.attrs); makes search_help sub-ms
category_attr_stats:  (category_id, name, count, min, p25, p50, p75, max) — numeric
                      distribution per typed-col attribute. search_help surfaces
                      these so Claude sees the value space before designing
                      a parametric query.
manufacturers:        id → name
categories:           id → (category, subcategory)
packages:             id → name
parts_fts:            FTS5 virtual table — 4 weighted columns (mpn 10×, manufacturer 3×,
                      description 1×, attrs_text 1×). unicode61, detail='full'. tools-search.ts
                      sanitises user queries (wraps hyphen-bearing tokens in double quotes
                      so 'op-amp' becomes '"op-amp"' instead of crashing FTS5's parser).
easyeda_footprints:   lazy-populated cache of has_footprint + UUIDs (by tscircuit_jlc_get_part)
```

Filter routing in `tools-search.ts`: a numeric filter whose resolved attribute name matches `TYPED_COLS` (see `typed-cols.ts`) compiles to `WHERE p.<col> <op> ?` — the partial index gives sub-ms seeks. Otherwise it falls back to `WHERE CAST(jsonb_extract(p.attrs, '$.<name>') AS REAL) <op> ?`, correct for any attribute that exists.

### Numeric extraction

yaqwsx's feed pre-parses most numeric attributes into `{primary, default, values: {subKey: [number, unitName]}}` tuples. We capture ALL numeric sub-values, so multi-value attrs like `Rds(on)@Vgs,Id` emit three filterable rows (`Rds(on)`, `Rds(on).Vgs`, `Rds(on).Id`) for free.

Attributes that yaqwsx leaves as raw strings — 45+ curated names with deterministic shapes (`±1%`, `-55℃~+155℃`, `2.54mm`, `16P`, `10bit;12bit`) — are rescued by a local parser (`scripts/lib/jlc/rescue-parser.ts`). Supports:
- Simple SI with prefix (`2.54mm`, `100nF`, `±100ppm`)
- Ranges (`-55℃~+155℃`) → emits `.min` / `.max`
- Compound `value@condition` (`2000hrs@105℃`) → emits primary + `.condKey`
- Semicolon multi-values (`10bit;12bit`) → emits max
- Trailing `@(LETTERS)` annotations (`125℃@(Tj)`) stripped

Unit families come from the feed's own tag vocabulary (~49 tags in v4) and populate the filter `unit` enum dynamically. The common ones: `voltage`, `current`, `resistance`, `capacitance`, `inductance`, `frequency`, `power`, `length`, `temperature`, `percentage`, `ppm`, `temperature_coefficient`, `time`, `count`. (v4 renamed v2's `percent` → `percentage` and `tempco` → `temperature_coefficient`.)

### Subcategory handling

Since feed v4, yaqwsx consolidates most of the old vendor-specific subcategory buckets into a canonical taxonomy (~54 top-level categories, ~737 subcategories) — but a few vendor buckets persist (e.g. `Ti MCU`, `NXP MCU`, `St Microelectronics`, `Nuvoton` alongside `Microcontroller Units (MCUs/MPUs/SOCs)`). We expose the names as-is — no hardcoded alias map. The `subcategory` / `category` search parameters accept a single value OR an array (OR-logic) so callers can collect the remaining buckets explicitly.

## Tools

| Tool | Purpose |
|------|---------|
| `tscircuit_jlc_search` | Parametric + keyword catalogue search. Structured filters only — no server-side NL parsing. |
| `tscircuit_jlc_get_part` | LCSC/MPN lookup + lazy EasyEDA footprint availability check. Use before `tsci import --jlcpcb <LCSC>`. |
| `tscircuit_jlc_search_help` | Discover categories, subcategories, and the attribute names present in each subcategory. |

### Filter schema

Parametric filters are a discriminated union on `kind`:

```ts
// Numeric — unit-primary; attribute name only required if (subcategory, unit)
// is ambiguous (server returns candidates via SEP-1303 error if so).
{ kind: "numeric", unit: "voltage", op: "<=", value: 2.5, name?: "Gate Threshold Voltage (Vgs(th) @ Id)" }

// Text — name-primary; value is an exact string match.
{ kind: "text", name: "Temperature Coefficient", value: "X7R" }
```

Numeric `value` is the natural unit: farads/ohms/volts/amps/hertz/watts/metres-if-length-was-metres-but-we-store-mm; tolerances as percent (`1` means 1%); tempco as ppm/℃ (`100` means ±100 ppm/℃); time as hours; temperature as °C; bit as bits; count as integers.

Range attributes arrive structured in v4: the base name is the range **minimum** (LUT primary) and the maximum is a sub-row named after the LUT sub-key. E.g. industrial-temp parts: `name: "Operating Temperature", op: "<=", value: -40` AND `name: "Operating Temperature.temperature max", op: ">=", value: 125`.

## Typical query flow

```
1. jlc_search_help()                             → see categories
2. jlc_search_help(category: "Resistors")        → see subcategories
3. jlc_search_help(subcategory: "MOSFETs")       → see attribute names + unit tags
4. jlc_search({
     subcategory: "MOSFETs",
     filters: [{kind:"numeric", unit:"voltage", op:"<", value:2.5,
                name:"Gate Threshold Voltage (Vgs(th) @ Id)"}],
     library_type: "basic"
   })                                             → candidate parts
5. jlc_get_part({lcsc: "C123456"})               → confirm footprint available
6. bun tsci import --jlcpcb C123456              → import if has_easyeda_footprint=true
```

For MCU-class searches that span the remaining vendor buckets:

```
jlc_search({
  subcategory: ["Microcontroller Units (MCUs/MPUs/SOCs)", "St Microelectronics",
                "NXP MCU", "Ti MCU", "Nuvoton", …],
  filters: [{kind:"numeric", unit:"bit", op:">=", value:12, name:"ADC (Bit)"},
            {kind:"numeric", unit:"frequency", op:">=", value:48000000,
             name:"CPU Maximum Speed"}]
})
```

## Attribution

See `THIRD_PARTY_LICENSES.md` for the MIT license text of `yaqwsx/jlcparts` (source of the upstream JSON feed).
