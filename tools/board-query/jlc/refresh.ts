#!/usr/bin/env bun
/**
 * jlc-refresh — rebuild the local JLC cache from yaqwsx/jlcparts' published
 * v4 manifest+JSONL+LUT feed.
 *
 * v4 (vs v2): categories are mostly consolidated into a canonical taxonomy
 * (~54 top-level categories, ~737 subcategories; each entry's original vendor
 * buckets live under an unused `rawCategories` key, though a few vendor-named
 * subcategories persist in the canonical set), and web-UI-only artifacts were
 * added (`browseShards`, `searchIndex`, `searchTrigrams`) which we ignore.
 * The shard JSONL and attributes-LUT wire formats are unchanged from v2.
 *
 * Source: https://yaqwsx.github.io/jlcparts/data/
 *   manifest.json                                 — declares schema version,
 *                                                   shard list with SHA256s,
 *                                                   attributesLut filename.
 *   attributes-lut.json.gz                        — flat array of [name, AttrEntry]
 *                                                   tuples (~250 K entries, ~30 MB).
 *                                                   Components reference attributes
 *                                                   by integer index into this LUT.
 *   components-{slug}-{NNN}.jsonl.gz              — JSONL component shards.
 *                                                   Line 1 is a positional header
 *                                                   {lcsc:0, mfr:1, …, subcategory:10};
 *                                                   subsequent lines are 11-tuples.
 *
 * Inside each AttrEntry the shape is identical to the v1 feed
 * ({format, primary?/default?, values: {sub: [val, unit]}}), so the existing
 * extractAttrValues + rescue parser logic is reused unchanged once attribute
 * IDs are dereferenced through the LUT.
 *
 * For a small, documented allow-list of attributes that yaqwsx's datatables.py
 * leaves as raw strings due to case-sensitivity bugs in its own dispatcher
 * (`elif key.startswith("Continuous Drain Current")` compared against a
 * lowercased key), we run a tiny rescue parser (scripts/lib/jlc/rescue-parser.ts). That
 * parser only operates on ~31 curated names with clean value shapes
 * (`"100V"`, `"1.25V@150mA"`, `"4.5V~5.5V"`) — no free-form description parsing.
 * NOTE: under the v4 feed those attributes arrive as structured numerics
 * (ranges as min-primary + ".<sub> max" sub-values), and RESCUE_SPECS still
 * keys the old v2 names — so the rescue path is currently inert. It is kept
 * as harmless defence in case upstream regresses specific names to text.
 *
 * No 7z. No 11 GB transient extract.
 *
 * Total download ~30 MB; finishes in ~1-2 min on a warm broadband.
 *
 * Stamps `meta.shard_hashes` (JSON object: shard name → SHA256) so a future
 * `--incremental` mode can diff the new manifest against the cached state and
 * re-fetch only changed shards. Currently always does a full rebuild.
 */

import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { parseFlexible, RESCUE_SPECS } from "../../../scripts/lib/jlc/rescue-parser.ts";
import { INCREMENTAL_FLAG, LOCK_ENV_VAR } from "../../../scripts/lib/jlc/refresh-config.ts";
import { TYPED_COLS, TYPED_COL_NAMES, typedColsCreateFragment, typedColsIndexStatements } from "./typed-cols.ts";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const CACHE_DIR = join(SCRIPT_DIR, "..", "cache");
const BUILD_SQLITE = join(CACHE_DIR, "jlc-cache.build.sqlite3");
const OUT_SQLITE = join(CACHE_DIR, "jlc-cache.sqlite3");

const BASE_URL = "https://yaqwsx.github.io/jlcparts/data";
const MANIFEST_URL = `${BASE_URL}/manifest.json`;
const FETCH_CONCURRENCY = 20;

const log = (m: string) => process.stderr.write(`[jlc-refresh] ${m}\n`);
const human = (b: number) => {
  const u = ["B", "KB", "MB", "GB"]; let i = 0; let n = b;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(1)} ${u[i]}`;
};

/* ---------- Zod schemas at the upstream boundary ---------- */

/**
 * Per-attribute metadata as published by yaqwsx's datatables.py. Identical to
 * the v1 shape — only the addressing changed (LUT-indirect in v2).
 *
 * Type-specific parsers (vgsThreshold, forwardVoltage, Ciss, Qg, ESR, etc.) set
 * `default`; simpler ones set `primary`. yaqwsx's frontend falls back
 * `primary ?? default` (web/src/componentTable.js:32), so we do the same.
 */
const attrEntrySchema = z.object({
  format: z.string(),
  primary: z.string().optional(),
  default: z.string().optional(),
  values: z.record(
    z.string(),
    z.tuple([z.union([z.string(), z.number()]), z.string()]),
  ),
});
type AttrEntry = z.infer<typeof attrEntrySchema>;

/** LUT entry as published in attributes-lut.json.gz. Type-asserted, NOT
 *  Zod-parsed at runtime (250 K entries × Zod overhead would dominate
 *  wall-clock for zero defensive value). */
type LutEntry = readonly [name: string, entry: AttrEntry];

/**
 * Top-level manifest. STRICTLY validated — this is the trust boundary; any
 * future feed schema migration (v5 etc.) must surface as a clear field-level
 * Zod error pointing at the offending key, not a downstream TypeError.
 * (v2→v4 hit exactly this on 2026-07-09; wire formats below the manifest
 * were unchanged and only this literal + the taxonomy semantics moved.)
 */
const manifestSchema = z.object({
  version: z.literal(4),
  created: z.string(),
  totalComponents: z.number().int(),
  attributesLut: z.string(),
  categories: z.array(z.object({
    id: z.number().int(),
    category: z.string(),
    subcategory: z.string(),
    componentCount: z.number().int(),
    shards: z.array(z.string()).min(1),
  })).min(1),
  files: z.record(z.string(), z.object({
    name: z.string(),
    kind: z.string(),
    sha256: z.string(),
    // entryCount / componentCount / subcategoryId: present but unused (default
    // z.object strips them silently, which is what we want — we read only sha256)
  })),
  // lookupBuckets / lookupBucketSize: present but unused — z.object strips extras
});

/**
 * First line of each JSONL shard: declares positional indices for the data
 * tuples that follow. Reading this rather than hardcoding positions makes us
 * robust to upstream tuple growth.
 */
const shardHeaderSchema = z.object({
  lcsc: z.number().int(),
  mfr: z.number().int(),
  description: z.number().int(),
  datasheet: z.number().int(),
  price: z.number().int(),
  attributes: z.number().int(),
  stock: z.number().int(),
  // joints / img / url / subcategory: present in the header but unused
});
type ShardHeader = z.infer<typeof shardHeaderSchema>;

/** Component tuple — positions resolved via shard header at decode time. */
type ComponentTuple = readonly unknown[];

/** Price tier as it appears in tuple field [5]. */
interface PriceTier { qFrom: number; qTo: number | null; price: number; }

/** Bumped whenever local schema (typed cols, FTS5 layout, index structure)
 *  changes. `--incremental` falls back to `--full` on mismatch.
 *  v2: attr_units.kind gained 'mixed' (v4 feed name collisions — e.g.
 *  "Temperature Coefficient" is numeric ppm/°C on resistors but the text
 *  dielectric class on MLCCs) + v4 typed-col name remap. */
const SCHEMA_VERSION = "jsonb-v2";

/** Min stock threshold below which yaqwsx parts are dropped from the cache.
 *  Centralised because both the full-build filter and the incremental path
 *  need to apply the same rule (otherwise old low-stock entries would linger). */
const MIN_STOCK_KEEP = 10;

/* ---------- HTTP helpers ---------- */

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { keepalive: true });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

async function getGzJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { keepalive: true });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const gz = new Uint8Array(await res.arrayBuffer());
  const raw = Bun.gunzipSync(gz);
  return JSON.parse(new TextDecoder().decode(raw)) as T;
}

/**
 * Decode a gzipped JSONL URL into a flat array of records (header + data
 * lines). Uses Bun's built-in JSONL parser; payload is fully in-memory
 * after gunzip so a single parseChunk call suffices.
 *
 * On a malformed line we keep whatever was parsed before the error and log
 * a warning — preferring partial-shard data over dropping the whole shard.
 * The header (line 1) is required, so if `values` is empty we still throw.
 */
async function getJsonlGz(url: string): Promise<unknown[]> {
  const res = await fetch(url, { keepalive: true });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const gz = new Uint8Array(await res.arrayBuffer());
  const text = new TextDecoder().decode(Bun.gunzipSync(gz));
  const result = Bun.JSONL.parseChunk(text);
  if (result.error) {
    if (result.values.length === 0) throw new Error(`${url}: ${result.error.message}`);
    log(`  WARN ${url}: ${result.error.message} — kept ${result.values.length} valid records`);
  }
  return result.values;
}

/** Run `fn(item)` across `items` with bounded parallelism. */
async function pool<T, R>(items: readonly T[], concurrency: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  const worker = async () => {
    while (true) {
      const my = i++;
      if (my >= items.length) return;
      out[my] = await fn(items[my]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return out;
}

/* ---------- attribute projection ---------- */

/**
 * Attribute names we DROP from the JSONB attrs blob entirely. Two groups:
 *
 *   STRUCTURAL — projected into typed parts columns; would duplicate.
 *
 *   METADATA   — yaqwsx v2 began publishing internal classification +
 *                purchasing fields (e.g. "Category" as a {id1,id2,name1,name2}
 *                object — same info as the manifest-derived (category,
 *                subcategory) pair) and per-listing boilerplate
 *                ("Mpn" duplicates parts.mpn, "Description" duplicates
 *                parts.description, "Rohs"/"MOQ"/"Packaging"/"Order_multiple"/
 *                "Packaging_num" are non-engineering listing metadata).
 *                These pollute the public `attributes` output without
 *                informing parametric search; we silently drop them.
 */
const STRUCTURAL_ATTRS = new Set([
  // Lifted into structural columns
  "Manufacturer",
  "Package",
  "Basic/Extended",
  "Status",
  // Listing / purchasing / classification metadata new in yaqwsx v2
  "Category",
  "Mpn",
  "Description",
  "Rohs",
  "MOQ",
  "Order_multiple",
  "Packaging",
  "Packaging_num",
  // v4 renames/additions of the same listing metadata
  "Minimum Order Quantity",
  "Order Multiple",
  "Packaging Quantity",
  "Warehouse Stock - Hong Kong",
  "Warehouse Stock - Jiangsu",
  "Warehouse Stock - Shenzhen",
]);

function libraryCode(value: string | undefined): "b" | "p" | "e" {
  if (value === "Basic") return "b";
  if (value === "Preferred") return "p";
  return "e";
}

/**
 * Normalise floats to 12 significant digits. yaqwsx round-trips via JSON, which
 * sometimes produces artifacts like 1.0000000000000001e-7 for what should be
 * 1e-7. This collapses both representations so that `value_num = @v` matches
 * every part whose nominal value is `@v`, without needing a query-time
 * tolerance (and the attrs_name_num index stays usable).
 *
 * 12 sig figs is far beyond any tolerance JLC reports — a 0.01% resistor is
 * 4 sig figs — so this cannot merge values that are meaningfully different.
 */
function normaliseNumeric(n: number): number {
  return n === 0 || !Number.isFinite(n) ? n : Number(n.toPrecision(12));
}

/** One row to emit into the `attrs` table. */
interface ExtractedAttr {
  name: string;
  value_str: string;
  value_num: number | null;   // non-null iff numeric
  unit: string | null;         // e.g. "voltage" | "current" | ... | null for text
}

/** Decoded component, ready to bind to the parts INSERT/UPSERT statement.
 *  Pure data — no DB handles, no statement objects. */
interface DecodedRow {
  lcsc: number;
  mpn: string;
  manufacturer: string;
  package: string | null;
  library: "b" | "p" | "e";
  stock: number;
  price: number | null;
  datasheet: string | null;
  description: string | null;
  /** Non-structural attribute name → original string. Round-trips to
   *  the public `attributes` map. */
  attrsObj: Record<string, string>;
  /** Typed-column name → numeric/text value for direct-binding. Pre-filled
   *  with all-null entries for every typed column so JS can spread it
   *  into the bind object. */
  typedVals: Record<string, number | string | null>;
  /** Every (name, kind, unit) tuple seen in this row — drives the
   *  attr_units upsert. */
  attrEvents: ExtractedAttr[];
}

type SkipReason = "invalid" | "discontinued" | "missing_mfr" | "low_stock";

/**
 * Yield one record per sub-value in `e.values`:
 *  - The primary (or sole) value uses the base attribute name.
 *  - Secondary values (test conditions like Vgs, Id on Rds(on)@Vgs,Id) are
 *    emitted under `${baseName}.${subKey}` so Claude can filter on them.
 *  - Text primary values for attributes listed in RESCUE_SPECS are run through
 *    the rescue parser (simple / compound / range) and emitted as numeric rows.
 *  - Other text primaries are emitted as-is with unit=null.
 *  - `NaN` values (yaqwsx's missing marker) are skipped.
 */
function* extractAttrValues(baseName: string, e: AttrEntry): Iterable<ExtractedAttr> {
  const pointerKey = e.primary ?? e.default;
  for (const [subKey, tuple] of Object.entries(e.values)) {
    if (!tuple) continue;
    const [rawValue, unitName] = tuple;
    if (rawValue === undefined || rawValue === null || rawValue === "NaN") continue;
    const isPrimary = subKey === pointerKey;
    const name = isPrimary ? baseName : `${baseName}.${subKey}`;

    if (typeof rawValue === "number" && unitName !== "string") {
      yield { name, value_str: String(rawValue), value_num: normaliseNumeric(rawValue), unit: unitName };
      continue;
    }
    if (!isPrimary) continue; // non-primary text values are never meaningful alone

    // Text primary — try the rescue parser if this attribute is on our allow-list.
    const spec = RESCUE_SPECS.get(baseName);
    if (spec && typeof rawValue === "string") {
      const parsed = parseFlexible(rawValue, spec.unit, spec.condUnit);
      if (parsed) {
        if (spec.rangeCapable) {
          // Always emit .min / .max; single values collapse to min=max.
          const min = parsed.kind === "range" ? parsed.min : parsed.kind === "simple" ? parsed.value : null;
          const max = parsed.kind === "range" ? parsed.max : parsed.kind === "simple" ? parsed.value : null;
          if (min !== null && max !== null) {
            yield { name: `${baseName}.min`, value_str: rawValue, value_num: normaliseNumeric(min), unit: spec.unit };
            yield { name: `${baseName}.max`, value_str: rawValue, value_num: normaliseNumeric(max), unit: spec.unit };
            continue;
          }
        } else if (parsed.kind === "compound" && spec.condKey && spec.condUnit) {
          yield { name: baseName, value_str: rawValue, value_num: normaliseNumeric(parsed.primary), unit: spec.unit };
          yield { name: `${baseName}.${spec.condKey}`, value_str: rawValue, value_num: normaliseNumeric(parsed.condition), unit: spec.condUnit };
          continue;
        } else if (parsed.kind === "simple") {
          yield { name: baseName, value_str: rawValue, value_num: normaliseNumeric(parsed.value), unit: spec.unit };
          continue;
        } else if (parsed.kind === "range") {
          // Range result on a non-rangeCapable spec (e.g. "10bit;12bit" for
          // multi-ADC chips). Emit the max — users filtering "ADC >= 12"
          // should match a part that has BOTH 10-bit and 12-bit ADCs.
          yield { name: baseName, value_str: rawValue, value_num: normaliseNumeric(parsed.max), unit: spec.unit };
          continue;
        }
        // compound without condKey: fall through to text
      }
    }
    yield { name, value_str: String(rawValue), value_num: null, unit: null };
  }
}

/** Pull a plain string from a "string"-typed attribute. Returns null for numeric. */
function extractAttrString(e: AttrEntry | undefined): string | null {
  if (!e) return null;
  const pointerKey = e.primary ?? e.default;
  if (!pointerKey) return null;
  const [v, unit] = e.values[pointerKey] ?? [];
  if (unit === "string" && typeof v === "string") return v;
  if (typeof v === "string") return v;
  return null;
}

/**
 * Resolve a component's attribute IDs through the LUT into a name→entry map.
 * Last-wins on duplicate names (doesn't occur in practice but keeps the
 * reducer total).
 */
function derefAttrs(ids: number[], lut: ReadonlyArray<LutEntry>): Record<string, AttrEntry> {
  const out: Record<string, AttrEntry> = {};
  for (const id of ids) {
    const entry = lut[id];
    if (!entry) continue; // defensive — manifest+LUT consistency invariant
    const [name, attrEntry] = entry;
    out[name] = attrEntry;
  }
  return out;
}

/* ---------- transform ---------- */

/**
 * Resolves manufacturer / (category, subcategory) / package strings to
 * `manufacturers`/`categories`/`packages` row IDs, lazily inserting on miss.
 * Memoizes hits in-process so per-row decoding doesn't pay a SQL roundtrip
 * per repeat of the same string.
 *
 * `prime: true` (incremental) preloads the maps from the existing tables;
 * `prime: false` (full build, fresh tables) starts empty.
 */
class PartIdResolver {
  private readonly manufacturers = new Map<string, number>();
  private readonly categories = new Map<string, number>();
  private readonly packages = new Map<string, number>();
  private readonly insMfr;
  private readonly insCat;
  private readonly insPkg;

  constructor(db: import("bun:sqlite").Database, opts: { prime: boolean }) {
    this.insMfr = db.prepare(`INSERT INTO manufacturers(name) VALUES (?) RETURNING id`);
    this.insCat = db.prepare(`INSERT INTO categories(category, subcategory) VALUES (?, ?) RETURNING id`);
    this.insPkg = db.prepare(`INSERT INTO packages(name) VALUES (?) RETURNING id`);
    if (!opts.prime) return;
    for (const r of db.query<{ id: number; name: string }, []>(`SELECT id, name FROM manufacturers`).all()) {
      this.manufacturers.set(r.name, r.id);
    }
    for (const r of db.query<{ id: number; category: string; subcategory: string }, []>(
      `SELECT id, category, subcategory FROM categories`,
    ).all()) {
      this.categories.set(`${r.category}__${r.subcategory}`, r.id);
    }
    for (const r of db.query<{ id: number; name: string }, []>(`SELECT id, name FROM packages`).all()) {
      this.packages.set(r.name, r.id);
    }
  }

  manufacturerId(name: string): number {
    const hit = this.manufacturers.get(name);
    if (hit !== undefined) return hit;
    const id = (this.insMfr.get(name) as { id: number }).id;
    this.manufacturers.set(name, id);
    return id;
  }

  categoryId(category: string, subcategory: string): number {
    const key = `${category}__${subcategory}`;
    const hit = this.categories.get(key);
    if (hit !== undefined) return hit;
    const id = (this.insCat.get(category, subcategory) as { id: number }).id;
    this.categories.set(key, id);
    return id;
  }

  packageId(name: string): number {
    const hit = this.packages.get(name);
    if (hit !== undefined) return hit;
    const id = (this.insPkg.get(name) as { id: number }).id;
    this.packages.set(name, id);
    return id;
  }
}

/**
 * Pure row decoder: yaqwsx tuple → DecodedRow ready to UPSERT, or a skip
 * reason. Same filter rules as the full build (status, manufacturer present,
 * MIN_STOCK_KEEP) so incremental doesn't drift from full's part set.
 *
 * `emptyTypedCols` is the all-NULL template the caller pre-builds once;
 * shallow-cloning per row is much cheaper than constructing it inline.
 */
function decodeRow(
  row: ComponentTuple,
  idx: ShardHeader,
  lut: ReadonlyArray<LutEntry>,
  emptyTypedCols: Readonly<Record<string, number | string | null>>,
): DecodedRow | { skip: SkipReason } {
  const lcscStr = row[idx.lcsc] as string;
  const mpn = row[idx.mfr] as string;
  const lcsc = Number.parseInt(String(lcscStr).replace(/^[Cc]/, ""), 10);
  if (!Number.isFinite(lcsc) || !mpn) return { skip: "invalid" };

  const attrIds = row[idx.attributes] as number[];
  const attrs = derefAttrs(attrIds, lut);

  if (extractAttrString(attrs["Status"]) === "Discontinued") return { skip: "discontinued" };

  const manufacturer = extractAttrString(attrs["Manufacturer"]);
  if (!manufacturer) return { skip: "missing_mfr" };

  const stock = (row[idx.stock] as number | null) ?? 0;
  if (stock < MIN_STOCK_KEEP) return { skip: "low_stock" };

  const library = libraryCode(extractAttrString(attrs["Basic/Extended"]) ?? undefined);
  const pkg = extractAttrString(attrs["Package"]);
  const priceTiers = row[idx.price] as PriceTier[] | null;
  const price = priceTiers && priceTiers.length > 0 ? priceTiers[0].price : null;
  const datasheet = (row[idx.datasheet] as string | null) ?? null;
  const description = (row[idx.description] as string | null) ?? null;

  const attrsObj: Record<string, string> = {};
  const typedVals: Record<string, number | string | null> = { ...emptyTypedCols };
  const attrEvents: ExtractedAttr[] = [];
  for (const [name, entry] of Object.entries(attrs)) {
    if (STRUCTURAL_ATTRS.has(name)) continue;
    for (const v of extractAttrValues(name, entry)) {
      attrsObj[v.name] = v.value_str;
      attrEvents.push(v);
      const tc = TYPED_COLS.get(v.name);
      if (tc && v.value_num !== null) typedVals[tc.col] = v.value_num;
    }
  }

  return {
    lcsc, mpn, manufacturer, package: pkg, library,
    stock, price, datasheet, description,
    attrsObj, typedVals, attrEvents,
  };
}

/**
 * Build the `INSERT INTO parts(...)` statement, parameterized by conflict
 * mode. The full build uses `INSERT OR IGNORE` (yaqwsx classifies a few
 * LCSCs into multiple subcategories — first one wins), while the
 * incremental path uses ON CONFLICT DO UPDATE so a refresh can overwrite
 * existing rows. Centralised so a new column is added in one place.
 */
function partsInsertSql(mode: "ignore" | "upsert"): string {
  const cols = [
    "lcsc", "mpn", "manufacturer_id", "category_id", "package_id", "library_type",
    "stock", "price", "datasheet", "description", "attrs", ...TYPED_COL_NAMES,
  ];
  const valExpr = (c: string) => c === "attrs" ? "jsonb(@attrs_json)" : "@" + c;
  const colList = cols.join(", ");
  const valList = cols.map(valExpr).join(", ");
  if (mode === "ignore") {
    return `INSERT OR IGNORE INTO parts(${colList}) VALUES (${valList})`;
  }
  const setCols = cols.filter((c) => c !== "lcsc");
  return `INSERT INTO parts(${colList}) VALUES (${valList})\n      ON CONFLICT(lcsc) DO UPDATE SET\n        ${setCols.map((c) => `${c} = excluded.${c}`).join(",\n        ")}`;
}

/** Build the bind-param object for `parts` INSERT/UPSERT. Identical shape
 *  for both paths. Return type is the SQLite-bindable union; widening to
 *  `unknown` would fail the bun:sqlite Statement.run overload. */
function partBindParams(
  decoded: DecodedRow,
  categoryId: number,
  ids: PartIdResolver,
): Record<string, string | number | null> {
  return {
    lcsc: decoded.lcsc,
    mpn: decoded.mpn,
    manufacturer_id: ids.manufacturerId(decoded.manufacturer),
    category_id: categoryId,
    package_id: decoded.package ? ids.packageId(decoded.package) : null,
    library_type: decoded.library,
    stock: decoded.stock,
    price: decoded.price,
    datasheet: decoded.datasheet,
    description: decoded.description,
    attrs_json: JSON.stringify(decoded.attrsObj),
    ...decoded.typedVals,
  };
}

/**
 * Single source of truth for the `attr_units` UPSERT — used by both the full
 * build and the incremental path. A name seen with BOTH kinds becomes
 * 'mixed' (and stays 'mixed'): the v4 feed reuses display names across
 * semantics — e.g. "Temperature Coefficient" is numeric ppm/°C on resistors
 * but the text dielectric class (X7R/C0G) on MLCCs. Numeric filters and
 * text filters both accept 'mixed'. Unit promotes from null on first
 * non-null (text occurrences carry a null unit, so they never clobber it).
 */
const ATTR_UNITS_UPSERT_SQL = `
  INSERT INTO attr_units(name, kind, unit) VALUES (?, ?, ?)
  ON CONFLICT(name) DO UPDATE SET
    kind = CASE WHEN excluded.kind = attr_units.kind THEN attr_units.kind ELSE 'mixed' END,
    unit = COALESCE(excluded.unit, attr_units.unit)
`;

/**
 * Module-level all-NULL typed-column template. Cloned per row in `decodeRow`
 * (shallow `{...EMPTY_TYPED_COLS}` is much cheaper than rebuilding the
 * Record from scratch on every component, and shared so adding a new typed
 * column in typed-cols.ts only needs one update site here).
 */
const EMPTY_TYPED_COLS: Readonly<Record<string, number | string | null>> =
  Object.freeze(Object.fromEntries(TYPED_COL_NAMES.map((c) => [c, null])));

/**
 * Streams attribute events into the `attr_units` table, deduplicating in-process
 * so we skip ~6 M no-op SQL roundtrips across a full build. Numeric promotes
 * text on the SQL side; the in-process `seen` Set just avoids redundant calls,
 * not correctness.
 */
class AttrUnitUpserter {
  private readonly seen = new Set<string>();
  constructor(
    private readonly stmt: { run: (name: string, kind: string, unit: string | null) => unknown },
  ) {}
  ingest(events: readonly ExtractedAttr[]): void {
    for (const v of events) {
      const kind = v.value_num !== null ? "numeric" : "text";
      const unit = v.value_num !== null ? v.unit : null;
      const key = `${v.name}\0${kind}\0${unit ?? ""}`;
      if (this.seen.has(key)) continue;
      this.stmt.run(v.name, kind, unit);
      this.seen.add(key);
    }
  }
}

/**
 * Repopulate the pre-aggregated `category_attrs` (per-(category, attribute)
 * row counts driving search_help drill-down) and `category_attr_stats`
 * (per-(category, typed-attr) min/p25/p50/p75/max distributions). Pass
 * `scope` to restrict to specific category_ids for incremental rebuilds;
 * omit for a full rebuild.
 *
 * PERCENTILE_CONT isn't available in vanilla SQLite, so percentiles are
 * approximated via window functions (NTH_VALUE over sorted partitions).
 * One SELECT per typed column.
 */
function populateCategoryStats(
  db: import("bun:sqlite").Database,
  scope?: { categoryIds: readonly number[] },
): { statsRows: number } {
  const filter = scope ? `category_id IN (${scope.categoryIds.map(() => "?").join(",")})` : "";
  const params = scope ? [...scope.categoryIds] : [];

  if (filter) {
    db.query(`DELETE FROM category_attrs WHERE ${filter}`).run(...params);
  }
  db.query(`
    INSERT INTO category_attrs(category_id, name, count)
    SELECT p.category_id, je.key, COUNT(*)
      FROM parts p, json_each(p.attrs) je
     ${filter ? `WHERE p.${filter}` : ""}
    GROUP BY p.category_id, je.key
  `).run(...params);

  if (filter) {
    db.query(`DELETE FROM category_attr_stats WHERE ${filter}`).run(...params);
  }
  const colToNames = new Map<string, string[]>();
  for (const [name, spec] of TYPED_COLS) {
    const arr = colToNames.get(spec.col) ?? [];
    arr.push(name);
    colToNames.set(spec.col, arr);
  }
  const insStat = db.prepare(`
    INSERT OR REPLACE INTO category_attr_stats(category_id, name, count, min, p25, p50, p75, max)
    VALUES (@category_id, @name, @count, @min, @p25, @p50, @p75, @max)
  `);
  let statsRows = 0;
  for (const [col, names] of colToNames) {
    const rows = db.query<
      { category_id: number; n: number; lo: number; p25: number; p50: number; p75: number; hi: number },
      number[]
    >(`
      WITH pp AS (
        SELECT category_id, ${col} AS v,
               ROW_NUMBER() OVER (PARTITION BY category_id ORDER BY ${col}) AS rn,
               COUNT(*)    OVER (PARTITION BY category_id)              AS cnt
          FROM parts
         WHERE ${col} IS NOT NULL${filter ? ` AND ${filter}` : ""}
      )
      SELECT category_id,
             MIN(cnt) AS n, MIN(v) AS lo, MAX(v) AS hi,
             AVG(CASE WHEN rn = MAX(1, CAST(cnt * 0.25 AS INTEGER)) THEN v END) AS p25,
             AVG(CASE WHEN rn = MAX(1, CAST(cnt * 0.50 AS INTEGER)) THEN v END) AS p50,
             AVG(CASE WHEN rn = MAX(1, CAST(cnt * 0.75 AS INTEGER)) THEN v END) AS p75
        FROM pp GROUP BY category_id HAVING cnt > 0
    `).all(...params);
    for (const r of rows) {
      for (const name of names) {
        insStat.run({
          category_id: r.category_id, name,
          count: r.n, min: r.lo, p25: r.p25, p50: r.p50, p75: r.p75, max: r.hi,
        });
        statsRows++;
      }
    }
  }
  return { statsRows };
}

/**
 * Build-time pragmas: optimised for one-shot bulk insert with no concurrent
 * readers. synchronous=OFF skips fsync (we rebuild idempotently — crash
 * recovery is "rerun jlc-refresh"). journal_mode stays at the default
 * (DELETE, on-disk) to avoid SQLITE_FULL when the rollback journal grows
 * alongside the 250 K-entry LUT held in JS heap. cache_size = 64 MB is
 * plenty for sequential inserts. foreign_keys=ON catches any future code
 * regression that would orphan a row at ~5 % insert overhead — well under
 * the HTTP-fetch wait we're already paying.
 */
function setBuildPragmas(db: import("bun:sqlite").Database): void {
  db.run("PRAGMA synchronous = OFF");
  db.run("PRAGMA temp_store = MEMORY");
  db.run("PRAGMA cache_size = -65536");
  db.run("PRAGMA foreign_keys = ON");
}

/**
 * Create every table in the build DB. `parts.attrs` is a JSONB blob whose
 * top-level keys are exact yaqwsx attribute names (post rescue-parser;
 * range-attrs split into ".min"/".max"). Numeric values are duplicated into
 * typed columns (typed-cols.ts) so range-filter queries use covering partial
 * indexes instead of jsonb_extract scans. Long-tail attributes fall back to
 * `jsonb_extract(attrs, '$.<name>')`.
 */
function createBuildSchema(db: import("bun:sqlite").Database): void {
  db.run(`CREATE TABLE manufacturers (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE) STRICT`);
  db.run(`CREATE TABLE categories (id INTEGER PRIMARY KEY, category TEXT NOT NULL, subcategory TEXT NOT NULL, UNIQUE(category, subcategory)) STRICT`);
  db.run(`CREATE TABLE packages (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE) STRICT`);
  db.run(`CREATE TABLE parts (
    lcsc INTEGER PRIMARY KEY,
    mpn TEXT NOT NULL,
    manufacturer_id INTEGER NOT NULL REFERENCES manufacturers(id),
    category_id INTEGER NOT NULL REFERENCES categories(id),
    package_id INTEGER REFERENCES packages(id),
    library_type TEXT NOT NULL CHECK(library_type IN ('b','p','e')),
    stock INTEGER NOT NULL,
    price REAL,
    datasheet TEXT,
    description TEXT,
    attrs BLOB NOT NULL,
${typedColsCreateFragment()}
  ) STRICT`);
  // attr_units: one row per distinct attribute name (kind + unit metadata).
  // 'mixed' = name observed with both numeric and text values (v4 collisions).
  db.run(`CREATE TABLE attr_units (
    name TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK(kind IN ('numeric','text','mixed')),
    unit TEXT
  ) STRICT`);
  // category_attrs: pre-aggregated per-(category, attribute) counts driving
  // search_help drill-down. Sub-ms covering-index seeks vs ~500 ms re-running
  // the json_each scan on every call.
  db.run(`CREATE TABLE category_attrs (
    category_id INTEGER NOT NULL REFERENCES categories(id),
    name        TEXT NOT NULL,
    count       INTEGER NOT NULL,
    PRIMARY KEY (category_id, name)
  ) STRICT, WITHOUT ROWID`);
  // category_attr_stats: per-(category, typed-attr) min/p25/p50/p75/max.
  // Typed-column-only — text and long-tail JSONB attrs have no meaningful
  // percentiles.
  db.run(`CREATE TABLE category_attr_stats (
    category_id INTEGER NOT NULL REFERENCES categories(id),
    name        TEXT NOT NULL,
    count       INTEGER NOT NULL,
    min         REAL NOT NULL,
    p25         REAL NOT NULL,
    p50         REAL NOT NULL,
    p75         REAL NOT NULL,
    max         REAL NOT NULL,
    PRIMARY KEY (category_id, name)
  ) STRICT, WITHOUT ROWID`);
  db.run(`CREATE TABLE easyeda_footprints (
    lcsc INTEGER PRIMARY KEY,
    has_footprint INTEGER NOT NULL,
    symbol_uuid TEXT,
    footprint_uuid TEXT,
    checked_at TEXT NOT NULL
  ) STRICT`);
  db.run(`CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT, WITHOUT ROWID`);
}

/**
 * Create every index used at query time:
 *   - General single-column indexes on parts(category/library/stock/etc.)
 *   - Expression indexes for case-insensitive category/subcategory lookups.
 *   - Per-typed-col partial indexes (typed-cols.ts).
 *   - Composite filter indexes for the hot multi-axis parametric queries.
 *     Two siblings per family: numeric-leading (no package filter) and
 *     package-leading (with package filter). The planner picks whichever
 *     is more selective. WHERE narrows each to its part family. Empirical:
 *     4-axis MOSFET 8.4 → 0.3 ms (27×); 10kΩ 0603 resistor 5.4 → 0.03 ms (180×).
 */
function createBuildIndexes(db: import("bun:sqlite").Database): void {
  db.run(`CREATE INDEX parts_cat_lib_stock ON parts(category_id, library_type, stock DESC)`);
  db.run(`CREATE INDEX parts_pkg ON parts(package_id)`);
  db.run(`CREATE INDEX parts_mfr_id ON parts(manufacturer_id)`);
  db.run(`CREATE INDEX parts_mpn ON parts(mpn)`);
  db.run(`CREATE INDEX parts_price ON parts(price)`);
  db.run(`CREATE INDEX categories_subcategory_lower ON categories(LOWER(subcategory))`);
  db.run(`CREATE INDEX categories_category_lower    ON categories(LOWER(category))`);
  for (const stmt of typedColsIndexStatements()) db.run(stmt);
  db.run(`CREATE INDEX parts_filter_resistance
            ON parts(category_id, resistance, tol_max, power, stock)
          WHERE resistance IS NOT NULL`);
  db.run(`CREATE INDEX parts_filter_resistance_pkg
            ON parts(category_id, package_id, resistance, stock)
          WHERE resistance IS NOT NULL`);
  db.run(`CREATE INDEX parts_filter_capacitance
            ON parts(category_id, capacitance, voltage_rating_max, stock)
          WHERE capacitance IS NOT NULL`);
  db.run(`CREATE INDEX parts_filter_capacitance_pkg
            ON parts(category_id, package_id, capacitance, stock)
          WHERE capacitance IS NOT NULL`);
  db.run(`CREATE INDEX parts_filter_mosfet
            ON parts(category_id, vdss, rds_on, power_dissipation, id_cont, stock)
          WHERE vdss IS NOT NULL`);
  db.run(`CREATE INDEX parts_filter_mosfet_pkg
            ON parts(category_id, package_id, vdss, rds_on, stock)
          WHERE vdss IS NOT NULL`);
  db.run(`CREATE INDEX parts_filter_inductance
            ON parts(category_id, inductance, stock)
          WHERE inductance IS NOT NULL`);
  db.run(`CREATE INDEX parts_filter_inductance_pkg
            ON parts(category_id, package_id, inductance, stock)
          WHERE inductance IS NOT NULL`);
}

/**
 * Build the parts_fts INSERT...SELECT SQL. Body is identical for the full
 * rebuild (no filter) and the chunked incremental refresh (`WHERE p.lcsc IN
 * (?,?,…)`). Centralised so the column list and JOIN structure can never
 * drift between the two paths.
 */
function ftsInsertSql(whereClause = ""): string {
  return `
    INSERT INTO parts_fts(rowid, mpn, manufacturer, description, attrs_text)
    SELECT p.lcsc,
           p.mpn,
           m.name,
           COALESCE(p.description, '') || ' ' || c.category || ' ' || c.subcategory
             || ' ' || COALESCE(pk.name, ''),
           COALESCE((SELECT GROUP_CONCAT(value, ' ') FROM json_each(p.attrs)), '')
      FROM parts p
      JOIN manufacturers m ON m.id = p.manufacturer_id
      JOIN categories    c ON c.id = p.category_id
      LEFT JOIN packages pk ON pk.id = p.package_id
    ${whereClause}
  `;
}

/**
 * Create + populate parts_fts. Four weighted columns (mpn × 10, manufacturer
 * × 3, description × 1, attrs_text × 1) under bm25(); detail='full' (default)
 * enables NEAR + phrase queries; tokenize='porter unicode61' chains Porter
 * stemming over unicode61 normalisation so "Op Amps" / "Op Amp" / "op-amp"
 * collide on the same stem. Hyphens still need quoting at query time
 * (tools-search.ts wraps any meta-char-bearing token in double quotes).
 *
 * A `prefix='2 3 4'` persistent prefix index was tested and dropped — added
 * 155 MB while the sanitiser auto-prefixes MPN-shaped tokens at length ≥4
 * (so `NE5532*`, `STM32F4*` are 5-7 char prefixes outside the 2-4 range)
 * and FTS5's regular-index range scan already runs sub-ms on these.
 */
function buildFtsTable(db: import("bun:sqlite").Database): void {
  db.run(`CREATE VIRTUAL TABLE parts_fts USING fts5(
    mpn,
    manufacturer,
    description,
    attrs_text,
    content='',
    contentless_delete=1,
    tokenize='porter unicode61'
  )`);
  db.run(ftsInsertSql());
}

async function buildFromFeed(): Promise<void> {
  mkdirSync(CACHE_DIR, { recursive: true });

  log(`fetching manifest: ${MANIFEST_URL}`);
  const manifest = manifestSchema.parse(await getJson<unknown>(MANIFEST_URL));
  log(`  v${manifest.version}, ${manifest.totalComponents.toLocaleString()} components, ${manifest.categories.length} categories, built ${manifest.created}`);

  log(`fetching attributes LUT: ${manifest.attributesLut}`);
  const lutRaw = await getGzJson<unknown[]>(`${BASE_URL}/${manifest.attributesLut}`);
  // Type-assert — the LUT is internally consistent (machine-generated by yaqwsx
  // from a single SQLite source); per-row Zod parse over 250 K entries would
  // dominate wall-clock for zero defensive value.
  const lut = lutRaw as ReadonlyArray<LutEntry>;
  log(`  ${lut.length.toLocaleString()} attribute entries`);

  // Flatten manifest → list of (cat, subcat, shard) shards. Same (cat, subcat)
  // pair sometimes has multiple shards; preserve them all.
  const shardWork: Array<{ category: string; subcategory: string; shard: string }> = [];
  for (const cat of manifest.categories) {
    for (const shard of cat.shards) {
      shardWork.push({ category: cat.category, subcategory: cat.subcategory, shard });
    }
  }
  log(`  ${shardWork.length} component shards to fetch`);

  rmSync(BUILD_SQLITE, { force: true });
  const db = new Database(BUILD_SQLITE, { create: true, strict: true });
  try {
    setBuildPragmas(db);
    createBuildSchema(db);

    const ids = new PartIdResolver(db, { prime: false });
    const insPart = db.prepare(partsInsertSql("ignore"));
    const attrUnits = new AttrUnitUpserter(db.prepare(ATTR_UNITS_UPSERT_SQL));

    let partsInserted = 0;
    let attrsInserted = 0;
    let discontinued = 0;
    let skipped = 0;
    const t0 = Date.now();

    /**
     * Insert one shard's components. Wrapped in a transaction for write
     * batching; called once per shard (~1300 transactions total).
     */
    const processShard = db.transaction((category: string, subcategory: string, idx: ShardHeader, rows: ComponentTuple[]) => {
      const categoryId = ids.categoryId(category, subcategory);
      for (const row of rows) {
        const decoded = decodeRow(row, idx, lut, EMPTY_TYPED_COLS);
        if ("skip" in decoded) {
          if (decoded.skip === "discontinued") discontinued++;
          else skipped++;
          continue;
        }
        attrUnits.ingest(decoded.attrEvents);
        const result = insPart.run(partBindParams(decoded, categoryId, ids));
        if (result.changes === 0) { skipped++; continue; } // duplicate LCSC
        partsInserted++;
        attrsInserted += decoded.attrEvents.length;
      }
    });

    log(`downloading + processing ${shardWork.length} shards (concurrency ${FETCH_CONCURRENCY})`);
    let done = 0;
    let shardErrors = 0;
    await pool(shardWork, FETCH_CONCURRENCY, async (w) => {
      try {
        const records = await getJsonlGz(`${BASE_URL}/${w.shard}`);
        if (records.length < 2) { done++; return; } // header + zero components
        const header = shardHeaderSchema.parse(records[0]);
        processShard(w.category, w.subcategory, header, records.slice(1) as ComponentTuple[]);
      } catch (err) {
        // Per-shard isolation: a malformed shard or transient HTTP error
        // shouldn't abort the whole 1297-shard build. Log and continue.
        shardErrors++;
        log(`  WARN shard ${w.shard}: ${err instanceof Error ? err.message : String(err)}`);
      }
      done++;
      if (done % 100 === 0) log(`  ${done}/${shardWork.length} shards processed, ${partsInserted.toLocaleString()} parts, ${attrsInserted.toLocaleString()} attrs`);
    });
    if (shardErrors > 0) log(`  ${shardErrors} shard error(s) — see WARN lines above`);
    log(`fetched + transformed in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    log(`  kept     : ${partsInserted.toLocaleString()} parts, ${attrsInserted.toLocaleString()} attrs`);
    log(`  dropped  : ${discontinued.toLocaleString()} discontinued, ${skipped.toLocaleString()} other (missing mfr/stock/lcsc)`);

    log("creating indexes");
    const t1 = Date.now();
    createBuildIndexes(db);
    log(`  indexes in ${((Date.now() - t1) / 1000).toFixed(1)}s`);

    log("populating category_attrs / category_attr_stats");
    const tCs = Date.now();
    const { statsRows } = populateCategoryStats(db);
    log(`  category aggregates (${statsRows} stat rows) in ${((Date.now() - tCs) / 1000).toFixed(1)}s`);

    log("building FTS5");
    const t2 = Date.now();
    buildFtsTable(db);
    log(`  FTS5 in ${((Date.now() - t2) / 1000).toFixed(1)}s`);

    // Build a {shardName: sha256} object from manifest.files for incremental
    // refresh diffing. Includes the LUT hash too (a LUT change means
    // attribute IDs may have shifted globally → must full-rebuild).
    const shardHashes: Record<string, string> = {};
    for (const [name, file] of Object.entries(manifest.files)) {
      shardHashes[name] = file.sha256;
    }

    // ANALYZE captures table + index cardinality / distribution into
    // sqlite_stat1 — the query planner uses these to pick the most
    // selective index when multiple typed-col partial indexes are
    // candidates for a multi-axis filter. Run it AFTER all data + indexes
    // are in so the stats reflect the final shape.
    log("ANALYZE (planner statistics)");
    const tAn = Date.now();
    db.run("ANALYZE");
    log(`  ANALYZE in ${((Date.now() - tAn) / 1000).toFixed(1)}s`);

    // Store build-time metadata (source timestamp, part count, etc.)
    const insMeta = db.prepare(`INSERT INTO meta(key, value) VALUES (?, ?)`);
    insMeta.run("source", "yaqwsx/jlcparts");
    insMeta.run("source_created", manifest.created);
    insMeta.run("feed_version", `v${manifest.version}`);
    insMeta.run("schema_version", SCHEMA_VERSION);
    insMeta.run("built_at", new Date().toISOString());
    insMeta.run("parts_count", String(partsInserted));
    insMeta.run("attrs_count", String(attrsInserted));
    insMeta.run("shard_hashes", JSON.stringify(shardHashes));
  } finally {
    db.close();
  }

  log(`VACUUM INTO ${OUT_SQLITE}`);
  rmSync(OUT_SQLITE, { force: true });
  const db2 = new Database(BUILD_SQLITE, { strict: true });
  try {
    db2.run(`VACUUM INTO '${OUT_SQLITE.replace(/'/g, "''")}'`);
  } finally {
    db2.close();
  }
  rmSync(BUILD_SQLITE);
  // WAL mode on the runtime DB is intentionally NOT set here. Bun's readonly
  // open requires the -wal/-shm sidecar files to exist; a clean
  // checkpoint+close at refresh time removes them, so a subsequent readonly
  // handle (search/help) would fail with SQLITE_CANTOPEN. WAL becomes
  // necessary once an incremental-refresh path needs concurrent writes
  // alongside the long-lived MCP read handle.
}

/* ---------- incremental refresh ---------- */

/**
 * Diff the manifest's per-shard SHA256s against `meta.shard_hashes` and apply
 * only the changed shards to the existing cache, in WAL mode and one
 * transaction. Readers (MCP server processes) see the pre-COMMIT snapshot
 * throughout, then transparently pick up the new state on their next
 * autocommit query.
 *
 * Falls back to `buildFromFeed()` (full rebuild) when:
 *  - the cache file is missing (first-run);
 *  - `meta.schema_version` doesn't match the running code's `SCHEMA_VERSION`;
 *  - `attributes-lut.json.gz` SHA changed (LUT shifts attribute IDs globally,
 *    so any cached attrIds are invalid).
 *
 * Returns "ok" on success, "fall-back-to-full" when a full build is needed.
 */
async function buildIncremental(): Promise<"ok" | "fall-back-to-full"> {
  if (!existsSync(OUT_SQLITE)) {
    log("no existing cache — running full rebuild");
    return "fall-back-to-full";
  }

  // Read existing meta into memory and close the probe handle. We don't hold
  // a reader open across the manifest fetch — MCP servers may be querying.
  const probe = new Database(OUT_SQLITE, { readonly: true, strict: true });
  let existingMeta: Record<string, string>;
  try {
    existingMeta = Object.fromEntries(
      (probe.query<{ key: string; value: string }, []>(`SELECT key, value FROM meta`).all())
        .map((r) => [r.key, r.value]),
    );
  } finally { probe.close(false); }

  if (existingMeta.schema_version !== SCHEMA_VERSION) {
    log(`schema_version mismatch (cache='${existingMeta.schema_version}', code='${SCHEMA_VERSION}') — running full rebuild`);
    return "fall-back-to-full";
  }

  // Feed-version guard: the v4 migration consolidated the category taxonomy,
  // so an incremental merge into a cache built from an older feed would leave
  // stale vendor-bucket category rows (and their parts) lingering as
  // duplicates. The LUT-sha check below would force a full rebuild anyway in
  // practice; this makes it deterministic rather than incidental.
  if (existingMeta.feed_version !== "v4") {
    log(`feed_version mismatch (cache='${existingMeta.feed_version}', code='v4') — running full rebuild`);
    return "fall-back-to-full";
  }

  log(`fetching manifest: ${MANIFEST_URL}`);
  const manifest = manifestSchema.parse(await getJson<unknown>(MANIFEST_URL));

  const existingHashes = JSON.parse(existingMeta.shard_hashes ?? "{}") as Record<string, string>;
  const newHashes: Record<string, string> = {};
  for (const [name, file] of Object.entries(manifest.files)) newHashes[name] = file.sha256;

  // LUT churn invalidates attribute IDs across every shard — only --full is safe.
  const lutOld = existingHashes[manifest.attributesLut];
  const lutNew = newHashes[manifest.attributesLut];
  if (lutOld && lutNew !== lutOld) {
    log(`attributes-lut SHA changed (${lutOld.slice(0, 8)} → ${lutNew.slice(0, 8)}) — running full rebuild`);
    return "fall-back-to-full";
  }

  const changedShards: Array<{ category: string; subcategory: string; shard: string }> = [];
  for (const cat of manifest.categories) {
    for (const shard of cat.shards) {
      if (newHashes[shard] !== existingHashes[shard]) {
        changedShards.push({ category: cat.category, subcategory: cat.subcategory, shard });
      }
    }
  }

  const totalShards = manifest.categories.reduce((n, c) => n + c.shards.length, 0);
  log(`feed v${manifest.version}, built ${manifest.created}; ${changedShards.length}/${totalShards} shards changed`);

  if (changedShards.length === 0) {
    // Still bump source_created/built_at so freshness signals advance.
    log("no shard content changes — refreshing freshness metadata only");
    const db = new Database(OUT_SQLITE, { strict: true });
    try {
      db.run("PRAGMA journal_mode = WAL");
      db.transaction(() => {
        const upd = db.prepare(`UPDATE meta SET value = ? WHERE key = ?`);
        upd.run(manifest.created, "source_created");
        upd.run(new Date().toISOString(), "built_at");
        upd.run(JSON.stringify(newHashes), "shard_hashes");
      }).immediate();
      db.run("PRAGMA wal_checkpoint(TRUNCATE)");
    } finally { db.close(false); }
    return "ok";
  }

  log(`fetching attributes LUT`);
  const lut = (await getGzJson<unknown[]>(`${BASE_URL}/${manifest.attributesLut}`)) as ReadonlyArray<LutEntry>;
  log(`  ${lut.length.toLocaleString()} attribute entries`);

  log(`fetching ${changedShards.length} changed shards (concurrency ${FETCH_CONCURRENCY})`);
  const tFetch = Date.now();
  type FetchedShard = { category: string; subcategory: string; shard: string; records: unknown[] };
  const fetchResults = await pool(changedShards, FETCH_CONCURRENCY, async (w): Promise<FetchedShard | null> => {
    try {
      const records = await getJsonlGz(`${BASE_URL}/${w.shard}`);
      return { ...w, records };
    } catch (err) {
      log(`  WARN ${w.shard}: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
  });
  const fetched = fetchResults.filter((r): r is FetchedShard => r !== null);
  log(`  fetched ${fetched.length}/${changedShards.length} shards in ${((Date.now() - tFetch) / 1000).toFixed(1)}s`);
  if (fetched.length === 0) {
    log("no shards successfully fetched — leaving cache as-is");
    return "ok";
  }

  const db = new Database(OUT_SQLITE, { strict: true });
  try {
    // WAL is the whole point of the incremental path: writers and readers
    // coexist via SQLite's MVCC. Readers hold a snapshot of the committed
    // state; the writer's BEGIN IMMEDIATE / COMMIT becomes visible only on
    // each reader's next autocommit query.
    db.run("PRAGMA journal_mode = WAL");
    db.run("PRAGMA foreign_keys = ON");
    db.run("PRAGMA cache_size = -65536");
    db.run("PRAGMA temp_store = MEMORY");

    const ids = new PartIdResolver(db, { prime: true });
    const upsertPart = db.prepare(partsInsertSql("upsert"));
    const attrUnits = new AttrUnitUpserter(db.prepare(ATTR_UNITS_UPSERT_SQL));
    // Predicated on category_id so a part that moved categories (its old
    // shard now omits it, its new shard upserts it with a new category_id)
    // isn't double-deleted.
    const delPart = db.prepare(`DELETE FROM parts WHERE lcsc = ? AND category_id = ?`);

    let upserted = 0, deleted = 0, discontinued = 0, skipped = 0;
    const upsertedLcscs = new Set<number>();
    // Per-categoryId state that must be accumulated across multiple shards
    // (a single (cat, subcat) pair often has 2-3 shards in the manifest).
    // existing: snapshot of LCSCs in this category at refresh start.
    // accepted: LCSCs that survive decodeRow across all shards in this cat.
    const existingByCat = new Map<number, Set<number>>();
    const acceptedByCat = new Map<number, Set<number>>();

    log(`applying ${fetched.length} shard updates in WAL transaction`);
    const tApply = Date.now();
    let totalParts = 0;
    db.transaction(() => {
      for (const shardData of fetched) {
        if (shardData.records.length < 2) continue;
        const header = shardHeaderSchema.parse(shardData.records[0]);
        const dataRows = shardData.records.slice(1) as ComponentTuple[];
        const categoryId = ids.categoryId(shardData.category, shardData.subcategory);

        if (!existingByCat.has(categoryId)) {
          const existing = new Set<number>();
          for (const r of db.query<{ lcsc: number }, [number]>(
            `SELECT lcsc FROM parts WHERE category_id = ?`,
          ).all(categoryId)) existing.add(r.lcsc);
          existingByCat.set(categoryId, existing);
          acceptedByCat.set(categoryId, new Set<number>());
        }
        const accepted = acceptedByCat.get(categoryId)!;

        for (const row of dataRows) {
          const decoded = decodeRow(row, header, lut, EMPTY_TYPED_COLS);
          if ("skip" in decoded) {
            if (decoded.skip === "discontinued") discontinued++;
            else skipped++;
            continue;
          }
          accepted.add(decoded.lcsc);
          attrUnits.ingest(decoded.attrEvents);
          upsertPart.run(partBindParams(decoded, categoryId, ids));
          upsertedLcscs.add(decoded.lcsc);
          upserted++;
        }
      }

      // Delete pass after every shard's UPSERTs. For each touched category:
      // anything in `existing` not in `accepted` dropped out of yaqwsx's
      // catalog (low stock, discontinued, moved to another category, etc.).
      // DELETE is predicated on category_id so a moved part that's already
      // been UPSERTed under a new category isn't affected.
      for (const [categoryId, existing] of existingByCat) {
        const accepted = acceptedByCat.get(categoryId)!;
        for (const lcsc of existing) {
          if (!accepted.has(lcsc)) {
            delPart.run(lcsc, categoryId);
            deleted++;
          }
        }
      }
      const affectedCategoryIds = new Set(existingByCat.keys());

      // FTS5 has no UPSERT semantics — DELETE+INSERT is the canonical pattern
      // (fts5.html §6). Chunked to stay well under SQLite's 999-parameter limit.
      const lcscList = [...upsertedLcscs];
      const CHUNK = 500;
      for (let i = 0; i < lcscList.length; i += CHUNK) {
        const chunk = lcscList.slice(i, i + CHUNK);
        const ph = chunk.map(() => "?").join(",");
        db.query(`DELETE FROM parts_fts WHERE rowid IN (${ph})`).run(...chunk);
        db.query(ftsInsertSql(`WHERE p.lcsc IN (${ph})`)).run(...chunk);
      }

      if (affectedCategoryIds.size > 0) {
        // Aggregates are read on every search_help call — staleness here is
        // user-visible, so rebuild for every affected category every time.
        populateCategoryStats(db, { categoryIds: [...affectedCategoryIds] });
      }

      // Sanity check: aborts (via thrown Error → db.transaction ROLLBACK)
      // if an upstream regression caused massive deletions.
      totalParts = (db.query<{ n: number }, []>(`SELECT COUNT(*) AS n FROM parts`).get() ?? { n: 0 }).n;
      const beforeParts = parseInt(existingMeta.parts_count ?? "0", 10);
      if (beforeParts > 0 && totalParts < beforeParts * 0.5) {
        throw new Error(`sanity check failed: parts ${beforeParts} → ${totalParts} (>50% drop) — rolling back`);
      }

      const upd = db.prepare(`UPDATE meta SET value = ? WHERE key = ?`);
      upd.run(manifest.created, "source_created");
      upd.run(new Date().toISOString(), "built_at");
      upd.run(String(totalParts), "parts_count");
      upd.run(JSON.stringify(newHashes), "shard_hashes");
    }).immediate();
    log(`COMMIT: upserted=${upserted} deleted=${deleted} skipped=${skipped} discontinued=${discontinued} (total ${totalParts.toLocaleString()} parts) in ${((Date.now() - tApply) / 1000).toFixed(1)}s`);

    // Outside the write transaction: refresh planner stats and bound WAL
    // file size so the on-disk -wal sidecar doesn't grow unboundedly across
    // many incremental refreshes.
    db.run("ANALYZE");
    db.run("PRAGMA wal_checkpoint(TRUNCATE)");
  } finally { db.close(false); }

  return "ok";
}

function report(): void {
  const db = new Database(OUT_SQLITE, { readonly: true, strict: true });
  try {
    const meta = Object.fromEntries((db.query(`SELECT key, value FROM meta`).all() as Array<{ key: string; value: string }>).map((r) => [r.key, r.value]));
    const parts = (db.query<{ n: number }, []>(`SELECT COUNT(*) AS n FROM parts`).get() ?? { n: 0 }).n;
    const distinctNames = (db.query<{ n: number }, []>(`SELECT COUNT(*) AS n FROM attr_units`).get() ?? { n: 0 }).n;
    log(`\nDONE`);
    log(`  ${OUT_SQLITE}`);
    log(`  size        : ${human(statSync(OUT_SQLITE).size)}`);
    log(`  parts       : ${parts.toLocaleString()}`);
    log(`  attr names  : ${distinctNames.toLocaleString()} distinct (in attr_units)`);
    log(`  source      : ${meta.source_created} (feed ${meta.feed_version})`);
  } finally { db.close(); }
}

async function main(): Promise<void> {
  const incremental = process.argv.slice(2).includes(INCREMENTAL_FLAG);
  // Default is full rebuild — `bun run jlc-refresh` keeps that. The
  // refresh-trigger module always passes --incremental.
  try {
    if (incremental) {
      const result = await buildIncremental();
      if (result === "fall-back-to-full") await buildFromFeed();
    } else {
      await buildFromFeed();
    }
    report();
  } finally {
    // Lockfile lifecycle is tied to this process: clean exit, error exit,
    // or any throw — always cleared, freeing the next session to schedule
    // another refresh.
    const lockPath = process.env[LOCK_ENV_VAR];
    if (lockPath) {
      try { rmSync(lockPath, { force: true }); } catch {}
    }
  }
}

if (import.meta.main) {
  main().catch((e) => {
    console.error("[jlc-refresh] FAILED:", e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
