/**
 * Field projections for JLC tool content[0] (the spec §"SHOULD also return
 * the serialized JSON in a TextContent block" payload).
 *
 * Full structuredContent stays the model-facing canonical view (Claude Code
 * v2.1.119 routes it preferentially per
 * github.com/anthropics/claude-code/issues/45575). The projected JSON in
 * content[0] is for non-structuredContent clients and stays light.
 *
 * Projection types are derived via `Pick<>` from the canonical schema types
 * so field drift in schemas.ts fails at typecheck rather than silently
 * emitting stale data. No runtime Zod parse — the input is already a
 * schema-validated `PartOutput` / `SearchOutput` from the tool handler.
 */

import type {
  Row,
  SearchOutput,
  PartOutput,
  SearchHelpOutput,
} from "./schemas.ts";

/* ─── search ───────────────────────────────────────────────────────────── */

export type SearchRowProjection = Pick<
  Row,
  "lcsc" | "mpn" | "stock" | "library" | "price"
>;
export type SearchOutputProjection = Pick<SearchOutput, "total" | "returned"> & {
  rows: SearchRowProjection[];
};

export const projectSearchRow = (r: Row): SearchRowProjection => ({
  lcsc: r.lcsc,
  mpn: r.mpn,
  stock: r.stock,
  library: r.library,
  price: r.price,
});

export const projectSearchOutput = (o: SearchOutput): SearchOutputProjection => ({
  total: o.total,
  returned: o.returned,
  rows: o.rows.map(projectSearchRow),
});

/* ─── get_part ─────────────────────────────────────────────────────────── */

export type PartOutputProjection = Pick<
  PartOutput,
  | "lcsc"
  | "mpn"
  | "manufacturer"
  | "stock"
  | "library"
  | "price"
  | "has_easyeda_footprint"
  | "cache_last_update"
>;

export const projectPartOutput = (o: PartOutput): PartOutputProjection => ({
  lcsc: o.lcsc,
  mpn: o.mpn,
  manufacturer: o.manufacturer,
  stock: o.stock,
  library: o.library,
  price: o.price,
  has_easyeda_footprint: o.has_easyeda_footprint,
  cache_last_update: o.cache_last_update,
});

/* ─── search_help ──────────────────────────────────────────────────────── */

export const projectHelpOutput = (o: SearchHelpOutput): SearchHelpOutput => ({
  kind: o.kind,
  items: o.items.slice(0, 20),
  cache_last_update: o.cache_last_update,
  cache_built_at: o.cache_built_at,
  cache_schema_version: o.cache_schema_version,
});
