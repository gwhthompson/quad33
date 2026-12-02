/**
 * tscircuit_jlc_get_part — direct LCSC or MPN lookup + lazy EasyEDA footprint check.
 */

import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { JlcDb, cacheExists, parseLcsc, rawToRow, CACHE_PATH } from "./db.ts";
import { getOrFetchFootprint } from "./easyeda.ts";
import {
  partOutputSchema,
  jlcTwoBlock,
  jlcTextError,
  type PartOutput,
  type Row,
} from "./schemas.ts";
import { projectPartOutput } from "./projections.ts";
import { maybeTriggerRefresh } from "./refresh-trigger.ts";

const inputSchema = {
  lcsc: z.string().optional().describe("LCSC part code e.g. 'C14663'. Takes precedence over mpn."),
  mpn: z.string().optional().describe("Manufacturer part number e.g. 'NE5532DR'. Returns the highest-stock match."),
};

const textOk = (out: PartOutput, footprintCached: boolean) => {
  const fp = out.has_easyeda_footprint === true
    ? "footprint cached"
    : out.has_easyeda_footprint === false
      ? "no footprint"
      : "footprint unknown (fetch failed)";
  const price = out.price === null ? "no price" : `$${out.price.toFixed(4)}`;
  return jlcTwoBlock({
    summary: `${out.mpn} (${out.lcsc}) — ${out.manufacturer}\nstock=${out.stock}, library=${out.library}, ${price}, ${fp}`,
    data: out,
    jsonProjection: projectPartOutput(out),
    bareMeta: {
      cachePath: CACHE_PATH,
      lcsc: out.lcsc,
      mpn: out.mpn,
      footprintCached,
    },
  });
};

export function registerGetPart(server: McpServer): void {
  server.registerTool(
    "tscircuit_jlc_get_part",
    {
      title: "JLCPCB part details",
      description:
        "Lookup by LCSC or MPN. Returns the full row plus EasyEDA footprint availability (lazy: first call hits easyeda.com, then cached). Run before `tsci import --jlcpcb <LCSC>`.",
      annotations: {
        readOnlyHint: true, // internal footprint cache write is not an observable state change
        idempotentHint: true,
        openWorldHint: true, // may touch easyeda.com on cache miss
      },
      inputSchema,
      outputSchema: partOutputSchema,
    },
    async (input) => {
      const { lcsc, mpn } = input as { lcsc?: string; mpn?: string };
      if (!lcsc && !mpn) return jlcTextError("Provide either 'lcsc' or 'mpn'.");
      if (!cacheExists()) {
        return jlcTextError(
          "JLC cache not built. Run: bun run tools/board-query/jlc/refresh.ts",
        );
      }
      maybeTriggerRefresh();

      // Open a writable handle for the footprint cache write-back.
      const db = new JlcDb(CACHE_PATH, true);
      try {
        let raw;
        if (lcsc) {
          const n = parseLcsc(lcsc);
          if (n === null) return jlcTextError(`Invalid LCSC '${lcsc}' — expected 'C12345'.`);
          raw = db.getPartByLcsc(n);
          if (!raw) return jlcTextError(`No part with LCSC ${lcsc} in the local cache (maybe out of stock, or refresh needed).`);
        } else {
          const candidates = db.getPartsByMpn(mpn!, 1);
          if (candidates.length === 0) return jlcTextError(`No part with MPN '${mpn}' in the local cache.`);
          raw = candidates[0];
        }

        // Decode the row's attrs once; pass to rawToRow alongside unit
        // metadata. Cache metadata is gathered in a single query via cacheMeta().
        const attrs = JSON.parse(raw.attrs_json) as Record<string, unknown>;
        const units = db.getUnitsFor(Object.keys(attrs));
        const row: Row = rawToRow(raw, attrs, units);
        const cacheMeta = db.cacheMeta();

        let info: { has_footprint: boolean; symbol_uuid: string | null; footprint_uuid: string | null };
        let fromCache: boolean;
        try {
          ({ info, fromCache } = await getOrFetchFootprint(db, raw.lcsc, row.lcsc));
        } catch (err) {
          return textOk(
            {
              ...row,
              has_easyeda_footprint: null,
              easyeda_symbol_uuid: null,
              easyeda_footprint_uuid: null,
              ...cacheMeta,
              footprint_fetch_error: err instanceof Error ? err.message : String(err),
            },
            false,
          );
        }

        return textOk(
          {
            ...row,
            has_easyeda_footprint: info.has_footprint,
            easyeda_symbol_uuid: info.symbol_uuid,
            easyeda_footprint_uuid: info.footprint_uuid,
            ...cacheMeta,
          },
          fromCache,
        );
      } finally {
        db.close();
      }
    },
  );
}
