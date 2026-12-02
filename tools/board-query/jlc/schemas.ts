/**
 * Zod v4 output schemas + inferred types for the JLC MCP tools.
 *
 * Design mirrors tools/board-query/schemas.ts (describe_* /
 * render_board contract):
 *   - Shared building blocks use `z.object(...)` (strip extras on parse).
 *   - Top-level tool outputs use `z.strictObject(...)` — Zod v4's replacement
 *     for the deprecated `.strict()` — so accidental builder drift is caught
 *     at `safeParseAsync` time inside the MCP SDK's validateToolOutput.
 *   - Every TS type consumed across files is derived via `z.infer<typeof X>`
 *     so the schema is the single source of truth.
 *
 * Each tool returns content via `jlcTextAndData(...)` below; the SDK then
 * runs `structuredContent` through the tool's outputSchema. Passing the
 * ZodObject (not `.shape`) preserves strict-mode at runtime — see
 * @modelcontextprotocol/sdk zod-compat.js:79-121.
 */

import { z } from "zod";
import { statSync } from "node:fs";
import { CACHE_PATH } from "./db.ts";
import { twoBlockResult } from "../schemas.ts";

/** ISO-8601 mtime of the JLC SQLite cache. Used as `lastModified` on every
 *  content block. Stale-cache detection: clients can compare this against
 *  their own cache clock without any extra round trip. */
export const cacheMtimeIso = (): string =>
  new Date(statSync(CACHE_PATH).mtimeMs).toISOString();

/* ─── row (shared across search + get_part) ────────────────────────────── */

export const rowSchema = z.object({
  lcsc: z.string().describe("LCSC part code, always 'C' + digits, e.g. 'C14663'."),
  mpn: z.string().describe("Manufacturer part number, exact-match in the catalogue."),
  manufacturer: z.string().describe("Brand name; exact-match for the search filter."),
  package: z.string().nullable().describe("Footprint identifier, e.g. 'SOT-23', '0603'."),
  category: z.string().describe("Top-level yaqwsx category. See tscircuit_jlc_search_help (no args)."),
  subcategory: z.string().describe("Sub-category within the parent category. Feed v4 consolidated most vendor buckets, but a few persist ('Ti MCU', 'NXP MCU', etc); call search_help with category to enumerate."),
  library: z.enum(["basic", "preferred", "extended"]).describe("JLCPCB library tier; basic+preferred are no-fee."),
  basic: z.boolean().describe("Convenience: library === 'basic'."),
  preferred: z.boolean().describe("Convenience: library === 'preferred'."),
  in_stock: z.boolean().describe("stock > 0."),
  stock: z.number().int().describe("Reels available at JLCPCB at refresh time."),
  price: z.number().nullable().describe("Qty-1 USD; null when unpriced in the feed."),
  datasheet_url: z.string().nullable().describe("Manufacturer datasheet URL when published in the feed."),
  product_url: z.string().describe("Synthesised https://jlcpcb.com/partdetail/<lcsc>."),
  attributes: z.record(z.string(), z.string()).describe("yaqwsx attribute name → original value string (e.g. 'Capacitance' → '1uF', 'Operating temperature.min' → '-40℃~+85℃'). Range attrs split into '.min'/'.max' rows; values with units carry the unit literally."),
  attribute_units: z
    .record(z.string(), z.string())
    .describe(
      "Per-numeric-attribute yaqwsx unit label (e.g. 'Capacitance' → 'capacitance'). Lets a caller interpret bare numeric strings in `attributes` without a prior search_help call.",
    ),
});
export type Row = z.infer<typeof rowSchema>;

/* ─── search ───────────────────────────────────────────────────────────── */

/* ─── shared cache-build metadata ──────────────────────────────────────── */

const cacheMetaShape = {
  cache_last_update: z.string().nullable().describe("yaqwsx 'source_created' timestamp, ISO-8601 — when the upstream feed was last published."),
  cache_built_at: z.string().nullable().describe("Local build timestamp, ISO-8601 — when this client last ran jlc-refresh."),
  cache_schema_version: z.string().nullable().describe("Local SQLite schema generation. Mismatch with the running code's expected version means rebuild is needed."),
};

/* ─── search ───────────────────────────────────────────────────────────── */

export const searchOutputSchema = z.strictObject({
  total: z.number().int().describe("Rows matching filters before LIMIT."),
  returned: z.number().int().describe("Rows included in this response (≤ limit, default 15)."),
  ...cacheMetaShape,
  rows: z.array(rowSchema),
  filters_applied: z
    .record(z.string(), z.unknown())
    .describe("Echo of the filters after normalisation (e.g. resolved numeric attr names)."),
  hint: z.string().optional().describe("Populated when total > returned — raise limit or narrow filters."),
});
export type SearchOutput = z.infer<typeof searchOutputSchema>;

/* ─── get_part (row + EasyEDA footprint availability) ──────────────────── */

export const partOutputSchema = z.strictObject({
  ...rowSchema.shape,
  has_easyeda_footprint: z.boolean().nullable().describe("null only on EasyEDA network failure (see footprint_fetch_error)."),
  easyeda_symbol_uuid: z.string().nullable(),
  easyeda_footprint_uuid: z.string().nullable(),
  ...cacheMetaShape,
  footprint_fetch_error: z
    .string()
    .optional()
    .describe("Populated on EasyEDA network failure; the three uuid fields above will be null."),
});
export type PartOutput = z.infer<typeof partOutputSchema>;

/* ─── search_help ──────────────────────────────────────────────────────── */

export const searchHelpItemSchema = z.object({
  name: z.string(),
  count: z.number().int().optional(),
  category: z.string().optional(),
  attribute_kind: z.enum(["numeric", "text", "mixed"]).optional().describe("Only set when kind === 'attributes'. 'mixed' = numeric on some parts, text on others (accepts both filter kinds)."),
  unit: z
    .string()
    .nullable()
    .optional()
    .describe("yaqwsx canonical unit label (e.g. 'capacitance', 'voltage'). Pass this exact string as filter.unit."),
  stats: z.object({
    min: z.number(),
    p25: z.number(),
    p50: z.number(),
    p75: z.number(),
    max: z.number(),
    count: z.number().int(),
  }).optional().describe(
    "Numeric distribution across the parts in this subcategory that have this attribute. Values are in the SI base unit named by `unit`. Use to design parametric queries that will hit existing parts — e.g. 'Vds median is 40, p75 is 100, max is 2500' tells you 30V≤Vds≤200V is a populated range.",
  ),
});

export const searchHelpOutputSchema = z.strictObject({
  kind: z.enum(["categories", "subcategories", "attributes"]),
  items: z.array(searchHelpItemSchema),
  ...cacheMetaShape,
});
export type SearchHelpOutput = z.infer<typeof searchHelpOutputSchema>;

/* ─── response helpers (shared across the three JLC tools) ─────────────── */

/**
 * Two-block CallToolResult: content[0] = projected JSON (audience=assistant,
 * spec §"SHOULD also return the serialized JSON in a TextContent block"),
 * content[1] = short user summary (audience=user). structuredContent stays
 * the canonical model-facing view (Claude Code v2.1.119 routes it
 * preferentially per github.com/anthropics/claude-code/issues/45575).
 *
 * Wraps the shared `twoBlockResult` with cache-mtime baked in (every JLC
 * tool reads the same SQLite cache).
 */
export function jlcTwoBlock<T, J = T>(p: {
  summary: string;
  data: T;
  jsonProjection?: J;
  bareMeta: Record<string, unknown>;
}) {
  return twoBlockResult({
    summary: p.summary,
    data: p.data,
    jsonProjection: p.jsonProjection,
    lastModified: cacheMtimeIso(),
    bareMeta: p.bareMeta,
  });
}

/** Tool Execution Error (MCP SEP-1303): actionable text + isError:true so the
 *  model can self-correct. No structured output needed. */
export const jlcTextError = (text: string) => ({
  content: [{ type: "text" as const, text }],
  isError: true as const,
});
