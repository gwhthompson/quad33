/**
 * Lazy EasyEDA footprint-availability lookup.
 *
 * Hits https://easyeda.com/api/components/search to check whether a given
 * LCSC part has an EasyEDA symbol + footprint. Results are written back to
 * the `easyeda_footprints` cache table and reused across sessions.
 *
 * This exactly mirrors what `tsci import --jlcpcb <LCSC>` does upstream, so
 * a true here means the import will succeed.
 */

import type { JlcDb } from "./db.ts";

export interface FootprintInfo {
  has_footprint: boolean;
  symbol_uuid: string | null;
  footprint_uuid: string | null;
}

interface EasyEdaSearchResponse {
  success?: boolean;
  code?: number;
  result?: {
    lists?: {
      lcsc?: Array<{
        uuid?: string;
        dataStr?: {
          head?: {
            puuid?: string;
            c_para?: { "Supplier Part"?: string };
          };
        };
      }>;
    };
  };
}

const ENDPOINT = "https://easyeda.com/api/components/search";
const USER_AGENT = "Mozilla/5.0 (Bun; tscircuit-mcp/0.2)";

/** Fetch from EasyEDA without caching. Pure network. */
export async function fetchEasyEdaFootprint(lcscCode: string): Promise<FootprintInfo> {
  const body = new URLSearchParams();
  body.set("type", "3");
  body.append("doctype[]", "2");
  body.set("wd", lcscCode);
  body.set("pageSize", "1");

  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": USER_AGENT,
      "Origin": "https://easyeda.com",
      "Referer": "https://easyeda.com/",
      "Accept": "application/json",
    },
    body,
  });
  if (!res.ok) throw new Error(`easyeda search ${lcscCode}: HTTP ${res.status}`);

  const data = (await res.json()) as EasyEdaSearchResponse;
  const hit = data.result?.lists?.lcsc?.[0];
  const supplierPart = hit?.dataStr?.head?.c_para?.["Supplier Part"];
  if (!hit || supplierPart !== lcscCode) {
    // A negative SEARCH result is ambiguous: transient flakes (empty result
    // set, rate-limited 200) look identical to genuine absence, and a cached
    // false is permanent. Double-confirm against the direct components
    // endpoint before concluding absence (2026-07-18: a flaked search cached
    // has_footprint=0 for C25819, hard-failing check:bom a day later).
    return await confirmAbsenceViaProductsApi(lcscCode);
  }
  return {
    has_footprint: true,
    symbol_uuid: hit.uuid ?? null,
    footprint_uuid: hit.dataStr?.head?.puuid ?? null,
  };
}

/** Second opinion for negative search results. 404 = genuinely absent;
 *  success = present (search flaked); anything else = throw so the caller
 *  does NOT cache a poisoned negative. */
async function confirmAbsenceViaProductsApi(lcscCode: string): Promise<FootprintInfo> {
  const res = await fetch(
    `https://easyeda.com/api/products/${encodeURIComponent(lcscCode)}/components?version=6.4.19.5`,
    { headers: { "User-Agent": USER_AGENT, "Accept": "application/json" } },
  );
  const data = (await res.json().catch(() => null)) as
    | { success?: boolean; code?: number; result?: { uuid?: string; dataStr?: { head?: { puuid?: string } } } }
    | null;
  if (data?.success && data.result) {
    return {
      has_footprint: true,
      symbol_uuid: data.result.uuid ?? null,
      footprint_uuid: data.result.dataStr?.head?.puuid ?? null,
    };
  }
  if (res.status === 404 || data?.code === 404) {
    return { has_footprint: false, symbol_uuid: null, footprint_uuid: null };
  }
  throw new Error(`easyeda absence-confirm ${lcscCode}: HTTP ${res.status}, not cacheable`);
}

/**
 * Cache-aware lookup. Returns `{ info, fromCache }` so callers can surface
 * the cache-hit/miss state to clients (populates `_meta.footprintCached`
 * on tscircuit_jlc_get_part).
 */
export async function getOrFetchFootprint(
  db: JlcDb,
  lcsc: number,
  lcscCode: string,
): Promise<{ info: FootprintInfo; fromCache: boolean }> {
  const cached = db.getFootprint(lcsc);
  if (cached) {
    return {
      info: {
        has_footprint: cached.has_footprint === 1,
        symbol_uuid: cached.symbol_uuid,
        footprint_uuid: cached.footprint_uuid,
      },
      fromCache: true,
    };
  }
  const info = await fetchEasyEdaFootprint(lcscCode);
  db.upsertFootprint(lcsc, info.has_footprint, info.symbol_uuid, info.footprint_uuid);
  return { info, fromCache: false };
}
