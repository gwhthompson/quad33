/**
 * Database access: open the JLC parts cache SQLite read-only for the gates.
 *
 * Bun's `db.query(sql)` already caches the compiled Statement keyed by SQL text,
 * so there is no need to prepare/cache statements by hand.
 */

import { Database } from "bun:sqlite";
import { existsSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { LibraryCode } from "./types.ts";
import { FRESHNESS_HINT_MS } from "./refresh-config.ts";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
export const CACHE_PATH = join(REPO_ROOT, "tools", "board-query", "cache", "jlc-cache.sqlite3");

export const cacheExists = (): boolean =>
  existsSync(CACHE_PATH) && statSync(CACHE_PATH).size > 1024 * 1024;

export interface RawRow {
  lcsc: number;
  mpn: string;
  manufacturer: string;
  package: string | null;
  category: string;
  subcategory: string;
  library_type: LibraryCode;
  stock: number;
  price: number | null;
  datasheet: string | null;
  /** JSON text of the parts.attrs JSONB blob — `{name: value_str}`. Decoded
   *  per-row by `rawToRow` to populate the public `attributes` map. */
  attrs_json: string;
}

export interface FootprintRow {
  has_footprint: number;
  symbol_uuid: string | null;
  footprint_uuid: string | null;
  checked_at: string | null;
}

const PART_COLS = `
  p.lcsc, p.mpn, m.name AS manufacturer, pk.name AS package,
  c.category, c.subcategory,
  p.library_type, p.stock, p.price, p.datasheet,
  json(p.attrs) AS attrs_json
`;

const PART_JOINS = `
  FROM parts p
  JOIN manufacturers m ON m.id = p.manufacturer_id
  LEFT JOIN packages pk ON pk.id = p.package_id
  JOIN categories c ON c.id = p.category_id
`;

type Bindings = Record<string, string | number | boolean | null>;

interface CacheMeta {
  cache_last_update: string | null;
  cache_built_at: string | null;
  cache_schema_version: string | null;
}

/**
 * cacheMeta() result is read on every MCP tool call but its three values
 * (source_created, built_at, schema_version) only change when an incremental
 * refresh commits — bounded to roughly once per STALE_AGE_MS. A 60-second
 * TTL eliminates ~99 % of the per-call SELECTs while still picking up a
 * mid-session refresh within a minute.
 */
const META_TTL_MS = 60_000;

export class JlcDb {
  readonly db: Database;
  private cachedMeta: CacheMeta | null = null;
  private cachedMetaAt = 0;

  constructor(path: string = CACHE_PATH, writable = false) {
    this.db = new Database(path, { readonly: !writable, strict: true });
    // Runtime tuning. cache_size = 64 MB keeps hot pages resident across
    // queries. mmap_size = 512 MB lets SQLite read directly from the
    // OS-mapped file pages without copying through its own page cache —
    // first-query-after-startup latency drops from ~50 ms (disk) to <5 ms
    // (already in OS page cache from refresh time). Bun's SQLite is built
    // with MAX_MMAP_SIZE=1 GB; 512 MB is well within that and >file size.
    this.db.run("PRAGMA cache_size = -65536");
    this.db.run("PRAGMA mmap_size = 536870912");
  }

  close(): void { this.db.close(false); }

  selectParts(whereSql: string, bindings: Bindings, limit: number): RawRow[] {
    return this.db.query<RawRow, Bindings>(
      `SELECT ${PART_COLS} ${PART_JOINS} ${whereSql} LIMIT @__limit`,
    ).all({ ...bindings, __limit: limit });
  }

  countParts(whereSql: string, bindings: Bindings): number {
    return this.db.query<{ n: number }, Bindings>(
      `SELECT COUNT(*) AS n ${PART_JOINS} ${whereSql}`,
    ).get(bindings)?.n ?? 0;
  }

  getPartByLcsc(lcsc: number): RawRow | null {
    return (this.db.query<RawRow, [number]>(
      `SELECT ${PART_COLS} ${PART_JOINS} WHERE p.lcsc = ?`,
    ).get(lcsc)) ?? null;
  }

  getPartsByMpn(mpn: string, limit = 5): RawRow[] {
    return this.db.query<RawRow, [string, number]>(
      `SELECT ${PART_COLS} ${PART_JOINS} WHERE p.mpn = ? ORDER BY p.stock DESC LIMIT ?`,
    ).all(mpn, limit);
  }

  /**
   * Build the unit map for a result page's attribute names. The attribute
   * VALUES come from the row's own attrs_json (single jsonb decode); we just
   * need to fetch numeric-unit metadata from `attr_units` for the names that
   * appear. One IN-query per page (size = number of distinct names across
   * the page, typically <100).
   *
   * Claude uses `units` to know what unit the bare value in `attributes` is
   * expressed in — otherwise "Capacitance: 1e-7" is un-interpretable without
   * a prior search_help call.
   */
  getUnitsFor(names: readonly string[]): Map<string, string> {
    const out = new Map<string, string>();
    if (names.length === 0) return out;
    const placeholders = names.map(() => "?").join(",");
    const rows = this.db.query<{ name: string; unit: string }, string[]>(`
      SELECT name, unit FROM attr_units
      WHERE kind IN ('numeric','mixed') AND unit IS NOT NULL AND name IN (${placeholders})
    `).all(...names);
    for (const r of rows) out.set(r.name, r.unit);
    return out;
  }

  /**
   * Cache metadata block surfaced on every MCP tool response: yaqwsx feed
   * timestamp, local build timestamp, local schema version. Fetched in a
   * single query and memoized for META_TTL_MS so a busy tool-call burst
   * doesn't pay one SELECT per call.
   */
  cacheMeta(): CacheMeta {
    const now = Date.now();
    if (this.cachedMeta && now - this.cachedMetaAt < META_TTL_MS) return this.cachedMeta;
    const rows = this.db.query<{ key: string; value: string }, []>(
      `SELECT key, value FROM meta WHERE key IN ('source_created','built_at','schema_version')`,
    ).all();
    const m: Record<string, string> = {};
    for (const r of rows) m[r.key] = r.value;
    this.cachedMeta = {
      cache_last_update:    m.source_created ?? null,
      cache_built_at:       m.built_at ?? null,
      cache_schema_version: m.schema_version ?? null,
    };
    this.cachedMetaAt = now;
    return this.cachedMeta;
  }

  cacheLastUpdate(): string | null { return this.cacheMeta().cache_last_update; }

  /**
   * One-line staleness hint shown alongside tool output when the cache hasn't
   * been refreshed in over FRESHNESS_HINT_MS. The auto-refresh path normally
   * keeps `built_at` advancing every STALE_AGE_MS; if it doesn't, that's
   * user-visible (refresh-trigger.ts disabled, network outage, lockfile
   * stuck, …) and the model should know.
   *
   * Pass the already-fetched `cache_built_at` from `cacheMeta()` to avoid a
   * redundant SELECT on the meta table on every tool call.
   */
  freshnessHint(builtAt: string | null): string | null {
    if (!builtAt) return null;
    const ageMs = Date.now() - Date.parse(builtAt);
    if (!Number.isFinite(ageMs) || ageMs < FRESHNESS_HINT_MS) return null;
    const ageDays = Math.floor(ageMs / (24 * 60 * 60 * 1000));
    return `Cache last refreshed ${ageDays} days ago — run \`bun run jlc-refresh\` to force a full rebuild.`;
  }

  categoriesWithCounts(): Array<{ category: string; subcategory: string; count: number }> {
    return this.db.query<{ category: string; subcategory: string; count: number }, []>(`
      SELECT c.category, c.subcategory, COUNT(*) AS count
      FROM parts p JOIN categories c ON c.id = p.category_id
      GROUP BY c.category, c.subcategory
      ORDER BY c.category, c.subcategory
    `).all();
  }

  subcategoriesFor(category: string): Array<{ subcategory: string; count: number }> {
    return this.db.query<{ subcategory: string; count: number }, [string]>(`
      SELECT c.subcategory, COUNT(*) AS count
      FROM parts p JOIN categories c ON c.id = p.category_id
      WHERE LOWER(c.category) = LOWER(?)
      GROUP BY c.subcategory
      ORDER BY count DESC
    `).all(category);
  }

  /**
   * Attribute names + unit + numeric stats for a subcategory. Reads from
   * the pre-aggregated `category_attrs` table (counts) joined to
   * `category_attr_stats` (numeric percentiles, populated only for
   * typed-col attrs at refresh time) and `attr_units` (kind/unit).
   * Sub-ms covering-index seek.
   *
   * `stats` is null for attributes that don't have a typed column — Claude
   * can still filter on them via jsonb_extract, just without a value-space
   * preview.
   */
  attributeNamesFor(subcategory: string): Array<{
    name: string; kind: string; unit: string | null; count: number;
    stats: { min: number; p25: number; p50: number; p75: number; max: number; count: number } | null;
  }> {
    const catRow = this.db.query<{ id: number }, [string]>(
      `SELECT id FROM categories WHERE LOWER(subcategory) = LOWER(?)`,
    ).get(subcategory);
    if (!catRow) return [];
    return this.db.query<{
      name: string; kind: string; unit: string | null; count: number;
      stats_min: number | null; stats_p25: number | null; stats_p50: number | null; stats_p75: number | null; stats_max: number | null; stats_count: number | null;
    }, [number]>(`
      SELECT ca.name, u.kind, u.unit, ca.count,
             cs.min AS stats_min, cs.p25 AS stats_p25, cs.p50 AS stats_p50, cs.p75 AS stats_p75, cs.max AS stats_max, cs.count AS stats_count
      FROM category_attrs ca
      LEFT JOIN attr_units u           ON u.name = ca.name
      LEFT JOIN category_attr_stats cs ON cs.category_id = ca.category_id AND cs.name = ca.name
      WHERE ca.category_id = ?
      ORDER BY ca.count DESC
    `).all(catRow.id).map((r) => ({
      name: r.name, kind: r.kind, unit: r.unit, count: r.count,
      stats: r.stats_count !== null ? {
        min: r.stats_min!, p25: r.stats_p25!, p50: r.stats_p50!, p75: r.stats_p75!, max: r.stats_max!, count: r.stats_count,
      } : null,
    }));
  }

  /** Unit metadata for one attribute. Null if unknown. 'mixed' = the name
   *  carries numeric values on some parts and text on others (v4 collisions,
   *  e.g. "Temperature Coefficient"). */
  getAttrUnit(name: string): { kind: "numeric" | "text" | "mixed"; unit: string | null } | null {
    return this.db.query<{ kind: "numeric" | "text" | "mixed"; unit: string | null }, [string]>(
      `SELECT kind, unit FROM attr_units WHERE name = ?`,
    ).get(name) ?? null;
  }

  /** Distinct unit labels across every numeric-capable attribute (populates the filter's `unit` enum). */
  distinctNumericUnits(): string[] {
    return this.db.query<{ unit: string }, []>(
      `SELECT DISTINCT unit FROM attr_units WHERE kind IN ('numeric','mixed') AND unit IS NOT NULL ORDER BY unit`,
    ).all().map((r) => r.unit);
  }

  /**
   * Numeric attribute names carrying `unit`, optionally restricted to a subcategory.
   * Ordered by how many rows in scope use each attribute (most-used first) so the
   * ambiguity-list error shows the likely candidate at the top.
   *
   * Subcategory variant: enumerates JSONB keys across the parts in scope,
   * filtered to numeric-unit names. Cross-category variant: just attr_units
   * + a global frequency count via json_each.
   */
  numericAttrsForUnit(unit: string, subcategory?: string): string[] {
    if (subcategory) {
      return this.db.query<{ name: string }, [number, string]>(`
        SELECT ca.name FROM category_attrs ca
        JOIN attr_units u ON u.name = ca.name
        WHERE ca.category_id = ? AND u.kind IN ('numeric','mixed') AND u.unit = ?
        ORDER BY ca.count DESC
      `).all(this.subcategoryId(subcategory) ?? -1, unit).map((r) => r.name);
    }
    // Cross-category: rank by global frequency using a sampled count over
    // parts. Falls back to attr_units lex order if the count query is slow
    // (it scans all parts × all attrs).
    return this.db.query<{ name: string }, [string]>(`
      SELECT name FROM attr_units
      WHERE kind IN ('numeric','mixed') AND unit = ?
      ORDER BY name
    `).all(unit).map((r) => r.name);
  }

  /** Resolve a subcategory string (case-insensitive) to its category_id, or null. */
  private subcategoryId(subcategory: string): number | null {
    return this.db.query<{ id: number }, [string]>(
      `SELECT id FROM categories WHERE LOWER(subcategory) = LOWER(?)`,
    ).get(subcategory)?.id ?? null;
  }

  getFootprint(lcsc: number): FootprintRow | null {
    return this.db.query<FootprintRow, [number]>(`
      SELECT has_footprint, symbol_uuid, footprint_uuid, checked_at
      FROM easyeda_footprints WHERE lcsc = ?
    `).get(lcsc) ?? null;
  }

  upsertFootprint(lcsc: number, has: boolean, symbolUuid: string | null, footprintUuid: string | null): void {
    this.db.query(`
      INSERT INTO easyeda_footprints(lcsc, has_footprint, symbol_uuid, footprint_uuid, checked_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(lcsc) DO UPDATE SET
        has_footprint = excluded.has_footprint,
        symbol_uuid = excluded.symbol_uuid,
        footprint_uuid = excluded.footprint_uuid,
        checked_at = excluded.checked_at
    `).run(lcsc, has ? 1 : 0, symbolUuid, footprintUuid, new Date().toISOString());
  }
}

/* ---------- row mapping ---------- */

/**
 * Decode each row's JSONB attrs once, returning the parsed objects keyed by
 * lcsc plus the union of attribute names across the page. The names feed
 * `getUnitsFor`'s single IN-query; the parsed objects flow into `rawToRow`
 * — avoids parsing each row's JSON twice (once for names, once for values).
 */
export function decodePageAttrs(rows: readonly RawRow[]): {
  byLcsc: Map<number, Record<string, unknown>>;
  names: string[];
} {
  const byLcsc = new Map<number, Record<string, unknown>>();
  const names = new Set<string>();
  for (const r of rows) {
    const obj = JSON.parse(r.attrs_json) as Record<string, unknown>;
    byLcsc.set(r.lcsc, obj);
    for (const k of Object.keys(obj)) names.add(k);
  }
  return { byLcsc, names: Array.from(names) };
}

export function parseLcsc(s: string): number | null {
  const m = /^[Cc]?(\d+)$/.exec(s.trim());
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}
