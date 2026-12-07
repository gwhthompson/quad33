/**
 * Drill check, applied to circuit.json in memory just before gerber conversion in
 * `export-gerbers.ts`; the circuit.json on disk is left as built.
 *
 * Vias and plated holes whose centres lie within COINCIDENT_DRILL_TOL_MM form a group:
 *   1. Vias with no plated hole → conflict naming the point. Core drills a via at every via
 *      point of every trace, so a junction shared by two traces is declared on one of them only.
 *      The writer flashes both vias' pads on every copper layer. It drops the second drill only
 *      at exactly the same position, hole and span, so a near-coincident pair also drills twice:
 *      JLCDFM's "plated through-hole spacing 0 mm".
 *   2. Vias of different nets in a plated hole → conflict, a manufactured short.
 *   3. Vias of one net in a plated hole → dropped, as the barrel already spans every layer.
 * Conflicts fail the export.
 *
 * Net resolution: a via's source_net_id (stitch vias), else its pcb_trace's source trace, each
 * keyed by the union-find root over every source trace's ports and nets.
 * A plated hole's net is not resolved: a via inside its drill is one node with it by construction.
 *
 * Idempotent. Returns the filtered array and stats.
 */
import { unidentifiedCopper } from "./copper-identity"

type Cj = Record<string, any>

export interface DrillStats {
  droppedViasInPlatedHoles: number
  notes: string[]
  conflicts: string[]
}

export const COINCIDENT_DRILL_TOL_MM = 0.05

export function normalizeDrills(circuitJson: Cj[]): { circuitJson: Cj[]; stats: DrillStats } {
  const stats: DrillStats = {
    droppedViasInPlatedHoles: 0,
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
  const netNameByRoot = new Map<string, string>()
  for (const e of circuitJson) {
    if (e.type === "source_net" && e.source_net_id && e.name) netNameByRoot.set(find(e.source_net_id), e.name)
  }
  const netName = (root: string): string => netNameByRoot.get(root) ?? root
  const viaNet = (v: Cj): string | null => {
    if (v.source_net_id) return find(v.source_net_id)
    // A stitch via may carry its net as pcb_trace_id="source_net_*", which the merged
    // panel build (build-panel.ts) prefixes as "<INST>__source_net_*".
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
    net: string | null
  }
  const holesAll: Hole[] = []
  for (const e of circuitJson) {
    if (e.type === "pcb_via" && Number.isFinite(e.x) && Number.isFinite(e.y)) {
      holesAll.push({
        el: e, kind: "via", x: e.x, y: e.y, net: viaNet(e),
      })
    } else if (e.type === "pcb_plated_hole" && Number.isFinite(e.x) && Number.isFinite(e.y)) {
      holesAll.push({
        el: e, kind: "hole", x: e.x, y: e.y, net: null,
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
      if (Math.hypot(holesAll[j].x - holesAll[i].x, holesAll[j].y - holesAll[i].y) <= COINCIDENT_DRILL_TOL_MM) {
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
    const at = `(${g[0].x.toFixed(3)}, ${g[0].y.toFixed(3)})`
    if (nets.size > 1) {
      stats.conflicts.push(`DIFFERENT-NET drills coincide at ${at}: ${[...nets].map(netName).join(" vs ")}, a manufactured short`)
      continue
    }
    if (platedHoles.length === 0) {
      const net = [...nets][0]
      stats.conflicts.push(
        net == null || vias.some((v) => v.net == null)
          ? `${vias.length} vias coincide at ${at} and a via's net is unresolved, a possible short`
          : `${vias.length} vias coincide at ${at} (net ${netName(net)}): declare the via on one trace only`,
      )
      continue
    }
    for (const v of vias) {
      drop.add(v.el)
      stats.droppedViasInPlatedHoles++
    }
    for (const extra of platedHoles.slice(1)) {
      stats.notes.push(
        `two plated holes coincide at (${extra.x.toFixed(3)}, ${extra.y.toFixed(3)}), left as-is, check footprint`,
      )
    }
  }

  const out = circuitJson.filter((e) => !drop.has(e))
  return { circuitJson: out, stats }
}
