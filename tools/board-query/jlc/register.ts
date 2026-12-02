/**
 * Register the JLC tools on an McpServer. One entry point so server.ts stays simple.
 */

import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CACHE_PATH, JlcDb, cacheExists } from "./db.ts";
import { registerSearch } from "./tools-search.ts";
import { registerGetPart } from "./tools-get-part.ts";
import { registerSearchHelp } from "./tools-search-help.ts";

const CACHE_MISSING_HINT =
  "JLC cache not built. Run: bun run tools/board-query/jlc/refresh.ts, then restart this MCP server.";

/** Stub registration used when the cache is absent at startup. The handlers
 *  always return a Tool Execution Error so the model sees the actionable hint
 *  (MCP SEP-1303) instead of the server crashing at registration time. */
function registerStub(server: McpServer, name: string, title: string): void {
  server.registerTool(
    name,
    {
      title,
      description: CACHE_MISSING_HINT,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
      inputSchema: { _: z.never().optional() },
    },
    async () => ({ content: [{ type: "text" as const, text: CACHE_MISSING_HINT }], isError: true as const }),
  );
}

/**
 * Wires the three JLC tools onto the given server.
 * When the cache is missing, install stub tools so the server still starts.
 * Opens a long-lived read-only DB handle for search + search_help; get_part
 * opens its own writable handle per-call (for the footprint cache write-back).
 *
 * No MCP Resource is registered: the `jlc://categories` taxonomy was dropped
 * because Claude Code (the primary host) doesn't auto-inject resources — they
 * require explicit ReadMcpResource calls, same round-trip as a tool, making
 * the Resource redundant with search_help's drill-down path.
 */
export function registerJlc(server: McpServer): void {
  const readonly = cacheExists() ? new JlcDb(CACHE_PATH, false) : null;
  if (readonly) {
    registerSearch(server, readonly);
    registerSearchHelp(server, readonly);
  } else {
    registerStub(server, "tscircuit_jlc_search", "JLCPCB parts search (cache missing)");
    registerStub(server, "tscircuit_jlc_search_help", "JLCPCB catalogue discovery (cache missing)");
  }
  registerGetPart(server);
}
