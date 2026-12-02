/**
 * CAM-style drill normalization, applied to circuit.json IN MEMORY just before
 * gerber conversion in `export-gerbers.ts` (same pattern as normalize-silkscreen /
 * normalize-paste — on-disk circuit.json stays as design intent).
 *
 * Closes the JLCDFM drill findings (reports 2026-07-07):
 *
 *   "Plated through-hole spacing 0mm DANGER" (preamp ×18, tape ×4, PSU ×1) —
 *   hand-routed trace trees (e.g. the preamp VGND star) place `via:true` at a
 *   SHARED point in several <trace> elements; each emits its own pcb_via, so
 *   the drill file gets 2-3 hits at one coordinate (bit-breakage risk; JLC
 *   drills every hit). Physically these are ONE via.
 *
 *   "Via to PTH spacing 0mm DANGER" — a trace via coincident with a plated
 *   hole; the plated hole's barrel already spans all layers, the via drill is
 *   redundant.
 *
 * Rules:
 *   1. Group vias + plated holes whose centers coincide within TOL.
 *   2. All same net → keep ONE element (plated hole wins over via; else the
 *      largest-pad via) and drop the rest.
 *   3. Mixed nets in a group → HARD ERROR (that's a manufactured short that
 *      no other gate catches — check:crossings phase 2 tests wires vs vias,
 *      not via vs via).
 *
 * Net resolution: pcb_via.source_net_id directly (stitch vias), else via
 * pcb_trace_id → pcb_trace.source_trace_id → source_trace.connected_source_net_ids.
 * Plated holes: through pcb_port → source_port → net membership is not always
 * populated; when a hole's net is unresolvable it is treated as WILDCARD and
 * only deduped against elements at the exact same coordinate with a resolvable
 * same net when a via lies inside the hole's drill (the barrel shorts them
 * anyway — electrically one node by construction).
 *
 * Idempotent. Returns mutated array + stats.
 */
import { unidentifiedCopper } from "./copper-identity"

type Cj = Record<string, any>

export interface DrillStats {
  droppedDuplicateVias: number
  droppedViasInPlatedHoles: number
  kept: number
  notes: string[]
  /** different-net coincidences — exporting with these is a manufactured short */
  conflicts: string[]
}

const TOL = 0.05 // mm — center-to-center distance treated as "same drill"

export function normalizeDrills(circuitJson: Cj[]): { circuitJson: Cj[]; stats: DrillStats } {
  const stats: DrillStats = {
    droppedDuplicateVias: 0,
    droppedViasInPlatedHoles: 0,
    kept: 0,
    notes: [],
    conflicts: unidentifiedCopper(circuitJson),
  }

  // --- net resolution: union-find over source-trace connectivity ---
  // Port-to-port traces (e.g. the preamp VGND star segments) carry NO
  // connected_source_net_ids; two stacked vias from two such traces are the
  // same electrical node only via the connectivity graph. Union ports+nets
  // per source_trace (same approach as check-crossings), then key each via
  // by its island root.
  const parent = new Map<string, string>()
  const find = (x: string): string => {
    const p = parent.get(x)
    if (!p || p === x) {
      parent.set(x, x)
      return x
    }
    const r = find(p)
    parent.set(x, r)
    return r
  }
  const union = (a: string, b: string) => {
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) parent.set(ra, rb)
  }
  const traceToSourceTrace = new Map<string, string>()
  const sourceTraceItems = new Map<string, string[]>()
  for (const e of circuitJson) {
    if (e.type === "pcb_trace" && e.pcb_trace_id && e.source_trace_id) {
      traceToSourceTrace.set(e.pcb_trace_id, e.source_trace_id)
    }
    if (e.type === "source_trace" && e.source_trace_id) {
      const items = [
        ...(e.connected_source_port_ids ?? []),
        ...(e.connected_source_net_ids ?? []),
      ]
      sourceTraceItems.set(e.source_trace_id, items)
      for (let i = 1; i < items.length; i++) union(items[0], items[i])
    }
  }
  const viaNet = (v: Cj): string | null => {
    if (v.source_net_id) return find(v.source_net_id)
    // Stitch vias carry their net as pcb_trace_id="source_net_*" (no source_net_id,
    // no real trace). Resolve that form directly — same as check-crossings viaRoot
    // and copper-model. Without this a stitch via reads as null-net and the
    // fail-closed guard below false-positives on same-net stitch pairs.
    // Prefix-tolerant: the merged panel build (build-panel.ts) rewrites ids to
    // "<INST>__source_net_*", which must resolve identically.
    const tid = String(v.pcb_trace_id ?? "")
    if (/(^|__)source_net_/.test(tid)) return find(tid)
    const st = v.pcb_trace_id ? traceToSourceTrace.get(v.pcb_trace_id) : undefined
    if (!st) return null
    const items = sourceTraceItems.get(st) ?? []
    return items[0] ? find(items[0]) : `trace:${st}`
  }

  interface Hole {
    el: Cj
    kind: "via" | "hole"
    x: number
    y: number
    drill: number
    pad: number
    net: string | null
  }
  const holesAll: Hole[] = []
  for (const e of circuitJson) {
    if (e.type === "pcb_via" && Number.isFinite(e.x) && Number.isFinite(e.y)) {
      holesAll.push({
        el: e, kind: "via", x: e.x, y: e.y,
        drill: e.hole_diameter ?? 0.2, pad: e.outer_diameter ?? 0.55, net: viaNet(e),
      })
    } else if (e.type === "pcb_plated_hole" && Number.isFinite(e.x) && Number.isFinite(e.y)) {
      holesAll.push({
        el: e, kind: "hole", x: e.x, y: e.y,
        drill: e.hole_diameter ?? 0.4, pad: e.outer_diameter ?? 0.8, net: null,
      })
    }
  }

  // group by coordinate (sort + linear scan is fine at this scale)
  const groups: Hole[][] = []
  const used = new Set<Hole>()
  for (let i = 0; i < holesAll.length; i++) {
    if (used.has(holesAll[i])) continue
    const g = [holesAll[i]]
    used.add(holesAll[i])
    for (let j = i + 1; j < holesAll.length; j++) {
      if (used.has(holesAll[j])) continue
      if (Math.hypot(holesAll[j].x - holesAll[i].x, holesAll[j].y - holesAll[i].y) <= TOL) {
        g.push(holesAll[j])
        used.add(holesAll[j])
      }
    }
    if (g.length > 1) groups.push(g)
  }

  const drop = new Set<Cj>()
  for (const g of groups) {
    const vias = g.filter((h) => h.kind === "via")
    const platedHoles = g.filter((h) => h.kind === "hole")
    const nets = new Set(vias.map((v) => v.net).filter((n): n is string => n != null))
    if (nets.size > 1) {
      stats.conflicts.push(
        `DIFFERENT-NET drills coincide at (${g[0].x.toFixed(3)}, ${g[0].y.toFixed(3)}): ${[...nets].join(" vs ")} — manufactured short`,
      )
      continue
    }
    // Fail-closed: a via whose net could not be resolved is NOT provably the same
    // node as the drills it coincides with. Merging it (dropping it as a duplicate)
    // could silently swallow a different-net via → an undetectable short. A plated
    // hole in the group is the documented WILDCARD exception (the barrel spans every
    // layer, so a coincident via is one node by construction); only via-only groups
    // with an unresolvable member are refused.
    if (platedHoles.length === 0 && vias.some((v) => v.net == null)) {
      stats.conflicts.push(
        `UNRESOLVABLE-NET via coincides with ${g.length - 1} other drill(s) at (${g[0].x.toFixed(3)}, ${g[0].y.toFixed(3)}) — net could not be resolved, refusing to merge (a silent merge would hide a possible short)`,
      )
      continue
    }
    if (platedHoles.length > 0) {
      // plated hole barrel spans all layers — coincident vias are redundant
      for (const v of vias) {
        drop.add(v.el)
        stats.droppedViasInPlatedHoles++
      }
      // multiple coincident plated holes would be a footprint bug — report, keep first
      for (const extra of platedHoles.slice(1)) {
        stats.notes.push(
          `two plated holes coincide at (${extra.x.toFixed(3)}, ${extra.y.toFixed(3)}) — left as-is, check footprint`,
        )
      }
    } else {
      // keep the largest-pad via, drop the rest
      const keep = vias.reduce((a, b) => (b.pad > a.pad ? b : a))
      for (const v of vias) {
        if (v === keep) continue
        drop.add(v.el)
        stats.droppedDuplicateVias++
      }
      stats.notes.push(
        `${vias.length} coincident vias at (${keep.x.toFixed(3)}, ${keep.y.toFixed(3)}) → 1 (net ${keep.net ?? "?"})`,
      )
    }
  }

  const out = circuitJson.filter((e) => !drop.has(e))
  stats.kept = holesAll.length - drop.size
  return { circuitJson: out, stats }
}
