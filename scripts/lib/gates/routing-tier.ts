/**
 * routing-tier.ts — the ONE place the routing/placement DRC tier is defined, so
 * the async Stop hook (.claude/hooks/lib/drc.ts) and the check:routing gate
 * (scripts/check-routing.ts) can never disagree about which checks run or which
 * diagnostics are suppressed.
 *
 * Why a gate at all: all 5 boards set `routingDisabled` (they are hand-routed
 * with explicit octilinear pcbPath traces, not the autorouter), and
 * `routingDisabled` silently disables the ENTIRE routing DRC tier at build
 * (@tscircuit/core 0.0.2491 index.js:169187,169201). So `bun run build` produces dist
 * circuit.json with the routes present but NEVER runs runAllRoutingChecks against
 * them — trace overlaps, via clearances and misaligned vias ship unchecked. Today
 * these checks run only in the async Stop hook (fires on file edits, not in CI /
 * check:fab). This module lets check:fab run the same tier against the built
 * dist json as a first-class gate.
 *
 * The suppression set + diagnostic-shape helpers below are the canonical copies;
 * drc.ts imports them (it previously kept private duplicates — the exact
 * divergence this refactor removes).
 */

import { runAllPlacementChecks, runAllRoutingChecks } from "@tscircuit/checks"
import type { AnyCircuitElement } from "circuit-json"
import type { Finding } from "./types"

// No string index signature: the concrete @tscircuit/checks error unions don't
// declare one, so an index signature would block assigning them here (and would
// break drc.ts's spreads too). Extra fields are read via a Record cast where
// needed (collectIds).
export type DiagnosticLike = {
  readonly type?: string
  readonly error_type?: string
  readonly warning_type?: string
  readonly message?: string
  readonly center?: { x?: number; y?: number }
}

const diagType = (d: DiagnosticLike): string =>
  d.error_type ?? d.warning_type ?? d.type ?? "unknown"

/**
 * Diagnostics we deliberately suppress. Each MUST carry a why-safe comment.
 * Moved verbatim from .claude/hooks/lib/drc.ts (2026-07-08) so hook + gate share
 * one list.
 */
export const IGNORE_TYPES: ReadonlySet<string> = new Set([
  // Advisory pin-type metadata: tscircuit warns when a component doesn't
  // declare which pins are power/ground/signal. Not actionable for circuit
  // correctness; dominates the signal (>400 instances on the Quad 33 V3
  // boards). `tsci check pin_specification <file>` reports them.
  "source_component_pins_underspecified_warning",
  "source_no_power_pin_defined_warning",
  "source_no_ground_pin_defined_warning",
  // Trace-name lint: every EXPLICIT <trace> in the repo carries a name as of
  // 2026-07-07 (155 named via codemod; tape-adapter/streamer already were).
  // The ~222 remaining instances are all `connections={{...}}`-derived
  // implicit traces, which have NO naming API — the shorthand can't carry a
  // name prop, so the warning is permanently un-actionable for them and
  // would drown real findings. Upstream gap: tscircuit could auto-name
  // connections-derived traces (e.g. "<comp>.<pin>--<target>"); revisit if
  // that ships and drop this entry.
  "source_unnamed_trace_warning",
])

/**
 * Variants of a type that @tscircuit/checks 0.0.283 cannot model, matched on the message so the
 * type's other variants still fail. Each names the gate that catches the same defect class.
 */
const COVERED_VARIANTS: ReadonlyArray<{ readonly type: string; readonly message: RegExp }> = [
  // checkEachPcbPortConnectedToPcbTraces, port-to-net branch: a port counts as joined only when
  // a trace route point names it or one pour island holds every pad of its net, so a same-net
  // trace running across the pad (the amplifier's teeth and buses, the streamer's VOUT row)
  // reads as unconnected. Covered by check:gerber-erc `open`, which fails any net whose pads
  // sit on more than one copper island in the shipped gerbers.
  {
    type: "pcb_port_not_connected_error",
    message: /^Port \[[^\]]+\] is not connected to net \[[^\]]+\] by a PCB trace\.$/,
  },
  // checkTracesAreContiguous: an SMD pad is not a conductor in its via contact model, so a trace
  // that reaches the pad through a via in the pad from the far layer (the preamplifier's
  // C51 and C1 to IN1_POS) reads as missing it. Covered by check:gerber-erc `open`.
  { type: "pcb_trace_error", message: /^Trace \[[^\]]+\] is missing a connection to SMD pad \S+$/ },
]

export function isSuppressed(d: DiagnosticLike): boolean {
  const type = diagType(d)
  if (IGNORE_TYPES.has(type)) return true
  const message = d.message ?? ""
  return COVERED_VARIANTS.some((variant) => variant.type === type && variant.message.test(message))
}

/**
 * Mirrors @tscircuit/cli 0.1.2490's analyzeCircuitJson (main.js:211709): an element is a
 * diagnostic if it carries error_type/warning_type or its type ends _error/_warning.
 */
export function isDiagnostic(d: DiagnosticLike): boolean {
  if (typeof d.error_type === "string" || typeof d.warning_type === "string") return true
  const t = d.type
  return typeof t === "string" && (t.endsWith("_error") || t.endsWith("_warning"))
}

/** Diagnostics already embedded in a circuit_json (render-time errors/warnings). */
export function extractDiagnostics(
  circuitJson: readonly AnyCircuitElement[],
): readonly DiagnosticLike[] {
  const out: DiagnosticLike[] = []
  for (const item of circuitJson) {
    if (!item || typeof item !== "object") continue
    const d = item as DiagnosticLike
    if (isDiagnostic(d)) out.push(d)
  }
  return out
}

/**
 * The routing DRC tier itself: runAllRoutingChecks + runAllPlacementChecks over a
 * circuit_json. Shared by the hook's routing case and the gate so the two can
 * never model a different set of checks.
 */
export async function runRoutingAndPlacementChecks(
  circuitJson: AnyCircuitElement[],
): Promise<readonly DiagnosticLike[]> {
  return [
    ...(await runAllRoutingChecks(circuitJson)),
    ...(await runAllPlacementChecks(circuitJson)),
  ]
}

/** `_error` / error_type ⇒ hard; `_warning` / warning_type ⇒ soft. */
const severityOf = (d: DiagnosticLike): "hard" | "soft" => {
  if (typeof d.warning_type === "string") return "soft"
  if (typeof d.error_type === "string") return "hard"
  return diagType(d).endsWith("_warning") ? "soft" : "hard"
}

/** Every circuit-json id the diagnostic references (for exact-match waivers). */
function collectIds(d: DiagnosticLike): string[] {
  const ids: string[] = []
  for (const [k, v] of Object.entries(d as Record<string, unknown>)) {
    if (k.endsWith("_ids") && Array.isArray(v)) {
      for (const x of v) if (typeof x === "string") ids.push(x)
    } else if (k.endsWith("_id") && typeof v === "string") {
      ids.push(v)
    }
  }
  return ids
}

const CITATION =
  "@tscircuit/checks routing and placement tier, disabled at build by routingDisabled (core 0.0.2491 index.js:169187,169201)"

/**
 * Gate-facing: run the routing/placement tier against a built circuit_json and
 * return findings in the shared gate vocabulary. isSuppressed is the same filter
 * the hook applies. Async because the underlying checks are async.
 */
export async function runRoutingTier(
  circuitJson: AnyCircuitElement[],
  board: string,
  gate = "check:routing",
): Promise<Finding[]> {
  const diags = await runRoutingAndPlacementChecks(circuitJson)
  const findings: Finding[] = []
  for (const d of diags) {
    if (isSuppressed(d)) continue
    const type = diagType(d)
    const ids = collectIds(d)
    const loc =
      d.center && typeof d.center.x === "number" && typeof d.center.y === "number"
        ? { x: d.center.x, y: d.center.y }
        : undefined
    findings.push({
      gate,
      board,
      rule: type,
      severity: severityOf(d),
      status: "fail",
      message: typeof d.message === "string" && d.message.length > 0 ? d.message : type,
      ...(ids.length > 0 ? { elementIds: ids } : {}),
      ...(loc ? { location: loc } : {}),
      citation: CITATION,
    })
  }
  return findings
}
