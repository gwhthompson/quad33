// Run after jlc-refresh.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { z } from "zod";
import { JlcDb, cacheExists, decodePageAttrs, parseLcsc, rawToRow } from "./db.ts";
import { handleSearch } from "./tools-search.ts";
import {
  partOutputSchema,
  rowSchema,
  searchHelpOutputSchema,
  searchOutputSchema,
  type SearchOutput,
} from "./schemas.ts";

const ANCHOR_OPA2210   = { lcsc: 2866278, mpn: "OPA2210IDRGR" };
const ANCHOR_CC0603    = { lcsc: 14663,   mpn: "CC0603KRX7R9BB104" };
const ANCHOR_TPS7A4700 = { lcsc: 114839,  mpn: "TPS7A4700RGWR" };
const ANCHORS = [ANCHOR_OPA2210, ANCHOR_CC0603, ANCHOR_TPS7A4700] as const;

let db: JlcDb;

beforeAll(() => {
  if (!cacheExists()) {
    throw new Error(
      "JLC cache not built. Run: bun run tools/board-query/jlc/refresh.ts",
    );
  }
  db = new JlcDb();
});

afterAll(() => {
  db?.close();
});

// Validates the strict-output gate the MCP SDK would apply at tool-call time —
// every handleSearch path the tests exercise gets the same schema check.
function unwrapSearch(result: ReturnType<typeof handleSearch>): SearchOutput {
  if ("isError" in result && result.isError) {
    const text = (result.content[0] as { text?: string }).text ?? "(no text)";
    throw new Error(`search returned isError:true — ${text}`);
  }
  const wrapped = result as unknown as { structuredContent: SearchOutput };
  const parsed = searchOutputSchema.safeParse(wrapped.structuredContent);
  if (!parsed.success) {
    throw new Error(`searchOutputSchema rejected: ${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}

describe("schema integrity", () => {
  test("schema_version pinned to 'jsonb-v2'", () => {
    const meta = db.cacheMeta();
    expect(meta.cache_schema_version).toBe("jsonb-v2");
  });

  test("source_created and built_at timestamps present + ISO-shaped", () => {
    const meta = db.cacheMeta();
    expect(meta.cache_last_update).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(meta.cache_built_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  test("parts table populated above 400k floor", () => {
    const n =
      db.db.query<{ n: number }, []>("SELECT COUNT(*) AS n FROM parts").get()
        ?.n ?? 0;
    expect(n).toBeGreaterThan(400_000);
  });

  test("categories table populated", () => {
    const n =
      db.db.query<{ n: number }, []>("SELECT COUNT(*) AS n FROM categories").get()
        ?.n ?? 0;
    expect(n).toBeGreaterThan(500);
  });

  test("attr_units carries numeric-unit metadata", () => {
    const units = db.distinctNumericUnits();
    expect(units).toEqual(
      expect.arrayContaining([
        "capacitance",
        "current",
        "frequency",
        "resistance",
        "voltage",
      ]),
    );
  });

  test("parts_fts virtual table present + queryable", () => {
    const n =
      db.db
        .query<{ n: number }, [string]>(
          "SELECT COUNT(*) AS n FROM parts_fts WHERE parts_fts MATCH ?",
        )
        .get("amplifier")?.n ?? 0;
    expect(n).toBeGreaterThan(1000);
  });
});

describe("point lookups", () => {
  test("parseLcsc accepts 'C12345' and bare '12345'", () => {
    expect(parseLcsc("C14663")).toBe(14663);
    expect(parseLcsc("c14663")).toBe(14663);
    expect(parseLcsc("14663")).toBe(14663);
    expect(parseLcsc("not-a-number")).toBeNull();
  });

  test("C2866278 → OPA2210IDRGR (V5 audio op-amp; in stock)", () => {
    const raw = db.getPartByLcsc(ANCHOR_OPA2210.lcsc);
    expect(raw).not.toBeNull();
    expect(raw!.mpn).toBe(ANCHOR_OPA2210.mpn);
    expect(raw!.manufacturer).toMatch(/Texas Instruments/i);
    expect(raw!.stock).toBeGreaterThan(0);
  });

  test("C14663 → CC0603KRX7R9BB104 (Yageo 100nF X7R 0603; ubiquitous)", () => {
    const raw = db.getPartByLcsc(ANCHOR_CC0603.lcsc);
    expect(raw).not.toBeNull();
    expect(raw!.mpn).toBe(ANCHOR_CC0603.mpn);
    expect(raw!.manufacturer).toMatch(/YAGEO/i);
    expect(raw!.stock).toBeGreaterThan(1_000_000);
  });

  test("C114839 → TPS7A4700RGWR (V5 LDO; in stock)", () => {
    const raw = db.getPartByLcsc(ANCHOR_TPS7A4700.lcsc);
    expect(raw).not.toBeNull();
    expect(raw!.mpn).toBe(ANCHOR_TPS7A4700.mpn);
  });

  test("anchor parts validate against rowSchema strict shape", () => {
    const rows = ANCHORS.map((a) => db.getPartByLcsc(a.lcsc)).filter((r) => r !== null);
    expect(rows).toHaveLength(ANCHORS.length);
    const { byLcsc, names } = decodePageAttrs(rows);
    const units = db.getUnitsFor(names);
    for (const raw of rows) {
      const row = rawToRow(raw, byLcsc.get(raw.lcsc) ?? {}, units);
      const parsed = rowSchema.safeParse(row);
      if (!parsed.success) {
        throw new Error(`rowSchema rejected C${raw.lcsc} ${raw.mpn}: ${z.prettifyError(parsed.error)}`);
      }
    }
  });

  test("unknown LCSC returns null", () => {
    expect(db.getPartByLcsc(999_999_999)).toBeNull();
  });
});

describe("MPN lookup", () => {
  test("OPA2210IDRGR exact-match returns one row, lcsc=2866278", () => {
    const rows = db.getPartsByMpn(ANCHOR_OPA2210.mpn, 5);
    expect(rows).toHaveLength(1);
    expect(rows[0].lcsc).toBe(ANCHOR_OPA2210.lcsc);
  });

  test("TPS7A4700RGWR exact-match resolves", () => {
    const rows = db.getPartsByMpn(ANCHOR_TPS7A4700.mpn, 5);
    expect(rows.length).toBeGreaterThan(0);
  });

  test("unknown MPN returns empty array (no error)", () => {
    const rows = db.getPartsByMpn("THIS_MPN_DOES_NOT_EXIST_12345", 5);
    expect(rows).toEqual([]);
  });
});

describe("FTS keyword search (via handleSearch end-to-end)", () => {
  test("'op-amp' (hyphenated) — sanitiser quotes the hyphen, returns hits", () => {
    const out = unwrapSearch(handleSearch(db, { query: "op-amp", limit: 5, min_stock: 0 }));
    expect(out.total).toBeGreaterThan(100);
    expect(out.rows.length).toBeGreaterThan(0);
  });

  test("'amplifier' (porter-stemmed) returns broad hit set", () => {
    const out = unwrapSearch(handleSearch(db, { query: "amplifier", limit: 5, min_stock: 0 }));
    expect(out.total).toBeGreaterThan(1_000);
  });

  test("'NE5532' (MPN-shaped) auto-prefixes and finds NE5532DR-class variants", () => {
    const out = unwrapSearch(handleSearch(db, { query: "NE5532", limit: 10, min_stock: 0 }));
    expect(out.total).toBeGreaterThan(0);
    const mpns = out.rows.map((r) => r.mpn);
    expect(mpns.some((m) => m.startsWith("NE5532"))).toBe(true);
  });

  test("FTS results sort by BM25 — top hit puts query token in mpn or manufacturer", () => {
    const out = unwrapSearch(handleSearch(db, { query: "OPA2210", limit: 3, min_stock: 0 }));
    expect(out.rows.length).toBeGreaterThan(0);
    const top = out.rows[0];
    const haystack = `${top.mpn} ${top.manufacturer}`.toLowerCase();
    expect(haystack).toContain("opa2210");
  });
});

describe("parametric filters", () => {
  test("100nF X7R 0603 capacitor: typed-col + JSONB text combo, ≥ 50 candidates", () => {
    const out = unwrapSearch(
      handleSearch(db, {
        subcategory: "Multilayer Ceramic Capacitors MLCC - SMD/SMT",
        packages: ["0603"],
        filters: [
          { kind: "numeric", unit: "capacitance", op: "=", value: 1e-7 },
          { kind: "text", name: "Temperature Coefficient", value: "X7R" },
        ],
        min_stock: 1,
        limit: 5,
      }),
    );
    expect(out.total).toBeGreaterThan(50);
    expect(out.rows.length).toBeGreaterThan(0);
    expect(out.filters_applied.subcategory).toBe(
      "Multilayer Ceramic Capacitors MLCC - SMD/SMT",
    );
  });

  test("100pF C0G 0603 capacitor: ≥ 30 candidates (precision-decoupling staple)", () => {
    const out = unwrapSearch(
      handleSearch(db, {
        subcategory: "Multilayer Ceramic Capacitors MLCC - SMD/SMT",
        packages: ["0603"],
        filters: [
          { kind: "numeric", unit: "capacitance", op: "=", value: 1e-10 },
          { kind: "text", name: "Temperature Coefficient", value: "C0G" },
        ],
        min_stock: 1,
        limit: 5,
      }),
    );
    expect(out.total).toBeGreaterThan(30);
  });

  test("1µH Power Inductor — inductance composite index, ≥ 100 candidates", () => {
    const out = unwrapSearch(
      handleSearch(db, {
        subcategory: "Power Inductors",
        filters: [{ kind: "numeric", unit: "inductance", op: "=", value: 1e-6 }],
        min_stock: 1,
        limit: 5,
      }),
    );
    expect(out.total).toBeGreaterThan(100);
  });

  test("MOSFET Vds ≥ 30 V — typed-col path (vdss partial index)", () => {
    const out = unwrapSearch(
      handleSearch(db, {
        subcategory: "MOSFETs",
        filters: [{ kind: "numeric", unit: "voltage", op: ">=", value: 30, name: "Drain to Source Voltage" }],
        min_stock: 100,
        limit: 5,
      }),
    );
    expect(out.total).toBeGreaterThan(100);
  });

  test("ambiguous unit returns isError with candidate list (MCP SEP-1303)", () => {
    // MOSFETs has multiple voltage attributes (Vdss, Vgs(th), …) — the
    // server should refuse and enumerate the candidates rather than guess.
    const result = handleSearch(db, {
      subcategory: "MOSFETs",
      filters: [{ kind: "numeric", unit: "voltage", op: ">=", value: 30 }],
      limit: 1,
    });
    expect("isError" in result && result.isError).toBe(true);
    const text = (result.content[0] as { text: string }).text;
    expect(text).toMatch(/Multiple 'voltage' attributes/);
  });

  test("unknown text attribute returns isError", () => {
    const result = handleSearch(db, {
      filters: [{ kind: "text", name: "Bogus Attribute Name", value: "x" }],
      limit: 1,
    });
    expect("isError" in result && result.isError).toBe(true);
  });
});

describe("search_help discovery", () => {
  test("categoriesWithCounts returns ordered list", () => {
    const cats = db.categoriesWithCounts();
    expect(cats.length).toBeGreaterThan(500);
    for (const c of cats) {
      expect(typeof c.category).toBe("string");
      expect(typeof c.subcategory).toBe("string");
      expect(c.count).toBeGreaterThan(0);
    }
  });

  test("Resistors top subcategory is 'Chip Resistor - Surface Mount' with > 50k parts", () => {
    const subs = db.subcategoriesFor("Resistors");
    expect(subs.length).toBeGreaterThan(0);
    expect(subs[0].subcategory).toBe("Chip Resistor - Surface Mount");
    expect(subs[0].count).toBeGreaterThan(50_000);
  });

  test("MOSFETs attributes include numeric Vgs(th) with stats populated", () => {
    const attrs = db.attributeNamesFor("MOSFETs");
    expect(attrs.length).toBeGreaterThan(5);
    const vgsTh = attrs.find((a) => /vgs\(th\)/i.test(a.name));
    expect(vgsTh).toBeDefined();
    expect(vgsTh!.kind).toBe("numeric");
    expect(vgsTh!.unit).toBe("voltage");
    expect(vgsTh!.stats).not.toBeNull();
    expect(vgsTh!.stats!.count).toBeGreaterThan(100);
    // p25 ≤ p50 ≤ p75 invariant — catches a buggy stats build.
    const s = vgsTh!.stats!;
    expect(s.p25).toBeLessThanOrEqual(s.p50);
    expect(s.p50).toBeLessThanOrEqual(s.p75);
  });

  test("unknown subcategory returns empty array (handled by tools-search-help)", () => {
    expect(db.attributeNamesFor("ThisSubcategoryDoesNotExist")).toEqual([]);
  });
});

describe("Zod output-schema validation", () => {
  test("searchOutputSchema accepts a real handleSearch result", () => {
    const out = unwrapSearch(handleSearch(db, { query: "amplifier", limit: 3, min_stock: 0 }));
    const parsed = searchOutputSchema.safeParse(out);
    if (!parsed.success) {
      throw new Error(`searchOutputSchema rejected: ${z.prettifyError(parsed.error)}`);
    }
  });

  test("partOutputSchema accepts a real Row + footprint-skeleton payload", () => {
    const raw = db.getPartByLcsc(ANCHOR_OPA2210.lcsc)!;
    const { byLcsc, names } = decodePageAttrs([raw]);
    const units = db.getUnitsFor(names);
    const row = rawToRow(raw, byLcsc.get(raw.lcsc) ?? {}, units);
    const partOut = {
      ...row,
      has_easyeda_footprint: true,
      easyeda_symbol_uuid: null,
      easyeda_footprint_uuid: null,
      ...db.cacheMeta(),
    };
    const parsed = partOutputSchema.safeParse(partOut);
    if (!parsed.success) {
      throw new Error(`partOutputSchema rejected: ${z.prettifyError(parsed.error)}`);
    }
  });

  test("searchHelpOutputSchema accepts the attributes-mode payload", () => {
    const items = db.attributeNamesFor("MOSFETs").map((a) => ({
      name: a.name,
      attribute_kind: a.kind as "numeric" | "text",
      unit: a.unit,
      count: a.count,
      ...(a.stats ? { stats: a.stats } : {}),
    }));
    const helpOut = {
      kind: "attributes" as const,
      items,
      ...db.cacheMeta(),
    };
    const parsed = searchHelpOutputSchema.safeParse(helpOut);
    if (!parsed.success) {
      throw new Error(`searchHelpOutputSchema rejected: ${z.prettifyError(parsed.error)}`);
    }
  });
});

describe("auto-refresh wiring", () => {
  test("freshnessHint returns null when cache is fresh", () => {
    // The cache built_at is updated on every refresh, including the no-op
    // incremental that just runs the manifest fetch. So freshnessHint should
    // be null in any healthy state — we set the threshold at 14 days, well
    // beyond the 6 h auto-refresh cadence.
    const meta = db.cacheMeta();
    expect(db.freshnessHint(meta.cache_built_at)).toBeNull();
  });

  test("freshnessHint surfaces age when built_at is older than 14 days", () => {
    const past = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const hint = db.freshnessHint(past);
    expect(hint).not.toBeNull();
    expect(hint).toMatch(/30 days ago/);
  });

  test("schema_version constant exposed at the right place for fall-back", () => {
    // refresh.ts SCHEMA_VERSION must match meta.schema_version exactly.
    // Mismatch causes the incremental path to rebuild from scratch — fine
    // semantically, expensive operationally — so we pin it here.
    expect(db.cacheMeta().cache_schema_version).toBe("jsonb-v2");
  });

  test("shard_hashes meta field is populated and JSON-decodable", () => {
    // refresh.ts --incremental diffs the manifest's shard SHA256s against
    // this map; missing or malformed → silent fall-back to --full.
    const raw = (db.db.query<{ value: string }, []>(
      `SELECT value FROM meta WHERE key = 'shard_hashes'`,
    ).get() ?? { value: "{}" }).value;
    const parsed = JSON.parse(raw) as Record<string, string>;
    expect(Object.keys(parsed).length).toBeGreaterThan(1000);
    // Each entry must be a 64-char SHA256 hex string.
    const sample = Object.values(parsed).slice(0, 5);
    for (const sha of sample) expect(sha).toMatch(/^[0-9a-f]{64}$/);
  });
});
