/**
 * copper-model.ts — build the per-layer copper model from a circuit.json.
 *
 * Produces the flat element list the structural gates reason over, plus a net
 * resolver. Net identity is a union-find root over each source_trace's
 * connected port + net ids (same construction as check-crossings /
 * normalize-drills), so explicitly-declared same-net junctions never read as
 * two nets. Every element carries its union-find ROOT (canonical same-net key)
 * and a human NAME for reporting.
 *
 * Modelling traps that are load-bearing here:
 *   • polygon smtpads carry world-coord `points`, no x/y — the NaN guard on
 *     those points is what stops a NaN box from "overlapping everything".
 *   • a trace's route via-points ALSO emit a standalone pcb_via element, so
 *     vias are counted from pcb_via only (route via-points are skipped).
 *   • trace routes include appended pad-centre endpoints — fine, they land on
 *     their own pad (same net) and never invent a cross-net contact.
 *   • vias and plated holes are full-stack barrels: present on EVERY layer.
 */

import {
  centroidOf,
  pillCapsule,
  rectPoly,
  type Circle,
  type Capsule,
  type Poly,
  type Pour,
  type Pt,
  type Shape,
} from "./geometry"
import type { SkipRecord } from "./gates/types"

const LAYERS = ["top", "inner1", "inner2", "bottom"] as const

export type ElementKind = "smtpad" | "via" | "plated_hole" | "trace"

export interface CopperElement {
  id: string
  kind: ElementKind
  /** union-find root — canonical same-net key (null when unresolvable). */
  netRoot: string | null
  /** display net name (falls back to `unnamed:<root>` or null). */
  net: string | null
  /** owning footprint id (pcb_component_id) — used to scope sliver pairs. */
  footprint: string | null
  layers: Set<string>
  shapes: Array<Circle | Capsule | Poly>
  centroid: Pt
}

export interface PourElement {
  id: string
  netRoot: string | null
  net: string | null
  layer: string
  pour: Pour
}

export interface CopperModel {
  elements: CopperElement[]
  pours: PourElement[]
  skips: SkipRecord[]
  /** resolve a union-find root to a display name (or null). */
  nameOfRoot: (root: string | null) => string | null
}

const finite = (n: unknown): n is number => Number.isFinite(n)

export function buildCopperModel(
  circuitJson: Array<Record<string, any>>,
  gate: string,
  board: string,
): CopperModel {
  // ---- union-find over source-trace connectivity ----
  const parent = new Map<string, string>()
  const find = (x: string): string => {
    let p = parent.get(x)
    if (p === undefined) {
      parent.set(x, x)
      return x
    }
    while (p !== x) {
      parent.set(x, parent.get(p) ?? p)
      x = p
      p = parent.get(x) ?? x
    }
    return x
  }
  const union = (a: string, b: string) => {
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) parent.set(ra, rb)
  }
  // Pins a PART declares internally connected are one conductor, and the copper
  // that lands on them is one piece — the netlist just has no trace to say so.
  // Without this union, two pads of one internally-connected group read as
  // DIFFERENT nets and their (deliberate) copper contact reads as a short:
  // measured 2026-08-11 on the disc adaptor's copper identity mark, 4 hard
  // `short` findings between decomposition slices of the SAME etched glyph.
  // @tscircuit/checks' own connectivity map already treats these as connected
  // (which is why checkPadPadClearance exempts them), so this makes our model
  // agree with upstream's rather than inventing a third opinion.
  for (const sc of circuitJson.filter((e) => e.type === "source_component"))
    for (const grp of (sc.internally_connected_source_port_ids ?? []) as string[][])
      for (let i = 1; i < grp.length; i++) union(grp[0]!, grp[i]!)

  const sourceTraces = circuitJson.filter((e) => e.type === "source_trace")
  const stFirstId = new Map<string, string>()
  for (const st of sourceTraces) {
    const ids: string[] = [
      ...(st.connected_source_port_ids ?? []),
      ...(st.connected_source_net_ids ?? []),
    ]
    for (let i = 1; i < ids.length; i++) union(ids[0], ids[i])
    if (ids.length) stFirstId.set(st.source_trace_id, ids[0])
  }

  // ---- root → name ----
  const rootToName = new Map<string, string>()
  for (const n of circuitJson.filter((e) => e.type === "source_net"))
    rootToName.set(find(n.source_net_id), n.name)
  const nameOfRoot = (root: string | null): string | null =>
    root == null ? null : rootToName.get(root) ?? null
  const display = (root: string | null): string | null =>
    root == null ? null : rootToName.get(root) ?? `unnamed:${root}`

  // ---- id lookups ----
  const pcbPortToSrc = new Map<string, string>()
  for (const p of circuitJson.filter((e) => e.type === "pcb_port"))
    pcbPortToSrc.set(p.pcb_port_id, p.source_port_id)
  const traceToSt = new Map<string, string>()
  for (const t of circuitJson.filter((e) => e.type === "pcb_trace"))
    traceToSt.set(t.pcb_trace_id, t.source_trace_id)

  const padRoot = (e: Record<string, any>): string | null => {
    const sp = pcbPortToSrc.get(e.pcb_port_id)
    return sp ? find(sp) : null
  }
  const viaRoot = (v: Record<string, any>): string | null => {
    const tid = String(v.pcb_trace_id ?? "")
    if (v.source_net_id) return find(v.source_net_id)
    // prefix-tolerant: merged panel ids are "<INST>__source_net_*" (build-panel.ts)
    if (/(^|__)source_net/.test(tid)) return find(tid)
    const st = traceToSt.get(tid)
    const first = st ? stFirstId.get(st) : undefined
    return first ? find(first) : null
  }
  const traceRoot = (t: Record<string, any>): string | null => {
    const first = stFirstId.get(t.source_trace_id)
    return first ? find(first) : null
  }

  // ---- build elements ----
  const elements: CopperElement[] = []
  const pours: PourElement[] = []
  const skips: SkipRecord[] = []
  const push = (
    id: string,
    kind: ElementKind,
    root: string | null,
    footprint: string | null,
    layers: Iterable<string>,
    shapes: Array<Circle | Capsule | Poly>,
  ) =>
    elements.push({
      id,
      kind,
      netRoot: root,
      net: display(root),
      footprint,
      layers: new Set(layers),
      shapes,
      centroid: shapes.length ? centroidOf(shapes[0]) : { x: NaN, y: NaN },
    })

  for (const e of circuitJson) {
    if (e.type === "pcb_smtpad") {
      let shape: Circle | Capsule | Poly | null = null
      if (e.shape === "polygon") {
        const pts: Pt[] = Array.isArray(e.points) ? e.points : []
        if (pts.length < 3 || pts.some((p) => !finite(p?.x) || !finite(p?.y))) {
          skips.push({ gate, board, reason: `smtpad ${e.pcb_smtpad_id}: non-finite/degenerate polygon points`, elementIds: [e.pcb_smtpad_id] })
          continue
        }
        shape = { kind: "poly", pts }
      } else if (!finite(e.x) || !finite(e.y)) {
        skips.push({ gate, board, reason: `smtpad ${e.pcb_smtpad_id}: non-finite x/y`, elementIds: [e.pcb_smtpad_id] })
        continue
      } else if (e.shape === "circle") {
        shape = { kind: "circle", c: { x: e.x, y: e.y }, r: e.radius }
      } else {
        shape = rectPoly(e.x, e.y, e.width, e.height, e.ccw_rotation ?? 0)
      }
      push(e.pcb_smtpad_id, "smtpad", padRoot(e), e.pcb_component_id ?? null, [e.layer], [shape])
    } else if (e.type === "pcb_via") {
      if (!finite(e.x) || !finite(e.y)) {
        skips.push({ gate, board, reason: `via ${e.pcb_via_id}: non-finite x/y`, elementIds: [e.pcb_via_id] })
        continue
      }
      push(
        e.pcb_via_id,
        "via",
        viaRoot(e),
        null,
        LAYERS,
        [{ kind: "circle", c: { x: e.x, y: e.y }, r: (e.outer_diameter ?? 0.55) / 2 }],
      )
    } else if (e.type === "pcb_plated_hole") {
      if (!finite(e.x) || !finite(e.y)) {
        skips.push({ gate, board, reason: `plated_hole ${e.pcb_plated_hole_id}: non-finite x/y`, elementIds: [e.pcb_plated_hole_id] })
        continue
      }
      const shape: Circle | Capsule | Poly =
        e.shape === "circle" || e.outer_width == null
          ? { kind: "circle", c: { x: e.x, y: e.y }, r: (e.outer_diameter ?? 0.8) / 2 }
          : pillCapsule(e.x, e.y, e.outer_width, e.outer_height, e.ccw_rotation ?? 0)
      // full-stack barrel — present on every copper layer regardless of `layers`.
      push(e.pcb_plated_hole_id, "plated_hole", padRoot(e), e.pcb_component_id ?? null, LAYERS, [shape])
    } else if (e.type === "pcb_trace") {
      const root = traceRoot(e)
      const byLayer = new Map<string, Array<Circle | Capsule | Poly>>()
      const route = e.route ?? []
      for (let i = 1; i < route.length; i++) {
        const a = route[i - 1]
        const b = route[i]
        // wire→wire on ONE layer becomes a capsule; via route-points are skipped
        // (their pcb_via element carries the barrel).
        if (a.route_type === "wire" && b.route_type === "wire" && a.layer === b.layer) {
          if (!finite(a.x) || !finite(a.y) || !finite(b.x) || !finite(b.y)) continue
          const cap: Capsule = { kind: "capsule", a: { x: a.x, y: a.y }, b: { x: b.x, y: b.y }, r: (a.width ?? 0.15) / 2 }
          if (!byLayer.has(a.layer)) byLayer.set(a.layer, [])
          byLayer.get(a.layer)!.push(cap)
        }
      }
      // one element per layer so its layer set stays precise for shared-layer tests.
      for (const [layer, shapes] of byLayer)
        push(`${e.pcb_trace_id}@${layer}`, "trace", root, null, [layer], shapes)
    } else if (e.type === "pcb_copper_pour") {
      const brep = e.brep_shape
      if (!brep?.outer_ring?.vertices) {
        skips.push({ gate, board, reason: `pour ${e.pcb_copper_pour_id}: missing brep outer_ring`, elementIds: [e.pcb_copper_pour_id] })
        continue
      }
      const root = e.source_net_id ? find(e.source_net_id) : null
      pours.push({
        id: e.pcb_copper_pour_id,
        netRoot: root,
        net: display(root),
        layer: e.layer,
        pour: {
          kind: "pour",
          outer: brep.outer_ring.vertices as Pt[],
          holes: (brep.inner_rings ?? []).map((r: any) => r.vertices as Pt[]),
        },
      })
    }
  }

  return { elements, pours, skips, nameOfRoot }
}

export { LAYERS }
export type { Shape }
