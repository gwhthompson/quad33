#!/usr/bin/env bun
/**
 * bench.ts — JLC SQLite cache profiler / latency benchmark harness.
 *
 * Run after `bun run jlc-refresh` completes:
 *   bun run tools/board-query/jlc/bench.ts
 *
 * Captures: file size + page metrics, cardinality across all tables, distinct
 * attribute names, attrs-per-part distribution, top-20 attribute names by row
 * count, dbstat-driven storage breakdown, query plans + median/p95 latencies
 * for representative workloads (point lookup, multi-attr filter, FTS5 keyword,
 * search_help, long-tail JSONB filter).
 */

import { Database } from "bun:sqlite";
import { existsSync, statSync } from "node:fs";
import { CACHE_PATH } from "./db.ts";

if (!existsSync(CACHE_PATH)) {
  console.error(`Cache not found: ${CACHE_PATH}`);
  console.error("Run: bun run tools/board-query/jlc/refresh.ts");
  process.exit(1);
}

const fileSizeBytes = statSync(CACHE_PATH).size;
console.log(`\n=== FILE METRICS ===`);
console.log(`File: ${CACHE_PATH}`);
console.log(`Size: ${(fileSizeBytes / 1024 / 1024).toFixed(1)} MB  (${fileSizeBytes.toLocaleString()} bytes)`);

const db = new Database(CACHE_PATH, { readonly: true, strict: true });
db.run("PRAGMA cache_size = -65536");      // 256 MB page cache
db.run("PRAGMA mmap_size = 536870912");    // 512 MB mmap

/* ── 1. Page analysis ─────────────────────────────────────────────────────── */
console.log(`\n=== PAGE ANALYSIS ===`);
const pageSize = (db.query<{ page_size: number }, []>("PRAGMA page_size").get() as { page_size: number }).page_size;
const pageCount = (db.query<{ page_count: number }, []>("PRAGMA page_count").get() as { page_count: number }).page_count;
const freelistCount = (db.query<{ freelist_count: number }, []>("PRAGMA freelist_count").get() as { freelist_count: number }).freelist_count;
console.log(`page_size: ${pageSize} B   page_count: ${pageCount.toLocaleString()}   freelist: ${freelistCount}`);

/* ── 2. Cardinality ───────────────────────────────────────────────────────── */
console.log(`\n=== CARDINALITY ===`);
const tables = ["parts", "attr_units", "manufacturers", "categories", "packages", "easyeda_footprints", "meta"];
for (const t of tables) {
  try {
    const r = db.query<{ n: number }, []>(`SELECT COUNT(*) AS n FROM ${t}`).get()!;
    console.log(`  ${t.padEnd(22)} ${r.n.toLocaleString()}`);
  } catch (e) {
    console.log(`  ${t.padEnd(22)} (error: ${e})`);
  }
}

/* ── 3. Distinct attribute names + attrs-per-part stats from JSONB ────────── */
console.log(`\n=== ATTR NAMES (from attr_units) ===`);
const attrUnitCount = db.query<{ n: number }, []>(`SELECT COUNT(*) AS n FROM attr_units`).get()!;
console.log(`  attr_units rows:               ${attrUnitCount.n.toLocaleString()}`);

console.log(`\n=== ATTR COUNT PER PART (from JSONB key counts) ===`);
const attrStats = db.query<{ median: number; p95: number; avg: number; max: number }, []>(`
  WITH counts AS (SELECT (SELECT COUNT(*) FROM json_each(p.attrs)) AS n FROM parts p),
  ranked AS (SELECT n, ROW_NUMBER() OVER (ORDER BY n) AS rn, COUNT(*) OVER () AS total FROM counts)
  SELECT
    AVG(CASE WHEN rn = total/2 OR rn = total/2 + 1 THEN n ELSE NULL END)               AS median,
    AVG(CASE WHEN rn >= CAST(total*0.95 AS INTEGER) AND rn <= CAST(total*0.95 AS INTEGER) + 1 THEN n ELSE NULL END) AS p95,
    AVG(CAST(n AS REAL)) AS avg,
    MAX(n) AS max
  FROM ranked
`).get();
if (attrStats) {
  console.log(`  median: ${attrStats.median?.toFixed(1) ?? "n/a"}   p95: ${attrStats.p95?.toFixed(1) ?? "n/a"}   avg: ${attrStats.avg?.toFixed(1) ?? "n/a"}   max: ${attrStats.max}`);
}

console.log(`\n=== TOP 20 ATTR NAMES BY APPEARANCE COUNT (json_each scan) ===`);
const top20 = db.query<{ name: string; n: number }, []>(
  `SELECT je.key AS name, COUNT(*) AS n
     FROM parts p, json_each(p.attrs) je
   GROUP BY je.key ORDER BY n DESC LIMIT 20`,
).all();
for (const r of top20) {
  console.log(`  ${String(r.n).padStart(10)}  ${r.name}`);
}

/* ── 6. Storage breakdown via dbstat ──────────────────────────────────────── */
console.log(`\n=== STORAGE BREAKDOWN (dbstat) ===`);
try {
  const storageRows = db.query<{ name: string; bytes: number }, []>(
    `SELECT name, SUM(pgsize) AS bytes FROM dbstat GROUP BY name ORDER BY bytes DESC`,
  ).all();
  const totalBytes = storageRows.reduce((s, r) => s + r.bytes, 0);
  for (const r of storageRows) {
    const pct = ((r.bytes / totalBytes) * 100).toFixed(1);
    console.log(`  ${(r.bytes / 1024 / 1024).toFixed(1).padStart(8)} MB  (${pct.padStart(5)}%)  ${r.name}`);
  }
  console.log(`  ${"─".repeat(58)}`);
  console.log(`  ${(totalBytes / 1024 / 1024).toFixed(1).padStart(8)} MB  total in dbstat`);
} catch (e) {
  console.log(`  dbstat error: ${e}`);
}

/* ── 7. Benchmarking helpers ──────────────────────────────────────────────── */

function bench(label: string, fn: () => unknown, warmupRuns = 5, measuredRuns = 20): void {
  try {
    for (let i = 0; i < warmupRuns; i++) fn();
    const times: number[] = [];
    for (let i = 0; i < measuredRuns; i++) {
      const t0 = performance.now();
      fn();
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    const median = times[Math.floor(times.length / 2)];
    const p95 = times[Math.floor(times.length * 0.95)];
    const min = times[0];
    const max = times[times.length - 1];
    console.log(`  ${label}`);
    console.log(`    median ${median.toFixed(2)} ms   p95 ${p95.toFixed(2)} ms   min ${min.toFixed(2)} ms   max ${max.toFixed(2)} ms   (${measuredRuns} runs after ${warmupRuns} warmup)`);
  } catch (e) {
    console.log(`  ${label}`);
    console.log(`    FAILED: ${e instanceof Error ? e.message : String(e)}`);
  }
}

type Bind = string | number | boolean | null | bigint | Uint8Array;
function explain(label: string, sql: string, ...params: Bind[]): void {
  console.log(`  EQP: ${label}`);
  try {
    const rows = db.query<{ id: number; parent: number; notused: number; detail: string }, Bind[]>(
      `EXPLAIN QUERY PLAN ${sql}`,
    ).all(...params);
    for (const r of rows) {
      console.log(`    [${r.id}] parent=${r.parent} ${r.detail}`);
    }
  } catch (e) {
    console.log(`    error: ${e}`);
  }
}

console.log(`\n=== HOT-QUERY LATENCY (readonly, warm-cache) ===`);

/* Q1: getPartByLcsc — PK lookup */
const q1sql = `
  SELECT p.lcsc, p.mpn, m.name AS manufacturer, pk.name AS package,
         c.category, c.subcategory, p.library_type, p.stock, p.price, p.datasheet
  FROM parts p
  JOIN manufacturers m ON m.id = p.manufacturer_id
  LEFT JOIN packages pk ON pk.id = p.package_id
  JOIN categories c ON c.id = p.category_id
  WHERE p.lcsc = ?
`;
console.log(`\n[Q1] getPartByLcsc(2866278) — OPA2210IDRGR`);
explain("Q1", q1sql, 2866278);
bench("Q1 timing", () => db.query(q1sql).get(2866278));

/* Q2: 2-axis MOSFET filter using typed columns */
const q2sql = `
  SELECT p.lcsc, p.mpn, m.name AS manufacturer, pk.name AS package,
         c.category, c.subcategory, p.library_type, p.stock, p.price, p.datasheet
  FROM parts p
  JOIN manufacturers m ON m.id = p.manufacturer_id
  LEFT JOIN packages pk ON pk.id = p.package_id
  JOIN categories c ON c.id = p.category_id
  WHERE LOWER(c.subcategory) = 'mosfets'
    AND p.vdss >= 30
    AND p.rds_on <= 0.05
  ORDER BY p.stock DESC
  LIMIT 15
`;
console.log(`\n[Q2] MOSFET 2-axis filter (typed-column form)`);
explain("Q2", q2sql);
bench("Q2 timing", () => db.query(q2sql).all());

/* Q3: FTS5 keyword. The bench drives parts_fts directly (bypassing the
 * sanitizer in tools-search.ts), so a literal `op-amp` MATCH is parsed by
 * FTS5 as `op AND -col:amp` and crashes. Q3a uses the safe form; Q3b is
 * left in to exercise the failure path the production sanitizer prevents. */
const q3aSql = `SELECT rowid FROM parts_fts WHERE parts_fts MATCH 'low noise amplifier'`;
console.log(`\n[Q3a] FTS5 keyword 'low noise amplifier' (no hyphen)`);
explain("Q3a", q3aSql);
bench("Q3a timing", () => db.query(q3aSql).all());

const q3bSql = `SELECT rowid FROM parts_fts WHERE parts_fts MATCH 'low noise op-amp'`;
console.log(`\n[Q3b] FTS5 keyword 'low noise op-amp' (with hyphen — expected to fail under unicode61)`);
explain("Q3b", q3bSql);
bench("Q3b timing", () => db.query(q3bSql).all());

/* Q4: search_help via the precomputed category_attrs table (production path) */
const q4a = `SELECT id FROM categories WHERE LOWER(subcategory) = LOWER(?)`;
const q4b = `
  SELECT ca.name, u.kind, u.unit, ca.count
  FROM category_attrs ca
  LEFT JOIN attr_units u ON u.name = ca.name
  WHERE ca.category_id = ?
  ORDER BY ca.count DESC
`;
console.log(`\n[Q4] search_help on Chip Resistor - Surface Mount (category_attrs)`);
explain("Q4a", q4a, "Chip Resistor - Surface Mount");
const catRow = db.query<{ id: number }, [string]>(q4a).get("Chip Resistor - Surface Mount");
if (catRow) {
  explain("Q4b", q4b, catRow.id);
  bench("Q4 timing", () => {
    const r = db.query<{ id: number }, [string]>(q4a).get("Chip Resistor - Surface Mount");
    if (r) db.query(q4b).all(r.id);
  });
} else {
  console.log("  (subcategory not found in this build)");
}

/* Q5: 4-axis MOSFET filter via typed columns */
const q5sql = `
  SELECT p.lcsc, p.mpn, p.stock
  FROM parts p
  JOIN categories c ON c.id = p.category_id
  WHERE LOWER(c.subcategory) = 'mosfets'
    AND p.vdss >= 30
    AND p.rds_on <= 0.05
    AND p.power_dissipation >= 1
  ORDER BY p.stock DESC
  LIMIT 15
`;
console.log(`\n[Q5] 4-axis MOSFET filter (typed cols)`);
explain("Q5", q5sql);
bench("Q5 timing", () => db.query(q5sql).all());

/* Q6: long-tail attribute via jsonb_extract — represents the fallback path
 * for attributes not in the TYPED_COLS set. Subcategory-scoped. */
const q6sql = `
  SELECT p.lcsc, p.mpn, p.stock
  FROM parts p
  JOIN categories c ON c.id = p.category_id
  WHERE LOWER(c.subcategory) = 'mosfets'
    AND CAST(jsonb_extract(p.attrs, '$."Total power dissipation (Pd) (Max)"') AS REAL) >= 1
  ORDER BY p.stock DESC
  LIMIT 15
`;
console.log(`\n[Q6] long-tail attr via jsonb_extract (subcategory-scoped)`);
explain("Q6", q6sql);
bench("Q6 timing", () => db.query(q6sql).all());

db.close();
console.log(`\n=== DONE ===\n`);
