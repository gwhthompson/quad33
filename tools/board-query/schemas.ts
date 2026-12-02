/**
 * Zod v4 output schemas for the tscircuit MCP tools.
 *
 * Each tool's callback returns { text, data } where `data` satisfies the
 * matching `z.infer<typeof ...OutputSchema>`. The MCP SDK validates `data`
 * against the schema at response time, so drift between builder and schema
 * fails loudly rather than silently.
 *
 * Convention: shared building blocks use `z.object(...)` (strip extras;
 * resilient to upstream tscircuit field additions). Top-level tool outputs
 * use `z.strictObject(...)` (Zod v4's replacement for the deprecated
 * `.strict()`) — catches accidental field drift in describe* builders.
 */

import { z } from "zod";

/* ─── shared MCP content-annotation primitives ──────────────────────────── */

/** Per MCP 2025-11-25 schema (TextContent / ImageContent → annotations). */
export type ContentAnnotations = {
  audience: Array<"user" | "assistant">;
  priority: number;
  lastModified: string;
};

/** Used by every tool's content blocks — keeps text visible in Claude Code's
 *  chat while the model also reasons over it. Narrow to `["assistant"]` only
 *  when a block is genuinely model-internal. */
export const ALL_AUDIENCES: Array<"user" | "assistant"> = ["user", "assistant"];

/* ─── _meta prefix (MCP §General fields / _meta) ────────────────────────── */

/** Reverse-DNS prefix for every _meta key the server emits.
 *  Spec: https://modelcontextprotocol.io/specification/2025-11-25/basic/index
 *  Second label `atopile` is not in the reserved {mcp, modelcontextprotocol} set. */
export const META_PREFIX = "dev.atopile.quad33/";

export function prefixMeta(
  bare: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(bare)) out[META_PREFIX + k] = v;
  return out;
}

/* ─── summary clamp (chat-bubble safety net) ────────────────────────────── */

/** Hard cap on the user-facing summary block. content[1] should rarely
 *  approach this — author tools to emit concise summaries. UTF-8-safe chop. */
export const SUMMARY_MAX_BYTES = 2048;

export function clampSummary(text: string): string {
  const utf8 = new TextEncoder().encode(text);
  if (utf8.length <= SUMMARY_MAX_BYTES) return text;
  const head = new TextDecoder("utf-8", { fatal: false }).decode(
    utf8.slice(0, SUMMARY_MAX_BYTES - 16),
  );
  return head.replace(/\s*$/, "") + "\n… (truncated)";
}

/* ─── two-block + image+summary response builders ───────────────────────── */

/** Used by describe_* and JLC tools. content[0] is the spec §"SHOULD also
 *  return the serialized JSON" backwards-compat carrier (audience=assistant);
 *  content[1] is the chat-UI summary (audience=user). structuredContent is the
 *  authoritative model-facing payload (Claude Code v2.1.119 routes it
 *  preferentially — see github.com/anthropics/claude-code/issues/45575). */
export function twoBlockResult<T, J = T>(p: {
  summary: string;
  data: T;
  jsonProjection?: J;
  lastModified: string;
  bareMeta: Record<string, unknown>;
}) {
  const json = p.jsonProjection ?? (p.data as unknown as J);
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(json),
        annotations: {
          audience: ["assistant"] as Array<"user" | "assistant">,
          priority: 0.7,
          lastModified: p.lastModified,
        },
      },
      {
        type: "text" as const,
        text: clampSummary(p.summary),
        annotations: {
          audience: ["user"] as Array<"user" | "assistant">,
          priority: 0.9,
          lastModified: p.lastModified,
        },
      },
    ],
    structuredContent: p.data as unknown as Record<string, unknown>,
    _meta: prefixMeta(p.bareMeta),
  };
}

/** render_board only: emits [text summary, image] with NO structuredContent
 *  and NO outputSchema on the tool. Workaround for
 *  github.com/anthropics/claude-code/issues/31208 — Claude Code converts MCP
 *  ImageContent to base64 *text* (eating ~15-25K tokens per call) when the
 *  tool declares an outputSchema; without one, the image routes to native
 *  vision (~1.6K tokens) and the summary text becomes visible too. */
export function imageWithSummary(p: {
  summary: string;
  png: Buffer;
  lastModified: string;
  bareMeta: Record<string, unknown>;
}) {
  return {
    content: [
      {
        type: "text" as const,
        text: clampSummary(p.summary),
        annotations: {
          audience: ["user"] as Array<"user" | "assistant">,
          priority: 0.9,
          lastModified: p.lastModified,
        },
      },
      {
        type: "image" as const,
        data: p.png.toString("base64"),
        mimeType: "image/png",
        annotations: {
          audience: ["user", "assistant"] as Array<"user" | "assistant">,
          priority: 0.7,
          lastModified: p.lastModified,
        },
      },
    ],
    _meta: prefixMeta(p.bareMeta),
  };
}

/* ─── shared building blocks ────────────────────────────────────────────── */

export const pointSchema = z.object({
  x: z.number().describe("mm"),
  y: z.number().describe("mm"),
});

export const bboxSchema = z.object({
  minX: z.number(),
  minY: z.number(),
  maxX: z.number(),
  maxY: z.number(),
});

export const drcItemSchema = z.object({
  type: z.string().describe("e.g. pcb_footprint_overlap_error"),
  x: z.number().nullable().describe("mm; null for classes that don't carry a centre (footprint / courtyard overlaps)"),
  y: z.number().nullable(),
  message: z.string(),
});
export type DrcItemOutput = z.infer<typeof drcItemSchema>;

/* ─── describe_board ────────────────────────────────────────────────────── */

export const boardMetaSchema = z.object({
  name: z.string(),
  width: z.number().describe("mm"),
  height: z.number().describe("mm"),
  center: pointSchema,
  numLayers: z.number().int(),
  thickness: z.number().describe("mm"),
  outlinePolygonPoints: z.number().int().describe("0 = rectangular outline"),
});

export const groupSummarySchema = z.object({
  sourceGroupId: z.string(),
  name: z.string().nullable(),
  parentSourceGroupId: z.string().nullable(),
  isSubcircuit: z.boolean(),
  pcbGroupId: z.string().nullable().describe("null when the group has no spatial footprint"),
  center: pointSchema.nullable(),
  width: z.number().nullable().describe("mm; null when logic-only"),
  height: z.number().nullable(),
});

export const netKindSchema = z.enum(["power", "ground", "signal"]);

export const netSummarySchema = z.object({
  name: z.string(),
  sourceNetId: z.string(),
  kind: netKindSchema,
});

export const componentSummarySchema = z.object({
  name: z.string(),
  ftype: z.string(),
  value: z.string(),
  center: pointSchema,
  rotation: z.number().describe("degrees"),
  width: z.number().describe("mm"),
  height: z.number().describe("mm"),
  layer: z.string(),
  groupName: z.string().describe("'—' when ungrouped"),
});

export const describeBoardOutputSchema = z.strictObject({
  board: boardMetaSchema.nullable().describe("null when no pcb_board element exists"),
  groups: z.array(groupSummarySchema),
  components: z.array(componentSummarySchema),
  nets: z.array(netSummarySchema),
  drc: z.array(drcItemSchema),
});
export type DescribeBoardOutput = z.infer<typeof describeBoardOutputSchema>;

/* ─── describe_component ────────────────────────────────────────────────── */

export const padSummarySchema = z.object({
  pinName: z.string(),
  x: z.number().describe("mm"),
  y: z.number().describe("mm"),
  shape: z.string().describe("padShapeStr output, e.g. 'rect 1.2×0.6'"),
  layer: z.string(),
  portHints: z.array(z.string()),
});

export const holeSummarySchema = z.object({
  pinName: z.string(),
  x: z.number(),
  y: z.number(),
  shape: z.string(),
  layers: z.array(z.string()),
  portHints: z.array(z.string()),
});

export const courtyardSummarySchema = z.object({
  shape: z.enum(["rect", "circle", "outline", "polygon"]),
  center: pointSchema.nullable(),
  width: z.number().nullable().describe("mm; present for rect / bbox-derived shapes"),
  height: z.number().nullable(),
  radius: z.number().nullable().describe("mm; present for circle"),
});

export const componentDetailSchema = z.object({
  name: z.string(),
  ftype: z.string(),
  value: z.string(),
  groupName: z.string(),
  layer: z.string(),
  rotation: z.number().describe("degrees"),
  center: pointSchema,
  width: z.number(),
  height: z.number(),
  anchorGroupName: z.string().nullable().describe("null when anchored to the board"),
  anchorCenter: pointSchema.nullable(),
  sourceCoordOffset: pointSchema.describe("pcbX / pcbY to use in .tsx edits"),
  courtyards: z.array(courtyardSummarySchema),
  pads: z.array(padSummarySchema),
  holes: z.array(holeSummarySchema),
  drc: z.array(drcItemSchema),
  placed: z.boolean().describe("false when the component has no pcb_component element"),
});

export const describeComponentOutputSchema = z.strictObject({
  matches: z.array(componentDetailSchema),
  notFound: z.array(z.string()).describe("selectors that matched nothing"),
});
export type DescribeComponentOutput = z.infer<typeof describeComponentOutputSchema>;

/* ─── describe_group ────────────────────────────────────────────────────── */

export const groupChildSchema = z.object({
  sourceGroupId: z.string(),
  name: z.string().nullable(),
  pcbGroupId: z.string().nullable(),
  center: pointSchema.nullable(),
  width: z.number().nullable(),
  height: z.number().nullable(),
});

export const groupDirectComponentSchema = z.object({
  name: z.string(),
  offset: pointSchema.nullable().describe("null when unplaced"),
  center: pointSchema.nullable(),
});

export const groupBoundaryCrossingSchema = z.object({
  netName: z.string(),
  inside: z.array(z.string()).describe("pin labels inside the group"),
  outside: z.array(z.string()).describe("pin labels outside"),
});

export const groupDetailSchema = z.object({
  name: z.string(),
  sourceGroupId: z.string(),
  pcbGroupId: z.string().nullable(),
  subcircuitName: z.string(),
  isSubcircuit: z.boolean(),
  parentChain: z.array(z.string()).describe("names from immediate parent up to root"),
  center: pointSchema.nullable(),
  width: z.number().nullable(),
  height: z.number().nullable(),
  anchor: z.enum(["board", "pcb_group"]).describe("what the group is positioned relative to"),
  anchorPcbGroupId: z.string().nullable(),
  positionMode: z.string().nullable(),
  children: z.array(groupChildSchema),
  directComponents: z.array(groupDirectComponentSchema),
  boundaryCrossingNets: z.array(groupBoundaryCrossingSchema),
});

export const describeGroupOutputSchema = z.strictObject({
  matches: z.array(groupDetailSchema),
  notFound: z.array(z.string()),
});
export type DescribeGroupOutput = z.infer<typeof describeGroupOutputSchema>;

/* ─── describe_net ──────────────────────────────────────────────────────── */

export const netMemberSchema = z.object({
  label: z.string().describe("component.pinName, e.g. 'U1.pin3'"),
  x: z.number().nullable().describe("null when the pad/hole isn't placed"),
  y: z.number().nullable(),
  layer: z.string().nullable().describe("'top'/'bottom' for pads; '/'-joined layers for through-hole; null when unplaced"),
  shape: z.string().nullable(),
});

export const netRoutedSegmentSchema = z.object({
  pcbTraceId: z.string(),
  startLabel: z.string().describe("'?' when endpoint not resolvable"),
  endLabel: z.string(),
  wireSegments: z.number().int(),
  widths: z.array(z.number()).describe("mm"),
  layers: z.array(z.string()),
  viaCount: z.number().int(),
  lengthMm: z.number(),
});

export const netPourCountByLayerSchema = z.object({
  layer: z.string(),
  islandCount: z.number().int(),
  padsReached: z.number().int(),
  padsTotal: z.number().int(),
});

export const netDetailSchema = z.object({
  name: z.string(),
  sourceNetId: z.string(),
  isGround: z.boolean(),
  isPower: z.boolean(),
  subcircuitName: z.string(),
  members: z.array(netMemberSchema),
  routedSegments: z.array(netRoutedSegmentSchema),
  totalWireLengthMm: z.number(),
  totalVias: z.number().int(),
  pours: z.array(netPourCountByLayerSchema),
  connectivityComponents: z
    .array(z.array(z.string()))
    .describe("each inner array is one connected-component group of pad labels (wire + pour)"),
});

export const describeNetOutputSchema = z.strictObject({
  matches: z.array(netDetailSchema),
  notFound: z.array(z.string()),
});
export type DescribeNetOutput = z.infer<typeof describeNetOutputSchema>;

/* ─── describe_pour ─────────────────────────────────────────────────────── */

export const pourIslandSchema = z.object({
  pcbCopperPourId: z.string(),
  layer: z.string(),
  bbox: bboxSchema.nullable(),
  netAreaMm2: z.number(),
  innerAreaMm2: z.number(),
  outerPointCount: z.number().int(),
  innerRingCount: z.number().int(),
});

export const pourDetailSchema = z.object({
  netName: z.string(),
  sourceNetId: z.string(),
  layerFilter: z.enum(["top", "bottom", "both"]),
  islands: z.array(pourIslandSchema),
  totalNetAreaMm2: z.number(),
  totalSubtractedAreaMm2: z.number(),
  padsOnNet: z.number().int(),
  padsInsideIsland: z.number().int(),
  padsNotInsideIsland: z.array(z.string()),
  viasOnNet: z.number().int(),
  viasInsideIsland: z.number().int(),
});

export const describePourOutputSchema = z.strictObject({
  matches: z.array(pourDetailSchema),
  notFound: z.array(z.string()),
});
export type DescribePourOutput = z.infer<typeof describePourOutputSchema>;

/* ─── describe_region ───────────────────────────────────────────────────── */

export const regionComponentHitSchema = z.object({
  name: z.string(),
  distanceMm: z.number(),
  center: pointSchema,
  width: z.number(),
  height: z.number(),
});

export const regionPadHitSchema = z.object({
  label: z.string(),
  x: z.number(),
  y: z.number(),
  shape: z.string(),
  layerOrLayers: z.string().describe("single layer for pads, '/'-joined for through-hole"),
  kind: z.enum(["pad", "hole"]),
});

export const regionTraceHitSchema = z.object({
  pcbTraceId: z.string(),
  endpoints: z.string().describe("'A → B' or '?' when endpoint not resolvable"),
  segmentsInRegion: z.number().int(),
  widths: z.array(z.number()),
  layers: z.array(z.string()),
  viaCount: z.number().int(),
});

export const regionViaHitSchema = z.object({
  pcbViaId: z.string(),
  x: z.number(),
  y: z.number(),
  fromLayer: z.string(),
  toLayer: z.string(),
  outerDiameterMm: z.number(),
  holeDiameterMm: z.number(),
  pcbTraceId: z.string().nullable(),
});

export const regionPourHitSchema = z.object({
  pcbCopperPourId: z.string(),
  netName: z.string(),
  layer: z.string(),
  bbox: bboxSchema,
});

export const regionBoardEdgeSchema = z.object({
  withinRegion: z.boolean(),
  closestDistanceMm: z.number().nullable().describe("null for rectangular outlines (not computed)"),
});

export const describeRegionOutputSchema = z.strictObject({
  center: pointSchema,
  radiusMm: z.number(),
  layerFilter: z.enum(["top", "bottom", "any"]),
  components: z.array(regionComponentHitSchema),
  pads: z.array(regionPadHitSchema),
  traces: z.array(regionTraceHitSchema),
  vias: z.array(regionViaHitSchema),
  pours: z.array(regionPourHitSchema),
  boardEdge: regionBoardEdgeSchema.nullable().describe("null when no pcb_board element"),
  drc: z.array(drcItemSchema),
});
export type DescribeRegionOutput = z.infer<typeof describeRegionOutputSchema>;

/* ─── render_board ──────────────────────────────────────────────────────── */

export const renderBoardOutputSchema = z.strictObject({
  board: z.string(),
  layer: z.enum(["top", "bottom", "both"]),
  region: z
    .object({ x: z.number(), y: z.number(), radius: z.number() })
    .nullable()
    .describe("null = full board"),
  highlight: z.object({
    components: z.array(z.string()),
    nets: z.array(z.string()),
    drc: z.boolean(),
  }),
  drcMarkerCount: z.number().int().describe("DRC items drawn on the render (respects region + highlight.drc)"),
});
export type RenderBoardOutput = z.infer<typeof renderBoardOutputSchema>;
