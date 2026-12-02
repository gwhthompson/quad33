#!/usr/bin/env bun
/**
 * Smoke test for the MCP's structured output + DRC parity.
 *
 * Spawns the server as a stdio subprocess and drives it via the MCP SDK
 * Client. For every tool, verifies:
 *   - outputSchema is advertised on tools/list
 *   - structuredContent present on successful calls (SDK already validates
 *     it against outputSchema at response time; a drift is a protocol error)
 *   - content[0] carries audience / priority / lastModified annotations
 *   - _meta populates with per-tool fields
 *
 * Drift probe: `TSCIRC_DRIFT_PROBE=1 bun .../test-output.ts` makes
 * tools-search-help return a response with an `__drift_probe` field outside
 * the schema. We expect the SDK to reject it (either isError: true or a
 * thrown protocol error) — proves runtime strict-mode actually holds now
 * that outputSchema is a ZodObject (not a raw shape).
 *
 * Run: bun tools/board-query/test-output.ts
 */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { META_PREFIX } from "./schemas.ts";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const SERVER_PATH = join(SCRIPT_DIR, "server.ts");

const BOARDS = ["amplifier", "preamplifier", "power-supply", "disc-adapter", "tape-adapter"];
const DRIFT_PROBE = process.env.TSCIRC_DRIFT_PROBE === "1";

class AssertionError extends Error {}
function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new AssertionError(msg);
}

async function main() {
  const transport = new StdioClientTransport({
    command: process.execPath, // bun
    args: [SERVER_PATH],
    env: DRIFT_PROBE
      ? ({ ...process.env, TSCIRC_DRIFT_PROBE: "1" } as Record<string, string>)
      : (process.env as Record<string, string>),
  });
  const client = new Client({ name: "structured-output-smoke", version: "0.0.0" });
  await client.connect(transport);

  const tools = await client.listTools();
  const names = tools.tools.map((t) => t.name);
  console.log(`tools: ${names.join(", ")}`);
  for (const t of tools.tools) {
    console.log(`  ${t.name}: outputSchema=${t.outputSchema ? "✓" : "✗"}`);
  }
  console.log();

  if (DRIFT_PROBE) {
    await runDriftProbe(client);
    await client.close();
    return;
  }

  for (const board of BOARDS) {
    console.log(`── ${board} ──`);
    const res: any = await client.callTool({
      name: "tscircuit_describe_board",
      arguments: { board },
    });
    if (res.isError) {
      console.log(`  ERROR: ${res.content?.[0]?.text}`);
      continue;
    }

    // Path A — describe_* must satisfy [JSON, summary] shape with prefixed _meta.
    assertTwoBlocks(res, `describe_board ${board}`);
    assertJsonBlock(res, `describe_board ${board}`);
    assertSummaryBlock(res, `describe_board ${board}`);
    assertPrefixedMeta(res, `describe_board ${board}`);
    assertMeta(res, ["board", "circuitJsonPath"], `describe_board ${board}`);

    const sc = res.structuredContent as any;
    const byClass = new Map<string, number>();
    for (const d of sc.drc) byClass.set(d.type, (byClass.get(d.type) ?? 0) + 1);
    const classesStr = [...byClass.entries()].map(([k, v]) => `${k}=${v}`).join(", ") || "(none)";

    console.log(`  drc count (structured): ${sc.drc.length}`);
    console.log(`  drc classes: ${classesStr}`);
    console.log(`  components: ${sc.components.length}, groups: ${sc.groups.length}, nets: ${sc.nets.length}`);
    console.log(`  _meta.board: ${res._meta[META_PREFIX + "board"]}`);
    console.log(`  summary[1]: ${res.content[1].text.split("\n")[0]}`);
  }

  console.log();
  await runRenderBoardSmoke(client);
  console.log();
  await runPolygonPadSmoke(client);
  console.log();
  await runOutputHygieneSmoke(client);
  console.log();
  await runJlcSmoke(client, tools);

  await client.close();
}

/* ─── render_board smoke (Path B — image+summary, no structuredContent) ── */

async function runRenderBoardSmoke(client: Client): Promise<void> {
  console.log("── render_board ──");
  const results = await Promise.all(
    BOARDS.map(async (board) => {
      try {
        const r: any = await client.callTool({
          name: "tscircuit_render_board",
          arguments: { board },
        });
        if (r.isError) return { board, ok: false, msg: "isError" };
        assertRenderBoardBlocks(r, `render_board ${board}`);
        const imgKB = Math.round((r.content[1].data.length * 3) / 4 / 1024);
        const lines = r.content[0].text.split("\n").length;
        return { board, ok: true, msg: `image ${imgKB} KB, summary ${lines} lines` };
      } catch (err) {
        return { board, ok: false, msg: err instanceof Error ? err.message : String(err) };
      }
    }),
  );
  let failed = 0;
  for (const r of results) {
    console.log(`  ${r.ok ? "✓" : "✗"} ${r.board} — ${r.msg}`);
    if (!r.ok) failed += 1;
  }
  if (failed > 0) throw new Error(`${failed} render_board smoke check(s) failed`);
}

/* ─── polygon-pad regression (describe_net / describe_region / describe_pour) ─
 * Tape-adapter carries 8 `shape:"polygon"` pcb_smtpads (USB Type-C hold-down
 * tabs). These pads have no top-level x/y — only a `points[]` array. Any
 * describe_* code path that reads `pad.x` / `pad.y` directly produces
 * `undefined` and either (a) fails strict outputSchema, or (b) silently
 * drops the pad from filters. All three paths must route through the
 * canonical `padCenter()` helper (server.ts).
 * ───────────────────────────────────────────────────────────────────────── */
async function runPolygonPadSmoke(client: Client): Promise<void> {
  console.log("── polygon-pad (tape-adapter U2) ──");
  let failed = 0;

  try {
    const r: any = await client.callTool({
      name: "tscircuit_describe_net",
      arguments: { board: "tape-adapter", selectors: ["GND"] },
    });
    assertOk(r, "describe_net GND");
    assertTwoBlocks(r, "describe_net GND");
    assertPrefixedMeta(r, "describe_net GND");
    const match = r.structuredContent.matches.find((m: any) => m.name === "GND");
    assert(match, "describe_net: GND match missing");
    const members: Array<{ label: string; x: number | null; y: number | null }> = match.members;
    const withCoords = members.filter((m) => typeof m.x === "number" && typeof m.y === "number");
    assert(
      withCoords.length === members.length,
      `describe_net GND: ${members.length - withCoords.length}/${members.length} members have null x/y (polygon-pad regression)`,
    );
    console.log(`  ✓ describe_net GND — ${members.length} members, all numeric x/y`);
  } catch (err) {
    failed += 1;
    console.log(`  ✗ describe_net GND: ${err instanceof Error ? err.message : String(err)}`);
  }

  try {
    // U2's (TPSM82912) polygon pads cluster at x≈-34.7, y≈-18.2 on tape-adapter/circuit.json.
    const r: any = await client.callTool({
      name: "tscircuit_describe_region",
      arguments: { board: "tape-adapter", x: -34.7, y: -18.2, radius: 2 },
    });
    assertOk(r, "describe_region U2 polygon");
    assertTwoBlocks(r, "describe_region U2 polygon");
    assertPrefixedMeta(r, "describe_region U2 polygon");
    const pads: Array<{ label: string; x: number; y: number; shape: string; kind: string }> =
      r.structuredContent.pads;
    const polygonHits = pads.filter(
      (p) => p.kind === "pad" && typeof p.shape === "string" && p.shape.includes("polygon"),
    );
    assert(
      polygonHits.length > 0,
      `describe_region U2 polygon: expected ≥1 polygon pad in hit list, got 0 (silent-filter regression)`,
    );
    for (const p of polygonHits) {
      assert(
        Number.isFinite(p.x) && Number.isFinite(p.y),
        `describe_region U2 polygon: hit ${p.label} has non-finite centre`,
      );
    }
    console.log(
      `  ✓ describe_region U2 polygon: ${pads.length} pads in region, ${polygonHits.length} polygon`,
    );
  } catch (err) {
    failed += 1;
    console.log(`  ✗ describe_region U2 polygon: ${err instanceof Error ? err.message : String(err)}`);
  }

  try {
    const r: any = await client.callTool({
      name: "tscircuit_describe_pour",
      arguments: { board: "tape-adapter", selectors: ["GND"] },
    });
    assertOk(r, "describe_pour GND");
    assertTwoBlocks(r, "describe_pour GND");
    assertPrefixedMeta(r, "describe_pour GND");
    const match = r.structuredContent.matches[0];
    assert(match, "describe_pour: no match for GND");
    const padsOnNet: number = match.padsOnNet;
    const padsInsideIsland: number = match.padsInsideIsland;
    const notInside: string[] = match.padsNotInsideIsland;
    assert(
      typeof padsOnNet === "number" && typeof padsInsideIsland === "number",
      "describe_pour: padsOnNet / padsInsideIsland must be numeric",
    );
    assert(
      padsInsideIsland + notInside.length === padsOnNet,
      `describe_pour GND: padsInsideIsland(${padsInsideIsland}) + notInside(${notInside.length}) != padsOnNet(${padsOnNet})`,
    );
    console.log(
      `  ✓ describe_pour GND — padsOnNet=${padsOnNet}, padsInsideIsland=${padsInsideIsland}, notInside=[${notInside.join(", ")}]`,
    );
  } catch (err) {
    failed += 1;
    console.log(`  ✗ describe_pour GND: ${err instanceof Error ? err.message : String(err)}`);
  }

  if (failed > 0) throw new Error(`${failed} polygon-pad smoke check(s) failed`);
}

/* ─── output-hygiene regressions (precision, input knobs) ─────────────────── */
async function runOutputHygieneSmoke(client: Client): Promise<void> {
  console.log("── output hygiene (round3 precision + describe_net includeSegments) ──");
  let failed = 0;

  // 1. Spot-check: every component.center.{x,y} on tape-adapter is rounded
  //    to ≤3 decimal places (1 µm). Ensures round3() actually applies at
  //    structuredContent boundaries, not just in the text render.
  try {
    const r: any = await client.callTool({
      name: "tscircuit_describe_board",
      arguments: { board: "tape-adapter" },
    });
    assertOk(r, "describe_board coord precision");
    const components: Array<{ name: string; center: { x: number; y: number } }> =
      r.structuredContent.components;
    const atTolerance = (n: number) => Math.abs(Math.round(n * 1000) / 1000 - n) < 1e-9;
    const offenders = components.filter(
      (c) => !(atTolerance(c.center.x) && atTolerance(c.center.y)),
    );
    assert(
      offenders.length === 0,
      `describe_board: ${offenders.length} components carry sub-µm float noise: ${offenders
        .slice(0, 3)
        .map((c) => `${c.name}@(${c.center.x}, ${c.center.y})`)
        .join(", ")}`,
    );
    console.log(`  ✓ describe_board coord precision — ${components.length} components, all ≤3-decimal`);
  } catch (err) {
    failed += 1;
    console.log(`  ✗ describe_board coord precision: ${err instanceof Error ? err.message : String(err)}`);
  }

  // 2. describe_net includeSegments=false → routedSegments empty, rollups preserved.
  try {
    const r: any = await client.callTool({
      name: "tscircuit_describe_net",
      arguments: { board: "tape-adapter", selectors: ["GND"], includeSegments: false },
    });
    assertOk(r, "describe_net includeSegments=false");
    const match = r.structuredContent.matches[0];
    assert(match, "describe_net: match missing");
    assert(
      Array.isArray(match.routedSegments) && match.routedSegments.length === 0,
      `describe_net includeSegments=false: expected empty routedSegments, got ${match.routedSegments.length}`,
    );
    assert(
      typeof match.totalWireLengthMm === "number" && match.totalWireLengthMm > 0,
      "describe_net includeSegments=false: totalWireLengthMm rollup should remain",
    );
    assert(
      typeof match.totalVias === "number",
      "describe_net includeSegments=false: totalVias rollup should remain",
    );
    console.log(
      `  ✓ describe_net includeSegments=false — segments suppressed, rollup intact (${match.totalWireLengthMm} mm, ${match.totalVias} vias)`,
    );
  } catch (err) {
    failed += 1;
    console.log(`  ✗ describe_net includeSegments=false: ${err instanceof Error ? err.message : String(err)}`);
  }

  // 3. describe_net (default, includeSegments omitted) → routedSegments populated.
  try {
    const r: any = await client.callTool({
      name: "tscircuit_describe_net",
      arguments: { board: "tape-adapter", selectors: ["GND"] },
    });
    assertOk(r, "describe_net includeSegments default");
    const match = r.structuredContent.matches[0];
    assert(
      Array.isArray(match.routedSegments) && match.routedSegments.length > 0,
      "describe_net default: expected populated routedSegments (back-compat)",
    );
    console.log(`  ✓ describe_net default — routedSegments populated (${match.routedSegments.length} entries)`);
  } catch (err) {
    failed += 1;
    console.log(`  ✗ describe_net default: ${err instanceof Error ? err.message : String(err)}`);
  }

  if (failed > 0) throw new Error(`${failed} output-hygiene smoke check(s) failed`);
}

/* ─── JLC smoke ──────────────────────────────────────────────────────────── */

async function runJlcSmoke(
  client: Client,
  tools: Awaited<ReturnType<Client["listTools"]>>,
): Promise<void> {
  const byName = new Map(tools.tools.map((t) => [t.name, t]));
  const ready = !!byName.get("tscircuit_jlc_search")?.outputSchema;
  if (!ready) {
    console.log("── JLC tools ── (skipped: cache missing or stubs installed)");
    return;
  }
  console.log("── JLC tools ──");

  // All JLC tools follow Path A: [JSON, summary] + structuredContent + prefixed _meta.
  const pathA = (r: any, label: string) => {
    assertTwoBlocks(r, label);
    assertJsonBlock(r, label);
    assertSummaryBlock(r, label);
    assertPrefixedMeta(r, label);
  };

  const checks: Array<{ label: string; run: () => Promise<void> }> = [
    {
      label: "search_help (no args) → categories",
      run: async () => {
        const r: any = await client.callTool({ name: "tscircuit_jlc_search_help", arguments: {} });
        assertOk(r, "search_help no-args");
        pathA(r, "search_help no-args");
        assert(r.structuredContent.kind === "categories", "expected kind=categories");
        assert(r.structuredContent.items.length > 0, "expected ≥1 category");
        assertMeta(r, ["cachePath", "kind", "itemCount"], "search_help no-args");
        assert(r._meta[META_PREFIX + "itemCount"] === r.structuredContent.items.length, "itemCount should match items.length");
      },
    },
    {
      label: "search_help (category=Resistors) → subcategories",
      run: async () => {
        const r: any = await client.callTool({
          name: "tscircuit_jlc_search_help",
          arguments: { category: "Resistors" },
        });
        assertOk(r, "search_help category=Resistors");
        pathA(r, "search_help subcategories");
        assert(r.structuredContent.kind === "subcategories", "expected kind=subcategories");
        assert(r._meta[META_PREFIX + "kind"] === "subcategories", "_meta.kind should echo response kind");
      },
    },
    {
      label: "get_part (lcsc=C7426 NE5532DR)",
      run: async () => {
        const r: any = await client.callTool({
          name: "tscircuit_jlc_get_part",
          arguments: { lcsc: "C7426" },
        });
        assertOk(r, "get_part C7426");
        pathA(r, "get_part");
        assert(r.structuredContent.lcsc === "C7426", "row.lcsc should equal request");
        assert(
          typeof r.structuredContent.has_easyeda_footprint === "boolean" ||
            r.structuredContent.has_easyeda_footprint === null,
          "has_easyeda_footprint must be boolean | null",
        );
        assertMeta(r, ["cachePath", "lcsc", "mpn", "footprintCached"], "get_part");
        assert(r._meta[META_PREFIX + "lcsc"] === "C7426", "_meta.lcsc should equal request");
        assert(typeof r._meta[META_PREFIX + "footprintCached"] === "boolean", "_meta.footprintCached must be boolean");
      },
    },
    {
      label: "search (category=Resistors, limit=3)",
      run: async () => {
        const r: any = await client.callTool({
          name: "tscircuit_jlc_search",
          arguments: { category: "Resistors", limit: 3 },
        });
        assertOk(r, "search Resistors");
        pathA(r, "search");
        assert(Array.isArray(r.structuredContent.rows), "rows must be an array");
        assert(r.structuredContent.returned === r.structuredContent.rows.length, "returned must match rows.length");
        assert(r._meta[META_PREFIX + "rowCount"] === r.structuredContent.returned, "_meta.rowCount must match returned");
        assertMeta(r, ["cachePath", "rowCount", "total"], "search");
      },
    },
  ];

  let failed = 0;
  for (const c of checks) {
    try {
      await c.run();
      console.log(`  ✓ ${c.label}`);
    } catch (err) {
      failed += 1;
      console.log(`  ✗ ${c.label}`);
      console.log(`    ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (failed > 0) throw new Error(`${failed} JLC smoke check(s) failed`);
}

/* ─── drift probe ────────────────────────────────────────────────────────── */

async function runDriftProbe(client: Client): Promise<void> {
  console.log("── Strict-object drift probe (TSCIRC_DRIFT_PROBE=1) ──");
  let threw = false;
  let result: any = null;
  try {
    result = await client.callTool({
      name: "tscircuit_jlc_search_help",
      arguments: {},
    });
  } catch (err) {
    threw = true;
    console.log(`  ✓ SDK threw at protocol level: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!threw) {
    const isErrorResponse = result?.isError === true;
    if (isErrorResponse) {
      console.log(`  ✓ SDK surfaced isError:true — ${result?.content?.[0]?.text ?? "(no text)"}`);
    } else {
      throw new Error(
        "Strict-drift probe FAILED: SDK accepted __drift_probe field. " +
          "outputSchema strict-mode is not being enforced at runtime. " +
          "Check that registerTool is passed the ZodObject (not .shape).",
      );
    }
  }
}

/* ─── assertion helpers ──────────────────────────────────────────────────── */

function assertOk(res: any, label: string): void {
  if (res.isError) {
    throw new Error(`${label}: isError:true — ${res.content?.[0]?.text ?? "(no text)"}`);
  }
  assert(res.structuredContent, `${label}: structuredContent missing`);
  assert(res._meta, `${label}: _meta missing`);
}

function assertTwoBlocks(res: any, label: string): void {
  assert(Array.isArray(res.content), `${label}: content missing`);
  assert(res.content.length === 2, `${label}: expected 2 content blocks, got ${res.content.length}`);
}

function assertJsonBlock(res: any, label: string): void {
  const b = res.content?.[0];
  assert(b?.type === "text", `${label}: block[0] must be text`);
  assert(typeof b.text === "string" && b.text.startsWith("{"), `${label}: block[0].text must start with '{'`);
  try { JSON.parse(b.text); } catch { throw new Error(`${label}: block[0].text not valid JSON`); }
  const ann = b.annotations ?? {};
  assert(
    Array.isArray(ann.audience) && ann.audience.length === 1 && ann.audience[0] === "assistant",
    `${label}: block[0].annotations.audience must be ["assistant"]`,
  );
  assert(typeof ann.priority === "number" && ann.priority >= 0 && ann.priority <= 1, `${label}: block[0].annotations.priority must be 0..1`);
  assert(typeof ann.lastModified === "string" && ann.lastModified.endsWith("Z"), `${label}: block[0].annotations.lastModified must be ISO-8601`);
}

function assertSummaryBlock(res: any, label: string): void {
  const b = res.content?.[1];
  assert(b?.type === "text", `${label}: block[1] must be text`);
  assert(typeof b.text === "string" && !b.text.startsWith("{"), `${label}: block[1].text must not start with '{'`);
  const bytes = new TextEncoder().encode(b.text).length;
  assert(bytes < 2048, `${label}: block[1].text too large (${bytes} bytes)`);
  const ann = b.annotations ?? {};
  assert(
    Array.isArray(ann.audience) && ann.audience.length === 1 && ann.audience[0] === "user",
    `${label}: block[1].annotations.audience must be ["user"]`,
  );
}

function assertPrefixedMeta(res: any, label: string): void {
  assert(res._meta && typeof res._meta === "object", `${label}: _meta missing`);
  const bad = Object.keys(res._meta).filter((k) => !k.startsWith(META_PREFIX));
  assert(bad.length === 0, `${label}: _meta keys not prefixed: ${bad.join(", ")}`);
}

/** Required meta keys; pass BARE names (auto-prefixed lookup). */
function assertMeta(res: any, required: string[], label: string): void {
  for (const bare of required) {
    const key = META_PREFIX + bare;
    assert(Object.prototype.hasOwnProperty.call(res._meta, key), `${label}: _meta[${key}] missing`);
  }
}

/** render_board: [text summary, image] + no structuredContent + prefixed _meta. */
function assertRenderBoardBlocks(res: any, label: string): void {
  assert(res.content?.length === 2, `${label}: expected 2 content blocks, got ${res.content?.length}`);
  assert(res.structuredContent === undefined, `${label}: render_board MUST NOT return structuredContent (workaround for github.com/anthropics/claude-code/issues/31208)`);
  const t = res.content[0];
  assert(t?.type === "text", `${label}: block[0] must be text`);
  assert(typeof t.text === "string" && !t.text.startsWith("{"), `${label}: block[0].text must be human-readable, not JSON`);
  assert(
    Array.isArray(t.annotations?.audience) && t.annotations.audience.length === 1 && t.annotations.audience[0] === "user",
    `${label}: block[0].annotations.audience must be ["user"]`,
  );
  const i = res.content[1];
  assert(i?.type === "image", `${label}: block[1] must be image`);
  assert(i.mimeType === "image/png", `${label}: block[1].mimeType must be image/png`);
  assert(typeof i.data === "string" && i.data.length > 0, `${label}: block[1].data must be non-empty base64`);
  assert(
    Array.isArray(i.annotations?.audience) &&
      i.annotations.audience.includes("user") &&
      i.annotations.audience.includes("assistant"),
    `${label}: block[1].annotations.audience must include user and assistant`,
  );
  assertPrefixedMeta(res, label);
}

if (import.meta.main) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
