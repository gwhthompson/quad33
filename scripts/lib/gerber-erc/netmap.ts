/**
 * netmap.ts — net TRUTH for check:gerber-erc, taken from the netlist side only.
 *
 * Division of labour that makes this gate a round trip rather than a
 * consistency check:
 *   • WHERE COPPER IS and WHAT IT JOINS comes exclusively from the shipped
 *     gerber + Excellon bytes (rs274x.ts, excellon.ts, scanline.ts).
 *   • WHAT EACH PAD IS SUPPOSED TO BE comes from fab.circuit.json — the
 *     post-CAM circuit-json persisted by export:gerbers.
 * Nothing here reads or re-derives geometry from the emission path; it only
 * says "a pad of net N sits at (x,y) on layer L".
 *
 * Net identity is a union-find over each source_trace's connected port + net
 * ids — the same construction the rest of the repo's structural gates use, so
 * an explicitly-declared same-net junction never reads as two nets.
 */

export interface PadAnchor {
  id: string
  kind: "smtpad" | "plated_hole" | "via"
  netRoot: string | null
  net: string | null
  layer: string | null
  /** candidate sample points, primary first (used for smtpads). */
  points: Array<{ x: number; y: number }>
  /** barrel geometry for plated holes / vias (drill-file matched). */
  barrel?: { x: number; y: number }
  /** owning component NAME (refdes), e.g. "C5" — null for vias. */
  component: string | null
  /** human label for findings, e.g. "C5.pin1"; falls back to the element id. */
  label: string
}

export interface NetMap {
  anchors: PadAnchor[]
  /** display name for a union-find root (null when the net is unnamed). */
  nameOf: (root: string | null) => string | null
  skips: string[]
  /** pads, plated holes and vias with no id or a repeated one, which this map cannot tell apart */
  unidentified: string[]
}

const finite = (n: unknown): n is number => Number.isFinite(n)

export function buildNetMap(circuitJson: Array<Record<string, any>>): NetMap {
  const parent = new Map<string, string>()
  const find = (x: string): string => {
    let p = parent.get(x)
    if (p === undefined) { parent.set(x, x); return x }
    while (p !== x) { parent.set(x, parent.get(p) ?? p); x = p; p = parent.get(x) ?? x }
    return x
  }
  const union = (a: string, b: string) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(ra, rb) }

  const stFirstId = new Map<string, string>()
  for (const st of circuitJson) {
    if (st.type !== "source_trace") continue
    const ids: string[] = [...(st.connected_source_port_ids ?? []), ...(st.connected_source_net_ids ?? [])]
    for (let i = 1; i < ids.length; i++) union(ids[0]!, ids[i]!)
    if (ids.length) stFirstId.set(st.source_trace_id, ids[0]!)
  }
  // Pins a part declares internally connected are one node electrically, but
  // the PCB must still join them in copper — so they are NOT unioned here.
  // That is what lets this gate catch a package whose two VSS pins were never
  // routed together, and it stays the rule for every real part.
  //
  // COPPER IDENTITY MARKS ARE THE ONE EXCEPTION, and it is a difference in what
  // the declaration MEANS rather than a relaxation. A MARK is etch artwork, not
  // a package: `<CopperMark>` cuts each glyph into hole-free polygon pads and
  // declares one ICP group per CONTIGUOUS PIECE of copper (spec 2026-08-11,
  // Amendment 1 — "ICP groups = PHYSICAL connected components"). So for a mark
  // the group asserts "these slices are one etched piece", which is exactly
  // what the bytes then show. Without this, every multi-slice glyph reads as a
  // manufactured short: measured 2026-08-12, 35 hard findings fleet-wide, e.g.
  // disc-adapter pcb_smtpad_39 x[-11.156,-10.250] and _40 x[-10.250,-9.351],
  // which share the edge x=-10.250 by construction and are ICP group
  // ["source_port_37","source_port_38"]. The mark carries no netlist obligation
  // for this gate to verify — nothing routes to artwork.
  for (const sc of circuitJson)
    if (sc.type === "source_component" && typeof sc.name === "string" && sc.name.startsWith("MARK"))
      for (const grp of (sc.internally_connected_source_port_ids ?? []) as string[][])
        for (let i = 1; i < grp.length; i++) union(grp[0]!, grp[i]!)

  const rootToName = new Map<string, string>()
  for (const n of circuitJson) if (n.type === "source_net") rootToName.set(find(n.source_net_id), n.name)
  const nameOf = (root: string | null): string | null => (root == null ? null : rootToName.get(root) ?? null)
  const display = (root: string | null): string | null =>
    root == null ? null : rootToName.get(root) ?? `unnamed:${root}`

  const pcbPortToSrc = new Map<string, string>()
  for (const p of circuitJson) if (p.type === "pcb_port") pcbPortToSrc.set(p.pcb_port_id, p.source_port_id)

  // ---- human labels: "<refdes>.<pin>" ----
  const compName = new Map<string, string>()
  for (const c of circuitJson) if (c.type === "source_component") compName.set(c.source_component_id, c.name)
  const spLabel = new Map<string, { comp: string; label: string }>()
  for (const sp of circuitJson)
    if (sp.type === "source_port") {
      const comp = compName.get(sp.source_component_id) ?? sp.source_component_id
      spLabel.set(sp.source_port_id, { comp, label: `${comp}.${sp.name ?? `pin${sp.pin_number}`}` })
    }
  const labelFor = (e: Record<string, any>, id: string): { comp: string | null; label: string } => {
    const sp = pcbPortToSrc.get(e.pcb_port_id)
    const l = sp ? spLabel.get(sp) : undefined
    return l ? { comp: l.comp, label: l.label } : { comp: null, label: id }
  }
  const traceToSt = new Map<string, string>()
  for (const t of circuitJson) if (t.type === "pcb_trace") traceToSt.set(t.pcb_trace_id, t.source_trace_id)

  const padRoot = (e: Record<string, any>): string | null => {
    const sp = pcbPortToSrc.get(e.pcb_port_id)
    return sp ? find(sp) : null
  }
  const viaRoot = (v: Record<string, any>): string | null => {
    if (v.source_net_id) return find(v.source_net_id)
    const tid = String(v.pcb_trace_id ?? "")
    // panel instance ids are prefixed "<INST>__source_net_*" by build-panel.ts
    if (/(^|__)source_net/.test(tid)) return find(tid)
    const st = traceToSt.get(tid)
    const first = st ? stFirstId.get(st) : undefined
    return first ? find(first) : null
  }

  const anchors: PadAnchor[] = []
  const skips: string[] = []

  for (const e of circuitJson) {
    if (e.type === "pcb_smtpad") {
      const id = e.pcb_smtpad_id
      const pts: Array<{ x: number; y: number }> = []
      if (e.shape === "polygon") {
        const vs: Array<{ x: number; y: number }> = Array.isArray(e.points) ? e.points : []
        if (vs.length < 3 || vs.some((p) => !finite(p?.x) || !finite(p?.y))) {
          skips.push(`smtpad ${id}: degenerate/non-finite polygon — no net anchor`)
          continue
        }
        const cx = vs.reduce((a, p) => a + p.x, 0) / vs.length
        const cy = vs.reduce((a, p) => a + p.y, 0) / vs.length
        pts.push({ x: cx, y: cy })
        for (const v of vs) pts.push({ x: (cx + v.x) / 2, y: (cy + v.y) / 2 })
      } else if (!finite(e.x) || !finite(e.y)) {
        skips.push(`smtpad ${id}: non-finite x/y — no net anchor`)
        continue
      } else if (e.shape === "circle") {
        pts.push({ x: e.x, y: e.y })
      } else {
        const w = Number(e.width) || 0, h = Number(e.height) || 0
        pts.push({ x: e.x, y: e.y })
        for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const)
          pts.push({ x: e.x + (sx * w) / 4, y: e.y + (sy * h) / 4 })
      }
      const root = padRoot(e)
      const { comp, label } = labelFor(e, id)
      anchors.push({
        id, kind: "smtpad", netRoot: root, net: display(root),
        layer: e.layer ?? "top", points: pts, component: comp, label,
      })
    } else if (e.type === "pcb_plated_hole" || e.type === "pcb_via") {
      const id = e.pcb_plated_hole_id ?? e.pcb_via_id
      if (!finite(e.x) || !finite(e.y)) {
        skips.push(`${e.type} ${id}: non-finite x/y — no net anchor`)
        continue
      }
      const isVia = e.type === "pcb_via"
      const root = isVia ? viaRoot(e) : padRoot(e)
      const { comp, label } = isVia ? { comp: null, label: id } : labelFor(e, id)
      anchors.push({
        id,
        kind: isVia ? "via" : "plated_hole",
        netRoot: root, net: display(root), layer: null,
        points: [{ x: e.x, y: e.y }],
        barrel: { x: e.x, y: e.y },
        component: comp, label,
      })
    }
  }

  const seenIds = new Set<string>()
  const unidentified: string[] = []
  for (const anchor of anchors) {
    const where = `${anchor.kind} ${anchor.label} at (${anchor.points[0]!.x}, ${anchor.points[0]!.y})`
    if (typeof anchor.id !== "string" || anchor.id === "") unidentified.push(`${where} has no id`)
    else if (seenIds.has(anchor.id)) unidentified.push(`${where} repeats id "${anchor.id}"`)
    else seenIds.add(anchor.id)
  }

  return { anchors, nameOf, skips, unidentified }
}
