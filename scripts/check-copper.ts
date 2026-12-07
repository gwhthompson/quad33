#!/usr/bin/env bun
/**
 * check:copper — structural copper ERC gate.
 *
 * The last line of defence against manufactured shorts and slivers: copper
 * annuli, pour flooding and same-net acid-trap slivers. Every board sets
 * `routingDisabled`, so the @tscircuit/checks routing tier does not run at build
 * (check:routing runs it). Three real defects shipped through every existing
 * gate and motivate this one:
 *
 *   F0  inner-plane pours flooded over every plated hole, so a GND finger's
 *       full-stack barrel bridged into the HT plane on all 5 boards. Pour solver
 *       0.0.74 clears different-net holes; same-net barrels are carved by rule.
 *   F1  a 0.5 mm GND stitch via overlapping a 0.55 mm CART_L trace via by
 *       0.025 mm of copper (drill edges were 0.475 mm apart, and the build's DRC, routing tier off, saw nothing).
 *   F2  same-net 0.005 mm pad slivers at a connector/resistor boundary.
 *
 * Model (see scripts/lib/copper-model.ts + geometry.ts):
 *   • Island construction is NET-BLIND: any two copper elements that overlap
 *     or touch on a shared layer are one island. An island spanning ≥2 nets is
 *     a short — no exemptions (this is the primary short signal; F1 lives here).
 *   • Pour interaction is NET-AWARE: a SAME-net element whose centroid is in
 *     the pour bonds to it (connectivity); a DIFFERENT-net element inside the
 *     pour is a SHORT — never silently exempted. (The inverse of the earlier
 *     prototype, which assumed "fab carves antipads from the netlist" — FALSE
 *     for gerber-driven fab, and the exemption swallowed ~83 F0 true positives.)
 *   • Clearance: different-net gap < 0.09 mm hard, 0.09–0.127 mm soft
 *     (0.127 = JLC preferred floor, so gate-green never diverges from JLC-warn).
 *   • Sliver: same-net smtpad×smtpad, distinct footprints, same layer, edge gap
 *     < 0.075 mm, neither centroid inside the other (F2).
 *   • Open: delegated to circuit-json-to-connectivity-map (geometric islands
 *     give false positives — traceMargin legitimately carves same-net pads out
 *     of pours).
 *
 * Input: prefers dist/fab/<board>/fab.circuit.json (post-CAM truth); falls back
 * to dist/boards/tscircuit/<board>/circuit.json with a printed pre-CAM WARNING.
 *
 *   bun run scripts/check-copper.ts [--board <name>]
 */

import { existsSync } from "node:fs"
import { join } from "node:path"
import { getFullConnectivityMapFromCircuitJson } from "circuit-json-to-connectivity-map"
import {
  minDist,
  pointInPolygon,
  pourBodyContact,
  pourBounds,
  pourContains,
  poursOverlap,
  ptSeg,
  segSeg,
  type Circle,
  type Capsule,
  type Poly,
  type Pt,
} from "./lib/geometry"
import { buildCopperModel, type CopperElement, type PourElement } from "./lib/copper-model"
import type { Finding, GateResult, SkipRecord } from "./lib/gates/types"
import { runGateCli, type BoardInput } from "./lib/gates/run-cli"
import { assertFreshExports } from "./lib/gates/export-freshness"
import type { Waiver } from "./lib/gates/waivers"
import { MAINS_DOMAIN_CONFIG, type MainsDomain } from "./lib/mains-domains"
import { pourNecks } from "./lib/pour-neck"
import { findSoleBondOrphans } from "./lib/pour-sole-bond"
import { JLC } from "./lib/jlc-capabilities"
import { FAB_ARTEFACTS } from "./lib/boards.ts"
import { copperIdentityFindings } from "./lib/copper-identity"

// "panel" added 2026-07-28 (completeness workflow, panel-covered-by-artifact-gates
// CONFIRMED major): the artifact actually uploaded was graded only by equivalence;
// physics floors now run on the merged panel fab.circuit.json directly.

// ---- thresholds ----
const OVERLAP_EPS = 1e-6 // gap ≤ this ⇒ copper overlaps/touches ⇒ one island
const CLEAR_HARD = 0.09 // different-net gap below this is a hard fail
const CLEAR_SOFT_MAX = 0.127 // JLC preferred floor; ≥ this ⇒ no finding
// Round-3 (2026-07-08): kept at 0.127, NOT bumped to 0.13. JLC's pad-spacing warn
// extends to <0.15 but over pad/via pairs ONLY; our edge-to-edge metric is a superset
// (incl. pad×trace / via×trace, which JLC doesn't check) so no single band mirrors it.
const SLIVER_MAX = 0.075 // same-net acid-trap sliver ceiling
const SLIVER_EPS = 1e-6
const GRID_CELL = 3 // mm — spatial hash cell
const GRID_MARGIN = 0.15 // ≥ CLEAR_SOFT_MAX so all in-range pairs co-occur
const POUR_BODY_TOL = 0.01 // mm — strip must clear a hole edge by this to count as copper
// Pour-neck floors. A neck is a COPPER WIDTH, so it takes JLC's trace-width
// capability, which is the same 0.09/0.127 pair as trace/space (one figure in
// the JLC 4-layer table covers both) — reused from jlc-capabilities so the two
// can never drift apart.
const NECK_HARD = JLC.traceSpacingHardMm // 0.09 — below the etchable copper width
const NECK_SOFT = JLC.traceSpacingPreferredMm // 0.127 — below JLC preferred
// NPTH wall → board outline. JLC's published NPTH-to-edge figure is NOT captured
// in this repo, so this floor is a REPO STANDARD from two in-repo anchors:
// (a) the 2026-07-26 final review rejected the PSU north M3 holes at 0.40 mm of
// laminate as a standoff-torque cracking risk and moved them to 2.00 mm (§3
// major 2) — the hard floor must therefore sit ABOVE 0.40 so that defect fails;
// (b) 0.50 mm is already the repo's minimum edge setback for a feature
// (JLC.fingerSetbackMm). Soft target = the 2.00 mm the review accepted.
const NPTH_EDGE_HARD = JLC.fingerSetbackMm // 0.50
const NPTH_EDGE_SOFT = 2.0
// NPTH barrel wall → ANY copper, on any layer. Distinct from npth-to-edge (which
// measures laminate to the OUTLINE) and from mains-npth-clearance (which measures
// only mains-domain conductors). Nothing measured the general case until
// 2026-08-05, which is why an 8.7 µm fleet-wide shortfall was first seen by a
// documentation harvest and a second DRC engine rather than by a gate.
// Both figures are JLC's own, from their dedicated NPTH help-centre article
// ("±0.08 mm tolerance, ≥0.5 mm diameter, 0.2–0.3 mm copper clearance"). Art. 16
// §9's "at least 2mm" is the CONTRADICTED blog number and is deliberately not
// used — a 2 mm keepout around every mounting hole is unmeetable by any
// plane-based 4-layer board. The help centre outranks the blog.
const NPTH_CU_HARD = 0.2
const NPTH_CU_SOFT = 0.3
// Signal-copper → board outline. HARD is JLC's published copper-to-edge
// capability (the figure JLCDFM's own "pad to board edge" check enforces).
// SOFT is the repo's DESIGN-INTENT value for deliberately near-edge copper:
// every feature on these boards that is meant to approach an edge is an
// edge-connector finger, and those are placed at exactly 0.5000 mm by
// `edgeGap` (edge-connector.tsx) — which is precisely the move that closed the
// round-1 pad-to-board-edge dangers. So anything in [0.30, 0.50) is copper
// nearer the edge than the nearest thing anyone placed on purpose.
const EDGE_HARD = JLC.padToEdgeMm // 0.30
const EDGE_SOFT = JLC.fingerSetbackMm // 0.50
/** Faceting guard, same intent as JLC.annularTolMm: a pour drawn to a 0.5 mm
 *  boardEdgeMargin measures 0.4976 against the outline once its rounded corners
 *  are polygonised. 5 µm keeps that from reading as a design shortfall. */
const EDGE_TOL = 0.005

const CIT_SHORT = "manufactured short — ≥2 nets on one copper island"
const CIT_F0 = "F0/F16: pour copper contacts a different-net feature (uncarved plated-hole barrel, or a misregistered antipad leaving the pad body fused to the plane)"
const CIT_POURPOUR = "different-net pours share copper on one layer (plane-to-plane short)"
const CIT_CLEAR = "JLCPCB copper spacing: 0.09 mm capability floor (hard), 0.127 mm preferred (soft)"
const CIT_SLIVER = "JLCPCB min copper sliver ≈ 0.075 mm (same-net acid trap / bridge risk)"
const CIT_MAINS = "mains line-to-neutral creepage: 2.5 mm at 250 V on material group III, which IEC 62368-1:2014 Table 18 sets for functional and basic insulation alike (hard); 1.3 mm at 115 V taps; 4.0 mm repo target (soft)."
const CIT_NECK = "JLCPCB 4-layer minimum copper/trace width: 0.09 mm capability floor (hard), 0.127 mm preferred (soft). A free-edge copper strip below the etchable width lifts or opens — the amp leading-edge pour-ribbon class (2026-07-26 review §3 major 3)"
const CIT_HOLE_EDGE_NPTH = "NPTH wall → board outline. REPO STANDARD (JLC's published figure is not captured here): hard 0.50 mm = JLC.fingerSetbackMm, chosen above the 0.40 mm laminate web the 2026-07-26 review §3 major 2 REJECTED as a standoff-torque cracking risk; soft 2.00 mm = the web that review accepted"
const CIT_HOLE_EDGE_PTH = "JLCPCB capability: 0.30 mm copper-to-edge — a plated hole's annulus is copper, so its OUTER diameter takes the same clearance as any pad"
const CIT_NPTH_CU =
  "JLCPCB NPTH help-centre article: \"±0.08 mm tolerance, ≥0.5 mm diameter, 0.2–0.3 mm copper clearance\" — hard 0.20, soft 0.30. NOT art. 16 §9's \"at least 2mm\", which is the contradicted blog figure. An NPTH takes a screw, standoff or panel router bit, so copper at the wall is a short/burr risk with no netlist relationship to warn about it"
const CIT_EDGE = "JLCPCB capability: 0.30 mm copper-to-edge on a routed outline — the same rule JLCDFM's own \"pad to board edge\" check enforces (18 preamp + 28 disc dangers at round 1). Soft tier 0.50 mm = the deliberate edge-connector setback (edgeGap) that closed that class"
const CIT_UNBONDED = "antipad-carve-orphans-pad: normalize-pours.ts carves an inner-plane antipad at every plated hole NET-BLIND (to close F0), so a pad whose only bond is its own-net plane flood ships floating. PSU C5.pin1 (HT_RAW) did, 2026-07-27. Detector + postmortem: scripts/lib/pour-sole-bond.ts"
const CIT_MAINS_BOUNDARY =
  "mains-to-boundary creepage: an NPTH barrel takes a mounting screw/standoff and the board edge is the touchable perimeter, both earth-referenced or user-accessible, so every mains conductor keeps 2.5 mm (hard), the basic-insulation creepage IEC 62368-1:2014 Table 18 sets at 250 V on material group III, regardless of its own domain's voltage class."

type ElShape = Circle | Capsule | Poly

function shapeContainsPoint(s: ElShape, p: Pt): boolean {
  if (s.kind === "circle") return Math.hypot(p.x - s.c.x, p.y - s.c.y) < s.r
  if (s.kind === "capsule") return ptSeg(p, s.a, s.b) < s.r
  return pointInPolygon(p, s.pts)
}

function samplePts(s: ElShape): Pt[] {
  if (s.kind === "circle") return [s.c]
  if (s.kind === "capsule") return [s.a, s.b, { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 }]
  return s.pts
}

/** Midpoint of the nearest sampled copper points — locates a gap/sliver at the
 * actual contact region, not at an element centroid (matters for waiver envelopes). */
function witnessMidpoint(a: CopperElement, b: CopperElement): Pt {
  let best = Infinity
  let out: Pt = a.centroid
  for (const sa of a.shapes)
    for (const pa of samplePts(sa))
      for (const sb of b.shapes)
        for (const pb of samplePts(sb)) {
          const d = Math.hypot(pa.x - pb.x, pa.y - pb.y)
          if (d < best) { best = d; out = { x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2 } }
        }
  return out
}

function bboxOf(el: CopperElement): { x0: number; y0: number; x1: number; y1: number } {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  const add = (x: number, y: number) => {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y)
  }
  for (const s of el.shapes) {
    if (s.kind === "circle") { add(s.c.x - s.r, s.c.y - s.r); add(s.c.x + s.r, s.c.y + s.r) }
    else if (s.kind === "capsule") {
      add(Math.min(s.a.x, s.b.x) - s.r, Math.min(s.a.y, s.b.y) - s.r)
      add(Math.max(s.a.x, s.b.x) + s.r, Math.max(s.a.y, s.b.y) + s.r)
    } else for (const q of s.pts) add(q.x, q.y)
  }
  return { x0, y0, x1, y1 }
}

const shareLayer = (a: CopperElement, b: CopperElement): boolean => {
  for (const l of a.layers) if (b.layers.has(l)) return true
  return false
}

/** Pure core — importable for the selftest harness. run-cli applies waivers. */
export function checkCopper(
  circuitJson: any[],
  _waivers: Waiver[] = [],
  opts: { board?: string; gate?: string; includeOpen?: boolean } = {},
): GateResult {
  const board = opts.board ?? ""
  const gate = opts.gate ?? "check:copper"
  const includeOpen = opts.includeOpen ?? true
  const { elements, pours, skips, nameOfRoot } = buildCopperModel(circuitJson, gate, board)
  const findings: Finding[] = copperIdentityFindings(circuitJson, gate, board)
  const mk = (
    rule: string,
    severity: "hard" | "soft",
    message: string,
    extra: Partial<Finding> = {},
  ): Finding => ({ gate, board, rule, severity, status: "fail", message, ...extra })

  // ---- island union-find (net-blind overlap) ----
  const parent = new Map<string, string>()
  const find = (x: string): string => {
    let p = parent.get(x)
    if (p === undefined) { parent.set(x, x); return x }
    while (p !== x) { parent.set(x, parent.get(p) ?? p); x = p; p = parent.get(x) ?? x }
    return x
  }
  const union = (a: string, b: string) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(ra, rb) }
  for (const e of elements) find(e.id)

  // ---- spatial hash ----
  const grid = new Map<string, CopperElement[]>()
  for (const e of elements) {
    const bb = bboxOf(e)
    if (!Number.isFinite(bb.x0)) continue
    for (let gx = Math.floor((bb.x0 - GRID_MARGIN) / GRID_CELL); gx <= Math.floor((bb.x1 + GRID_MARGIN) / GRID_CELL); gx++)
      for (let gy = Math.floor((bb.y0 - GRID_MARGIN) / GRID_CELL); gy <= Math.floor((bb.y1 + GRID_MARGIN) / GRID_CELL); gy++) {
        const k = `${gx},${gy}`
        let cell = grid.get(k)
        if (!cell) grid.set(k, (cell = []))
        cell.push(e)
      }
  }

  // Direct cross-net overlaps ARE the bridge that makes an island span two nets;
  // record them so F1-style shorts report the exact overlapping pair, and the
  // island backstop below only fires for the rare null-net-intermediary bridge.
  const directBridges: Array<{ a: CopperElement; b: CopperElement; gap: number }> = []
  const seen = new Set<string>()
  for (const cell of grid.values()) {
    for (let i = 0; i < cell.length; i++)
      for (let j = i + 1; j < cell.length; j++) {
        const a = cell[i], b = cell[j]
        const pk = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`
        if (seen.has(pk)) continue
        seen.add(pk)
        if (!shareLayer(a, b)) continue
        let gap = Infinity
        for (const sa of a.shapes) for (const sb of b.shapes) gap = Math.min(gap, minDist(sa, sb))
        if (gap <= OVERLAP_EPS) {
          union(a.id, b.id)
          if (a.netRoot != null && b.netRoot != null && a.netRoot !== b.netRoot)
            directBridges.push({ a, b, gap })
          continue
        }

        const diffNet = a.netRoot != null && b.netRoot != null && a.netRoot !== b.netRoot
        const sameNet = a.netRoot != null && b.netRoot != null && a.netRoot === b.netRoot
        if (diffNet && gap < CLEAR_SOFT_MAX) {
          const c = witnessMidpoint(a, b)
          findings.push(
            mk("clearance", gap < CLEAR_HARD ? "hard" : "soft",
              `${a.net}×${b.net} copper gap ${gap.toFixed(4)} mm < ${gap < CLEAR_HARD ? CLEAR_HARD : CLEAR_SOFT_MAX} mm (${a.id} vs ${b.id})`,
              { elementIds: [a.id, b.id], netA: a.net ?? undefined, netB: b.net ?? undefined, gapMm: gap, location: { x: c.x, y: c.y }, citation: CIT_CLEAR }),
          )
        } else if (
          sameNet && a.kind === "smtpad" && b.kind === "smtpad" &&
          a.footprint != null && b.footprint != null && a.footprint !== b.footprint &&
          gap > SLIVER_EPS && gap < SLIVER_MAX &&
          !shapeContainsPoint(b.shapes[0], a.centroid) && !shapeContainsPoint(a.shapes[0], b.centroid)
        ) {
          const c = witnessMidpoint(a, b)
          findings.push(
            mk("sliver", "hard",
              `same-net (${a.net}) sliver ${gap.toFixed(4)} mm between distinct footprints (${a.id} vs ${b.id})`,
              { elementIds: [a.id, b.id], netA: a.net ?? undefined, netB: b.net ?? undefined, gapMm: gap, location: { x: c.x, y: c.y }, citation: CIT_SLIVER }),
          )
        }
      }
  }

  // ---- pour interaction (net-aware): same-net bond, different-net short ----
  // Aggregate per element so the finding count == distinct offending features.
  const pourShorts = new Map<string, { el: CopperElement; contacts: Array<{ pourId: string; net: string | null; layer: string }> }>()
  for (const e of elements) {
    if (e.kind === "trace") continue // traceMargin carves traces out of pours
    for (const pr of pours) {
      if (!e.layers.has(pr.layer)) continue
      // BODY contact, not just centroid: a pad whose centroid sits in a
      // misregistered antipad hole (or outside the boundary) while its body
      // straddles onto plane copper is still shorted (the F16 U_BUCK class).
      const contact = pourContains(pr.pour, e.centroid) || pourBodyContact(pr.pour, e.shapes[0], POUR_BODY_TOL)
      if (!contact) continue
      if (e.netRoot != null && pr.netRoot != null && e.netRoot === pr.netRoot) {
        union(e.id, `POUR:${pr.id}`) // same-net bond → connectivity
      } else if (e.netRoot != null && pr.netRoot != null) {
        const rec = pourShorts.get(e.id) ?? { el: e, contacts: [] }
        rec.contacts.push({ pourId: pr.id, net: pr.net, layer: pr.layer })
        pourShorts.set(e.id, rec)
      }
    }
  }
  // pour × pour: two different-net pours sharing copper on ONE layer.
  for (let i = 0; i < pours.length; i++)
    for (let j = i + 1; j < pours.length; j++) {
      const A = pours[i], B = pours[j]
      if (A.layer !== B.layer) continue
      if (A.netRoot == null || B.netRoot == null || A.netRoot === B.netRoot) continue
      if (!poursOverlap(A.pour, B.pour)) continue
      const ba = pourBounds(A.pour), bb = pourBounds(B.pour)
      const c = { x: (Math.max(ba.x0, bb.x0) + Math.min(ba.x1, bb.x1)) / 2, y: (Math.max(ba.y0, bb.y0) + Math.min(ba.y1, bb.y1)) / 2 }
      findings.push(
        mk("short", "hard",
          `pour ${A.id} (net ${A.net}) overlaps different-net pour ${B.id} (net ${B.net}) on ${A.layer}`,
          { elementIds: [A.id, B.id], netA: A.net ?? undefined, netB: B.net ?? undefined, location: { x: c.x, y: c.y, layer: A.layer }, citation: CIT_POURPOUR }),
      )
    }
  for (const { el, contacts } of pourShorts.values()) {
    const c = el.centroid
    const layers = contacts.map((k) => `${k.net}@${k.layer}`).join(", ")
    findings.push(
      mk("short", "hard",
        `${el.kind} ${el.id} (net ${el.net}) floods into different-net pour(s): ${layers}`,
        { elementIds: [el.id, ...contacts.map((k) => k.pourId)], netA: el.net ?? undefined, netB: contacts[0].net ?? undefined, location: { x: c.x, y: c.y }, citation: CIT_F0 }),
    )
  }

  // ---- direct cross-net overlap shorts (precise; F1 lives here) ----
  const explainedRoots = new Set<string>()
  for (const { a, b, gap } of directBridges) {
    explainedRoots.add(find(a.id))
    findings.push(
      mk("short", "hard",
        `different-net copper overlap: ${a.net} (${a.id}) × ${b.net} (${b.id}), gap ${gap.toFixed(4)} mm`,
        {
          elementIds: [a.id, b.id],
          netA: a.net ?? undefined,
          netB: b.net ?? undefined,
          gapMm: gap,
          location: { x: (a.centroid.x + b.centroid.x) / 2, y: (a.centroid.y + b.centroid.y) / 2 },
          citation: CIT_SHORT,
        }),
    )
  }

  // ---- island backstop: an island spanning ≥2 nets whose cross-net contact is
  // NOT already explained by a direct overlap (i.e. bridged through a null-net
  // element). Rare, but this is the fail-closed net that a null intermediary
  // would otherwise slip through. ----
  const netByNode = new Map<string, string | null>()
  for (const e of elements) netByNode.set(e.id, e.net)
  for (const pr of pours) netByNode.set(`POUR:${pr.id}`, pr.net)
  const islandNets = new Map<string, Set<string>>()
  const islandNodes = new Map<string, string[]>()
  for (const id of parent.keys()) {
    const r = find(id)
    if (!islandNets.has(r)) { islandNets.set(r, new Set()); islandNodes.set(r, []) }
    const nm = netByNode.get(id)
    if (nm) islandNets.get(r)!.add(nm)
    islandNodes.get(r)!.push(id)
  }
  for (const [root, nets] of islandNets) {
    if (nets.size < 2 || explainedRoots.has(root)) continue
    const nodes = islandNodes.get(root)!
    const first = nodes.find((id) => !id.startsWith("POUR:"))
    const c = elements.find((e) => e.id === first)?.centroid ?? { x: 0, y: 0 }
    const [nA, nB] = [...nets]
    findings.push(
      mk("short", "hard",
        `copper island shorts ${nets.size} nets {${[...nets].join(", ")}} via a null-net bridge — nodes: ${nodes.slice(0, 6).join(", ")}${nodes.length > 6 ? " …" : ""}`,
        { elementIds: nodes, netA: nA, netB: nB, location: { x: c.x, y: c.y }, citation: CIT_SHORT }),
    )
  }

  // ---- pour necks: minimum local copper width inside each poured region ----
  findings.push(...checkPourNecks(pours, gate, board))

  // ---- drilled holes → board outline ----
  const holes = checkHoleToEdge(circuitJson, gate, board)
  findings.push(...holes.findings)
  skips.push(...holes.skips)

  // ---- NPTH barrel → any copper, any layer ----
  const npthCu = checkNpthToCopper(circuitJson, elements, pours, gate, board)
  findings.push(...npthCu.findings)
  skips.push(...npthCu.skips)

  // ---- all copper → board outline ----
  const edge = checkCopperToEdge(circuitJson, elements, pours, gate, board)
  findings.push(...edge.findings)
  skips.push(...edge.skips)

  // ---- F-A: a plated hole the inner-plane antipad carve leaves floating ----
  // Third layer of the antipad-carve-orphans-pad defence, sharing ONE detector
  // with the CAM-time guard: normalizePours prevents it at the point of
  // mutation but only runs during export; check:gerber-erc catches it in the
  // shipped bytes; this runs on fab.circuit.json in every suite run. The class
  // shipped precisely because check:copper HAD this geometry in its model and
  // no rule asked the question — its open rule delegates to a NETLIST-derived
  // connectivity map, which answered areAllIdsConnected=true for the floating
  // C5.pin1, and its island ERC only reports islands spanning >=2 nets.
  for (const o of findSoleBondOrphans(circuitJson))
    findings.push(
      mk("pad-unbonded", "hard",
        `${o.label} (${o.padId}, net ${o.net}) has no same-net copper bond that survives the ` +
        `inner-plane antipad carve` +
        (o.planes.length ? ` — its only bond is the same-net ${o.planes.join("/")} plane flood` : "") +
        `; it is electrically FLOATING`,
        { elementIds: [o.padId], netA: o.net ?? undefined, location: { x: o.at.x, y: o.at.y }, citation: CIT_UNBONDED }),
    )

  // ---- mains-domain L↔N creepage (config-driven; no-op when board has none) ----
  const mains = checkMainsSpacing(circuitJson, elements, gate, board)
  findings.push(...mains.findings)
  skips.push(...mains.skips)

  // ---- opens (delegate) ----
  if (includeOpen) findings.push(...checkOpens(circuitJson, gate, board))

  return { findings, skips, scanned: elements.length }
}

/** Shortest distance from a copper shape to a closed polyline (the board
 *  outline). Unlike minDist, this measures to the BOUNDARY, not to the filled
 *  region — copper legitimately sits inside the outline, so a containment test
 *  would report 0 everywhere. */
function distToBoundary(s: ElShape, ring: Pt[]): number {
  let d = Infinity
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!
    const b = ring[(i + 1) % ring.length]!
    if (s.kind === "circle") d = Math.min(d, ptSeg(s.c, a, b) - s.r)
    else if (s.kind === "capsule") d = Math.min(d, segSeg(s.a, s.b, a, b) - s.r)
    else for (let j = 0; j < s.pts.length; j++) d = Math.min(d, segSeg(s.pts[j]!, s.pts[(j + 1) % s.pts.length]!, a, b))
  }
  return d
}

/** Board outline ring — the explicit polygon when present, else the
 *  centre/width/height rectangle. */
function boardOutline(circuitJson: any[]): Pt[] | null {
  return boardOutlines(circuitJson)[0] ?? null
}

/** Every board outline in the input. A standalone board has one; a merged panel
 *  carries one pcb_board per instance, and a hole must be measured against the
 *  instance outline that contains it, not against whichever came first. */
function boardOutlines(circuitJson: any[]): Pt[][] {
  const out: Pt[][] = []
  for (const b of circuitJson) {
    if (b.type !== "pcb_board") continue
    if (Array.isArray(b.outline) && b.outline.length >= 3) {
      out.push(b.outline as Pt[])
      continue
    }
    if (!Number.isFinite(b.width) || !Number.isFinite(b.height)) continue
    const cx = b.center?.x ?? 0
    const cy = b.center?.y ?? 0
    const hw = b.width / 2
    const hh = b.height / 2
    out.push([
      { x: cx - hw, y: cy - hh },
      { x: cx + hw, y: cy - hh },
      { x: cx + hw, y: cy + hh },
      { x: cx - hw, y: cy + hh },
    ])
  }
  return out
}

/**
 * Pour-neck phase — minimum local copper width inside a poured region
 * (kernel + method: scripts/lib/pour-neck.ts).
 *
 * Reported ONLY for necks where at least one facing boundary is the pour's OUTER
 * ring, i.e. FREE-EDGE copper. That restriction is deliberate and geometric, not
 * a convenience: the hazards a minimum-copper-width rule exists to prevent are a
 * hair of copper lifting during etch and floating onto the board (a short
 * elsewhere) and a conductor necking to an open — both need a copper feature
 * with a free edge. A saddle between two ANTIPAD voids in the middle of a plane
 * has continuous plane copper on both flanks; if it etches through, the two
 * voids merge and nothing is released. Those interior saddles are numerous by
 * construction on a stitched 4-layer plane (adjacent stitch-via antipads
 * routinely touch) and reporting them would be exactly the "noise that trains
 * reviewers to ignore soft findings" the F7 waiver note warns about.
 * KNOWN RESIDUAL: a whole LINE of merged antipad voids could sever a plane; that
 * is a connectivity property this phase does not model.
 */
function checkPourNecks(pours: PourElement[], gate: string, board: string): Finding[] {
  const out: Finding[] = []
  for (const pr of pours)
    for (const n of pourNecks(pr.pour, NECK_SOFT)) {
      if (n.rings[0] !== 0 && n.rings[1] !== 0) continue // interior void saddle
      const hard = n.widthMm < NECK_HARD
      out.push({
        gate, board, rule: "pour-neck", severity: hard ? "hard" : "soft", status: "fail",
        message:
          `pour ${pr.id} (net ${pr.net}, ${pr.layer}) necks to ${n.widthMm.toFixed(4)} mm over a ` +
          `${n.lengthMm.toFixed(2)} mm run < ${hard ? NECK_HARD : NECK_SOFT} mm ` +
          `(${n.sameRing ? "outer ring folds back on itself — free-standing ribbon" : "outer ring vs antipad"})`,
        elementIds: [pr.id], netA: pr.net ?? undefined, gapMm: n.widthMm,
        location: { x: n.at.x, y: n.at.y, layer: pr.layer }, citation: CIT_NECK,
      })
    }
  return out
}

/** Point on `ring` nearest to a copper shape. The distance itself comes from
 *  distToBoundary (exact, radius-aware); this only locates the finding on the
 *  edge, so sampling the shape's representative points is enough — and it is
 *  exact for polygon pads, which is every case that matters here. */
function nearestOnRing(s: ElShape, ring: Pt[]): Pt {
  let best = Infinity
  let at = ring[0]!
  for (const p of samplePts(s))
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!
      const b = ring[(i + 1) % ring.length]!
      const dx = b.x - a.x
      const dy = b.y - a.y
      const l2 = dx * dx + dy * dy
      const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0
      const q = { x: a.x + t * dx, y: a.y + t * dy }
      const d = Math.hypot(p.x - q.x, p.y - q.y)
      if (d < best) { best = d; at = q }
    }
  return at
}

/**
 * Signal copper → board outline, ALL nets.
 *
 * The general case of the mains-edge phase, and the structural close for
 * JLCDFM round-1 class 2 (pad-to-board-edge 0 mm: 18 dangers on the
 * preamplifier, 28 on the disc-adapter, both from J1 fingers reaching the
 * outline). That class was closed by a DESIGN change — `edgeGap={0.5}` on both
 * J1s — and by JLCDFM's own grading; nothing measured it here, so nothing would
 * catch a regression, a new near-edge feature, or an edge the setback prop does
 * not govern (a slit routed UP into the board, or a corner radius).
 *
 * Edge-connector fingers are deliberately the closest copper on these boards and
 * are NOT special-cased: they sit at exactly 0.5000 mm, clearing both tiers on
 * their own numbers. Should a finger ever need an exception it must be waived by
 * its identified pad, never by net name — a net can carry copper anywhere.
 *
 * Pours are measured on their OUTER ring: a pour's antipad rings are interior
 * voids, so the nearest copper to the outline always lies on the outer boundary.
 * Panel inputs carry one pcb_board per instance and every element resolves into
 * one of them, so each feature is measured against its own instance outline —
 * the same edge the standalone board has. The panel's rail perimeter and
 * tab/mouse-bite channels are drawn by the CAM pass (lib/panelize.ts), not
 * present in circuit-json; measuring per instance is the conservative reading,
 * since a tab-routed channel removes LESS material than the full route.
 */
function checkCopperToEdge(
  circuitJson: any[],
  elements: CopperElement[],
  pours: PourElement[],
  gate: string,
  board: string,
): { findings: Finding[]; skips: SkipRecord[] } {
  const findings: Finding[] = []
  const skips: SkipRecord[] = []
  const outlines = boardOutlines(circuitJson)
  if (outlines.length === 0) {
    // No pcb_board at all ⇒ there is no edge, so the rule is INAPPLICABLE, not
    // skipped (synthetic fixtures for the other classes are all like this). A
    // declared board we could not turn into a ring IS a skip — that is a board
    // whose edge we were meant to measure and could not.
    if (circuitJson.some((e) => e.type === "pcb_board"))
      skips.push({ gate, board, reason: "pcb_board present but no usable outline — copper-to-edge unchecked" })
    return { findings, skips }
  }
  const ringFor = (p: Pt): Pt[] | null => outlines.find((o) => pointInPolygon(p, o)) ?? null
  const emit = (
    id: string, what: string, net: string | null, layer: string | undefined,
    shapes: ElShape[], anchor: Pt,
  ) => {
    const ring = ringFor(anchor)
    if (!ring) {
      skips.push({ gate, board, reason: `${what} ${id} lies in no board outline — copper-to-edge unchecked`, elementIds: [id] })
      return
    }
    let d = Infinity
    let witness: ElShape | null = null
    for (const s of shapes) {
      const dd = distToBoundary(s, ring)
      if (dd < d) { d = dd; witness = s }
    }
    // The tolerance relaxes only the SOFT tier, which is where faceting bites
    // (a pour drawn to a 0.5 mm margin measures 0.4976). The HARD tier is the
    // JLC capability floor and is tested exactly — pads are polygons, measured
    // without any faceting error, so there is nothing to forgive there.
    if (!Number.isFinite(d) || d >= EDGE_SOFT - EDGE_TOL) return
    const hard = d < EDGE_HARD
    const at = witness ? nearestOnRing(witness, ring) : anchor
    findings.push({
      gate, board, rule: "copper-to-edge", severity: hard ? "hard" : "soft", status: "fail",
      message:
        `${what} ${id} (net ${net}) is ${d.toFixed(4)} mm from the board outline < ` +
        `${hard ? `${EDGE_HARD} mm JLC copper-to-edge floor` : `${EDGE_SOFT} mm edge-setback target`}`,
      elementIds: [id], netA: net ?? undefined, gapMm: d,
      location: { x: at.x, y: at.y, ...(layer ? { layer } : {}) }, citation: CIT_EDGE,
    })
  }
  for (const e of elements)
    emit(e.id, e.kind, e.net, e.layers.size === 1 ? [...e.layers][0] : undefined, e.shapes, e.centroid)
  for (const pr of pours)
    emit(pr.id, "pour", pr.net, pr.layer, [{ kind: "poly", pts: pr.pour.outer }], pr.pour.outer[0]!)
  return { findings, skips }
}

/**
 * Drilled hole → board outline.
 *
 * The class that shipped past every gate until 2026-07-26: the PSU north M3
 * mounting holes sat 0.40 mm from the routed edge, a standoff-torque cracking
 * risk no rule measured (review §3 major 2). NPTH is measured wall-to-outline
 * (mechanical: the laminate web). A PLATED hole is measured on its OUTER
 * diameter, because its annulus is copper and takes the ordinary 0.30 mm
 * copper-to-edge capability. Panel inputs carry one pcb_board per instance, so
 * each hole is measured against the outline that CONTAINS it.
 */
function checkHoleToEdge(
  circuitJson: any[],
  gate: string,
  board: string,
): { findings: Finding[]; skips: SkipRecord[] } {
  const findings: Finding[] = []
  const skips: SkipRecord[] = []
  const drilled = circuitJson.filter((e) => e.type === "pcb_hole" || e.type === "pcb_plated_hole")
  if (drilled.length === 0) return { findings, skips }
  const outlines = boardOutlines(circuitJson)
  if (outlines.length === 0) {
    skips.push({ gate, board, reason: "no pcb_board outline — hole-to-edge unchecked" })
    return { findings, skips }
  }
  const ringFor = (p: Pt): Pt[] | null => {
    const inside = outlines.filter((o) => pointInPolygon(p, o))
    if (inside.length) return inside[0]!
    return null
  }
  const emit = (
    id: string, kind: "npth" | "pth", p: Pt, r: number, hardFloor: number, softFloor: number, what: string,
  ) => {
    const ring = ringFor(p)
    if (!ring) {
      skips.push({ gate, board, reason: `${id}: centre lies in no board outline — hole-to-edge unchecked`, elementIds: [id] })
      return
    }
    const gap = distToBoundary({ kind: "circle", c: p, r }, ring)
    if (!Number.isFinite(gap) || gap >= softFloor) return
    const hard = gap < hardFloor
    findings.push({
      gate, board, rule: kind === "npth" ? "npth-to-edge" : "pth-to-edge",
      severity: hard ? "hard" : "soft", status: "fail",
      message: `${what} ${id} is ${gap.toFixed(4)} mm from the board outline < ${hard ? hardFloor : softFloor} mm`,
      elementIds: [id], gapMm: gap, location: { x: p.x, y: p.y },
      citation: kind === "npth" ? CIT_HOLE_EDGE_NPTH : CIT_HOLE_EDGE_PTH,
    })
  }
  for (const e of drilled) {
    if (e.type === "pcb_hole") {
      if (!Number.isFinite(e.x) || !Number.isFinite(e.y)) continue
      const d = Math.max(Number(e.hole_diameter ?? 0), Number(e.hole_width ?? 0), Number(e.hole_height ?? 0))
      if (!Number.isFinite(d) || d <= 0) {
        skips.push({ gate, board, reason: `NPTH ${e.pcb_hole_id} has no usable diameter — hole-to-edge unchecked`, elementIds: [e.pcb_hole_id] })
        continue
      }
      emit(e.pcb_hole_id, "npth", { x: e.x, y: e.y }, d / 2, NPTH_EDGE_HARD, NPTH_EDGE_SOFT, "NPTH")
    } else if (e.type === "pcb_plated_hole") {
      if (!Number.isFinite(e.x) || !Number.isFinite(e.y)) continue
      // Outer copper extent (slots/pills use the long axis — conservative).
      const d = Math.max(Number(e.outer_diameter ?? 0), Number(e.outer_width ?? 0), Number(e.outer_height ?? 0))
      if (!Number.isFinite(d) || d <= 0) {
        skips.push({ gate, board, reason: `plated hole ${e.pcb_plated_hole_id} has no usable outer size — hole-to-edge unchecked`, elementIds: [e.pcb_plated_hole_id] })
        continue
      }
      emit(e.pcb_plated_hole_id, "pth", { x: e.x, y: e.y }, d / 2, JLC.padToEdgeMm, JLC.fingerSetbackMm, "plated-hole copper")
    }
  }
  return { findings, skips }
}

/**
 * NPTH barrel → any copper, any layer.
 *
 * The gap between `npth-to-edge` (hole → OUTLINE) and `mains-npth-clearance`
 * (mains conductors → hole). Neither asks the general question, so the fleet's
 * NPTH-to-copper minimum went unmeasured until 2026-08-05, when a JLC
 * documentation harvest and an independent KiCad DRC run found it from opposite
 * directions and agreed: every circular NPTH void ships at ~0.19 mm against a
 * designed 0.200 mm, because pour solver 0.0.74 renders each void as an INSCRIBED
 * 32-gon and the chord midpoint sits `r·(1 − cos(π/32))` inside the true circle.
 *
 * Measured per hole as the MINIMUM over every copper element and every pour, so
 * one finding carries the board's answer for that hole with its witness named.
 * A hole whose centre lands inside pour copper (the flooded-barrel case) reads
 * negative through minDist and lands hard, as it must.
 *
 * The 8 known sub-floor hits are the faceting class and are waived in
 * waivers.yaml with the reconciled disposition; the waiver's gapFloor voids the
 * moment the geometry gets tighter than that closed form.
 */
function checkNpthToCopper(
  circuitJson: any[],
  elements: CopperElement[],
  pours: PourElement[],
  gate: string,
  board: string,
): { findings: Finding[]; skips: SkipRecord[] } {
  const findings: Finding[] = []
  const skips: SkipRecord[] = []
  const holes = circuitJson.filter((e) => e.type === "pcb_hole")
  if (holes.length === 0) return { findings, skips }
  for (const h of holes) {
    if (!Number.isFinite(h.x) || !Number.isFinite(h.y)) continue
    const dia = Math.max(Number(h.hole_diameter ?? 0), Number(h.hole_width ?? 0), Number(h.hole_height ?? 0))
    if (!Number.isFinite(dia) || dia <= 0) {
      skips.push({ gate, board, reason: `NPTH ${h.pcb_hole_id} has no usable diameter — NPTH-to-copper unchecked`, elementIds: [h.pcb_hole_id] })
      continue
    }
    const barrel: Circle = { kind: "circle", c: { x: h.x, y: h.y }, r: dia / 2 }
    let gap = Infinity
    let witness = ""
    let layer: string | undefined
    let witnessId: string | null = null
    let witnessNet: string | null = null
    for (const el of elements)
      for (const s of el.shapes) {
        const d = minDist(s, barrel)
        if (d < gap) {
          gap = d
          witness = `${el.kind} ${el.id} (net ${el.net})`
          witnessId = el.id
          witnessNet = el.net
          layer = el.layers.size === 1 ? [...el.layers][0] : undefined
        }
      }
    for (const pr of pours) {
      const d = minDist({ kind: "pour", outer: pr.pour.outer, holes: pr.pour.holes }, barrel)
      if (d < gap) {
        gap = d
        witness = `pour ${pr.id} (net ${pr.net})`
        witnessId = pr.id
        witnessNet = pr.net
        layer = pr.layer
      }
    }
    if (!Number.isFinite(gap) || gap >= NPTH_CU_SOFT) continue
    const hard = gap < NPTH_CU_HARD
    findings.push({
      gate, board, rule: "npth-to-copper", severity: hard ? "hard" : "soft", status: "fail",
      message:
        `NPTH ${h.pcb_hole_id} Ø${dia} @ (${h.x}, ${h.y}) is ${gap.toFixed(4)} mm from ${witness} < ` +
        `${hard ? `${NPTH_CU_HARD} mm JLC NPTH-to-copper floor` : `${NPTH_CU_SOFT} mm JLC preferred`}`,
      elementIds: witnessId ? [h.pcb_hole_id, witnessId] : [h.pcb_hole_id],
      netA: witnessNet ?? undefined, gapMm: gap,
      location: { x: h.x, y: h.y, ...(layer ? { layer } : {}) }, citation: CIT_NPTH_CU,
    })
  }
  // Panel-only residual, stated rather than assumed: panelize.ts injects its
  // mouse-bite / tooling / rail holes straight into the Excellon file, so they
  // are absent from circuit-json and invisible to this phase. Censused against
  // the SHIPPED bytes 2026-08-05 (RS-274X + Excellon parse, radial bisection on
  // the LPD/LPC copper predicate): of the panel's 153 NPTH, exactly the 8 above
  // sit under 0.20; the 90 mouse-bites measure exactly 0.2000 (straight channel
  // edge, AT the floor) and 20 rail holes have no copper within 1.2 mm. The
  // residual is empty today — the skip keeps it visible if panelize changes.
  if (board === "panel")
    skips.push({
      gate, board,
      reason:
        "panelize.ts injects mouse-bite/tooling/rail NPTH into the Excellon file only — " +
        "absent from circuit-json, so NPTH-to-copper is unchecked for them here. Shipped-byte " +
        "census 2026-08-05: 0 of those holes under the 0.20 mm floor (90 mouse-bites at exactly " +
        "0.2000).",
    })
  return { findings, skips }
}

type MainsGap = { gap: number; hardFloor: number }

/** Every gap under its hard floor is its own finding, so a waiver on one gap
 *  never hides another. The soft band keeps one finding per group, at the
 *  group's nearest gap, when that gap clears the hard floor. */
function reportedGaps<G extends MainsGap>(gaps: Array<[group: string, gap: G]>, softTarget: number): G[] {
  const nearestByGroup = new Map<string, G>()
  const reported: G[] = []
  for (const [group, g] of gaps) {
    if (g.gap < g.hardFloor) reported.push(g)
    const nearest = nearestByGroup.get(group)
    if (!nearest || g.gap < nearest.gap) nearestByGroup.set(group, g)
  }
  for (const g of nearestByGroup.values()) if (g.gap >= g.hardFloor && g.gap < softTarget) reported.push(g)
  return reported
}

/**
 * Mains-voltage domain spacing (config: scripts/lib/mains-domains.ts).
 *
 * Reasons about creepage between mains-potential domains, an order of magnitude
 * above the process floors the rest of check:copper enforces; it is the class
 * that hid the 0.382 mm line-to-neutral pinch fixed 2026-07-18. For each board
 * with a mains-domain config it resolves every domain's {component, pin} seeds to
 * union-find roots, tags each copper element with its domain, and measures the
 * edge-to-edge gap between every pair of elements in different domains. The unit
 * is the element pair, as in the process clearance rule: a track is one element
 * per layer, so a parallel run is one finding at its closest point. Every pair
 * under its creepage floor (2.5 mm for two 230 V domains, 1.3 mm when either side
 * is a 115 V tap) is a hard finding of its own; the soft band, up to the uniform
 * repo target, reports each domain pair once, at its nearest gap. Geometry-limited
 * pairs are waived in waivers.yaml.
 */
function checkMainsSpacing(
  circuitJson: any[],
  elements: CopperElement[],
  gate: string,
  board: string,
): { findings: Finding[]; skips: SkipRecord[] } {
  const cfg = MAINS_DOMAIN_CONFIG[board]
  if (!cfg) return { findings: [], skips: [] }
  const findings: Finding[] = []
  const skips: SkipRecord[] = []

  // ---- component/pin → source_port_id (stable, name-based) ----
  const compIdToName = new Map<string, string>()
  for (const e of circuitJson) if (e.type === "source_component") compIdToName.set(e.source_component_id, e.name)
  const spByCompPin = new Map<string, string>() // "COMP.pin" → source_port_id
  const spToCompPin = new Map<string, string>() // source_port_id → "COMP.pin" (for labels)
  for (const e of circuitJson)
    if (e.type === "source_port") {
      const cn = compIdToName.get(e.source_component_id)
      if (!cn) continue
      spToCompPin.set(e.source_port_id, `${cn}.${e.name ?? `pin${e.pin_number}`}`)
      const keys = new Set<string>([e.name, `pin${e.pin_number}`, String(e.pin_number), ...(e.port_hints ?? [])])
      for (const k of keys) if (k != null) spByCompPin.set(`${cn}.${k}`, e.source_port_id)
    }

  // ---- source_port_id → net root, via the pad element that carries it ----
  const pcbPortToSp = new Map<string, string>()
  for (const e of circuitJson) if (e.type === "pcb_port") pcbPortToSp.set(e.pcb_port_id, e.source_port_id)
  const padIdToSp = new Map<string, string>()
  for (const e of circuitJson)
    if (e.type === "pcb_smtpad" || e.type === "pcb_plated_hole") {
      const sp = pcbPortToSp.get(e.pcb_port_id)
      if (sp) padIdToSp.set(e.pcb_smtpad_id ?? e.pcb_plated_hole_id, sp)
    }
  const spToRoot = new Map<string, string>()
  for (const el of elements) {
    const sp = padIdToSp.get(el.id)
    if (sp && el.netRoot != null) spToRoot.set(sp, el.netRoot)
  }

  // ---- resolve seeds → domain, keyed by net root ----
  const rootToDomain = new Map<string, MainsDomain>()
  for (const d of cfg.domains)
    for (const s of d.seeds) {
      const sp = spByCompPin.get(`${s.component}.${s.pin}`)
      const root = sp ? spToRoot.get(sp) : undefined
      if (root != null) rootToDomain.set(root, d)
      else if (sp == null)
        // a seed the board simply doesn't have (e.g. F1 absent on a minimal
        // fixture) is not an error; a seed present but unresolved to copper is.
        continue
      else
        skips.push({ gate, board, reason: `mains-domain seed ${s.component}.${s.pin} (${d.id}) resolved to no copper` })
    }
  if (rootToDomain.size === 0) return { findings, skips }

  // ---- human labels for the finding message ----
  const stIdToName = new Map<string, string>()
  for (const e of circuitJson) if (e.type === "source_trace") stIdToName.set(e.source_trace_id, e.name ?? e.source_trace_id)
  const traceIdToName = new Map<string, string>()
  for (const e of circuitJson) if (e.type === "pcb_trace") traceIdToName.set(e.pcb_trace_id, stIdToName.get(e.source_trace_id) ?? e.pcb_trace_id)
  const label = (el: CopperElement): string => {
    if (el.kind === "trace") return traceIdToName.get(el.id.split("@")[0]) ?? el.id
    const sp = padIdToSp.get(el.id)
    return (sp ? spToCompPin.get(sp) : undefined) ?? el.id
  }

  // ---- gap between every pair of elements in different domains ----
  const mainsEls = elements.filter((e) => e.netRoot != null && rootToDomain.has(e.netRoot))
  type DomainGap = MainsGap & { a: CopperElement; b: CopperElement; da: MainsDomain; db: MainsDomain }
  const domainGaps: Array<[domainPair: string, gap: DomainGap]> = []
  for (let i = 0; i < mainsEls.length; i++)
    for (let j = i + 1; j < mainsEls.length; j++) {
      const a = mainsEls[i], b = mainsEls[j]
      const da = rootToDomain.get(a.netRoot!)!, db = rootToDomain.get(b.netRoot!)!
      if (da.id === db.id) continue // same domain (incl. the two LIVE nets) → no creepage pair
      if (!shareLayer(a, b)) continue
      let gap = Infinity
      for (const sa of a.shapes) for (const sb of b.shapes) gap = Math.min(gap, minDist(sa, sb))
      if (!Number.isFinite(gap)) continue
      const is115 = da.voltageClass === "115V" || db.voltageClass === "115V"
      const hardFloor = is115 ? cfg.hardFloor115 : cfg.hardFloor230
      domainGaps.push([[da.id, db.id].sort().join("↔"), { a, b, da, db, gap, hardFloor }])
    }

  for (const { a, b, da, db, gap, hardFloor } of reportedGaps(domainGaps, cfg.softTarget)) {
    const severity: "hard" | "soft" = gap < hardFloor ? "hard" : "soft"
    const floorTxt = severity === "hard" ? `${hardFloor} mm hard floor` : `${cfg.softTarget} mm soft target`
    const c = witnessMidpoint(a, b)
    findings.push({
      gate, board, rule: "mains-clearance", severity, status: "fail",
      message: `mains ${da.id}↔${db.id} copper gap ${gap.toFixed(4)} mm < ${floorTxt} (${label(a)} × ${label(b)})`,
      elementIds: [a.id, b.id], netA: a.net ?? undefined, netB: b.net ?? undefined,
      gapMm: gap, location: { x: c.x, y: c.y, layer: "top" }, citation: CIT_MAINS,
    })
  }

  // ---- mains copper → NPTH barrel, and → board edge ----
  // The domain-pair phase above only sees mains-vs-mains copper. A live trace
  // creeping up on a mounting hole (which takes an earthed screw or a standoff a
  // hand can reach) or on the board perimeter is the same creepage failure with
  // the far side outside the netlist entirely, so neither could ever appear as a
  // pair. Both boundaries take the 230 V-class floor whatever the domain's own
  // class — the far conductor is potentially earth-referenced, not a 115 V tap.
  const boundaryFloor = cfg.hardFloor230
  type BoundaryGap = MainsGap & { el: CopperElement; d: MainsDomain; at: Pt; what: string }
  const emitBoundary = (rule: "mains-npth-clearance" | "mains-edge-clearance", { el, d, gap, hardFloor, at, what }: BoundaryGap) => {
    const severity: "hard" | "soft" = gap < hardFloor ? "hard" : "soft"
    findings.push({
      gate, board, rule, severity, status: "fail",
      message: `mains ${d.id} copper gap ${gap.toFixed(4)} mm to ${what} < ${severity === "hard" ? `${hardFloor} mm hard floor` : `${cfg.softTarget} mm soft target`} (${label(el)})`,
      elementIds: [el.id], netA: el.net ?? undefined,
      gapMm: gap, location: { x: at.x, y: at.y, layer: "top" }, citation: CIT_MAINS_BOUNDARY,
    })
  }

  const npthGaps: Array<[domainAndHole: string, gap: BoundaryGap]> = []
  for (const h of circuitJson) {
    if (h.type !== "pcb_hole" || !Number.isFinite(h.x) || !Number.isFinite(h.y)) continue
    const dia = Number(h.hole_diameter ?? h.hole_width ?? h.hole_height)
    if (!Number.isFinite(dia) || dia <= 0) {
      skips.push({ gate, board, reason: `NPTH ${h.pcb_hole_id} has no usable diameter — mains clearance to it unchecked` })
      continue
    }
    const barrel: Circle = { kind: "circle", c: { x: h.x, y: h.y }, r: dia / 2 }
    for (const el of mainsEls) {
      const d = rootToDomain.get(el.netRoot!)!
      let gap = Infinity
      for (const s of el.shapes) gap = Math.min(gap, minDist(s, barrel))
      if (!Number.isFinite(gap)) continue
      npthGaps.push([
        `${d.id}|${h.pcb_hole_id}`,
        { el, d, gap, hardFloor: boundaryFloor, at: { x: h.x, y: h.y }, what: `NPTH Ø${dia} @ (${h.x}, ${h.y})` },
      ])
    }
  }
  for (const g of reportedGaps(npthGaps, cfg.softTarget)) emitBoundary("mains-npth-clearance", g)

  const outline = boardOutline(circuitJson)
  if (!outline) skips.push({ gate, board, reason: "no pcb_board outline — mains-to-edge clearance unchecked" })
  else {
    const edgeGaps: Array<[domain: string, gap: BoundaryGap]> = []
    for (const el of mainsEls) {
      const d = rootToDomain.get(el.netRoot!)!
      let gap = Infinity
      for (const s of el.shapes) gap = Math.min(gap, distToBoundary(s, outline))
      if (!Number.isFinite(gap)) continue
      edgeGaps.push([d.id, { el, d, gap, hardFloor: boundaryFloor, at: el.centroid, what: "board edge" }])
    }
    for (const g of reportedGaps(edgeGaps, cfg.softTarget)) emitBoundary("mains-edge-clearance", g)
  }

  return { findings, skips }
}

/** Mirrors check-connectivity: every named multi-pad net must be one component. */
function checkOpens(circuitJson: any[], gate: string, board: string): Finding[] {
  const out: Finding[] = []
  let connMap: ReturnType<typeof getFullConnectivityMapFromCircuitJson>
  try {
    connMap = getFullConnectivityMapFromCircuitJson(circuitJson as any)
  } catch {
    return out
  }
  const sourcePortsByNet = new Map<string, string[]>()
  const netName = new Map<string, string>()
  for (const e of circuitJson) if (e.type === "source_net" && typeof e.name === "string") netName.set(e.source_net_id, e.name)
  for (const t of circuitJson.filter((e) => e.type === "source_trace"))
    for (const netId of t.connected_source_net_ids ?? []) {
      const list = sourcePortsByNet.get(netId) ?? []
      list.push(...(t.connected_source_port_ids ?? []))
      sourcePortsByNet.set(netId, list)
    }
  const pcbPortsBySrc = new Map<string, string[]>()
  for (const e of circuitJson.filter((e) => e.type === "pcb_port")) {
    const l = pcbPortsBySrc.get(e.source_port_id) ?? []
    l.push(e.pcb_port_id)
    pcbPortsBySrc.set(e.source_port_id, l)
  }
  const padsByPcbPort = new Map<string, string[]>()
  for (const e of circuitJson)
    if ((e.type === "pcb_smtpad" || e.type === "pcb_plated_hole") && e.pcb_port_id) {
      // connectivity-map 0.0.38 files every id-less element under the key "undefined", which
      // joins them to whatever else lacks an id; a key it never saw keeps the pad its own fragment.
      const id = e.pcb_smtpad_id ?? e.pcb_plated_hole_id ?? `unidentified pad of ${e.pcb_port_id}`
      const l = padsByPcbPort.get(e.pcb_port_id) ?? []
      l.push(id)
      padsByPcbPort.set(e.pcb_port_id, l)
    }
  for (const [netId, name] of netName) {
    const ports = Array.from(new Set(sourcePortsByNet.get(netId) ?? []))
    if (ports.length < 2) continue
    const padIds: string[] = []
    for (const sp of ports) for (const pp of pcbPortsBySrc.get(sp) ?? []) padIds.push(...(padsByPcbPort.get(pp) ?? []))
    if (padIds.length < 2) continue
    if (!connMap.areAllIdsConnected(padIds)) {
      const groups = new Map<string, string[]>()
      for (const id of padIds) {
        const root = connMap.getNetConnectedToId(id) ?? id
        const g = groups.get(root) ?? []
        g.push(id)
        groups.set(root, g)
      }
      out.push({
        gate, board, rule: "open", severity: "hard", status: "fail",
        message: `net "${name}" fragmented into ${groups.size} components: ${[...groups.values()].map((g) => g.join("+")).join(" | ")}`,
        netA: name, elementIds: padIds,
        citation: "circuit-json-to-connectivity-map areAllIdsConnected",
      })
    }
  }
  return out
}

// ------------------------------------------------------------------ CLI
function resolveInputs(argv: string[]): BoardInput[] {
  const root = process.cwd()
  let only: string | null = null
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--board") only = argv[++i]
    else if (!argv[i].startsWith("--")) only = argv[i]
  }
  const names = only ? FAB_ARTEFACTS.filter((b) => b === only) : [...FAB_ARTEFACTS]
  const allowPreCam = argv.includes("--allow-pre-cam")
  return names.map((board) => {
    const fab = join(root, "dist", "fab", board, "fab.circuit.json")
    if (existsSync(fab)) return { board, path: fab, preCam: false }
    // Pre-CAM fallback must be EXPLICIT (verify-pipeline claim 5, 2026-07-28):
    // silently grading design intent when the fab artifact is missing prints a
    // pass over bytes that were never emitted.
    if (!allowPreCam) {
      console.error(`✗ check:copper: ${fab} missing — this gate grades post-CAM fab truth. Run export:gerbers, or pass --allow-pre-cam to grade design intent explicitly.`)
      process.exit(2)
    }
    return { board, path: join(root, "dist", "boards", "tscircuit", board, "circuit.json"), preCam: true }
  })
}

if (import.meta.main) {
  // Refuse to grade fab bytes that a different build produced (C7 / C4 §5).
  // Only asserted for boards actually being read from dist/fab — the pre-CAM
  // fallback path has no export edge to be stale against.
  const argv = process.argv.slice(2)
  const inputs = resolveInputs(argv)
  const staleSkips = assertFreshExports(
    "check:copper", process.cwd(), inputs.filter((i) => !i.preCam).map((i) => i.board), argv,
  )
  await runGateCli({
    gate: "check:copper",
    waiverFile: "resources/dfm/waivers.yaml",
    resolveInputs,
    extraSkips: staleSkips,
    check: (cj, waivers, ctx) => checkCopper(cj, waivers, ctx),
  })
}
