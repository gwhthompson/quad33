#!/usr/bin/env bun
/**
 * tscircuit routing-aware inspection MCP server (stdio), v2.
 *
 * Six `describe_*` text tools + one `render_board` image tool:
 *   - tscircuit_describe_board(board)                          → orientation
 *   - tscircuit_describe_component(board, selectors[])         → component detail
 *   - tscircuit_describe_group(board, selectors[])             → group detail
 *   - tscircuit_describe_net(board, selectors[])               → net topology
 *   - tscircuit_describe_pour(board, selectors[], layer?)      → copper-pour islands + pad/via connectivity
 *   - tscircuit_describe_region(board, x, y, radius, layer?)   → coordinate inspector
 *   - tscircuit_render_board(board, layer?, region?, highlight?) → annotated PNG
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import { cjuIndexed, getBoundsOfPcbElements } from "@tscircuit/circuit-json-util";
import { getBoundsCenter } from "@tscircuit/math-utils";
import {
  runAllPlacementChecks,
  runAllNetlistChecks,
  runAllPinSpecificationChecks,
} from "@tscircuit/checks";
import { length, type AnyCircuitElement } from "circuit-json";
import { z } from "zod";
import { Resvg } from "@resvg/resvg-js";
import { convertCircuitJsonToPcbSvg } from "circuit-to-svg";
import { existsSync, statSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, relative, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { registerJlc } from "./jlc/index.ts";
import type {
  DescribeBoardOutput,
  DescribeComponentOutput,
  DescribeGroupOutput,
  DescribeNetOutput,
  DescribePourOutput,
  DescribeRegionOutput,
} from "./schemas.ts";
import {
  describeBoardOutputSchema,
  describeComponentOutputSchema,
  describeGroupOutputSchema,
  describeNetOutputSchema,
  describePourOutputSchema,
  describeRegionOutputSchema,
  twoBlockResult,
  imageWithSummary,
} from "./schemas.ts";

/* ============================================================================
 * 1. Board path resolution + mtime-invalidated cache
 * ========================================================================== */

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));

function findProjectRoot(): string {
  let dir = SCRIPT_DIR;
  while (dir !== "/") {
    if (existsSync(join(dir, "tscircuit.config.json"))) return dir;
    dir = dirname(dir);
  }
  throw new Error("could not locate project root");
}

// Prefer Claude Code's CLAUDE_PROJECT_DIR (passed to MCP stdio servers); the
// import.meta.url up-walk in findProjectRoot() is the fallback for manual launches.
const PROJECT_ROOT = process.env.CLAUDE_PROJECT_DIR ?? findProjectRoot();
const BOARDS_DIR = join(PROJECT_ROOT, "dist", "boards", "tscircuit");
const SRC_BOARDS_DIR = join(PROJECT_ROOT, "boards", "tscircuit");
const SRC_IMPORTS_DIR = join(PROJECT_ROOT, "imports");
const PROGRESS_TICK_MS = 2000;
const REBUILD_ERROR_TAIL_LINES = 15;

function listAvailableBoards(): string[] {
  if (!existsSync(BOARDS_DIR)) return [];
  return readdirSync(BOARDS_DIR, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(join(BOARDS_DIR, e.name, "circuit.json")))
    .map((e) => e.name)
    .sort();
}

function resolveBoardPath(board: string): string {
  if (isAbsolute(board) && existsSync(board)) return board;
  if (board.endsWith("circuit.json") && existsSync(resolve(board))) return resolve(board);
  const bare = join(BOARDS_DIR, board, "circuit.json");
  if (existsSync(bare)) return bare;
  const avail = listAvailableBoards();
  throw new Error(`no circuit.json for board '${board}' — available: ${avail.join(", ") || "(none; run `bun run build`)"}`);
}

interface DrcItem {
  type: string;
  x: number | null;
  y: number | null;
  message: string;
  raw: unknown;
}

/** Minimal shape probed across circuit-json error records and @tscircuit/checks runner output. Fields are optional — some classes lack coords entirely (pcb_footprint_overlap_error, pcb_courtyard_overlap_error, pcb_placement_error). */
type DrcDiagnostic = {
  type?: string;
  error_type?: string;
  warning_type?: string;
  message?: string;
  center?: { x?: number; y?: number };
  pcb_center?: { x?: number; y?: number };
  component_center?: { x?: number; y?: number };
  pcb_component_ids?: readonly string[];
};

/** These warnings run to hundreds of instances on these boards and aren't actionable. */
const DRC_IGNORE_TYPES: ReadonlySet<string> = new Set([
  "source_component_pins_underspecified_warning",
  "source_no_power_pin_defined_warning",
  "source_no_ground_pin_defined_warning",
]);

function normalizeDrcDiagnostic(raw: unknown): DrcItem | null {
  if (!raw || typeof raw !== "object") return null;
  const d = raw as DrcDiagnostic;
  const type = d.error_type ?? d.warning_type ?? d.type;
  if (!type || DRC_IGNORE_TYPES.has(type)) return null;
  const coord = d.center ?? d.pcb_center ?? d.component_center;
  const x = typeof coord?.x === "number" ? coord.x : null;
  const y = typeof coord?.y === "number" ? coord.y : null;
  return { type, x, y, message: d.message ?? "", raw };
}

interface Loaded {
  path: string;
  boardName: string;
  circuit: AnyCircuitElement[];
  db: ReturnType<typeof cjuIndexed>;
  mtimeMs: number;
  /** pcb_port_id → pcb_trace[] touching that port (via wire endpoints). */
  tracesByPort: Map<string, any[]>;
  /** source_net_id → source_trace[] on that net. */
  tracesByNet: Map<string, any[]>;
  /** source_port_id → source_trace[] mentioning that port (covers array-valued FK). */
  sourceTracesByPort: Map<string, any[]>;
  /** source_group_id → pcb_group (one-to-one; not indexed by byRelation). */
  pcbGroupBySourceGroup: Map<string, any>;
  /** All courtyard elements flattened (avoids scanning the full circuit array). */
  courtyards: any[];
  /** Root subcircuit source_group, or null. */
  rootSubcircuit: any | null;
  /** DRC items with normalised geometry — computed once per load. */
  drcItems: DrcItem[];
  /** source_net_id → pcb_copper_pour[] (pours carrying that net). */
  poursByNet: Map<string, any[]>;
  /** pcb_copper_pour_id → outer-ring bbox. Used as a cheap pre-filter before pointInPolygon. */
  pourBboxes: Map<string, Bbox>;
}

const cache = new Map<string, Loaded>();

function pushMulti<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const arr = map.get(key);
  if (arr) arr.push(value);
  else map.set(key, [value]);
}

function walkSources(dir: string, out: string[]): void {
  if (!existsSync(dir)) return;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith(".") || e.name === "__snapshots__" || e.name === "node_modules") continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walkSources(p, out);
    else if (e.isFile() && (e.name.endsWith(".tsx") || e.name.endsWith(".ts"))) out.push(p);
  }
}

/**
 * Newest source-file mtime that could invalidate a board's circuit.json. Scoped per-board
 * so an edit to `preamplifier.circuit.tsx` doesn't flag `amplifier` as stale:
 *   - the board's own `<board>.circuit.tsx`
 *   - shared non-board files in `boards/tscircuit/` (`outlines.ts`, `streamer.tsx`, …)
 *   - `imports/**` (any import could belong to any board; narrower scoping would need full
 *     import-graph parsing — imports over-flag slightly but a rebuild is always safe)
 */
function newestSourceMtime(boardName: string | null): { path: string; mtimeMs: number } | null {
  const files: string[] = [];
  if (existsSync(SRC_BOARDS_DIR)) {
    for (const e of readdirSync(SRC_BOARDS_DIR, { withFileTypes: true })) {
      if (!e.isFile()) continue;
      const isOtherBoard = e.name.endsWith(".circuit.tsx") && e.name !== `${boardName}.circuit.tsx`;
      if (isOtherBoard) continue;
      if (e.name.endsWith(".ts") || e.name.endsWith(".tsx")) files.push(join(SRC_BOARDS_DIR, e.name));
    }
  }
  walkSources(SRC_IMPORTS_DIR, files);
  let best: { path: string; mtimeMs: number } | null = null;
  for (const p of files) {
    try {
      const m = statSync(p).mtimeMs;
      if (!best || m > best.mtimeMs) best = { path: p, mtimeMs: m };
    } catch {/* file vanished mid-walk, ignore */}
  }
  return best;
}

/**
 * Minimal shape of the `extra` argument the MCP SDK passes as the second param
 * to each tool handler. We only need the bits relevant to progress notifications.
 * Typed structurally so we don't have to pull in the SDK's full request-handler types.
 */
interface ToolExtra {
  sendNotification?: (notif: { method: string; params: Record<string, unknown> }) => Promise<void> | void;
  _meta?: { progressToken?: string | number };
}

/** Concurrency lock: two describe_* calls on the same stale board share a single rebuild. */
const inflightRebuilds = new Map<string, Promise<void>>();

/**
 * Shell out to `bun scripts/build-board.ts <board>` (the manifest-writing build) and await completion. Shared across concurrent
 * callers via inflightRebuilds. Emits progress notifications every 2s if the caller sent
 * a progressToken. Throws on non-zero exit — the MCP SDK wraps throws to `isError: true`.
 */
async function rebuildLocked(tsxPath: string, boardName: string, extra?: ToolExtra): Promise<void> {
  const existing = inflightRebuilds.get(tsxPath);
  if (existing) return existing;

  const task = (async () => {
    const relTsx = relative(PROJECT_ROOT, tsxPath);
    const progressToken = extra?._meta?.progressToken;
    const send = progressToken !== undefined && extra?.sendNotification
      ? (progress: number, message: string) => {
          try {
            void extra.sendNotification!({
              method: "notifications/progress",
              params: { progressToken, progress, message },
            });
          } catch { /* notifications are best-effort */ }
        }
      : null;

    console.error(`[tscircuit-mcp] rebuild ${boardName} — stale, running \`bun scripts/build-board.ts ${boardName}\``);
    send?.(0, `Rebuilding ${boardName} (can take 20-30s for preamp/tape-adapter)…`);

    const startMs = Date.now();
    const proc = Bun.spawn(["bun", "scripts/build-board.ts", boardName], {
      cwd: PROJECT_ROOT,
      stdout: "pipe",
      stderr: "pipe",
    });

    // The build gives no mid-build signal; emit a monotonic tick every 2s so long calls don't look hung.
    let tick = 0;
    const ticker = send ? setInterval(() => {
      tick += 1;
      send(tick, `Rebuilding ${boardName}… ${Math.round((Date.now() - startMs) / 1000)}s elapsed`);
    }, PROGRESS_TICK_MS) : null;

    const exitCode = await proc.exited;
    if (ticker) clearInterval(ticker);
    const elapsedMs = Date.now() - startMs;

    if (exitCode !== 0) {
      const stderr = await Bun.readableStreamToText(proc.stderr).catch(() => "");
      const stdout = await Bun.readableStreamToText(proc.stdout).catch(() => "");
      const tail = ((stderr || stdout).split("\n").filter(Boolean).slice(-REBUILD_ERROR_TAIL_LINES).join("\n")) || "(no output)";
      console.error(`[tscircuit-mcp] rebuild ${boardName} FAILED (exit ${exitCode}, ${elapsedMs}ms)`);
      throw new Error(
        `build failed for ${relTsx} (exit ${exitCode}, ${Math.round(elapsedMs / 1000)}s).\n` +
        `Last output:\n${tail}\n\n` +
        `Fix the source file and retry, or run manually: bun run build:board ${boardName}`,
      );
    }

    console.error(`[tscircuit-mcp] rebuild ${boardName} OK (${elapsedMs}ms)`);
  })();

  inflightRebuilds.set(tsxPath, task);
  try {
    await task;
  } finally {
    inflightRebuilds.delete(tsxPath);
  }
}

async function load(board: string, extra?: ToolExtra): Promise<Loaded> {
  const path = resolveBoardPath(board);
  let mtimeMs = statSync(path).mtimeMs;
  const boardName = path.startsWith(BOARDS_DIR)
    ? path.slice(BOARDS_DIR.length + 1).replace(/\/circuit\.json$/, "")
    : null;

  // Auto-rebuild if any source is newer than circuit.json. Shells out to `bun scripts/build-board.ts`
  // under an in-flight lock. Throws on build failure — SDK wraps to `isError: true`.
  if (boardName) {
    const tsxPath = join(SRC_BOARDS_DIR, `${boardName}.circuit.tsx`);
    if (existsSync(tsxPath)) {
      const newestSrc = newestSourceMtime(boardName);
      if (newestSrc && newestSrc.mtimeMs > mtimeMs) {
        await rebuildLocked(tsxPath, boardName, extra);
        mtimeMs = statSync(path).mtimeMs;
      }
    }
  }

  const hit = cache.get(path);
  if (hit && hit.mtimeMs === mtimeMs) return hit;

  const circuit = (await Bun.file(path).json()) as AnyCircuitElement[];
  const db = cjuIndexed(circuit, {
    indexConfig: { byId: true, byType: true, byRelation: true, bySubcircuit: true, byCustomField: ["name"] },
  });

  const tracesByPort = new Map<string, any[]>();
  for (const t of db.pcb_trace.list() as any[]) {
    const touched = new Set<string>();
    for (const pt of (t.route ?? []) as any[]) {
      if (pt.start_pcb_port_id) touched.add(pt.start_pcb_port_id);
      if (pt.end_pcb_port_id) touched.add(pt.end_pcb_port_id);
    }
    for (const id of touched) pushMulti(tracesByPort, id, t);
  }

  const tracesByNet = new Map<string, any[]>();
  const sourceTracesByPort = new Map<string, any[]>();
  for (const t of db.source_trace.list() as any[]) {
    for (const nid of t.connected_source_net_ids ?? []) pushMulti(tracesByNet, nid, t);
    for (const pid of t.connected_source_port_ids ?? []) pushMulti(sourceTracesByPort, pid, t);
  }

  const pcbGroupBySourceGroup = new Map<string, any>();
  for (const pg of db.pcb_group.list() as any[]) {
    if (pg.source_group_id) pcbGroupBySourceGroup.set(pg.source_group_id, pg);
  }

  const courtyards: any[] = [
    ...(db.pcb_courtyard_rect.list() as any[]),
    ...(db.pcb_courtyard_circle.list() as any[]),
    ...(db.pcb_courtyard_outline.list() as any[]),
    ...(db.pcb_courtyard_polygon.list() as any[]),
  ];

  let rootSubcircuit: any | null = null;
  for (const g of db.source_group.list() as any[]) {
    if (g.is_subcircuit && !g.parent_source_group_id) { rootSubcircuit = g; break; }
  }

  const drcItems: DrcItem[] = [];
  const seenDiagnostics = new Set<string>();
  const pushDiagnostic = (raw: unknown): void => {
    const item = normalizeDrcDiagnostic(raw);
    if (!item) return;
    const d = raw as DrcDiagnostic & { source_component_id?: string; pcb_component_id?: string };
    const identity = `${item.type}|${d.source_component_id ?? d.pcb_component_id ?? ""}|${item.message}`;
    if (seenDiagnostics.has(identity)) return;
    seenDiagnostics.add(identity);
    drcItems.push(item);
  };

  // (a) Every persisted *_error / *_warning element in circuit.json.
  for (const el of circuit) {
    const t = (el as DrcDiagnostic).type;
    if (typeof t === "string" && (t.endsWith("_error") || t.endsWith("_warning"))) {
      pushDiagnostic(el);
    }
  }

  // (b) Runtime placement / netlist / pin-specification checks. The build embeds
  // some of the same findings under other ids, so (a) and (b) are merged by
  // type, component and message. Matches
  // `bun run check:drc` = tsci check netlist && tsci check placement.
  // Routing-tier checks excluded — check:drc doesn't run them.
  const runnerResults = [
    ...(await runAllPlacementChecks(circuit)),
    ...(await runAllNetlistChecks(circuit)),
    ...(await runAllPinSpecificationChecks(circuit)),
  ];
  for (const r of runnerResults) pushDiagnostic(r);

  const poursByNet = new Map<string, any[]>();
  const pourBboxes = new Map<string, Bbox>();
  for (const p of db.pcb_copper_pour.list() as any[]) {
    if (p.source_net_id) pushMulti(poursByNet, p.source_net_id, p);
    const bbox = bboxOfVertices(pourOuterVertices(p));
    if (bbox) pourBboxes.set(p.pcb_copper_pour_id, bbox);
  }

  const entry: Loaded = {
    path, boardName: boardName ?? path, circuit, db, mtimeMs,
    tracesByPort, tracesByNet, sourceTracesByPort,
    pcbGroupBySourceGroup, courtyards, rootSubcircuit, drcItems,
    poursByNet, pourBboxes,
  };
  cache.set(path, entry);
  return entry;
}

/* ============================================================================
 * 2. Formatting utilities
 * ========================================================================== */

const fmt = (n: number | null | undefined, d = 3) =>
  typeof n === "number" && Number.isFinite(n) ? (Math.abs(n) < 1e-9 ? "0" : n.toFixed(d)) : "—";
const fmt2 = (n: number | null | undefined) => fmt(n, 2);

/**
 * Quantise a numeric coordinate to 1 µm (0.001 mm) for structuredContent
 * emission. Rationale:
 * - 53% of tape-adapter pad coords have meaningful data at the 3rd decimal
 *   (imperial-origin / rotated-footprint placements snap to 0.001 mm).
 * - Below 3 decimals is FP rotation-transform noise (e.g. .999999999844).
 * - Matches `fmt(n, 3)` used throughout the text-render side.
 * - 10× below realistic PCB fab placement tolerance (~10 µm).
 *
 * Apply at emission boundaries so structuredContent never leaks FP noise.
 */
const round3 = (n: number): number => Math.round(n * 1000) / 1000;
const round3Nullable = (n: number | null | undefined): number | null =>
  typeof n === "number" && Number.isFinite(n) ? round3(n) : null;

/** Structured-content chokepoint for `{ x, y }` points — one-call coord quantise. */
const roundPoint = (p: { x: number; y: number }): { x: number; y: number } =>
  ({ x: round3(p.x), y: round3(p.y) });
const roundPointN = (
  p: { x: number; y: number } | null | undefined,
): { x: number; y: number } | null => (p == null ? null : roundPoint(p));

/** `pcb_component.display_offset_*` is the user's pcbX / pcbY as a length string ("-4.41mm"). */
const sourceOffset = (displayOffset: string | undefined, derived: number): number =>
  displayOffset === undefined ? derived : length.parse(displayOffset);

/** Structured-content chokepoint for axis-aligned bboxes. */
const roundBbox = (b: {
  minX: number; minY: number; maxX: number; maxY: number;
}): { minX: number; minY: number; maxX: number; maxY: number } => ({
  minX: round3(b.minX), minY: round3(b.minY),
  maxX: round3(b.maxX), maxY: round3(b.maxY),
});
const pt = (x: number | null | undefined, y: number | null | undefined) => `(${fmt(x)}, ${fmt(y)})`;
/** Integer-preserving degree formatter: 180 → "180°", 180.5 → "180.50°". */
const deg = (n: number | null | undefined) =>
  typeof n !== "number" || !Number.isFinite(n) ? "—°"
  : Number.isInteger(n) ? `${n}°`
  : `${fmt2(n)}°`;
const pad = (s: string, n: number) => s.padEnd(n).slice(0, n);

function formatOhms(r: number): string {
  if (!isFinite(r)) return "—";
  if (r >= 1e6) return `${(r / 1e6).toFixed(2).replace(/\.?0+$/, "")}MΩ`;
  if (r >= 1e3) return `${(r / 1e3).toFixed(2).replace(/\.?0+$/, "")}kΩ`;
  return `${r}Ω`;
}

function formatFarads(c: number): string {
  if (!isFinite(c)) return "—";
  if (c >= 1e-6) return `${(c * 1e6).toFixed(2).replace(/\.?0+$/, "")}µF`;
  if (c >= 1e-9) return `${(c * 1e9).toFixed(2).replace(/\.?0+$/, "")}nF`;
  if (c >= 1e-12) return `${(c * 1e12).toFixed(2).replace(/\.?0+$/, "")}pF`;
  return `${c}F`;
}

function resolveValue(src: any): string {
  if (!src) return "—";
  switch (src.ftype) {
    case "simple_resistor":
      return src.display_resistance ?? (typeof src.resistance === "number" ? formatOhms(src.resistance) : "—");
    case "simple_capacitor":
      return src.display_capacitance ?? (typeof src.capacitance === "number" ? formatFarads(src.capacitance) : "—");
    default: {
      const mpn: string | undefined = src.manufacturer_part_number;
      const jl: string | undefined = src.supplier_part_numbers?.jlcpcb?.[0];
      return mpn ?? jl ?? "—";
    }
  }
}

function resolveValueWithSupplier(src: any): string {
  const v = resolveValue(src);
  const jl = src?.supplier_part_numbers?.jlcpcb?.[0];
  if (src?.ftype !== "simple_chip" && jl && v !== "—") return `${v}  (jlcpcb=${jl})`;
  return v;
}

function pinLabel(l: Loaded, sourcePortId: string): string {
  const sp: any = l.db.source_port.get(sourcePortId);
  if (!sp) return sourcePortId;
  const owner: any = l.db.source_component.get(sp.source_component_id);
  const pin = sp.name ?? `pin${sp.pin_number ?? "?"}`;
  return owner ? `${owner.name}.${pin}` : pin;
}

function pcbPortToPin(l: Loaded, pcbPortId: string): string {
  const port: any = l.db.pcb_port.get(pcbPortId);
  if (!port) return pcbPortId;
  return pinLabel(l, port.source_port_id);
}

/* ============================================================================
 * 3. Shape printers
 * ========================================================================== */

function padShapeStr(p: any): string {
  switch (p.shape) {
    case "circle":        return `circle r=${fmt2(p.radius)} mm`;
    case "rect":          return `rect ${fmt2(p.width)}×${fmt2(p.height)} mm`;
    case "rotated_rect":  return `rect ${fmt2(p.width)}×${fmt2(p.height)} mm @${fmt2(p.ccw_rotation ?? 0)}°`;
    case "pill":          return `pill ${fmt2(p.width)}×${fmt2(p.height)} mm r=${fmt2(p.radius)} mm`;
    case "rotated_pill":  return `pill ${fmt2(p.width)}×${fmt2(p.height)} mm r=${fmt2(p.radius)} mm @${fmt2(p.ccw_rotation ?? 0)}°`;
    case "polygon":       return `polygon ${(p.points ?? []).length}-pt`;
    default:              return `shape=${p.shape}`;
  }
}

function holeShapeStr(h: any): string {
  switch (h.shape) {
    case "circle":
      return `circle outer∅=${fmt2(h.outer_diameter)} hole∅=${fmt2(h.hole_diameter)}`;
    case "oval":
    case "pill":
      return `${h.shape} outer ${fmt2(h.outer_width)}×${fmt2(h.outer_height)} hole ${fmt2(h.hole_width)}×${fmt2(h.hole_height)}`;
    case "circular_hole_with_rect_pad":
      return `circular-hole-in-rect hole∅=${fmt2(h.hole_diameter)} pad ${fmt2(h.rect_pad_width)}×${fmt2(h.rect_pad_height)} off(${fmt2(h.hole_offset_x ?? 0)},${fmt2(h.hole_offset_y ?? 0)})`;
    case "pill_hole_with_rect_pad":
      return `pill-hole-in-rect hole ${fmt2(h.hole_width)}×${fmt2(h.hole_height)} pad ${fmt2(h.rect_pad_width)}×${fmt2(h.rect_pad_height)}`;
    case "rotated_pill_hole_with_rect_pad":
      return `rotated-pill-hole-in-rect hole ${fmt2(h.hole_width)}×${fmt2(h.hole_height)} @${fmt2(h.hole_ccw_rotation ?? 0)}° pad ${fmt2(h.rect_pad_width)}×${fmt2(h.rect_pad_height)} @${fmt2(h.rect_ccw_rotation ?? 0)}°`;
    case "hole_with_polygon_pad":
      return `hole-with-polygon-pad ${(h.pad_outline ?? []).length}-pt outline`;
    default:
      return `shape=${h.shape}`;
  }
}

function shortPadGeom(p: any): string {
  // Delegate to padShapeStr so every shape (incl. polygon / circle /
  // rotated_rect / pill) gets a coherent geometric summary. Prior
  // implementation read `p.width` / `p.height` directly, producing
  // "smtpad NaN×NaN" for polygon (null w/h) and circle (no w/h) pads.
  return `smtpad ${padShapeStr(p)}`;
}

function shortHoleGeom(h: any): string {
  if (h.shape === "circle") return `plated-hole Ø${fmt2(h.outer_diameter)} mm`;
  return `plated-hole ${h.shape}`;
}

/**
 * Canonical axis-aligned centre of any pcb element (pad, hole, via, trace,
 * courtyard). Mirrors `@tscircuit/checks`'s `getPadCenter` — midpoint of
 * the bounds from the canonical `getBoundsOfPcbElements`, which is the
 * one function in the ecosystem that correctly handles every pcb_smtpad
 * shape variant (circle / rect / rotated_rect / pill / rotated_pill /
 * polygon) and every pcb_plated_hole variant. Returns null only when the
 * element carries no resolvable geometry — in valid circuit.json this
 * cannot happen for a pcb_smtpad or pcb_plated_hole.
 */
function padCenter(
  el: AnyCircuitElement | null | undefined,
): { x: number; y: number } | null {
  if (!el) return null;
  const b = getBoundsOfPcbElements([el]);
  if (!Number.isFinite(b.minX) || !Number.isFinite(b.minY)) return null;
  // `getBoundsCenter` is the canonical @tscircuit/math-utils midpoint helper
  // that `@tscircuit/checks`'s getPadCenter composes with getBoundsOfPcbElements.
  const c = getBoundsCenter(b);
  return { x: round3(c.x), y: round3(c.y) };
}

function courtyardLine(pcb: any, cy: any): string {
  switch (cy.type) {
    case "pcb_courtyard_rect": {
      const bodyOver = pcb
        ? `(${(cy.width - pcb.width) >= 0 ? "+" : ""}${fmt2(cy.width - pcb.width)}×${(cy.height - pcb.height) >= 0 ? "+" : ""}${fmt2(cy.height - pcb.height)} over body, Δ=${fmt2(Math.hypot(cy.center.x - pcb.center.x, cy.center.y - pcb.center.y))} mm)`
        : "";
      const rot = cy.ccw_rotation ? ` @${deg(cy.ccw_rotation)}` : "";
      return `courtyard center=${pt(cy.center.x, cy.center.y)}  size=${fmt2(cy.width)}×${fmt2(cy.height)} mm${rot}  ${bodyOver}`.trim();
    }
    case "pcb_courtyard_circle":
      return `courtyard center=${pt(cy.center.x, cy.center.y)}  circle r=${fmt2(cy.radius)} mm`;
    case "pcb_courtyard_outline":
      return `courtyard outline ${(cy.outline ?? []).length}-pt polygon`;
    case "pcb_courtyard_polygon":
      return `courtyard polygon ${(cy.points ?? []).length}-pt`;
    default:
      return `courtyard (${cy.type})`;
  }
}

/* ============================================================================
 * 4. Geometry helpers
 * ========================================================================== */

interface Bbox { minX: number; minY: number; maxX: number; maxY: number; }

function pointToBboxDistance(x: number, y: number, b: Bbox): number {
  const dx = x < b.minX ? b.minX - x : x > b.maxX ? x - b.maxX : 0;
  const dy = y < b.minY ? b.minY - y : y > b.maxY ? y - b.maxY : 0;
  return Math.hypot(dx, dy);
}

function bboxOverlapsCircle(b: Bbox, cx: number, cy: number, r: number): boolean {
  return pointToBboxDistance(cx, cy, b) <= r;
}

function bboxOfVertices(vs: Array<{ x: number; y: number }>): Bbox | null {
  if (!vs || vs.length === 0) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const v of vs) {
    if (v.x < minX) minX = v.x; if (v.x > maxX) maxX = v.x;
    if (v.y < minY) minY = v.y; if (v.y > maxY) maxY = v.y;
  }
  return { minX, minY, maxX, maxY };
}

function wireSegmentsLength(route: any[]): number {
  let len = 0;
  let prev: any = null;
  for (const pt of route) {
    if (pt.route_type !== "wire") { prev = null; continue; }
    if (prev) len += Math.hypot(pt.x - prev.x, pt.y - prev.y);
    prev = pt;
  }
  return len;
}

function getCourtyards(l: Loaded, pcbComponentId: string): any[] {
  return [
    ...l.db.pcb_courtyard_rect.list({ pcb_component_id: pcbComponentId } as any),
    ...l.db.pcb_courtyard_circle.list({ pcb_component_id: pcbComponentId } as any),
    ...l.db.pcb_courtyard_outline.list({ pcb_component_id: pcbComponentId } as any),
    ...l.db.pcb_courtyard_polygon.list({ pcb_component_id: pcbComponentId } as any),
  ];
}

function componentBbox(l: Loaded, pcbComponentId: string): Bbox | null {
  const elems: any[] = [
    ...l.db.pcb_smtpad.list({ pcb_component_id: pcbComponentId } as any),
    ...l.db.pcb_plated_hole.list({ pcb_component_id: pcbComponentId } as any),
    ...getCourtyards(l, pcbComponentId),
  ];
  if (elems.length === 0) return null;
  try { return getBoundsOfPcbElements(elems as any) as Bbox; } catch { return null; }
}

// Pour geometry — handles brep (common) and rect (documented variant nothing currently emits).
// Bulge/arc vertices are treated as straight edges; all boards today have bulge=0, so area and
// point-in-polygon are exact for this project. If a curved pour ever appears, polygonArea is a
// lower bound and pointInPolygon can misclassify points within ~bulge-sagitta of an arced edge.
type Pt = { x: number; y: number };

function pourOuterVertices(p: any): Pt[] {
  if (p.shape === "rect") {
    const cx = p.center?.x ?? 0, cy = p.center?.y ?? 0;
    const hw = (p.width ?? 0) / 2, hh = (p.height ?? 0) / 2;
    const r = ((p.rotation ?? 0) * Math.PI) / 180;
    const cs = Math.cos(r), sn = Math.sin(r);
    return [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([x, y]) => ({
      x: cx + x * cs - y * sn,
      y: cy + x * sn + y * cs,
    }));
  }
  return p.brep_shape?.outer_ring?.vertices ?? p.outline ?? p.points ?? [];
}

function pourInnerRings(p: any): Pt[][] {
  if (p.shape === "rect") return [];
  return (p.brep_shape?.inner_rings ?? []).map((r: any) => r.vertices ?? []);
}

function polygonArea(vs: Pt[]): number {
  if (!vs || vs.length < 3) return 0;
  let a = 0;
  for (let i = 0, j = vs.length - 1; i < vs.length; j = i++) {
    a += (vs[j]!.x + vs[i]!.x) * (vs[j]!.y - vs[i]!.y);
  }
  return Math.abs(a) / 2;
}

function pointInPolygon(x: number, y: number, vs: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = vs.length - 1; i < vs.length; j = i++) {
    const xi = vs[i]!.x, yi = vs[i]!.y, xj = vs[j]!.x, yj = vs[j]!.y;
    if (((yi > y) !== (yj > y)) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function pointInIsland(x: number, y: number, p: any): boolean {
  if (!pointInPolygon(x, y, pourOuterVertices(p))) return false;
  for (const ring of pourInnerRings(p)) if (pointInPolygon(x, y, ring)) return false;
  return true;
}

function padLayersFor(pad: any): string[] {
  if (pad.type === "pcb_smtpad") return pad.layer ? [pad.layer] : [];
  if (pad.type === "pcb_plated_hole") return pad.layers ?? [];
  if (pad.type === "pcb_via") {
    const ls: string[] = [];
    if (pad.from_layer) ls.push(pad.from_layer);
    if (pad.to_layer && pad.to_layer !== pad.from_layer) ls.push(pad.to_layer);
    return ls;
  }
  return [];
}

/* ============================================================================
 * 5. Trace / connectivity formatters (per pad)
 * ========================================================================== */

function routedTraceLine(l: Loaded, padPcbPortId: string): string {
  const traces = l.tracesByPort.get(padPcbPortId) ?? [];
  if (traces.length === 0) return "→ unrouted";
  const parts: string[] = [];
  for (const t of traces) {
    const route = (t.route ?? []) as any[];
    const wires = route.filter((r) => r.route_type === "wire");
    const vias = route.filter((r) => r.route_type === "via");
    const widths = Array.from(new Set(wires.map((w) => fmt2(w.width)))).join("/");
    const layers = Array.from(new Set(wires.map((w) => w.layer))).join("/");
    const otherEndId =
      route.find((r) => r.end_pcb_port_id && r.end_pcb_port_id !== padPcbPortId)?.end_pcb_port_id ??
      route.find((r) => r.start_pcb_port_id && r.start_pcb_port_id !== padPcbPortId)?.start_pcb_port_id;
    const thisEndsHereCount = route.filter((r) =>
      (r.route_type === "wire") &&
      ((r.start_pcb_port_id === padPcbPortId) || (r.end_pcb_port_id === padPcbPortId))
    ).length;
    let otherLabel: string;
    if (otherEndId) otherLabel = pcbPortToPin(l, otherEndId);
    else if (vias.length > 0) otherLabel = "(via junction — terminates on via, not a pad)";
    else otherLabel = "(no resolvable endpoint)";
    // Self-loop detection: both endpoints refer back to this pad only.
    const startId = route.find((r) => r.start_pcb_port_id)?.start_pcb_port_id;
    const endId = route.find((r) => r.end_pcb_port_id)?.end_pcb_port_id;
    const isStub = startId === padPcbPortId && endId === padPcbPortId;
    const viaDesc = vias.length
      ? ` via ${vias.length} transition${vias.length > 1 ? "s" : ""} [${vias.map((v) => `${v.from_layer}→${v.to_layer}`).join(", ")}]`
      : "";
    const stub = isStub ? " [STUB — trace returns to same pad]" : "";
    parts.push(`${wires.length}-seg wire (w=${widths}mm, ${layers}) → ${otherLabel}${viaDesc}${stub}`);
  }
  return `→ routed: ${parts.join("; ")}`;
}

function connectivityLine(l: Loaded, sourcePortId: string): string {
  const traces = l.sourceTracesByPort.get(sourcePortId) ?? [];
  if (traces.length === 0) return "→ conn: (none)";

  const netParts: string[] = [];
  const seenNets = new Set<string>();
  const directMates = new Set<string>();

  for (const t of traces) {
    const netIds: string[] = t.connected_source_net_ids ?? [];
    const otherPortsInTrace: string[] = (t.connected_source_port_ids ?? [])
      .filter((pid: string) => pid !== sourcePortId)
      .map((pid: string) => pinLabel(l, pid));
    if (netIds.length) {
      for (const nid of netIds) {
        if (seenNets.has(nid)) continue;
        seenNets.add(nid);
        const net: any = l.db.source_net.get(nid);
        const name = net?.name ?? nid;
        const netMates = new Set<string>();
        for (const nt of l.tracesByNet.get(nid) ?? []) {
          for (const pid of (nt.connected_source_port_ids ?? []) as string[]) {
            if (pid !== sourcePortId) netMates.add(pinLabel(l, pid));
          }
        }
        const sorted = [...netMates].sort();
        const preview = sorted.length > 8
          ? `${sorted.slice(0, 8).join(", ")}, (+${sorted.length - 8} more)`
          : sorted.join(", ");
        netParts.push(`net=${name}${sorted.length ? ` → ${preview}` : " (only this port on net)"}`);
      }
    } else {
      for (const p of otherPortsInTrace) directMates.add(p);
    }
  }
  const parts: string[] = [];
  if (directMates.size) parts.push(`direct → ${[...directMates].sort().join(", ")}`);
  parts.push(...netParts);
  return `→ conn: ${parts.join("; ") || "(self)"}`;
}

/* ============================================================================
 * 6. Group helpers
 * ========================================================================== */

function childrenOfGroup(l: Loaded, sourceGroupId: string): any[] {
  return (l.db.source_group.list() as any[])
    .filter((g) => g.parent_source_group_id === sourceGroupId)
    .sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));
}

function pcbGroupFor(l: Loaded, sourceGroupId: string): any | null {
  return l.pcbGroupBySourceGroup.get(sourceGroupId) ?? null;
}

function ancestorChain(l: Loaded, sourceGroupId: string): any[] {
  const chain: any[] = [];
  let cur: any = l.db.source_group.get(sourceGroupId);
  while (cur?.parent_source_group_id) {
    const parent: any = l.db.source_group.get(cur.parent_source_group_id);
    if (!parent || chain.includes(parent)) break;
    chain.push(parent);
    cur = parent;
  }
  return chain;
}

function componentsInSourceGroup(l: Loaded, sourceGroupId: string, directOnly: boolean): any[] {
  const direct = (l.db.source_component.list() as any[])
    .filter((sc) => sc.source_group_id === sourceGroupId);
  if (directOnly) return direct.sort((a, b) => a.name.localeCompare(b.name));
  const descendantIds = new Set<string>([sourceGroupId]);
  const stack = [sourceGroupId];
  while (stack.length) {
    const id = stack.pop()!;
    for (const c of childrenOfGroup(l, id)) {
      if (!descendantIds.has(c.source_group_id)) { descendantIds.add(c.source_group_id); stack.push(c.source_group_id); }
    }
  }
  return (l.db.source_component.list() as any[])
    .filter((sc) => sc.source_group_id && descendantIds.has(sc.source_group_id))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/* ============================================================================
 * 7. DRC helpers
 * ========================================================================== */

function drcErrorsForComponent(l: Loaded, pcbComponentId: string, componentName: string): DrcItem[] {
  // Match either an explicit pcb_component_ids field (present on pcb_trace_error
  // and pcb_courtyard_overlap_error) or the component name embedded in message
  // text — the two sources don't always overlap.
  const nameRe = componentName
    ? new RegExp(`\\.${componentName}[ >.]|\\[${componentName}\\]`)
    : null;
  return l.drcItems.filter((d) => {
    const ids = (d.raw as { pcb_component_ids?: readonly string[] } | null)?.pcb_component_ids;
    if (Array.isArray(ids) && ids.includes(pcbComponentId)) return true;
    return !!nameRe && nameRe.test(d.message);
  });
}

/* ============================================================================
 * 8. Per-component block formatting
 * ========================================================================== */

function anchorInfo(l: Loaded, pcb: any): { tag: string; anchorCenter: { x: number; y: number } | null; groupName: string | null } {
  if (pcb.positioned_relative_to_pcb_group_id) {
    const pg: any = l.db.pcb_group.get(pcb.positioned_relative_to_pcb_group_id);
    const label = pg?.name ? `${pg.name} (${pg.pcb_group_id})` : (pg?.pcb_group_id ?? pcb.positioned_relative_to_pcb_group_id);
    return {
      tag: `anchor=${label}`,
      anchorCenter: pg?.center ?? null,
      groupName: pg?.name ?? null,
    };
  }
  return { tag: "anchor=board", anchorCenter: { x: 0, y: 0 }, groupName: null };
}

type ComponentDetail = DescribeComponentOutput["matches"][number];

function rotatedRectExtent(width: number, height: number, ccwRotationDegrees: number): { width: number; height: number } {
  const radians = (ccwRotationDegrees * Math.PI) / 180;
  const cos = Math.abs(Math.cos(radians));
  const sin = Math.abs(Math.sin(radians));
  return { width: width * cos + height * sin, height: width * sin + height * cos };
}

function courtyardSummary(cy: any): ComponentDetail["courtyards"][number] {
  const shape: "rect" | "circle" | "outline" | "polygon" =
    cy.type === "pcb_courtyard_rect" ? "rect"
    : cy.type === "pcb_courtyard_circle" ? "circle"
    : cy.type === "pcb_courtyard_polygon" ? "polygon"
    : "outline";
  // outline / polygon courtyards have no width/height/center fields — they carry
  // geometry as a vertex array. Derive an axis-aligned bbox via the canonical
  // bounds fn so callers always get a real physical extent, never null, for
  // axial caps / THT / RF parts (the field width=2/height=24.5 = pad-bbox bug).
  let derived: { width: number; height: number; center: { x: number; y: number } } | null = null;
  if (shape === "outline" || shape === "polygon") {
    try {
      const b = getBoundsOfPcbElements([cy] as any) as Bbox;
      if (Number.isFinite(b.minX) && Number.isFinite(b.maxX) && Number.isFinite(b.minY) && Number.isFinite(b.maxY)) {
        derived = {
          width: b.maxX - b.minX,
          height: b.maxY - b.minY,
          center: { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 },
        };
      }
    } catch { /* degenerate geometry — fall back to nulls below */ }
  }
  const center = cy.center && typeof cy.center.x === "number" && typeof cy.center.y === "number"
    ? { x: cy.center.x, y: cy.center.y }
    : derived?.center ?? null;
  const worldAxisExtent = typeof cy.width === "number" && typeof cy.height === "number"
    ? rotatedRectExtent(cy.width, cy.height, cy.ccw_rotation ?? 0)
    : null;
  return {
    shape,
    center,
    width: worldAxisExtent?.width ?? derived?.width ?? null,
    height: worldAxisExtent?.height ?? derived?.height ?? null,
    radius: typeof cy.radius === "number" ? cy.radius : null,
  };
}

function formatComponentBlock(l: Loaded, src: any): { text: string; data: ComponentDetail } {
  const pcb: any = l.db.pcb_component.list({ source_component_id: src.source_component_id } as any)[0];
  if (!pcb) {
    return {
      text: `${src.name}  ${src.ftype}  ${resolveValue(src)}  (no pcb_component — unplaced)`,
      data: {
        name: src.name,
        ftype: src.ftype,
        value: resolveValue(src),
        groupName: "none",
        layer: "",
        rotation: 0,
        center: { x: 0, y: 0 },
        width: 0,
        height: 0,
        anchorGroupName: null,
        anchorCenter: null,
        sourceCoordOffset: { x: 0, y: 0 },
        courtyards: [],
        pads: [],
        holes: [],
        drc: [],
        placed: false,
      },
    };
  }

  const anchor = anchorInfo(l, pcb);
  const sg: any = src.source_group_id ? l.db.source_group.get(src.source_group_id) : null;
  const groupName = sg?.name ?? "none";
  const valueLine = resolveValueWithSupplier(src);
  const header =
    `${src.name}  ${src.ftype}  ${valueLine}  group=${groupName}  ${anchor.tag}  layer=${pcb.layer}  rot=${deg(pcb.rotation ?? 0)}`;

  const body = `  body          center=${pt(pcb.center.x, pcb.center.y)}   size=${fmt2(pcb.width)}×${fmt2(pcb.height)} mm`;

  const offX = sourceOffset(pcb.display_offset_x, anchor.anchorCenter ? pcb.center.x - anchor.anchorCenter.x : pcb.center.x);
  const offY = sourceOffset(pcb.display_offset_y, anchor.anchorCenter ? pcb.center.y - anchor.anchorCenter.y : pcb.center.y);
  const relDesc = anchor.groupName
    ? `relative to ${anchor.groupName} anchor @ (${fmt(anchor.anchorCenter!.x)}, ${fmt(anchor.anchorCenter!.y)})`
    : "relative to board origin";
  const srcLine = `  source_coords pcbX=${fmt(offX)}, pcbY=${fmt(offY)}  (${relDesc})`;

  const courtyards = getCourtyards(l, pcb.pcb_component_id);
  const cyLines = courtyards.length ? courtyards.map((cy) => `  ${courtyardLine(pcb, cy)}`) : ["  courtyard (none)"];

  const pads: any[] = l.db.pcb_smtpad.list({ pcb_component_id: pcb.pcb_component_id } as any);
  const holes: any[] = l.db.pcb_plated_hole.list({ pcb_component_id: pcb.pcb_component_id } as any);

  const padLines: string[] = [];
  const padData: ComponentDetail["pads"] = [];
  const holeData: ComponentDetail["holes"] = [];
  if (pads.length) {
    padLines.push(`  pads (${pads.length}):`);
    for (const p of pads) {
      const c = padCenter(p);
      if (!c) continue;  // malformed pad (no resolvable geometry) — skip
      const port: any = l.db.pcb_port.get(p.pcb_port_id);
      const srcPort: any = port ? l.db.source_port.get(port.source_port_id) : null;
      const pinName = srcPort?.name ?? `pin${srcPort?.pin_number ?? "?"}`;
      const hintList: string[] = (p.port_hints ?? []).filter((h: string) => h !== pinName);
      const hintsStr = hintList.length ? `   [hints ${hintList.join(", ")}]` : "";
      padLines.push(
        `    ${pad(pinName, 8)} ${pt(c.x, c.y)}  ${padShapeStr(p)}  ${p.layer}${hintsStr}`,
      );
      padLines.push(`           ${routedTraceLine(l, p.pcb_port_id)}`);
      if (srcPort) padLines.push(`           ${connectivityLine(l, srcPort.source_port_id)}`);
      padData.push({
        pinName, x: c.x, y: c.y, shape: padShapeStr(p), layer: p.layer, portHints: hintList,
      });
    }
  }
  if (holes.length) {
    padLines.push(`  holes (${holes.length}):`);
    for (const h of holes) {
      const c = padCenter(h);
      if (!c) continue;
      const port: any = l.db.pcb_port.get(h.pcb_port_id);
      const srcPort: any = port ? l.db.source_port.get(port.source_port_id) : null;
      const pinName = srcPort?.name ?? `pin${srcPort?.pin_number ?? "?"}`;
      const hintList: string[] = (h.port_hints ?? []).filter((x: string) => x !== pinName);
      const hintsStr = hintList.length ? `   [hints ${hintList.join(", ")}]` : "";
      padLines.push(
        `    ${pad(pinName, 8)} ${pt(c.x, c.y)}  ${holeShapeStr(h)}  layers=[${(h.layers ?? []).join(",")}]${hintsStr}`,
      );
      padLines.push(`           ${routedTraceLine(l, h.pcb_port_id)}`);
      if (srcPort) padLines.push(`           ${connectivityLine(l, srcPort.source_port_id)}`);
      holeData.push({
        pinName, x: c.x, y: c.y, shape: holeShapeStr(h), layers: (h.layers ?? []) as string[], portHints: hintList,
      });
    }
  }
  if (!pads.length && !holes.length) padLines.push("  pads (none)");

  const drcs = drcErrorsForComponent(l, pcb.pcb_component_id, src.name);
  const drcLines = drcs.length
    ? [`  drc (${drcs.length}):`, ...drcs.map((d) => `    ${d.type} at ${pt(d.x, d.y)}  "${d.message}"`)]
    : [];

  return {
    text: [header, body, srcLine, ...cyLines, ...padLines, ...drcLines].join("\n"),
    data: {
      name: src.name,
      ftype: src.ftype,
      value: valueLine,
      groupName,
      layer: pcb.layer,
      rotation: round3(pcb.rotation ?? 0),
      center: roundPoint(pcb.center),
      width: round3(pcb.width),
      height: round3(pcb.height),
      anchorGroupName: anchor.groupName,
      anchorCenter: roundPointN(anchor.anchorCenter),
      sourceCoordOffset: roundPoint({ x: offX, y: offY }),
      courtyards: courtyards.map(courtyardSummary),
      pads: padData,
      holes: holeData,
      drc: drcs.map((d) => ({ type: d.type, x: d.x, y: d.y, message: d.message })),
      placed: true,
    },
  };
}

/* ============================================================================
 * 9. describe_board
 * ========================================================================== */

function renderGroupTree(l: Loaded): string[] {
  const root = l.rootSubcircuit;
  const lines: string[] = [];
  if (!root) return ["  (no subcircuit root found)"];

  const nameField = (g: any) => g.name ?? "(unnamed)";

  const walk = (g: any, prefix: string, isLast: boolean, depth: number) => {
    const pg = pcbGroupFor(l, g.source_group_id);
    const bbox = pg ? `${fmt2(pg.width)}×${fmt2(pg.height)} @ (${fmt2(pg.center.x)}, ${fmt2(pg.center.y)})` : "(logic-only — no pcb_group)";
    const pgId = pg?.pcb_group_id ?? "-";
    const branch = depth === 0 ? "" : (isLast ? "└─ " : "├─ ");
    lines.push(`${prefix}${branch}${nameField(g)}  ${pgId}  ${bbox}`);
    const kids = childrenOfGroup(l, g.source_group_id);
    for (let i = 0; i < kids.length; i++) {
      const last = i === kids.length - 1;
      const nextPrefix = prefix + (depth === 0 ? "" : (isLast ? "   " : "│  "));
      walk(kids[i], nextPrefix, last, depth + 1);
    }
  };

  lines.push(`  (root subcircuit)  ${root.source_group_id}`);
  const topKids = childrenOfGroup(l, root.source_group_id);
  for (let i = 0; i < topKids.length; i++) {
    walk(topKids[i], "  ", i === topKids.length - 1, 1);
  }

  const ungrouped = (l.db.source_component.list() as any[]).filter(
    (sc) => !sc.source_group_id || sc.source_group_id === root.source_group_id,
  );
  if (ungrouped.length) {
    const noun = ungrouped.length === 1 ? "component" : "components";
    lines.push(`  (${ungrouped.length} ${noun} directly under root, not in any named group)`);
  }
  return lines;
}

function describeBoard(l: Loaded): { text: string; data: DescribeBoardOutput } {
  const board: any = (l.db.pcb_board.list() as any[])[0];
  const out: string[] = [];

  const data: DescribeBoardOutput = {
    board: null,
    groups: [],
    components: [],
    nets: [],
    drc: l.drcItems.map((d) => ({ type: d.type, x: d.x, y: d.y, message: d.message })),
  };

  if (!board) {
    out.push(`board=${l.boardName}  (no pcb_board element)`);
    return { text: out.join("\n"), data };
  }

  const outlinePts = (board.outline ?? []).length;
  data.board = {
    name: l.boardName,
    width: round3(board.width),
    height: round3(board.height),
    center: roundPoint(board.center),
    numLayers: board.num_layers ?? 2,
    thickness: round3(board.thickness ?? 1.4),
    outlinePolygonPoints: outlinePts,
  };
  out.push(
    `board=${l.boardName}  ${fmt2(board.width)}×${fmt2(board.height)}mm  center=${pt(board.center.x, board.center.y)}  layers=${board.num_layers ?? 2}  thickness=${fmt2(board.thickness ?? 1.4)}mm  outline=${outlinePts ? `${outlinePts}-pt polygon` : "rect"}`,
  );
  out.push("");

  const sourceGroups = l.db.source_group.list() as any[];
  for (const sg of sourceGroups) {
    const pg = pcbGroupFor(l, sg.source_group_id);
    data.groups.push({
      sourceGroupId: sg.source_group_id,
      name: sg.name ?? null,
      parentSourceGroupId: sg.parent_source_group_id ?? null,
      isSubcircuit: !!sg.is_subcircuit,
      pcbGroupId: pg?.pcb_group_id ?? null,
      center: roundPointN(pg?.center),
      width: round3Nullable(pg?.width),
      height: round3Nullable(pg?.height),
    });
  }

  out.push(`group tree (${sourceGroups.length}):`);
  out.push(...renderGroupTree(l));
  out.push("");

  const nets = l.db.source_net.list() as any[];
  for (const n of nets) {
    data.nets.push({
      name: n.name,
      sourceNetId: n.source_net_id,
      kind: n.is_power ? "power" : n.is_ground ? "ground" : "signal",
    });
  }
  const power = nets.filter((n) => n.is_power).map((n) => n.name);
  const ground = nets.filter((n) => n.is_ground).map((n) => n.name);
  const signal = nets.filter((n) => !n.is_power && !n.is_ground).map((n) => n.name);
  const netSummary =
    `nets (${nets.length}):  ` +
    (power.length ? `power: ${power.join(", ")}   ` : "") +
    (ground.length ? `ground: ${ground.join(", ")}   ` : "") +
    (signal.length ? `signal: ${signal.slice(0, 6).join(", ")}${signal.length > 6 ? `, ... (${signal.length - 6} more)` : ""}` : "");
  out.push(netSummary);
  out.push("");

  const allPcb = l.db.pcb_component.list() as any[];
  out.push(`components (${allPcb.length}):`);
  const rows = allPcb.map((pcb) => {
    const sc: any = l.db.source_component.get(pcb.source_component_id);
    const sg: any = sc?.source_group_id ? l.db.source_group.get(sc.source_group_id) : null;
    return { sc, pcb, sgName: sg?.name ?? "—" };
  }).filter((r) => r.sc).sort((a, b) => a.sc.name.localeCompare(b.sc.name));
  for (const { sc, pcb, sgName } of rows) {
    data.components.push({
      name: sc.name,
      ftype: sc.ftype,
      value: resolveValue(sc),
      center: roundPoint(pcb.center),
      rotation: round3(pcb.rotation ?? 0),
      width: round3(pcb.width),
      height: round3(pcb.height),
      layer: pcb.layer,
      groupName: sgName,
    });
  }
  const headers = ["ref", "ftype", "value", "center", "rot", "body", "group", "layer"];
  const W = [
    Math.max(headers[0]!.length, ...rows.map((r) => r.sc.name.length)),
    Math.max(headers[1]!.length, ...rows.map((r) => r.sc.ftype.length)),
    Math.max(headers[2]!.length, ...rows.map((r) => resolveValue(r.sc).length)),
    20,
    Math.max(headers[4]!.length, ...rows.map((r) => String(r.pcb.rotation ?? 0).length)),
    Math.max(headers[5]!.length, ...rows.map((r) => `${fmt2(r.pcb.width)}×${fmt2(r.pcb.height)}`.length)),
    Math.max(headers[6]!.length, ...rows.map((r) => r.sgName.length)),
    Math.max(headers[7]!.length, ...rows.map((r) => (r.pcb.layer ?? "").length)),
  ];
  out.push("  " + headers.map((h, i) => pad(h, W[i]!)).join("  "));
  for (const { sc, pcb, sgName } of rows) {
    const centerStr = `(${fmt2(pcb.center.x).padStart(7)}, ${fmt2(pcb.center.y).padStart(7)})`;
    const cells = [
      sc.name,
      sc.ftype,
      resolveValue(sc),
      centerStr,
      String(pcb.rotation ?? 0),
      `${fmt2(pcb.width)}×${fmt2(pcb.height)}`,
      sgName,
      pcb.layer,
    ];
    out.push("  " + cells.map((c, i) => pad(c, W[i]!)).join("  "));
  }

  out.push("");
  if (l.drcItems.length === 0) {
    out.push(`drc: (none)`);
  } else {
    out.push(`drc (${l.drcItems.length}):`);
    for (const d of l.drcItems) {
      out.push(`  ${pad(d.type, 22)} at ${pt(d.x, d.y).padEnd(22)}  "${d.message}"`);
    }
  }

  return { text: out.join("\n"), data };
}

/* ============================================================================
 * 10. describe_component
 * ========================================================================== */

function resolveComponentSelector(l: Loaded, sel: string): any | null {
  try {
    const hit: any = l.db.source_component.select(sel);
    if (hit) return hit;
  } catch {}
  const bare = sel.replace(/^\./, "");
  return l.db.source_component.getWhere({ name: bare } as any) ?? null;
}

function describeComponent(
  l: Loaded,
  selectors: string[],
): { text: string; data: DescribeComponentOutput } {
  const blocks: string[] = [];
  const data: DescribeComponentOutput = { matches: [], notFound: [] };
  for (const sel of selectors) {
    const src = resolveComponentSelector(l, sel);
    if (!src) {
      const names = (l.db.source_component.list() as any[]).map((s) => s.name).sort();
      blocks.push(`no match for '${sel}' — available: ${names.join(", ")}`);
      data.notFound.push(sel);
      continue;
    }
    const { text, data: compData } = formatComponentBlock(l, src);
    blocks.push(text);
    data.matches.push(compData);
  }
  return { text: blocks.join("\n\n"), data };
}

/* ============================================================================
 * 11. describe_group
 * ========================================================================== */

function findSourceGroupByName(l: Loaded, name: string): any | null {
  const bare = name.replace(/^\./, "");
  for (const g of l.db.source_group.list() as any[]) {
    if (g.name === bare) return g;
  }
  return null;
}

function boundaryCrossingNets(l: Loaded, sourceGroupId: string): Map<string, { inside: Set<string>; outside: Set<string> }> {
  const insideComps = new Set(componentsInSourceGroup(l, sourceGroupId, false).map((c) => c.source_component_id));
  const result = new Map<string, { inside: Set<string>; outside: Set<string> }>();

  // Group all source-trace→port associations by net, then partition ports by inside/outside.
  const netToPorts = new Map<string, Set<string>>();
  for (const t of l.db.source_trace.list() as any[]) {
    const nids: string[] = t.connected_source_net_ids ?? [];
    const ports: string[] = t.connected_source_port_ids ?? [];
    for (const nid of nids) {
      if (!netToPorts.has(nid)) netToPorts.set(nid, new Set());
      const set = netToPorts.get(nid)!;
      for (const p of ports) set.add(p);
    }
  }

  for (const [nid, portSet] of netToPorts.entries()) {
    const inside = new Set<string>();
    const outside = new Set<string>();
    for (const pid of portSet) {
      const sp: any = l.db.source_port.get(pid);
      const owner = sp?.source_component_id;
      const label = pinLabel(l, pid);
      if (owner && insideComps.has(owner)) inside.add(label);
      else outside.add(label);
    }
    if (inside.size > 0 && outside.size > 0) {
      const net: any = l.db.source_net.get(nid);
      result.set(net?.name ?? nid, { inside, outside });
    }
  }
  return result;
}

type GroupDetail = DescribeGroupOutput["matches"][number];

function formatGroupBlock(l: Loaded, sg: any): { text: string; data: GroupDetail } {
  const pg = pcbGroupFor(l, sg.source_group_id);
  const lines: string[] = [];
  const name = sg.name ?? "(unnamed)";
  const sgId = sg.source_group_id;
  const pgId = pg?.pcb_group_id ?? "none";
  const ancestors = ancestorChain(l, sg.source_group_id);
  const subName = sg.is_subcircuit
    ? "(this group is a subcircuit root)"
    : (ancestors.find((a) => a.is_subcircuit)?.name ?? "root");

  lines.push(`${name}  [${sgId} / ${pgId}]  subcircuit=${subName}`);

  if (!pg) {
    lines.push(`  (logic-only group — no spatial footprint)`);
  } else {
    const anchorTag = pg.positioned_relative_to_pcb_group_id
      ? `pcb_group (${pg.positioned_relative_to_pcb_group_id})`
      : "board";
    lines.push(`  anchor=${anchorTag}  position_mode=${pg.position_mode ?? "n/a"}`);
    lines.push(`  center=(${fmt(pg.center.x)}, ${fmt(pg.center.y)})   bbox=${fmt2(pg.width)}×${fmt2(pg.height)} mm`);
  }

  const parentName = ancestors.length ? ancestors.map((a) => a.name ?? "(unnamed)").join(" ← ") : "(none)";
  lines.push(`  parent: ${parentName}`);

  const children: GroupDetail["children"] = [];
  const kids = childrenOfGroup(l, sg.source_group_id);
  if (kids.length === 0) {
    lines.push(`  child groups: (none)`);
  } else {
    lines.push(`  child groups (${kids.length}):`);
    for (const k of kids) {
      const kpg = pcbGroupFor(l, k.source_group_id);
      const bboxStr = kpg ? `${fmt2(kpg.width)}×${fmt2(kpg.height)} @ (${fmt2(kpg.center.x)}, ${fmt2(kpg.center.y)})` : "(logic-only)";
      lines.push(`    ${pad(k.name ?? "(unnamed)", 14)} ${pad(kpg?.pcb_group_id ?? "-", 14)} ${bboxStr}`);
      children.push({
        sourceGroupId: k.source_group_id,
        name: k.name ?? null,
        pcbGroupId: kpg?.pcb_group_id ?? null,
        center: roundPointN(kpg?.center),
        width: round3Nullable(kpg?.width),
        height: round3Nullable(kpg?.height),
      });
    }
  }

  const directComponents: GroupDetail["directComponents"] = [];
  const direct = componentsInSourceGroup(l, sg.source_group_id, true);
  if (direct.length === 0) {
    lines.push(`  direct components: (none)`);
  } else {
    lines.push(`  direct components (${direct.length}):`);
    for (const sc of direct) {
      const pcb: any = l.db.pcb_component.list({ source_component_id: sc.source_component_id } as any)[0];
      if (!pcb) {
        lines.push(`    ${pad(sc.name, 14)} (unplaced)`);
        directComponents.push({ name: sc.name, offset: null, center: null });
        continue;
      }
      const offX = sourceOffset(pcb.display_offset_x, pg ? pcb.center.x - pg.center.x : pcb.center.x);
      const offY = sourceOffset(pcb.display_offset_y, pg ? pcb.center.y - pg.center.y : pcb.center.y);
      lines.push(
        `    ${pad(sc.name, 14)} offset=(${fmt(offX).padStart(8)}, ${fmt(offY).padStart(8)})  abs=(${fmt(pcb.center.x).padStart(8)}, ${fmt(pcb.center.y).padStart(8)})`,
      );
      directComponents.push({
        name: sc.name,
        offset: roundPoint({ x: offX, y: offY }),
        center: roundPoint(pcb.center),
      });
    }
  }

  const crossingData: GroupDetail["boundaryCrossingNets"] = [];
  if (pg) {
    const nets = boundaryCrossingNets(l, sg.source_group_id);
    if (nets.size === 0) {
      lines.push(`  boundary-crossing nets: (none)`);
    } else {
      lines.push(`  boundary-crossing nets (${nets.size}):`);
      for (const [netName, v] of nets.entries()) {
        const inside = [...v.inside].sort();
        const outside = [...v.outside].sort();
        lines.push(`    ${pad(netName, 14)} inside: ${inside.join(", ")}   outside: ${outside.join(", ")}`);
        crossingData.push({ netName, inside, outside });
      }
    }
  }

  return {
    text: lines.join("\n"),
    data: {
      name: sg.name ?? "(unnamed)",
      sourceGroupId: sgId,
      pcbGroupId: pg?.pcb_group_id ?? null,
      subcircuitName: subName,
      isSubcircuit: !!sg.is_subcircuit,
      parentChain: ancestors.map((a) => a.name ?? "(unnamed)"),
      center: roundPointN(pg?.center),
      width: round3Nullable(pg?.width),
      height: round3Nullable(pg?.height),
      anchor: pg?.positioned_relative_to_pcb_group_id ? "pcb_group" : "board",
      anchorPcbGroupId: pg?.positioned_relative_to_pcb_group_id ?? null,
      positionMode: pg?.position_mode ?? null,
      children,
      directComponents,
      boundaryCrossingNets: crossingData,
    },
  };
}

function describeGroup(
  l: Loaded,
  selectors: string[],
): { text: string; data: DescribeGroupOutput } {
  const blocks: string[] = [];
  const data: DescribeGroupOutput = { matches: [], notFound: [] };
  for (const sel of selectors) {
    const sg = findSourceGroupByName(l, sel);
    if (!sg) {
      const names = (l.db.source_group.list() as any[])
        .map((g) => g.name).filter(Boolean).sort();
      blocks.push(`no match for '${sel}' — available: ${names.join(", ")}`);
      data.notFound.push(sel);
      continue;
    }
    const { text, data: grpData } = formatGroupBlock(l, sg);
    blocks.push(text);
    data.matches.push(grpData);
  }
  return { text: blocks.join("\n\n"), data };
}

/* ============================================================================
 * 12. describe_net
 * ========================================================================== */

function findSourceNetByName(l: Loaded, name: string): any | null {
  const bare = name.replace(/^net\./, "").replace(/^\./, "");
  for (const n of l.db.source_net.list() as any[]) {
    if (n.name === bare) return n;
  }
  return null;
}

function membersOfNet(l: Loaded, netId: string): Array<{ sp: any; pad: any | null; hole: any | null; pcbPort: any | null }> {
  const members: Array<{ sp: any; pad: any | null; hole: any | null; pcbPort: any | null }> = [];
  const seen = new Set<string>();
  for (const t of l.tracesByNet.get(netId) ?? []) {
    for (const pid of t.connected_source_port_ids ?? []) {
      if (seen.has(pid)) continue;
      seen.add(pid);
      const sp: any = l.db.source_port.get(pid);
      if (!sp) continue;
      const pcbPort: any = l.db.pcb_port.list({ source_port_id: pid } as any)[0] ?? null;
      const pad: any = pcbPort ? l.db.pcb_smtpad.list({ pcb_port_id: pcbPort.pcb_port_id } as any)[0] ?? null : null;
      const hole: any = pcbPort ? l.db.pcb_plated_hole.list({ pcb_port_id: pcbPort.pcb_port_id } as any)[0] ?? null : null;
      members.push({ sp, pad, hole, pcbPort });
    }
  }
  return members;
}

function poursForNet(l: Loaded, netId: string): any[] {
  return l.poursByNet.get(netId) ?? [];
}

function viasOnNet(l: Loaded, netId: string): any[] {
  const out: any[] = [];
  for (const v of l.db.pcb_via.list() as any[]) {
    if (!v.pcb_trace_id) continue;
    const pt: any = l.db.pcb_trace.get(v.pcb_trace_id);
    const st: any = pt?.source_trace_id ? l.db.source_trace.get(pt.source_trace_id) : null;
    if ((st?.connected_source_net_ids ?? []).includes(netId)) out.push(v);
  }
  return out;
}

interface PourScan {
  /** pin labels reached by at least one pour island. */
  reached: Set<string>;
  /** pcb_port_id → pcb_copper_pour_id the port sits inside (first match). */
  byPort: Map<string, string>;
  /** pcb_copper_pour_id → pin labels covered. */
  byIsland: Map<string, string[]>;
  /** layer → count of member pads on that layer (sum over layers a pad occupies). */
  padsByLayer: Map<string, number>;
  /** layer → count of member pads reached by a pour on that layer. */
  reachedByLayer: Map<string, number>;
}

/**
 * Geometric pad ↔ pour connectivity on a net. Layer-aware; pre-thermal-relief.
 * Bbox pre-filter avoids the ~349-vertex outer-ring raycast for pads outside a big pour.
 */
function scanPourMembership(
  l: Loaded,
  members: Array<{ sp: any; pad: any | null; hole: any | null; pcbPort: any | null }>,
  pours: any[],
): PourScan {
  const reached = new Set<string>();
  const byPort = new Map<string, string>();
  const byIsland = new Map<string, string[]>();
  const padsByLayer = new Map<string, number>();
  const reachedByLayer = new Map<string, number>();

  for (const m of members) {
    const pad = m.pad ?? m.hole;
    const portId = m.pcbPort?.pcb_port_id;
    if (!pad || !portId) continue;
    const c = padCenter(pad);
    if (!c) continue;  // genuinely-degenerate element; exclude from pour scan
    const label = pinLabel(l, m.sp.source_port_id);
    const layers = padLayersFor(pad);
    for (const ly of layers) padsByLayer.set(ly, (padsByLayer.get(ly) ?? 0) + 1);

    for (const p of pours) {
      if (!layers.includes(p.layer)) continue;
      const bbox = l.pourBboxes.get(p.pcb_copper_pour_id);
      if (bbox && (c.x < bbox.minX || c.x > bbox.maxX || c.y < bbox.minY || c.y > bbox.maxY)) continue;
      if (!pointInIsland(c.x, c.y, p)) continue;
      reached.add(label);
      byPort.set(portId, p.pcb_copper_pour_id);
      pushMulti(byIsland, p.pcb_copper_pour_id, label);
      reachedByLayer.set(p.layer, (reachedByLayer.get(p.layer) ?? 0) + 1);
      break;
    }
  }
  return { reached, byPort, byIsland, padsByLayer, reachedByLayer };
}

type NetDetail = DescribeNetOutput["matches"][number];

function formatNetBlock(l: Loaded, net: any): { text: string; data: NetDetail } {
  const lines: string[] = [];
  const scName = (l.db.source_group.list() as any[]).find((g) => g.subcircuit_id === net.subcircuit_id)?.name ?? "root";
  lines.push(`net=${net.name}  [${net.source_net_id}]  ground=${net.is_ground ? "Y" : "N"}  power=${net.is_power ? "Y" : "N"}  subcircuit=${scName}`);

  const baseData: NetDetail = {
    name: net.name,
    sourceNetId: net.source_net_id,
    isGround: !!net.is_ground,
    isPower: !!net.is_power,
    subcircuitName: scName,
    members: [],
    routedSegments: [],
    totalWireLengthMm: 0,
    totalVias: 0,
    pours: [],
    connectivityComponents: [],
  };

  const members = membersOfNet(l, net.source_net_id);
  if (members.length === 0) {
    lines.push(`  member pads: (none)`);
    return { text: lines.join("\n"), data: baseData };
  }

  // Per-member render pass: `padCenter(el)` runs `getBoundsOfPcbElements([el])`
  // which we don't want to repeat between memberToData and the text renderer.
  const renderMember = (
    m: typeof members[number],
  ): { data: NetDetail["members"][number]; loc: string } => {
    const owner: any = l.db.source_component.get(m.sp.source_component_id);
    const name = `${owner?.name ?? "?"}.${m.sp.name ?? `pin${m.sp.pin_number ?? "?"}`}`;
    if (m.pad) {
      const c = padCenter(m.pad);
      const loc = c ? `${pt(c.x, c.y)}  ${m.pad.layer}` : "(unplaced pad)";
      return {
        data: { label: name, x: c?.x ?? null, y: c?.y ?? null, layer: m.pad.layer ?? null, shape: shortPadGeom(m.pad) },
        loc,
      };
    }
    if (m.hole) {
      const c = padCenter(m.hole);
      const layers = (m.hole.layers ?? []).join("/");
      const loc = c ? `${pt(c.x, c.y)}  layers=[${layers}]` : "(unplaced hole)";
      return {
        data: { label: name, x: c?.x ?? null, y: c?.y ?? null, layer: layers || null, shape: shortHoleGeom(m.hole) },
        loc,
      };
    }
    return {
      data: { label: name, x: null, y: null, layer: null, shape: null },
      loc: "(unplaced)",
    };
  };

  if (members.length === 1) {
    const m = members[0]!;
    const { data, loc } = renderMember(m);
    lines.push(`  member pads (1): ${data.label}  ${loc} — single-port, dangling`);
    baseData.members.push(data);
    return { text: lines.join("\n"), data: baseData };
  }

  lines.push(`  member pads (${members.length}):`);
  for (const m of members) {
    const { data, loc } = renderMember(m);
    const geom = m.pad ? shortPadGeom(m.pad) : m.hole ? shortHoleGeom(m.hole) : "";
    lines.push(`    ${pad(data.label, 20)} ${loc}${geom ? `  ${geom}` : ""}`);
    baseData.members.push(data);
  }

  const pcbTraceSet = new Set<any>();
  for (const m of members) {
    if (!m.pcbPort) continue;
    for (const t of l.tracesByPort.get(m.pcbPort.pcb_port_id) ?? []) pcbTraceSet.add(t);
  }
  const pcbTraces = [...pcbTraceSet];

  lines.push(`  routed segments (${pcbTraces.length}):`);
  let totalLen = 0, totalVias = 0;
  const routedPairKeys = new Set<string>();
  for (const t of pcbTraces) {
    const route = (t.route ?? []) as any[];
    const wires = route.filter((r) => r.route_type === "wire");
    const vias = route.filter((r) => r.route_type === "via");
    const widths = Array.from(new Set(wires.map((w) => fmt2(w.width)))).join("/");
    const layers = Array.from(new Set(wires.map((w) => w.layer))).join("/");
    const widthsNum = Array.from(new Set(wires.map((w) => w.width as number)));
    const layersArr = Array.from(new Set(wires.map((w) => w.layer as string)));
    const len = wireSegmentsLength(route);
    totalLen += len;
    totalVias += vias.length;
    const startPortId = route.find((r) => r.start_pcb_port_id)?.start_pcb_port_id;
    const endPortId = route.find((r) => r.end_pcb_port_id)?.end_pcb_port_id;
    const startLabel = startPortId ? pcbPortToPin(l, startPortId) : "?";
    const endLabel = endPortId ? pcbPortToPin(l, endPortId) : "?";
    if (startPortId && endPortId) {
      const key = [startPortId, endPortId].sort().join("|");
      routedPairKeys.add(key);
    }
    const viaDesc = vias.length
      ? `  ${vias.length} vias [${vias.map((v) => `${v.from_layer}→${v.to_layer}`).join(", ")}]`
      : "";
    lines.push(`    ${pad(`${startLabel} → ${endLabel}`, 44)} ${wires.length}-seg wire (w=${widths}mm, ${layers})${viaDesc}  len≈${fmt2(len)}mm`);
    baseData.routedSegments.push({
      pcbTraceId: t.pcb_trace_id,
      startLabel,
      endLabel,
      wireSegments: wires.length,
      widths: widthsNum.map(round3),
      layers: layersArr,
      viaCount: vias.length,
      lengthMm: round3(len),
    });
  }
  baseData.totalWireLengthMm = round3(totalLen);
  baseData.totalVias = totalVias;

  const pours = poursForNet(l, net.source_net_id);
  const pourScan = pours.length ? scanPourMembership(l, members, pours) : null;
  if (pourScan) {
    const countsByLayer = new Map<string, number>();
    for (const p of pours) countsByLayer.set(p.layer, (countsByLayer.get(p.layer) ?? 0) + 1);
    lines.push(`  copper pour (${pours.length} islands total, geometric, pre-thermal-relief)`);
    for (const [ly, n] of [...countsByLayer.entries()].sort()) {
      const padsReached = pourScan.reachedByLayer.get(ly) ?? 0;
      const padsTotal = pourScan.padsByLayer.get(ly) ?? 0;
      lines.push(`    ${ly}: ${n} island${n === 1 ? "" : "s"}, ${padsReached}/${padsTotal} pads inside`);
      baseData.pours.push({ layer: ly, islandCount: n, padsReached, padsTotal });
    }
  }

  const memberPortIds = members.map((m) => m.pcbPort?.pcb_port_id).filter(Boolean) as string[];
  const parent = new Map<string, string>(memberPortIds.map((id) => [id, id]));
  const findRoot = (id: string): string => {
    let r = id;
    while (parent.get(r) !== r) r = parent.get(r)!;
    let cur = id;
    while (parent.get(cur) !== r) { const next = parent.get(cur)!; parent.set(cur, r); cur = next; }
    return r;
  };
  for (const key of routedPairKeys) {
    const [a, b] = key.split("|");
    if (parent.has(a!) && parent.has(b!)) parent.set(findRoot(a!), findRoot(b!));
  }
  if (pourScan) {
    const islandReps = new Map<string, string>();
    for (const [portId, islandId] of pourScan.byPort.entries()) {
      if (!parent.has(portId)) continue;
      const rep = islandReps.get(islandId);
      if (rep) parent.set(findRoot(portId), findRoot(rep));
      else islandReps.set(islandId, portId);
    }
  }
  const components = new Map<string, string[]>();
  for (const id of memberPortIds) {
    const r = findRoot(id);
    if (!components.has(r)) components.set(r, []);
    components.get(r)!.push(id);
  }
  const componentList = [...components.values()];
  const sized = componentList.map((ids) => ids.map((id) => pcbPortToPin(l, id)).sort()).sort((a, b) => b.length - a.length);
  baseData.connectivityComponents = sized;
  const connLabel = pours.length ? "connectivity (wire + pour)" : "wire-routed connectivity";
  if (componentList.length === 1) {
    lines.push(`  ${connLabel}: all ${memberPortIds.length} pads in one connected component`);
  } else {
    const tail = pours.length
      ? "(some pads only touch a pour through an inner-ring keepout — may still connect via thermal relief; use describe_pour for geometry)"
      : "(may still be connected via copper pour — check describe_pour / describe_region at pad coords)";
    lines.push(`  ${connLabel}: ${componentList.length} disconnected components ${tail}:`);
    for (let i = 0; i < sized.length; i++) {
      lines.push(`    [${i + 1}] ${sized[i]!.join(", ")}`);
    }
  }

  lines.push(`  totals: ${pcbTraces.length} routed segments, ${totalVias} vias, ≈${fmt2(totalLen)} mm total wire length`);

  return { text: lines.join("\n"), data: baseData };
}

function describeNet(
  l: Loaded,
  selectors: string[],
): { text: string; data: DescribeNetOutput } {
  const blocks: string[] = [];
  const data: DescribeNetOutput = { matches: [], notFound: [] };
  for (const sel of selectors) {
    const n = findSourceNetByName(l, sel);
    if (!n) {
      const names = (l.db.source_net.list() as any[]).map((x) => x.name).sort();
      blocks.push(`no match for '${sel}' — available: ${names.join(", ")}`);
      data.notFound.push(sel);
      continue;
    }
    const { text, data: netData } = formatNetBlock(l, n);
    blocks.push(text);
    data.matches.push(netData);
  }
  return { text: blocks.join("\n\n"), data };
}

/* ============================================================================
 * 12b. describe_pour — per-net copper-pour geometry & pad/via connectivity
 * ========================================================================== */

type PourLayerFilter = "top" | "bottom" | "both";

type PourDetail = DescribePourOutput["matches"][number];

function formatPourBlock(
  l: Loaded,
  net: any,
  layerFilter: PourLayerFilter,
): { text: string; data: PourDetail } {
  const lines: string[] = [];
  const allPours = poursForNet(l, net.source_net_id);
  const pours = allPours.filter((p) => layerFilter === "both" || p.layer === layerFilter);

  const baseData: PourDetail = {
    netName: net.name,
    sourceNetId: net.source_net_id,
    layerFilter,
    islands: [],
    totalNetAreaMm2: 0,
    totalSubtractedAreaMm2: 0,
    padsOnNet: 0,
    padsInsideIsland: 0,
    padsNotInsideIsland: [],
    viasOnNet: 0,
    viasInsideIsland: 0,
  };

  if (pours.length === 0) {
    lines.push(`net=${net.name}  [${net.source_net_id}]  layer=${layerFilter}  islands: (none)`);
    if (allPours.length > 0) {
      const layers = [...new Set(allPours.map((p) => p.layer))].sort().join(", ");
      lines.push(`  (net has ${allPours.length} pours on other layers: ${layers})`);
    }
    return { text: lines.join("\n"), data: baseData };
  }

  const byLayer = new Map<string, any[]>();
  for (const p of pours) pushMulti(byLayer, p.layer, p);

  const enriched = pours.map((p) => {
    const outer = pourOuterVertices(p);
    const inners = pourInnerRings(p);
    const outerArea = polygonArea(outer);
    const innerArea = inners.reduce((s, r) => s + polygonArea(r), 0);
    return {
      p, outer, inners,
      outerArea, innerArea, netArea: outerArea - innerArea,
      bbox: l.pourBboxes.get(p.pcb_copper_pour_id) ?? bboxOfVertices(outer),
    };
  });

  const totalNet = enriched.reduce((s, e) => s + e.netArea, 0);
  const totalSubtracted = enriched.reduce((s, e) => s + e.innerArea, 0);
  baseData.totalNetAreaMm2 = totalNet;
  baseData.totalSubtractedAreaMm2 = totalSubtracted;
  const perLayerCount = [...byLayer.entries()].sort().map(([l, arr]) => `${l}=${arr.length}`).join(", ");

  lines.push(
    `net=${net.name}  [${net.source_net_id}]  layer=${layerFilter}  ` +
    `islands: ${perLayerCount}  total copper≈${fmt2(totalNet)}mm²  subtracted≈${fmt2(totalSubtracted)}mm²`,
  );

  for (const [layer, arr] of [...byLayer.entries()].sort()) {
    const rows = enriched.filter((e) => e.p.layer === layer).sort((a, b) => b.netArea - a.netArea);
    lines.push("");
    lines.push(`  ${layer} (${arr.length} island${arr.length === 1 ? "" : "s"}):`);
    for (const r of rows) {
      const bb = r.bbox
        ? `bbox=(${fmt2(r.bbox.minX)},${fmt2(r.bbox.minY)})-(${fmt2(r.bbox.maxX)},${fmt2(r.bbox.maxY)})`
        : `bbox=(none)`;
      const rings = r.inners.length
        ? `${r.inners.length} inner ring${r.inners.length === 1 ? "" : "s"} (−${fmt2(r.innerArea)}mm²)`
        : `0 inner rings`;
      lines.push(`    ${pad(r.p.pcb_copper_pour_id, 22)} ${bb}  area≈${fmt2(r.netArea).padStart(7)}mm²  ${String(r.outer.length).padStart(4)} pts  ${rings}`);
      baseData.islands.push({
        pcbCopperPourId: r.p.pcb_copper_pour_id,
        layer: r.p.layer,
        bbox: r.bbox ? roundBbox(r.bbox) : null,
        netAreaMm2: round3(r.netArea),
        innerAreaMm2: round3(r.innerArea),
        outerPointCount: r.outer.length,
        innerRingCount: r.inners.length,
      });
    }
  }

  const members = membersOfNet(l, net.source_net_id);
  const { reached } = scanPourMembership(l, members, pours);
  const padLabels = members.map((m) => pinLabel(l, m.sp.source_port_id));
  const notReached = padLabels.filter((lab) => !reached.has(lab)).sort();
  baseData.padsOnNet = padLabels.length;
  baseData.padsInsideIsland = reached.size;
  baseData.padsNotInsideIsland = notReached;

  lines.push("");
  lines.push(
    `  pads on this net (${padLabels.length}): inside a pour island = ${reached.size}/${padLabels.length}   ` +
    `(geometric, pre-thermal-relief)`,
  );
  if (notReached.length) {
    lines.push(`  pads NOT inside any island: ${notReached.join(", ")}`);
  }

  const vias = viasOnNet(l, net.source_net_id);
  if (vias.length) {
    let onPour = 0;
    for (const v of vias) {
      const layers = padLayersFor(v);
      const hit = pours.some((p) => {
        if (!layers.includes(p.layer)) return false;
        const bbox = l.pourBboxes.get(p.pcb_copper_pour_id);
        if (bbox && (v.x < bbox.minX || v.x > bbox.maxX || v.y < bbox.minY || v.y > bbox.maxY)) return false;
        return pointInIsland(v.x, v.y, p);
      });
      if (hit) onPour++;
    }
    lines.push(`  vias on this net (${vias.length}): sitting inside a same-net pour island = ${onPour}/${vias.length}`);
    baseData.viasOnNet = vias.length;
    baseData.viasInsideIsland = onPour;
  }

  return { text: lines.join("\n"), data: baseData };
}

function describePour(
  l: Loaded,
  selectors: string[],
  layerFilter: PourLayerFilter,
): { text: string; data: DescribePourOutput } {
  const blocks: string[] = [];
  const data: DescribePourOutput = { matches: [], notFound: [] };
  for (const sel of selectors) {
    const n = findSourceNetByName(l, sel);
    if (!n) {
      const netsWithPours = new Set<string>();
      for (const p of l.db.pcb_copper_pour.list() as any[]) {
        if (p.source_net_id) {
          const net: any = l.db.source_net.get(p.source_net_id);
          if (net?.name) netsWithPours.add(net.name);
        }
      }
      const available = [...netsWithPours].sort();
      blocks.push(
        `no match for '${sel}' — nets with pours on this board: ${available.join(", ") || "(none)"}`,
      );
      data.notFound.push(sel);
      continue;
    }
    const { text, data: pourData } = formatPourBlock(l, n, layerFilter);
    blocks.push(text);
    data.matches.push(pourData);
  }
  return { text: blocks.join("\n\n"), data };
}

/* ============================================================================
 * 13. describe_region
 * ========================================================================== */

type LayerFilter = "top" | "bottom" | "any";

function describeRegion(
  l: Loaded,
  x: number,
  y: number,
  radius: number,
  layer: LayerFilter,
): { text: string; data: DescribeRegionOutput } {
  const lines: string[] = [];
  lines.push(`region  center=${pt(x, y)}  radius=${fmt2(radius)} mm  layer=${layer}`);
  lines.push("");

  const data: DescribeRegionOutput = {
    center: { x, y },
    radiusMm: radius,
    layerFilter: layer,
    components: [],
    pads: [],
    traces: [],
    vias: [],
    pours: [],
    boardEdge: null,
    drc: [],
  };

  const comps: Array<{ sc: any; pcb: any; dist: number }> = [];
  for (const pcb of l.db.pcb_component.list() as any[]) {
    const bbox = componentBbox(l, pcb.pcb_component_id);
    if (!bbox) continue;
    const d = pointToBboxDistance(x, y, bbox);
    if (d > radius) continue;
    if (layer !== "any" && pcb.layer !== layer) continue;
    const sc: any = l.db.source_component.get(pcb.source_component_id);
    comps.push({ sc, pcb, dist: d });
  }
  comps.sort((a, b) => a.dist - b.dist);
  if (comps.length === 0) {
    lines.push(`components intersecting: (none)`);
  } else {
    lines.push(`components intersecting (${comps.length}):`);
    for (const c of comps) {
      lines.push(`  ${pad(c.sc.name, 12)} dist=${fmt2(c.dist).padStart(5)}  (center ${fmt2(c.pcb.center.x)}, ${fmt2(c.pcb.center.y)})  body ${fmt2(c.pcb.width)}×${fmt2(c.pcb.height)}`);
      data.components.push({
        name: c.sc.name,
        distanceMm: round3(c.dist),
        center: roundPoint(c.pcb.center),
        width: round3(c.pcb.width),
        height: round3(c.pcb.height),
      });
    }
  }
  lines.push("");

  type PadHit = { el: any; c: { x: number; y: number } };
  const padsHit: PadHit[] = [];
  for (const p of l.db.pcb_smtpad.list() as any[]) {
    if (layer !== "any" && p.layer !== layer) continue;
    const c = padCenter(p);
    if (!c) continue;
    if (Math.hypot(c.x - x, c.y - y) <= radius) padsHit.push({ el: p, c });
  }
  for (const h of l.db.pcb_plated_hole.list() as any[]) {
    const c = padCenter(h);
    if (!c) continue;
    if (Math.hypot(c.x - x, c.y - y) <= radius) padsHit.push({ el: h, c });
  }
  if (padsHit.length === 0) {
    lines.push(`pads in region: (none)`);
  } else {
    lines.push(`pads in region (${padsHit.length}):`);
    for (const { el: p, c } of padsHit) {
      const label = pcbPortToPin(l, p.pcb_port_id);
      if (p.type === "pcb_smtpad") {
        lines.push(`  ${pad(label, 20)} ${pt(c.x, c.y)}  ${padShapeStr(p)}  ${p.layer}`);
        data.pads.push({ label, x: c.x, y: c.y, shape: padShapeStr(p), layerOrLayers: p.layer, kind: "pad" });
      } else {
        lines.push(`  ${pad(label, 20)} ${pt(c.x, c.y)}  ${holeShapeStr(p)}  layers=[${(p.layers ?? []).join(",")}]`);
        data.pads.push({ label, x: c.x, y: c.y, shape: holeShapeStr(p), layerOrLayers: (p.layers ?? []).join("/"), kind: "hole" });
      }
    }
  }
  lines.push("");

  const segHits: Array<{ trace: any; segCount: number; widths: Set<string>; layers: Set<string>; widthsNum: Set<number>; viaCount: number }> = [];
  for (const t of l.db.pcb_trace.list() as any[]) {
    const route = (t.route ?? []) as any[];
    let segCount = 0;
    const widths = new Set<string>();
    const widthsNum = new Set<number>();
    const layers = new Set<string>();
    let viaCount = 0;
    let prev: any = null;
    for (const pt2 of route) {
      if (pt2.route_type === "wire") {
        if (prev && pointOnSegmentDistance(x, y, prev.x, prev.y, pt2.x, pt2.y) <= radius) {
          if (layer === "any" || pt2.layer === layer) {
            segCount++;
            widths.add(fmt2(pt2.width));
            widthsNum.add(pt2.width);
            layers.add(pt2.layer);
          }
        }
        prev = pt2;
      } else if (pt2.route_type === "via") {
        if (Math.hypot(pt2.x - x, pt2.y - y) <= radius) {
          if (layer === "any" || pt2.from_layer === layer || pt2.to_layer === layer) {
            viaCount++;
          }
        }
        prev = null;
      }
    }
    if (segCount > 0 || viaCount > 0) {
      segHits.push({ trace: t, segCount, widths, widthsNum, layers, viaCount });
    }
  }
  if (segHits.length === 0) {
    lines.push(`routed trace segments passing through: (none)`);
  } else {
    lines.push(`routed trace segments passing through (${segHits.length}):`);
    for (const s of segHits) {
      const route = s.trace.route ?? [];
      const startPortId = route.find((r: any) => r.start_pcb_port_id)?.start_pcb_port_id;
      const endPortId = route.find((r: any) => r.end_pcb_port_id)?.end_pcb_port_id;
      const endpoints = [startPortId && pcbPortToPin(l, startPortId), endPortId && pcbPortToPin(l, endPortId)].filter(Boolean).join(" → ");
      const viaStr = s.viaCount ? `, ${s.viaCount} via${s.viaCount > 1 ? "s" : ""}` : "";
      lines.push(`  ${pad(s.trace.pcb_trace_id, 30)} ${endpoints || "?"}   ${s.segCount} seg in region  w=${[...s.widths].join("/")}mm ${[...s.layers].join("/")}${viaStr}`);
      data.traces.push({
        pcbTraceId: s.trace.pcb_trace_id,
        endpoints: endpoints || "?",
        segmentsInRegion: s.segCount,
        widths: [...s.widthsNum],
        layers: [...s.layers],
        viaCount: s.viaCount,
      });
    }
  }
  lines.push("");

  const viaHits: any[] = [];
  for (const v of l.db.pcb_via.list() as any[]) {
    if (Math.hypot(v.x - x, v.y - y) > radius) continue;
    if (layer !== "any" && v.from_layer !== layer && v.to_layer !== layer) continue;
    viaHits.push(v);
  }
  if (viaHits.length === 0) {
    lines.push(`vias in region: (none)`);
  } else {
    lines.push(`vias in region (${viaHits.length}):`);
    for (const v of viaHits) {
      lines.push(
        `  ${pad(v.pcb_via_id, 14)} at ${pt(v.x, v.y)}  ${v.from_layer}→${v.to_layer}  outer∅=${fmt2(v.outer_diameter)} hole∅=${fmt2(v.hole_diameter)}  on trace ${v.pcb_trace_id ?? "?"}`,
      );
      data.vias.push({
        pcbViaId: v.pcb_via_id,
        x: v.x,
        y: v.y,
        fromLayer: v.from_layer,
        toLayer: v.to_layer,
        outerDiameterMm: v.outer_diameter,
        holeDiameterMm: v.hole_diameter,
        pcbTraceId: v.pcb_trace_id ?? null,
      });
    }
  }
  lines.push("");

  const pourHits: Array<{ pour: any; bbox: Bbox }> = [];
  for (const p of l.db.pcb_copper_pour.list() as any[]) {
    if (layer !== "any" && p.layer !== layer) continue;
    const verts = pourOuterVertices(p);
    const bbox = bboxOfVertices(verts);
    if (!bbox) continue;
    if (bboxOverlapsCircle(bbox, x, y, radius)) pourHits.push({ pour: p, bbox });
  }
  if (pourHits.length === 0) {
    lines.push(`copper pours in region: (none)`);
  } else {
    lines.push(`copper pours in region (${pourHits.length}):`);
    for (const { pour, bbox } of pourHits) {
      const net: any = pour.source_net_id ? l.db.source_net.get(pour.source_net_id) : null;
      const netName = net?.name ?? "(unnamed)";
      lines.push(`  ${pour.pcb_copper_pour_id}  net=${netName}  layer=${pour.layer}  bbox=(${fmt2(bbox.minX)},${fmt2(bbox.minY)})-(${fmt2(bbox.maxX)},${fmt2(bbox.maxY)})`);
      data.pours.push({
        pcbCopperPourId: pour.pcb_copper_pour_id,
        netName,
        layer: pour.layer,
        bbox: { minX: bbox.minX, minY: bbox.minY, maxX: bbox.maxX, maxY: bbox.maxY },
      });
    }
  }
  lines.push("");

  const board: any = (l.db.pcb_board.list() as any[])[0];
  if (board) {
    const outline = (board.outline ?? []) as Array<{ x: number; y: number }>;
    if (outline.length) {
      let minD = Infinity;
      for (let i = 0; i < outline.length; i++) {
        const a = outline[i]!; const b = outline[(i + 1) % outline.length]!;
        const d = pointOnSegmentDistance(x, y, a.x, a.y, b.x, b.y);
        if (d < minD) minD = d;
      }
      if (minD <= radius) lines.push(`board edge: within region (closest ≈${fmt2(minD)} mm)`);
      else lines.push(`board edge: ≈${fmt2(minD)} mm away (not within region)`);
      data.boardEdge = { withinRegion: minD <= radius, closestDistanceMm: minD };
    } else {
      lines.push(`board edge: rectangular outline — not computed`);
      data.boardEdge = { withinRegion: false, closestDistanceMm: null };
    }
    lines.push("");
  }

  const drcHits = l.drcItems.filter((d) =>
    d.x !== null && d.y !== null && Math.hypot(d.x - x, d.y - y) <= radius,
  );
  if (drcHits.length === 0) {
    lines.push(`drc in region: (none)`);
  } else {
    lines.push(`drc in region (${drcHits.length}):`);
    for (const d of drcHits) {
      lines.push(`  ${d.type} at ${pt(d.x, d.y)}  "${d.message}"`);
      data.drc.push({ type: d.type, x: d.x, y: d.y, message: d.message });
    }
  }

  return { text: lines.join("\n"), data };
}

function pointOnSegmentDistance(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(px - ax, py - ay);
  let t = ((px - ax) * dx + (py - ay) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/* ============================================================================
 * 14. Board rendering → annotated PNG
 * ========================================================================== */

interface RenderOpts {
  layer: "top" | "bottom" | "both";
  region?: { x: number; y: number; radius: number };
  highlight: {
    components: string[];
    nets: string[];
    drc: boolean;
  };
}

interface RenderResult {
  png: Buffer;
  summary: string;
}

// Annotation overlay colours only — circuit-to-svg owns all PCB geometry colours
// (background, copper, silkscreen, soldermask, courtyards). Alpha is baked into hex
// RGBA (#rrggbbaa); never set an `opacity=` attribute, because resvg panics in
// geom.rs:27 when computing the offscreen-layer bbox for a non-opaque element whose
// coordinates fall outside the SVG viewBox.
const COLORS = {
  overlay: "#000000c0",               // ~75% black — title backdrop
  hlNetGlow: "#bfff008c",             // 55% lime — net-highlight trace overlay
};

const escapeXml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
   .replace(/"/g, "&quot;").replace(/'/g, "&apos;");

/**
 * Design: defer all PCB geometry to `circuit-to-svg` (the same library the dev server
 * uses) so what Claude sees matches what the user sees. We supply a viewport in mm and
 * canvas dimensions in px; the library returns an `<svg>` whose contents are already in
 * pixel space (top-left origin, uniform mm→px scale).
 *
 * Then we splice a thin annotation overlay before the closing `</svg>`: net-glow strokes
 * over real traces, numbered DRC badges, mm labels at every 5 mm along the left and
 * bottom edges, and a title bar that names the highlighted components and nets.
 * Everything in the overlay uses the same mm→px transform circuit-to-svg uses, so
 * coordinates align exactly.
 */
function renderBoard(l: Loaded, opts: RenderOpts): RenderResult {
  const board: any = (l.db.pcb_board.list() as any[])[0];
  if (!board) throw new Error(`no pcb_board on ${l.boardName}`);

  // Requested viewport in mm. Square zoom for region requests; +4 mm padding for full board.
  const reqVp = opts.region
    ? { cx: opts.region.x, cy: opts.region.y, w: opts.region.radius * 2, h: opts.region.radius * 2 }
    : { cx: board.center?.x ?? 0, cy: board.center?.y ?? 0, w: board.width + 8, h: board.height + 8 };

  // Snap viewport bounds outward to multiples of 5 mm. circuit-to-svg's grid pattern
  // tiles from SVG pixel (0,0) which maps to (minX mm, maxY mm); aligning these to
  // multiples of 5 mm makes the library's major lines land on engineering integers
  // (-15, -10, -5, 0, 5, ...) instead of arbitrary fractions of viewport.
  const SNAP = 5;
  const minX = Math.floor((reqVp.cx - reqVp.w / 2) / SNAP) * SNAP;
  const maxX = Math.ceil ((reqVp.cx + reqVp.w / 2) / SNAP) * SNAP;
  const minY = Math.floor((reqVp.cy - reqVp.h / 2) / SNAP) * SNAP;
  const maxY = Math.ceil ((reqVp.cy + reqVp.h / 2) / SNAP) * SNAP;
  const vpW = maxX - minX, vpH = maxY - minY;

  // Anthropic's vision API drops its per-image dimension cap to 2000 once a request
  // carries many images. Pick an integer K = px/mm so canvas = vpW·K × vpH·K. Integer
  // K matters because circuit-to-svg's grid uses shape-rendering="crispEdges" — a
  // non-integer pattern step (e.g. 16.66 px/mm with majorCellSize 83.3 px) snaps
  // adjacent fine lines onto the same pixel and they vanish ("missing every 5th"
  // bug). With integer K every line lands on its own pixel.
  const MAX_PX = 2000;
  const K = Math.max(1, Math.floor(MAX_PX / Math.max(vpW, vpH)));
  const svgW = vpW * K;
  const svgH = vpH * K;
  const sx = K, sy = K;

  // Mm→px transform mirroring circuit-to-svg's internal viewport mapping. The library
  // flips PCB Y so PCB-up appears at the top of the canvas — verified empirically by
  // reading a pad's rendered rect.y and back-solving. Forgetting this flip puts every
  // overlay element on the wrong row.
  const tx = (m: number) => (m - minX) * sx;
  const ty = (m: number) => (maxY - m) * sy;

  const showLayer = (layer?: string) =>
    opts.layer === "both" || !layer || layer === opts.layer;

  const hlCompIds = new Set<string>();
  const hlCompNames: string[] = [];
  for (const sel of opts.highlight.components) {
    const src = resolveComponentSelector(l, sel);
    if (!src) continue;
    const pcb = (l.db.pcb_component.list({ source_component_id: src.source_component_id }) as any[])[0];
    if (pcb) { hlCompIds.add(pcb.pcb_component_id); hlCompNames.push(src.name); }
  }

  const hlNetIds = new Set<string>();
  const hlNetNames: string[] = [];
  for (const sel of opts.highlight.nets) {
    const net = findSourceNetByName(l, sel);
    if (net) { hlNetIds.add(net.source_net_id); hlNetNames.push(net.name); }
  }

  const hlTraceIds = new Set<string>();
  if (hlNetIds.size > 0) {
    for (const t of l.db.pcb_trace.list() as any[]) {
      const st: any = t.source_trace_id ? l.db.source_trace.get(t.source_trace_id) : null;
      const nets: string[] = st?.connected_source_net_ids ?? [];
      if (nets.some((n) => hlNetIds.has(n))) hlTraceIds.add(t.pcb_trace_id);
    }
  }

  // Library does all PCB geometry — silk, courtyards, group bboxes, pads, traces,
  // pours, plus the engineering-aligned 1 mm + 5 mm grid (now that K is integer and
  // (minX, maxY) sit on multiples of 5 mm). shouldDrawErrors is OFF — we draw our
  // own numbered badges and put the messages in the response text instead.
  const baseSvg = convertCircuitJsonToPcbSvg(l.circuit, {
    width: svgW,
    height: svgH,
    viewport: { minX, minY, maxX, maxY },
    layer: opts.layer === "both" ? undefined : opts.layer,
    showCourtyards: true,
    showSolderMask: false,
    showPcbNotes: true,
    showPcbGroups: true,
    shouldDrawErrors: false,
    drawPaddingOutsideBoard: true,
    matchBoardAspectRatio: false,
    grid: {
      cellSize: K,
      majorCellSize: 5 * K,
      lineColor: "rgba(255,255,255,0.06)",
      majorLineColor: "rgba(255,255,255,0.40)",
    },
    // shouldDrawRatsNest: false — redundant with shouldDrawErrors and visually noisy.
    // showAnchorOffsets: false — crashes resvg geom.rs:27 when a parent anchor sits
    //   outside the viewport (normal for region zooms). Library bug, leave off.
  });

  // === Compute anchor coords for DRC errors. ===
  // Each error type carries a different reference: sometimes a `.center`, sometimes
  // referenced component or port IDs. We look up the appropriate point in mm.
  const compById = new Map((l.db.pcb_component.list() as any[]).map((e: any) => [e.pcb_component_id, e]));
  const portById = new Map((l.db.pcb_port.list() as any[]).map((e: any) => [e.pcb_port_id, e]));
  const drcErrors = opts.highlight.drc
    ? (l.circuit as any[]).filter((e) => typeof e.type === "string" && e.type.endsWith("_error"))
    : [];
  const errorAnchor = (err: any): { x: number; y: number } | null => {
    if (err.center?.x !== undefined) return err.center;
    if (err.pcb_center?.x !== undefined) return err.pcb_center;
    if (err.type === "pcb_courtyard_overlap_error" && err.pcb_component_ids?.length) {
      const cs = err.pcb_component_ids.map((id: string) => compById.get(id)?.center).filter(Boolean) as any[];
      if (cs.length) return {
        x: cs.reduce((s, c) => s + c.x, 0) / cs.length,
        y: cs.reduce((s, c) => s + c.y, 0) / cs.length,
      };
    }
    if (err.type === "pcb_trace_error" && err.pcb_port_ids?.length === 2) {
      const ps = err.pcb_port_ids.map((id: string) => portById.get(id)).filter(Boolean) as any[];
      if (ps.length === 2) return { x: (ps[0].x + ps[1].x) / 2, y: (ps[0].y + ps[1].y) / 2 };
    }
    if (err.type === "pcb_component_outside_board_error" && err.pcb_component_id) {
      const c = compById.get(err.pcb_component_id);
      if (c?.center) return c.center;
    }
    return null;
  };

  // === Overlay (all in pixel space) ===
  const ov: string[] = [];

  // Axis labels at every 5 mm major along bottom edge (X) and left edge (Y). Black
  // stroke around white text for legibility on any underlying colour.
  for (let m = Math.ceil(minX / 5) * 5; m <= Math.floor(maxX / 5) * 5; m += 5) {
    ov.push(`<text x="${tx(m) + 4}" y="${svgH - 12}" font-family="monospace" font-size="22" font-weight="bold" fill="white" stroke="black" stroke-width="3" paint-order="stroke">${m}</text>`);
  }
  for (let m = Math.ceil(minY / 5) * 5; m <= Math.floor(maxY / 5) * 5; m += 5) {
    ov.push(`<text x="8" y="${ty(m) - 6}" font-family="monospace" font-size="22" font-weight="bold" fill="white" stroke="black" stroke-width="3" paint-order="stroke">${m}</text>`);
  }
  ov.push(`<text x="8" y="${svgH - 12}" font-family="monospace" font-size="18" font-weight="bold" fill="#ffd60a" stroke="black" stroke-width="3" paint-order="stroke">mm</text>`);

  // Net-highlight glow over real traces (additive, sits on top of library trace).
  for (const t of l.db.pcb_trace.list() as any[]) {
    if (!hlTraceIds.has(t.pcb_trace_id)) continue;
    let prev: { x: number; y: number; layer?: string; width?: number } | null = null;
    for (const r of (t.route ?? []) as any[]) {
      if (r.route_type === "wire") {
        if (prev && showLayer(r.layer)) {
          const wPx = Math.max(((r.width ?? 0.15) * sx) * 2.5, 4);
          ov.push(`<line x1="${tx(prev.x)}" y1="${ty(prev.y)}" x2="${tx(r.x)}" y2="${ty(r.y)}" stroke="${COLORS.hlNetGlow}" stroke-width="${wPx}" stroke-linecap="round"/>`);
        }
        prev = r;
      } else {
        prev = null;
      }
    }
  }

  // DRC numbered badges (small fixed-size yellow circles) + legend lines for the
  // text response. Errors with no resolvable location are listed in the legend with
  // "(no location)" so they're not silently dropped.
  const legendLines: string[] = [];
  drcErrors.forEach((err, i) => {
    const num = i + 1;
    const a = errorAnchor(err);
    const tag = err.type.replace(/^pcb_/, "").replace(/_error$/, "");
    const msg = err.message ?? "(no message)";
    if (a && a.x >= minX && a.x <= maxX && a.y >= minY && a.y <= maxY) {
      const bx = tx(a.x), by = ty(a.y);
      ov.push(`<g><circle cx="${bx}" cy="${by}" r="9" fill="#ffd60a" stroke="black" stroke-width="1.5"/><text x="${bx}" y="${by + 4}" font-family="monospace" font-size="12" font-weight="bold" fill="black" text-anchor="middle">${num}</text></g>`);
      legendLines.push(`  ${num}. [${tag}] ${msg} @ (${fmt2(a.x)}, ${fmt2(a.y)}) mm`);
    } else if (a) {
      legendLines.push(`  ${num}. [${tag}] ${msg} @ (${fmt2(a.x)}, ${fmt2(a.y)}) mm  (out of view)`);
    } else {
      legendLines.push(`  ${num}. [${tag}] ${msg}  (no location)`);
    }
  });

  // Title bar — top-left, monospace on dark backdrop. Always includes the grid spec.
  const titleParts = [l.boardName ?? "board", "grid=1mm/5mm"];
  if (opts.layer !== "both") titleParts.push(`layer=${opts.layer}`);
  if (opts.region) titleParts.push(`region=(${fmt2(opts.region.x)}, ${fmt2(opts.region.y)}) r=${fmt2(opts.region.radius)}`);
  if (hlCompNames.length) titleParts.push(`hl=${hlCompNames.join(",")}`);
  if (hlNetNames.length) titleParts.push(`nets=${hlNetNames.join(",")}`);
  const title = titleParts.join("  •  ");
  const titleW = Math.min(title.length * 12 + 24, svgW - 16);
  ov.push(`<rect x="36" y="6" width="${titleW}" height="32" rx="4" fill="${COLORS.overlay}"/>`);
  ov.push(`<text x="48" y="28" font-family="monospace" font-size="18" font-weight="bold" fill="white">${escapeXml(title)}</text>`);

  const svg = baseSvg.replace(/<\/svg>\s*$/, `<g class="render-overlay">${ov.join("")}</g></svg>`);

  if (process.env.TSCIRC_DUMP_SVG) writeFileSync("/tmp/tscirc_last.svg", svg);
  const png = new Resvg(svg).render().asPng();

  const summary = [
    `rendered ${l.boardName}  ${fmt2(board.width)}×${fmt2(board.height)}mm  layer=${opts.layer}  ${svgW}×${svgH}px  ${K}px/mm`,
    opts.region
      ? `region=(${fmt2(opts.region.x)}, ${fmt2(opts.region.y)}) r=${fmt2(opts.region.radius)}mm  → snapped viewport (${minX}, ${minY}) .. (${maxX}, ${maxY}) mm`
      : `viewport (${minX}, ${minY}) .. (${maxX}, ${maxY}) mm`,
    `grid: 1 mm fine + 5 mm major (engineering-aligned)`,
    legendLines.length
      ? `DRC errors (${drcErrors.length}):\n${legendLines.join("\n")}`
      : opts.highlight.drc ? "DRC errors: none" : null,
    hlCompNames.length ? `highlighted components: ${hlCompNames.join(", ")}` : null,
    hlNetNames.length   ? `highlighted nets: ${hlNetNames.join(", ")}` : null,
  ].filter(Boolean).join("\n");

  return { png: Buffer.from(png), summary };
}

/* ============================================================================
 * 15. MCP server registration
 * ========================================================================== */

const server = new McpServer(
  { name: "tscircuit", version: "0.2.0" },
  {
    instructions:
      "Queries a board's built circuit.json for PCB placement and routing. " +
      "A board whose source is newer than its build is rebuilt first with scripts/build-board.ts, which writes under dist/, can regenerate the board's stitch-via file and can take 20 to 30 s. " +
      "Call describe_board first on a new board: it indexes everything else you can drill into. " +
      "source_coords returned by describe_component and describe_group are the correct frame for `.tsx` edits.",
  },
);

const BOARD_QUERY_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
};

// describe_* tools route through `twoBlockResult` (schemas.ts): content[0] =
// JSON projection of structuredContent (audience=assistant), content[1] =
// short human summary (audience=user). Claude Code (v2.1.119) routes
// structuredContent preferentially per github.com/anthropics/claude-code/issues/45575.
//
// render_board routes through `imageWithSummary` (no outputSchema, no
// structuredContent) — server-side workaround for
// github.com/anthropics/claude-code/issues/31208 to restore native vision.
//
// `lastModified` is the circuit.json mtime so downstream caches can detect
// staleness without probing.
function bareMetaFor(l: Loaded): Record<string, unknown> {
  return { board: l.boardName, circuitJsonPath: l.path };
}

function lastModifiedOf(l: Loaded): string {
  return new Date(l.mtimeMs).toISOString();
}

function shortBoardSummary(d: DescribeBoardOutput): string {
  const dims = d.board ? `${fmt2(d.board.width)}×${fmt2(d.board.height)} mm` : "(no pcb_board)";
  const head = d.board ? `Board: ${d.board.name} (${dims})` : `Board: ${dims}`;
  return `${head}\n${d.components.length} components, ${d.nets.length} nets, ${d.groups.length} groups\nDRC: ${d.drc.length} item(s)`;
}

function matchSummary(label: string, d: { matches: unknown[]; notFound: string[] }): string {
  const head = `${label}: ${d.matches.length} match(es), ${d.notFound.length} not found`;
  return d.notFound.length ? `${head}\nMissing: ${d.notFound.join(", ")}` : head;
}

server.registerTool(
  "tscircuit_describe_board",
  {
    annotations: BOARD_QUERY_ANNOTATIONS,
    description:
      "Board overview: dimensions, group tree with bboxes, component table, nets with power/ground rails, and DRC issues with coordinates. Call first on any new board.",
    inputSchema: { board: z.string().describe("Bare name (e.g. 'amplifier') or path to circuit.json") },
    outputSchema: describeBoardOutputSchema,
  },
  async ({ board }, extra) => {
    const l = await load(board, extra as ToolExtra);
    const { data } = describeBoard(l);
    return twoBlockResult({
      summary: shortBoardSummary(data),
      data,
      lastModified: lastModifiedOf(l),
      bareMeta: bareMetaFor(l),
    });
  },
);

server.registerTool(
  "tscircuit_describe_component",
  {
    annotations: BOARD_QUERY_ANNOTATIONS,
    description:
      "Routing-aware detail for named components: body and courtyard bounds, pad/hole geometry, per-pad routed traces and connectivity, anchor, and source-coord offsets for `.tsx` edits.",
    inputSchema: {
      board: z.string(),
      selectors: z.array(z.string()).min(1).describe("Component refs — tscircuit selectors like '.R1' or bare names like 'R_OUT'. Pin-level ('.U1 > .pin3') not supported."),
    },
    outputSchema: describeComponentOutputSchema,
  },
  async ({ board, selectors }, extra) => {
    const l = await load(board, extra as ToolExtra);
    const { data } = describeComponent(l, selectors);
    return twoBlockResult({
      summary: matchSummary("Components", data),
      data,
      lastModified: lastModifiedOf(l),
      bareMeta: bareMetaFor(l),
    });
  },
);

server.registerTool(
  "tscircuit_describe_group",
  {
    annotations: BOARD_QUERY_ANNOTATIONS,
    description:
      "Group detail for named groups: anchor, bbox, parent chain, child groups, direct children with offsets and absolute positions, and boundary-crossing nets.",
    inputSchema: {
      board: z.string(),
      selectors: z.array(z.string()).min(1).describe("Group names (e.g. 'buffer', 'streamer')"),
    },
    outputSchema: describeGroupOutputSchema,
  },
  async ({ board, selectors }, extra) => {
    const l = await load(board, extra as ToolExtra);
    const { data } = describeGroup(l, selectors);
    return twoBlockResult({
      summary: matchSummary("Groups", data),
      data,
      lastModified: lastModifiedOf(l),
      bareMeta: bareMetaFor(l),
    });
  },
);

server.registerTool(
  "tscircuit_describe_net",
  {
    annotations: BOARD_QUERY_ANNOTATIONS,
    description:
      "Net topology for named nets: member pads with positions and geometry, routed segments with widths/layers/via counts/approximate lengths, unrouted pad-pairs, and totals.",
    inputSchema: {
      board: z.string(),
      selectors: z.array(z.string()).min(1).describe("Net names (e.g. 'GND', 'HT', 'AC_IN')"),
      includeSegments: z
        .boolean()
        .optional()
        .describe(
          "Include the per-trace routedSegments array. Default true. Set false to suppress ~70-entry arrays on dense nets like GND/HT and only receive the rollup fields (totalWireLengthMm, totalVias, pours, connectivityComponents).",
        ),
    },
    outputSchema: describeNetOutputSchema,
  },
  async ({ board, selectors, includeSegments }, extra) => {
    const l = await load(board, extra as ToolExtra);
    const { data } = describeNet(l, selectors);
    if (includeSegments === false) {
      for (const m of data.matches) m.routedSegments = [];
    }
    return twoBlockResult({
      summary: matchSummary("Nets", data),
      data,
      lastModified: lastModifiedOf(l),
      bareMeta: bareMetaFor(l),
    });
  },
);

server.registerTool(
  "tscircuit_describe_pour",
  {
    annotations: BOARD_QUERY_ANNOTATIONS,
    description:
      "Copper pour inspection for a net: islands per layer with bboxes, vertex counts, outer area and subtracted-obstacle area; plus which pads and vias on the net sit inside a same-net pour island (geometric, pre-thermal-relief).",
    inputSchema: {
      board: z.string(),
      selectors: z.array(z.string()).min(1).describe("Net names (e.g. 'GND')"),
      layer: z.enum(["top", "bottom", "both"]).optional().describe("Layer filter (default 'both')"),
    },
    outputSchema: describePourOutputSchema,
  },
  async ({ board, selectors, layer }, extra) => {
    const l = await load(board, extra as ToolExtra);
    const { data } = describePour(l, selectors, layer ?? "both");
    return twoBlockResult({
      summary: matchSummary("Pours", data),
      data,
      lastModified: lastModifiedOf(l),
      bareMeta: bareMetaFor(l),
    });
  },
);

server.registerTool(
  "tscircuit_describe_region",
  {
    annotations: BOARD_QUERY_ANNOTATIONS,
    description:
      "Board contents at a coordinate: components intersecting, pads, trace segments, vias, board edge proximity, and DRC errors. Optional `layer` filter.",
    inputSchema: {
      board: z.string(),
      x: z.number().describe("X coordinate in board mm"),
      y: z.number().describe("Y coordinate in board mm"),
      radius: z.number().optional().describe("Search radius in mm (default 5)"),
      layer: z.enum(["top", "bottom", "any"]).optional().describe("Layer filter (default 'any')"),
    },
    outputSchema: describeRegionOutputSchema,
  },
  async ({ board, x, y, radius, layer }, extra) => {
    const l = await load(board, extra as ToolExtra);
    const { data } = describeRegion(l, x, y, radius ?? 5, layer ?? "any");
    const summary =
      `Region (${fmt2(x)}, ${fmt2(y)}) r=${fmt2(radius ?? 5)}mm layer=${layer ?? "any"}\n` +
      `${data.components.length} components, ${data.pads.length} pads, ${data.traces.length} traces, ` +
      `${data.vias.length} vias, ${data.pours.length} pours\n` +
      `DRC: ${data.drc.length} item(s)`;
    return twoBlockResult({
      summary,
      data,
      lastModified: lastModifiedOf(l),
      bareMeta: bareMetaFor(l),
    });
  },
);

// render_board intentionally omits `outputSchema` and never returns
// `structuredContent`. This is the documented server-side workaround for
// github.com/anthropics/claude-code/issues/31208: when a tool declares an
// outputSchema, Claude Code (v2.1.119) prioritises structuredContent and
// converts the image content block to base64 *text* (~15-25K wasted tokens
// per call, model can't actually see the image). Without an outputSchema,
// the image routes to native vision (~1.6K tokens) and the summary text is
// visible in chat.
server.registerTool(
  "tscircuit_render_board",
  {
    annotations: BOARD_QUERY_ANNOTATIONS,
    description:
      "Annotated PNG of the board with a 1 mm and 5 mm grid, mm labels every 5 mm along the left and bottom edges, numbered DRC badges and highlighted nets, and a title bar. Supports region zoom and layer filter.",
    inputSchema: {
      board: z.string().describe("Bare name (e.g. 'amplifier') or path to circuit.json"),
      layer: z.enum(["top", "bottom", "both"]).optional().describe("Layer filter (default 'both')"),
      region: z.object({
        x: z.number(),
        y: z.number(),
        radius: z.number(),
      }).optional().describe("Zoom to this region (mm); default: full board"),
      highlight: z.object({
        components: z.array(z.string()).optional().describe("Component refs to name in the title bar and summary; they are not marked on the board"),
        nets: z.array(z.string()).optional().describe("Net names to overlay in lime on routed traces"),
        drc: z.boolean().optional().describe("Draw DRC markers (default true)"),
      }).optional(),
    },
  },
  async ({ board, layer, region, highlight }, extra) => {
    const l = await load(board, extra as ToolExtra);
    const resolvedHighlight = {
      components: highlight?.components ?? [],
      nets: highlight?.nets ?? [],
      drc: highlight?.drc ?? true,
    };
    const result = renderBoard(l, {
      layer: layer ?? "both",
      region: region,
      highlight: resolvedHighlight,
    });
    return imageWithSummary({
      summary: result.summary,
      png: result.png,
      lastModified: lastModifiedOf(l),
      bareMeta: bareMetaFor(l),
    });
  },
);

registerJlc(server);

await server.connect(new StdioServerTransport());
console.error(`tscircuit MCP server v0.2.0 ready (project=${PROJECT_ROOT})`);
