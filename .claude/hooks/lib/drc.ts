/**
 * Render + check pipeline. Cold-imports tscircuit + @tscircuit/checks + react
 * (~300ms), so hooks should dynamic-import this only when they actually need
 * to render. Light helpers live in `./cache` and `./output`.
 */
import { RootCircuit } from "@tscircuit/core"
import {
  runAllNetlistChecks,
  runAllPlacementChecks,
  runAllPinSpecificationChecks,
} from "@tscircuit/checks"
import type { AnyCircuitElement } from "circuit-json"
import React from "react"
import { pathToFileURL } from "node:url"
import { basename, relative } from "node:path"
import { isAcceptedWarning, staleAcceptedWarnings } from "../../../scripts/lib/gates/drc-gate"
import { RENDER_ERROR_TYPE, STALE_ACCEPTED_WARNING_TYPE, type Issue, type Tier } from "./cache"
// The suppression filter + diagnostic helpers + the routing/placement invocation live in
// scripts/lib/gates/routing-tier.ts so this hook and the check:routing gate can
// never model a different tier or suppress a different set (2026-07-08 refactor).
import {
  isSuppressed,
  extractDiagnostics as sharedExtractDiagnostics,
  runRoutingAndPlacementChecks,
  type DiagnosticLike,
} from "../../../scripts/lib/gates/routing-tier"

// Per-tier platform config, mirroring @tscircuit/cli 0.1.2490 (main.js:240094, :242603).
const PLATFORM_FOR_TIER = {
  netlist: { pcbDisabled: true, routingDisabled: true, placementDrcChecksDisabled: true },
  placement: { pcbDisabled: false, routingDisabled: true },
  routing: {},
} as const satisfies Record<Tier, Readonly<Record<string, boolean>>>

export async function renderBoard(
  absPath: string,
  tier: Tier,
): Promise<readonly AnyCircuitElement[]> {
  const mod = (await import(pathToFileURL(absPath).href)) as Record<string, unknown>
  const Board = (mod.default ?? mod.Board ?? mod.Circuit) as React.ComponentType | undefined
  if (typeof Board !== "function") {
    throw new Error(`${absPath}: no default React component export found`)
  }
  const circuit = new RootCircuit({ platform: PLATFORM_FOR_TIER[tier] })
  circuit.add(React.createElement(Board))
  await circuit.renderUntilSettled()
  return circuit.getCircuitJson()
}

async function runNetlistExtras(cj: AnyCircuitElement[]): Promise<readonly DiagnosticLike[]> {
  return [
    ...(await runAllNetlistChecks(cj)),
    ...(await runAllPinSpecificationChecks(cj)),
  ]
}

export async function runExtraChecks(
  circuitJson: readonly AnyCircuitElement[],
  tier: Tier,
): Promise<readonly DiagnosticLike[]> {
  // The check functions' signatures take mutable AnyCircuitElement[]; they
  // don't mutate, so widening readonly → mutable at this one boundary is safe.
  const cj = circuitJson as AnyCircuitElement[]
  switch (tier) {
    case "netlist":
      return runNetlistExtras(cj)
    case "placement":
      return [...(await runAllPlacementChecks(cj)), ...(await runNetlistExtras(cj))]
    case "routing":
      return [
        ...(await runRoutingAndPlacementChecks(cj)),
        ...(await runNetlistExtras(cj)),
      ]
    default: {
      const _exhaust: never = tier
      return _exhaust
    }
  }
}

/**
 * tscircuit's `source_failed_to_create_component_error` (and a few sibling
 * diagnostics) embeds the full `ZodError.format()` tree into `message` —
 * that's the "nested form-error" representation, never intended for logs
 * (zod docs: prefer `error.issues` or `error.flatten()` for log/server use).
 * Each pcbtrace-shape mismatch dumps ~2.5 KB of `_errors` recursion and a
 * `Details: Props: { … originalProps … formattedError: { _errors … } }`
 * suffix. Six failures × two tiers = ~30 KB of duplicate noise.
 *
 * We strip:
 *   1. Everything from the `Details:` separator onward (`originalProps` +
 *      `formattedError` block).
 *   2. The inline `({ … _errors … })` zod-tree blob inside the headline,
 *      replacing it with `[zod schema mismatch]`.
 *
 * Then collapse whitespace and clamp to 240 chars. Headline-level pattern
 * matching survives so the reader still gets "Could not create pcbtrace.
 * Invalid props for pcbtrace (unnamed): route [zod schema mismatch]".
 *
 * Channel rationale: per code.claude.com/docs/en/hooks.md the 10,000-char
 * context-injection cap applies to `additionalContext`, `systemMessage`,
 * and plain stdout. Stderr-on-exit-2 (asyncRewake's transport) is *not*
 * capped, so the hook must self-truncate before write.
 */
function trimMessage(raw: string): string {
  if (!raw) return ""
  let m = raw.split(/\n?\s*Details:/)[0]
  m = m.replace(/\s*\(\{".*$/s, " [zod schema mismatch]")
  m = m.replace(/\s+/g, " ").trim()
  return m.length > 240 ? m.slice(0, 237) + "…" : m
}

function componentNamesById(circuitJson: readonly AnyCircuitElement[]): Map<string, string> {
  const names = new Map<string, string>()
  for (const element of circuitJson) {
    if (element.type === "source_component") names.set(element.source_component_id, element.name)
  }
  return names
}

/** Drops suppressed diagnostics and the board's accepted warnings, and reports each accepted warning it no longer raises. */
export function screenDiagnostics(
  raw: readonly (DiagnosticLike & { readonly source_component_id?: string })[],
  circuitJson: readonly AnyCircuitElement[],
  file: string,
  tier: Tier,
  cwd: string,
): Issue[] {
  const relPath = relative(cwd, file)
  const board = basename(file, ".circuit.tsx")
  const names = componentNamesById(circuitJson)
  const issues: Issue[] = raw
    .filter((r) => !isSuppressed(r))
    .map((r) => ({
      file: relPath,
      tier,
      type: r.error_type ?? r.warning_type ?? r.type ?? "unknown",
      component: r.source_component_id === undefined ? undefined : names.get(r.source_component_id),
      message: trimMessage(r.message ?? ""),
    }))
  const stale: Issue[] = staleAcceptedWarnings(board, issues).map((entry) => ({
    file: relPath,
    tier,
    type: STALE_ACCEPTED_WARNING_TYPE,
    component: entry.component,
    message: `${entry.component}'s ${entry.type} is accepted in scripts/lib/gates/drc-gate.ts, but the board no longer raises it, so remove the entry.`,
  }))
  return [...issues.filter((issue) => !isAcceptedWarning(board, issue)), ...stale]
}

export async function checkBoard(
  absPath: string,
  tier: Tier,
  cwd: string,
): Promise<Issue[]> {
  try {
    const circuitJson = await renderBoard(absPath, tier)
    const all = [...sharedExtractDiagnostics(circuitJson), ...(await runExtraChecks(circuitJson, tier))]
    return screenDiagnostics(all, circuitJson, absPath, tier, cwd)
  } catch (err) {
    return [
      {
        file: relative(cwd, absPath),
        tier,
        type: RENDER_ERROR_TYPE,
        message: err instanceof Error ? err.message : String(err),
      },
    ]
  }
}
