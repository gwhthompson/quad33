/**
 * tscircuit_jlc_search handler.
 *
 * Schema design:
 *   - Discriminated union on `kind: "numeric" | "text"`.
 *   - Numeric filters are keyed by `unit` (physical quantity enum, 6 values
 *     populated from the live DB at registration). The server resolves
 *     (subcategory, unit) → attribute name; `name` is only required to
 *     disambiguate in the ~11% of cases where a subcategory has multiple
 *     attrs for the same unit (e.g. inductors: Rated current vs Saturation
 *     current). When ambiguous the server returns `isError: true` with the
 *     candidate list, letting the model self-correct (MCP SEP-1303).
 *   - Text filters keep `name` as the primary key — strings/enums like
 *     "Temperature coefficient: X7R" have no universal quantity.
 *   - `category` / `subcategory` enums populated from the live DB; Claude
 *     discovers exact names via search_help.
 */

import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { JlcDb, cacheExists, rawToRow, decodePageAttrs, CACHE_PATH } from "./db.ts";
import type { RawRow } from "./db.ts";
import { TYPED_COLS } from "./typed-cols.ts";
import {
  searchOutputSchema,
  jlcTwoBlock,
  jlcTextError,
  type SearchOutput,
} from "./schemas.ts";
import { projectSearchOutput } from "./projections.ts";
import { maybeTriggerRefresh } from "./refresh-trigger.ts";

/**
 * Build a JSONB path expression for an attribute name.
 *
 * SQLite JSON path syntax: `$."key"` for keys with spaces/parens/punctuation;
 * embedded double-quote becomes `""`. Examples:
 *   "Capacitance"                       → $.Capacitance
 *   "Drain source voltage (vdss)"       → $."Drain source voltage (vdss)"
 *   'foo"bar'                           → $."foo""bar"
 */
function jsonPath(name: string): string {
  return `$."${name.replace(/"/g, '""')}"`;
}

/**
 * Sanitise a user-provided FTS5 query string.
 *
 * FTS5 has a small DSL where `-`, `:`, `+`, `(`, `)`, `^` and `"` carry
 * meaning. Two transforms:
 *
 * 1. Wrap meta-char-bearing tokens in double quotes (phrase syntax). The
 *    most common breakage is `-`: `op-amp` parses as `op AND -col:amp` and
 *    errors with "no such column: amp". `"op-amp"` parses as a phrase and
 *    matches via the porter+unicode61 tokenisation (op + amp).
 *
 * 2. Auto-append `*` to tokens that look like MPN identifiers
 *    (alphanumeric, contains a digit, length >= 4). Catches the common
 *    case where users type `NE5532` expecting it to find `NE5532DR` —
 *    porter stemming doesn't help with MPN suffixes; substring matching
 *    via prefix wildcard does. Pure words ("amplifier", "noise") and
 *    short tokens are left alone.
 *
 * Already-quoted tokens, column filters (`mpn:OPA2210IDRGR`), and tokens
 * the caller already prefixed (`STM32F4*`) round-trip unchanged.
 */
const FTS_WHITESPACE = /\s+/;
const FTS_META_CHARS = /[-+()^]/;
const FTS_MPN_SHAPED = /^[A-Za-z0-9_]+$/;
const FTS_HAS_DIGIT = /\d/;

function sanitizeFtsQuery(q: string): string {
  return q.split(FTS_WHITESPACE).map((tok) => {
    if (!tok) return "";
    if (tok.includes('"')) return tok;          // already-quoted
    if (tok.endsWith("*")) return tok;           // already a prefix wildcard
    const colonIdx = tok.indexOf(":");
    const head = colonIdx >= 0 ? tok.slice(0, colonIdx + 1) : "";
    const tail = colonIdx >= 0 ? tok.slice(colonIdx + 1) : tok;
    if (!tail) return tok;
    if (FTS_META_CHARS.test(tail)) return `${head}"${tail}"`;
    if (FTS_MPN_SHAPED.test(tail) && FTS_HAS_DIGIT.test(tail) && tail.length >= 4) {
      return `${head}${tail}*`;
    }
    return tok;
  }).filter(Boolean).join(" ");
}

/* ---------- schema ---------- */

/** Build the Zod input schema, populating runtime enums from the live DB. */
function buildInputSchema(db: JlcDb) {
  const cats = db.categoriesWithCounts();
  const categoryValues = [...new Set(cats.map((c) => c.category))].sort();
  const subcategoryValues = [...new Set(cats.map((c) => c.subcategory))].sort();
  const units = db.distinctNumericUnits();

  const filterSchema = z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("numeric"),
      unit: z.enum(units as [string, ...string[]]).describe("Physical quantity. Server resolves it to the single matching attr for the subcategory, or errors with candidates if ambiguous."),
      op: z.enum(["=", ">=", "<=", ">", "<"]),
      value: z.number().describe("In the SI base unit (F, V, A, Ω, H, Hz). 100nF → 1e-7."),
      name: z.string().optional().describe("Attribute name. Only required when the server reports ambiguity."),
    }),
    z.object({
      kind: z.literal("text"),
      name: z.string().describe("String/enum attribute name from search_help."),
      value: z.string().describe("Exact match, e.g. 'X7R'."),
    }),
  ]);

  const categoryEnum = z.enum(categoryValues as [string, ...string[]]);
  const subcategoryEnum = z.enum(subcategoryValues as [string, ...string[]]);

  return {
    query: z.string().optional().describe("FTS5 keyword (use '*' for prefix, e.g. 'STM32*')."),
    category: z.union([categoryEnum, z.array(categoryEnum)]).optional().describe(
      "OR-logic list (or single value) of categories. Feed v4 consolidated most vendor/variant buckets into a canonical taxonomy (~54 top-level categories), so a single category usually suffices; OR-lists remain supported.",
    ),
    subcategory: z.union([subcategoryEnum, z.array(subcategoryEnum)]).optional().describe(
      "OR-logic list (or single value) of subcategories. Feed v4 consolidated most (not all) vendor buckets — e.g. MCUs are mainly under 'Microcontroller Units (MCUs/MPUs/SOCs)' but 'Ti MCU', 'NXP MCU', 'St Microelectronics' persist. Use search_help to enumerate a category's buckets, then OR-select the relevant ones.",
    ),
    manufacturer: z.string().optional().describe("Exact brand name."),
    packages: z.array(z.string()).optional().describe("OR-logic list of footprints."),
    filters: z.array(filterSchema).optional().describe("Parametric filters; see search_help for names + units."),
    library_type: z.enum(["basic", "preferred", "no_fee", "extended"]).optional().describe("'no_fee' = basic+preferred."),
    min_stock: z.number().int().min(0).optional().describe("Default 10."),
    sort_by: z.enum(["stock", "price"]).optional().describe("Default stock. Basic library always tiebreaks first."),
    limit: z.number().int().min(1).max(100).optional().describe("Default 15, max 100."),
  };
}

export type Filter =
  | { kind: "numeric"; unit: string; op: "=" | ">=" | "<=" | ">" | "<"; value: number; name?: string }
  | { kind: "text"; name: string; value: string };

export interface SearchInput {
  query?: string;
  category?: string | string[];
  subcategory?: string | string[];
  manufacturer?: string;
  packages?: string[];
  filters?: Filter[];
  library_type?: "basic" | "preferred" | "no_fee" | "extended";
  min_stock?: number;
  sort_by?: "stock" | "price";
  limit?: number;
}

const toArray = <T>(v: T | T[] | undefined): T[] =>
  v === undefined ? [] : Array.isArray(v) ? v : [v];

/* ---------- helpers ---------- */

const textOk = (result: SearchOutput) =>
  jlcTwoBlock({
    summary:
      `Found ${result.returned} of ${result.total} part(s)` +
      (result.hint ? `\n${result.hint}` : ""),
    data: result,
    jsonProjection: projectSearchOutput(result),
    bareMeta: {
      cachePath: CACHE_PATH,
      rowCount: result.returned,
      total: result.total,
    },
  });

/**
 * Resolve (subcategory, unit, name?) → canonical attribute name.
 *
 * - If caller passed `name`: verify it's a real numeric attr with the right unit.
 * - Else: look at every numeric attr with `unit` in scope (subcategory if given,
 *   otherwise global). 0 → "nothing with this unit". 1 → use it. 2+ → list
 *   candidates and let the model retry with `name`.
 */
function resolveNumericName(
  db: JlcDb,
  subcategory: string | undefined,
  unit: string,
  explicitName: string | undefined,
): { ok: true; name: string } | { ok: false; error: string } {
  if (explicitName) {
    const au = db.getAttrUnit(explicitName);
    if (!au) return { ok: false, error: `Unknown attribute '${explicitName}'. Use tscircuit_jlc_search_help.` };
    // 'mixed' passes: the name is numeric on some parts (text-valued rows
    // simply have NULL typed cols / non-numeric JSONB and drop out).
    if (au.kind === "text") return { ok: false, error: `Attribute '${explicitName}' is text, not numeric. Use {kind:"text"}.` };
    if (au.unit !== unit) return { ok: false, error: `Attribute '${explicitName}' is '${au.unit}', not '${unit}'.` };
    return { ok: true, name: explicitName };
  }
  const candidates = db.numericAttrsForUnit(unit, subcategory);
  const scope = subcategory ? `subcategory '${subcategory}'` : "the catalogue";
  if (candidates.length === 0) {
    return { ok: false, error: `No '${unit}' attribute in ${scope}. Use tscircuit_jlc_search_help.` };
  }
  if (candidates.length === 1) return { ok: true, name: candidates[0] };
  return {
    ok: false,
    error: `Multiple '${unit}' attributes in ${scope}: ${candidates.map((c) => `'${c}'`).join(", ")}. Add 'name' to pick one.`,
  };
}

function libraryWhere(tier: SearchInput["library_type"]): string | null {
  switch (tier) {
    case "basic":     return "p.library_type = 'b'";
    case "preferred": return "p.library_type = 'p'";
    case "no_fee":    return "p.library_type IN ('b','p')";
    case "extended":  return "p.library_type = 'e'";
    default:          return null;
  }
}

/* ---------- handler ---------- */

export function handleSearch(db: JlcDb, input: SearchInput) {
  const limit = input.limit ?? 15;
  const minStock = input.min_stock ?? 10;
  const sortBy = input.sort_by ?? "stock";

  const joins: string[] = [];
  const wheres: string[] = [];
  const bindings: Record<string, string | number | boolean | null> = {};
  const filtersApplied: Record<string, unknown> = {};

  const subcategories = toArray(input.subcategory);
  if (subcategories.length > 0) {
    const keys = subcategories.map((_, i) => `@sub${i}`);
    wheres.push(`LOWER(c.subcategory) IN (${keys.join(",")})`);
    subcategories.forEach((s, i) => { bindings[`sub${i}`] = s.toLowerCase(); });
    filtersApplied.subcategory = subcategories.length === 1 ? subcategories[0] : subcategories;
  }
  const categories = toArray(input.category);
  if (categories.length > 0) {
    const keys = categories.map((_, i) => `@cat${i}`);
    wheres.push(`c.category IN (${keys.join(",")})`);
    categories.forEach((c, i) => { bindings[`cat${i}`] = c; });
    filtersApplied.category = categories.length === 1 ? categories[0] : categories;
  }
  if (input.manufacturer) {
    wheres.push("m.name = @manufacturer");
    bindings.manufacturer = input.manufacturer;
    filtersApplied.manufacturer = input.manufacturer;
  }
  if (input.packages && input.packages.length > 0) {
    const keys = input.packages.map((_, i) => `@pkg${i}`);
    wheres.push(`pk.name IN (${keys.join(",")})`);
    input.packages.forEach((p, i) => { bindings[`pkg${i}`] = p; });
    filtersApplied.packages = input.packages;
  }
  const libW = libraryWhere(input.library_type);
  if (libW) { wheres.push(libW); filtersApplied.library_type = input.library_type; }

  // Parametric filters.
  //   - numeric: route to the typed column when the resolved name is in
  //     TYPED_COLS (sub-ms covering index seek via the partial index).
  //     Otherwise fall back to jsonb_extract (still correct, ms-range).
  //   - text:    fall back to jsonb_extract — text attrs are long-tail
  //     (~1500 names total) and not worth typed-column real estate.
  if (input.filters && input.filters.length > 0) {
    const echo: Array<Record<string, unknown>> = [];
    for (let i = 0; i < input.filters.length; i++) {
      const f = input.filters[i];

      if (f.kind === "numeric") {
        const scopeSub = subcategories.length === 1 ? subcategories[0] : undefined;
        const resolution = resolveNumericName(db, scopeSub, f.unit, f.name);
        if (!resolution.ok) return jlcTextError(resolution.error);
        const resolvedName = resolution.name;
        const typed = TYPED_COLS.get(resolvedName);
        if (typed) {
          // Hot path: indexed typed column.
          wheres.push(`p.${typed.col} ${f.op} @v${i}`);
        } else {
          // Long-tail fallback: jsonb_extract on the attrs blob. The
          // query planner will scan parts (or use the subcategory filter
          // upstream as a covering index seek) and apply the predicate.
          wheres.push(`CAST(jsonb_extract(p.attrs, '${jsonPath(resolvedName)}') AS REAL) ${f.op} @v${i}`);
        }
        bindings[`v${i}`] = f.value;
        echo.push({ kind: "numeric", unit: f.unit, op: f.op, value: f.value, name: resolvedName });
      } else {
        const au = db.getAttrUnit(f.name);
        if (!au) {
          return jlcTextError(`Unknown attribute '${f.name}'. Use tscircuit_jlc_search_help with the subcategory to list valid attribute names.`);
        }
        if (au.kind === "numeric") {
          return jlcTextError(`Attribute '${f.name}' is numeric (unit '${au.unit}'). Use {kind:"numeric", unit, op, value}.`);
        }
        // Text exact-match against the JSONB string value.
        wheres.push(`jsonb_extract(p.attrs, '${jsonPath(f.name)}') = @v${i}`);
        bindings[`v${i}`] = f.value;
        echo.push(f);
      }
    }
    filtersApplied.filters = echo;
  }

  // FTS5
  if (input.query && input.query.trim()) {
    joins.push("JOIN parts_fts fts ON fts.rowid = p.lcsc");
    wheres.push("parts_fts MATCH @q");
    bindings.q = sanitizeFtsQuery(input.query.trim());
    filtersApplied.query = input.query;
  }

  if (minStock > 0) {
    wheres.push("p.stock >= @min_stock");
    bindings.min_stock = minStock;
  }
  filtersApplied.min_stock = minStock;

  // ORDER BY: when an FTS query is active, BM25 relevance is the primary
  // sort key (column weights: mpn 10×, manufacturer 3×, description 1×,
  // attrs_text 1×). Otherwise the existing library/stock-or-price tiebreak
  // chain. bm25() returns a negative-log score where smaller = more
  // relevant; ASC ranks best matches first.
  const orderParts: string[] = [];
  if (input.query && input.query.trim()) {
    orderParts.push("bm25(parts_fts, 10.0, 3.0, 1.0, 1.0) ASC");
  }
  orderParts.push("CASE p.library_type WHEN 'b' THEN 0 WHEN 'p' THEN 1 ELSE 2 END");
  orderParts.push(sortBy === "price" ? "COALESCE(p.price, 1e18) ASC" : "p.stock DESC");
  orderParts.push("p.lcsc");

  const whereTail = [
    ...joins,
    wheres.length ? "WHERE " + wheres.join(" AND ") : "",
    "ORDER BY",
    orderParts.join(", "),
  ].join("\n");

  let rawRows: RawRow[];
  let total: number;
  try {
    rawRows = db.selectParts(whereTail, bindings, limit);
    total = db.countParts([...joins, wheres.length ? "WHERE " + wheres.join(" AND ") : ""].join("\n"), bindings);
  } catch (err) {
    return jlcTextError(`query failed: ${err instanceof Error ? err.message : String(err)}`);
  }

  // Decode each row's attrs_json once; collect distinct names for the
  // single per-page units IN-query; then map raw → public Row shape.
  const { byLcsc, names } = decodePageAttrs(rawRows);
  const unitsMap = db.getUnitsFor(names);
  const rows = rawRows.map((r) => rawToRow(r, byLcsc.get(r.lcsc) ?? {}, unitsMap));

  const meta = db.cacheMeta();
  const result: SearchOutput = {
    total,
    returned: rows.length,
    ...meta,
    rows,
    filters_applied: filtersApplied,
  };
  const hints = [
    db.freshnessHint(meta.cache_built_at),
    total > rows.length ? `${total - rows.length} more rows match; raise 'limit' (max 100) or narrow the filters.` : null,
  ].filter((s): s is string => s !== null);
  if (hints.length > 0) result.hint = hints.join("\n");
  return textOk(result);
}

export function registerSearch(server: McpServer, db: JlcDb): void {
  server.registerTool(
    "tscircuit_jlc_search",
    {
      title: "JLCPCB parts search",
      description:
        "Search the local JLCPCB catalogue. Call tscircuit_jlc_search_help first to discover exact category/subcategory names, attribute names, and unit tags. For a specific LCSC or MPN, use tscircuit_jlc_get_part.",
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: true,
      },
      inputSchema: buildInputSchema(db),
      outputSchema: searchOutputSchema,
    },
    async (input) => {
      if (!cacheExists()) {
        return jlcTextError(
          "JLC cache not built. Run: bun run tools/board-query/jlc/refresh.ts",
        );
      }
      maybeTriggerRefresh();
      return handleSearch(db, input as SearchInput);
    },
  );
}
