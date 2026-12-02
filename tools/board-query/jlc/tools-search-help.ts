/**
 * tscircuit_jlc_search_help — taxonomy/attribute discovery.
 *
 * No args       → list categories with part counts
 * category      → list subcategories within that category
 * subcategory   → list attribute names that actually appear in that subcategory,
 *                 with frequencies — Claude uses this to know what `spec_filters`
 *                 keys are valid for the target component type.
 */

import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { JlcDb, cacheExists, CACHE_PATH } from "./db.ts";
import {
  searchHelpOutputSchema,
  jlcTwoBlock,
  jlcTextError,
  type SearchHelpOutput,
} from "./schemas.ts";
import { projectHelpOutput } from "./projections.ts";
import { maybeTriggerRefresh } from "./refresh-trigger.ts";

const inputSchema = {
  category: z.string().optional().describe("Exact category name (e.g. 'Resistors'). Returns its subcategories. Drill down from a no-args call first."),
  subcategory: z.string().optional().describe("Exact subcategory name from a prior category call. Returns the attribute names present."),
};

/** Format a number compactly for the markdown summary (avoids scientific
 *  notation for typical engineering values; falls back to it for extremes). */
function fmtNum(n: number): string {
  if (n === 0) return "0";
  const abs = Math.abs(n);
  if (abs < 1e-3 || abs >= 1e6) return n.toExponential(2).replace("e+", "e");
  if (abs < 1) return n.toPrecision(3);
  if (abs < 1000) return n.toFixed(abs < 10 ? 2 : abs < 100 ? 1 : 0);
  return Math.round(n).toString();
}

/**
 * Render the summary block for an attributes-mode search_help response.
 * Markdown table of the top ~10 attributes with their value ranges. This
 * is what Claude SEES in conversation — making the histograms feature
 * actually visible vs just present in structuredContent.
 */
function summariseAttributes(items: SearchHelpOutput["items"]): string {
  const numeric = items.filter((i) => i.stats);
  if (numeric.length === 0) return `attributes: ${items.length} item(s)`;
  const top = numeric.slice(0, 10);
  const lines: string[] = [
    `attributes: ${items.length} item(s) — top ${top.length} numeric with value ranges:`,
    "",
    "  attribute                                       min       p50       max  unit",
  ];
  for (const it of top) {
    const s = it.stats!;
    const name = it.name.length > 46 ? it.name.slice(0, 45) + "…" : it.name;
    lines.push(`  ${name.padEnd(46)} ${fmtNum(s.min).padStart(9)} ${fmtNum(s.p50).padStart(9)} ${fmtNum(s.max).padStart(9)}  ${it.unit ?? ""}`);
  }
  if (numeric.length > top.length) {
    lines.push(`  … +${numeric.length - top.length} more numeric attributes (see structuredContent for full set)`);
  }
  const textOnly = items.length - numeric.length;
  if (textOnly > 0) lines.push(`  +${textOnly} text/enum attributes (e.g. dielectric codes, package families)`);
  return lines.join("\n");
}

const textOk = (out: Omit<SearchHelpOutput, "cache_last_update" | "cache_built_at" | "cache_schema_version">, db: JlcDb) => {
  const enriched: SearchHelpOutput = {
    ...out,
    ...db.cacheMeta(),
  };
  // Strict-drift probe: with TSCIRC_DRIFT_PROBE=1 the response carries an
  // unknown field the schema doesn't allow. Used by test-output.ts to prove
  // that the SDK's safeParseAsync actually rejects drift at runtime (which
  // requires outputSchema to be a ZodObject, not a raw shape).
  if (process.env.TSCIRC_DRIFT_PROBE) {
    (enriched as unknown as Record<string, unknown>).__drift_probe = true;
  }
  const summary = enriched.kind === "attributes"
    ? summariseAttributes(enriched.items)
    : `${enriched.kind}: ${enriched.items.length} item(s)`;
  return jlcTwoBlock({
    summary,
    data: enriched,
    jsonProjection: projectHelpOutput(enriched),
    bareMeta: {
      cachePath: CACHE_PATH,
      kind: enriched.kind,
      itemCount: enriched.items.length,
    },
  });
};

export function registerSearchHelp(server: McpServer, db: JlcDb): void {
  server.registerTool(
    "tscircuit_jlc_search_help",
    {
      title: "JLCPCB catalogue discovery",
      description:
        "Discover categories, subcategories, and filterable attributes. No args → categories. category → subcategories. subcategory → attribute names with {attribute_kind, unit}. Call before tscircuit_jlc_search to get exact attribute names and units.",
      annotations: {
        readOnlyHint: true,
        idempotentHint: true,
        openWorldHint: true,
      },
      inputSchema,
      outputSchema: searchHelpOutputSchema,
    },
    (input) => {
      if (!cacheExists()) {
        return jlcTextError(
          "JLC cache not built. Run: bun run tools/board-query/jlc/refresh.ts",
        );
      }
      maybeTriggerRefresh();
      const { category, subcategory } = input as { category?: string; subcategory?: string };

      // Subcategory takes precedence (most specific).
      if (subcategory) {
        const attrs = db.attributeNamesFor(subcategory);
        if (attrs.length === 0) {
          return jlcTextError(`Unknown subcategory '${subcategory}'. Call this tool with no args or with a category to list valid subcategory names.`);
        }
        return textOk({
          kind: "attributes",
          items: attrs.map((a) => ({
            name: a.name,
            attribute_kind: a.kind as "numeric" | "text" | "mixed",
            unit: a.unit,
            count: a.count,
            ...(a.stats ? { stats: a.stats } : {}),
          })),
        }, db);
      }

      if (category) {
        const subs = db.subcategoriesFor(category);
        if (subs.length === 0) return jlcTextError(`Unknown category '${category}'.`);
        return textOk({
          kind: "subcategories",
          items: subs.map((s) => ({ name: s.subcategory, count: s.count })),
        }, db);
      }

      // No args: return only top-level categories with summed counts. The full
      // (category, subcategory) matrix is ~75 KB and blows tool-result limits;
      // Claude drills into subcategories by calling with {category: "…"}.
      const cats = db.categoriesWithCounts();
      const byCat = new Map<string, number>();
      for (const c of cats) byCat.set(c.category, (byCat.get(c.category) ?? 0) + c.count);
      const items = [...byCat.entries()]
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count);
      return textOk({ kind: "categories", items }, db);
    },
  );
}
