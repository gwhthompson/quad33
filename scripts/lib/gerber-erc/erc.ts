/**
 * erc.ts — the round-trip ERC itself.
 *
 * Rebuilds the manufactured copper from the SHIPPED bytes and re-derives the
 * netlist from it, then compares that against what the design says the netlist
 * is. Every other gate in the suite reasons over circuit-json (the design
 * intent) or over one gerber layer in isolation; this one is the only place
 * where the artefact that actually goes to the fab is asked, end to end,
 * "which pads does this board connect?".
 *
 * Model:
 *   • copper per layer = gerber primitives applied in FILE ORDER with LPD
 *     union / LPC subtract (scanline.ts) — the fab's own raster semantics;
 *   • an NPTH barrel REMOVES copper from every layer and joins nothing;
 *   • a PTH barrel JOINS every island its wall touches, on every layer —
 *     which is exactly the F0 failure mode: delete an inner-plane antipad and
 *     the plane's island joins the barrel, shorting the plane's net to the
 *     hole's net. That defect shipped through JLCDFM twice; here it is
 *     structurally impossible to miss, because it IS the connectivity model.
 *   • SHORT  = one island carrying pads of ≥2 distinct nets;
 *   • OPEN   = one net whose pads land on ≥2 islands.
 */

import type { Finding, GateResult, SkipRecord } from "../gates/types"
import { parseGerber, type Prim } from "./rs274x"
import { parseExcellon, type DrillHit } from "./excellon"
import { sweepLayer, UnionFind, DEFAULT_PITCH, type AreaQuery, type PointQuery } from "./scanline"
import { buildNetMap, type PadAnchor } from "./netmap"

export const LAYER_FILES = {
  F_Cu: "top",
  In1_Cu: "inner1",
  In2_Cu: "inner2",
  B_Cu: "bottom",
} as const
export type LayerKey = keyof typeof LAYER_FILES

export interface GerberSet {
  /** raw gerber text per copper layer; absent layers are simply not modelled. */
  layers: Partial<Record<LayerKey, string>>
  /** raw Excellon text per drill file (plating is read from the bytes). */
  drills: Array<{ name: string; text: string }>
}

const CIT_SHORT =
  "round-trip ERC: the shipped gerber+Excellon bytes connect pads of two different nets (manufactured short). Model: LPD/LPC in file order, PTH barrels join layers, NPTH removes copper."
const CIT_OPEN =
  "round-trip ERC: the shipped gerber+Excellon bytes leave one net's pads on separate copper islands (manufactured open)."
const CIT_NOCU =
  "round-trip ERC: a pad in the netlist has no copper at its location in the shipped gerbers (emission/CAM dropped it)."
const CIT_IDENTITY =
  "round-trip ERC: islands and barrels are matched to pads by element id, so a missing or repeated id would merge two pads' nets."
const CIT_DRILL =
  "round-trip ERC: plated-hole/via ↔ Excellon correspondence — every barrel in the netlist must exist in the drill file and vice versa."

/** Tolerance for matching a netlist hole centre to an Excellon hit (the drill
 *  writer rounds to 0.1 µm; 2 µm leaves room without risking a mis-pair). */
const DRILL_MATCH_TOL = 0.002

export function checkGerberErc(
  circuitJson: Array<Record<string, any>>,
  gerbers: GerberSet,
  opts: { board?: string; gate?: string; pitch?: number } = {},
): GateResult & { stats: Record<string, number> } {
  const board = opts.board ?? ""
  const gate = opts.gate ?? "check:gerber-erc"
  const pitch = opts.pitch ?? DEFAULT_PITCH
  const findings: Finding[] = []
  const skips: SkipRecord[] = []
  const mk = (rule: string, severity: "hard" | "soft", message: string, extra: Partial<Finding> = {}): Finding =>
    ({ gate, board, rule, severity, status: "fail", message, ...extra })

  // ---- 1. drills (plating from the bytes) ----
  const pth: DrillHit[] = []
  const npth: DrillHit[] = []
  for (const d of gerbers.drills) {
    const p = parseExcellon(d.text, d.name)
    ;(p.plated ? pth : npth).push(...p.hits)
  }

  // ---- 2. netlist truth ----
  const { anchors, skips: netSkips, unidentified } = buildNetMap(circuitJson)
  for (const problem of unidentified)
    findings.push(mk("copper-id-missing", "hard", problem, { citation: CIT_IDENTITY }))
  for (const s of netSkips) skips.push({ gate, board, reason: s })

  // ---- 3. netlist barrel ↔ drill correspondence ----
  const barrelAnchors = anchors.filter((a) => a.barrel)
  const used = new Set<number>()
  const anchorBarrel = new Map<string, number>()
  for (const a of barrelAnchors) {
    const { x, y } = a.barrel!
    let best = -1, bestD = Infinity
    for (let i = 0; i < pth.length; i++) {
      if (used.has(i)) continue
      const h = pth[i]!
      const d = Math.hypot((h.ax + h.bx) / 2 - x, (h.ay + h.by) / 2 - y)
      if (d < bestD) { bestD = d; best = i }
    }
    if (best >= 0 && bestD <= DRILL_MATCH_TOL) { used.add(best); anchorBarrel.set(a.id, best) }
    else findings.push(mk("barrel-unmatched", "hard",
      `${a.kind} ${a.label} (${a.id}, net ${a.net}) at (${x.toFixed(4)}, ${y.toFixed(4)}) has no plated hole in the drill file within ${DRILL_MATCH_TOL} mm (nearest ${bestD === Infinity ? "n/a" : bestD.toFixed(4)} mm)`,
      { elementIds: [a.id], netA: a.net ?? undefined, location: { x, y }, citation: CIT_DRILL }))
  }
  for (let i = 0; i < pth.length; i++)
    if (!used.has(i)) {
      const h = pth[i]!
      findings.push(mk("drill-unmatched", "hard",
        `plated drill Ø${(h.r * 2).toFixed(4)} mm at (${((h.ax + h.bx) / 2).toFixed(4)}, ${((h.ay + h.by) / 2).toFixed(4)}) matches no via/plated-hole in the netlist`,
        { location: { x: (h.ax + h.bx) / 2, y: (h.ay + h.by) / 2 }, citation: CIT_DRILL }))
    }

  // ---- 4. per-layer sweep with a shared union-find ----
  const uf = new UnionFind()
  const areaQ: AreaQuery[] = pth.map((h) => ({ ax: h.ax, ay: h.ay, bx: h.bx, by: h.by, r: h.r }))
  const barrelIsland: number[] = new Array(pth.length).fill(-1)
  /** anchorId → island, for smtpads. */
  const padIsland = new Map<string, number>()
  const stats: Record<string, number> = { prims: 0, scanlines: 0, runs: 0, islandsSeen: 0 }

  for (const [file, layerName] of Object.entries(LAYER_FILES) as Array<[LayerKey, string]>) {
    const text = gerbers.layers[file]
    if (text === undefined) {
      skips.push({ gate, board, reason: `no ${file} gerber supplied — that layer is unmodelled` })
      continue
    }
    const g = parseGerber(text, file)
    const prims: Prim[] = g.prims.slice()
    const blockDark = g.blockDark.slice()
    // NPTH removes copper on every layer; it is drilled after plating and
    // joins nothing, so it is the LAST polarity block on the layer.
    if (npth.length) {
      const nb = blockDark.length
      blockDark.push(false)
      for (const h of npth)
        prims.push({
          s: { k: "cap", ax: h.ax, ay: h.ay, bx: h.bx, by: h.by, r: h.r },
          dark: false, block: nb,
          x0: Math.min(h.ax, h.bx) - h.r, y0: Math.min(h.ay, h.by) - h.r,
          x1: Math.max(h.ax, h.bx) + h.r, y1: Math.max(h.ay, h.by) + h.r,
        })
    }

    const layerAnchors = anchors.filter((a) => a.kind === "smtpad" && a.layer === layerName)
    const pointQ: PointQuery[] = []
    const owner: Array<{ a: PadAnchor; rank: number }> = []
    for (const a of layerAnchors)
      a.points.forEach((p, rank) => { pointQ.push({ x: p.x, y: p.y }); owner.push({ a, rank }) })

    const r = sweepLayer(prims, blockDark, pointQ, areaQ, uf, pitch)
    stats.prims += prims.length
    stats.scanlines += r.scanlines
    stats.runs += r.runs
    stats.islandsSeen += r.labelsCreated

    for (let i = 0; i < pointQ.length; i++) {
      const lab = r.pointLabels[i]!
      if (lab < 0) continue
      const { a, rank } = owner[i]!
      const prev = padIsland.get(a.id)
      if (prev === undefined || rank === 0) padIsland.set(a.id, lab)
    }
    for (let q = 0; q < areaQ.length; q++) {
      const labs = r.areaLabels[q]!
      for (const l of labs) {
        if (barrelIsland[q]! < 0) barrelIsland[q] = l
        else uf.union(barrelIsland[q]!, l)
      }
    }
  }

  // ---- 5. resolve every anchor to a final island ----
  const islandOf = new Map<string, number>()
  for (const a of anchors) {
    let lab = -1
    if (a.barrel) {
      const bi = anchorBarrel.get(a.id)
      if (bi !== undefined && barrelIsland[bi]! >= 0) lab = uf.find(barrelIsland[bi]!)
    } else {
      const p = padIsland.get(a.id)
      if (p !== undefined) lab = uf.find(p)
    }
    if (lab < 0) {
      findings.push(mk("pad-no-copper", "hard",
        `${a.kind} ${a.label} (${a.id}, net ${a.net}${a.layer ? `, layer ${a.layer}` : ""}) has NO copper at its location in the shipped gerbers`,
        { elementIds: [a.id], netA: a.net ?? undefined, location: { x: a.points[0]!.x, y: a.points[0]!.y, layer: a.layer ?? undefined }, citation: CIT_NOCU }))
      continue
    }
    islandOf.set(a.id, lab)
  }

  // ---- 6. SHORT: one island, ≥2 nets ----
  const byIsland = new Map<number, PadAnchor[]>()
  for (const a of anchors) {
    const lab = islandOf.get(a.id)
    if (lab === undefined || a.netRoot == null) continue
    const l = byIsland.get(lab) ?? []
    l.push(a)
    byIsland.set(lab, l)
  }
  for (const [lab, list] of byIsland) {
    const roots = new Map<string, PadAnchor[]>()
    for (const a of list) {
      const g = roots.get(a.netRoot!) ?? []
      g.push(a)
      roots.set(a.netRoot!, g)
    }
    if (roots.size < 2) continue
    // witness: the closest cross-net anchor pair on this island
    let wa: PadAnchor | null = null, wb: PadAnchor | null = null, wd = Infinity
    const groups = [...roots.values()]
    for (let i = 0; i < groups.length; i++)
      for (let j = i + 1; j < groups.length; j++)
        for (const a of groups[i]!)
          for (const b of groups[j]!) {
            const d = Math.hypot(a.points[0]!.x - b.points[0]!.x, a.points[0]!.y - b.points[0]!.y)
            if (d < wd) { wd = d; wa = a; wb = b }
          }
    const names = [...roots.keys()].map((r) => roots.get(r)![0]!.net ?? r)
    findings.push(mk("short", "hard",
      `gerber copper island #${lab} carries ${roots.size} nets {${names.join(", ")}} — closest cross-net pair ${wa!.label} (${wa!.id}, ${wa!.net}) × ${wb!.label} (${wb!.id}, ${wb!.net}) at ${wd.toFixed(3)} mm`,
      {
        elementIds: list.map((a) => a.id).slice(0, 24),
        netA: wa!.net ?? undefined, netB: wb!.net ?? undefined,
        location: { x: (wa!.points[0]!.x + wb!.points[0]!.x) / 2, y: (wa!.points[0]!.y + wb!.points[0]!.y) / 2 },
        citation: CIT_SHORT,
      }))
  }

  // ---- 7. OPEN: one net, ≥2 islands ----
  const byNet = new Map<string, PadAnchor[]>()
  for (const a of anchors) {
    if (a.netRoot == null || !islandOf.has(a.id)) continue
    const l = byNet.get(a.netRoot) ?? []
    l.push(a)
    byNet.set(a.netRoot, l)
  }
  for (const [root, list] of byNet) {
    if (list.length < 2) continue
    const groups = new Map<number, PadAnchor[]>()
    for (const a of list) {
      const lab = islandOf.get(a.id)!
      const g = groups.get(lab) ?? []
      g.push(a)
      groups.set(lab, g)
    }
    if (groups.size < 2) continue
    const name = list[0]!.net ?? root
    const parts = [...groups.entries()].sort((a, b) => b[1].length - a[1].length)
    const main = parts[0]![1]
    const mainComps = new Set(main.map((a) => a.component).filter((c): c is string => c != null))
    // A fragment whose every pad belongs to a component that ALSO has pads of
    // this net on the main island is bridged by the package's internal metal —
    // still a copper open (and usually a defeated redundancy strap), but not an
    // open circuit. Separate rule id so the two classes triage independently.
    const bridged = parts.slice(1).every((p) =>
      p[1].length > 0 && p[1].every((a) => a.component != null && mainComps.has(a.component)))
    const desc = parts
      .map(([, g]) => g.map((a) => a.label).slice(0, 6).join("+") + (g.length > 6 ? `…(+${g.length - 6})` : ""))
      .join("  ||  ")
    const frag = parts[1]![1][0]!
    findings.push(mk(bridged ? "open-intra-component" : "open", "hard",
      `net "${name}" is split across ${groups.size} copper islands in the shipped gerbers` +
        (bridged
          ? ` — every isolated fragment holds only pads of a component that also sits on the main island, so the package's internal metal bridges it (copper open, not an open circuit): `
          : `: `) + desc,
      {
        netA: name, elementIds: list.map((a) => a.id).slice(0, 24),
        location: { x: frag.points[0]!.x, y: frag.points[0]!.y, layer: frag.layer ?? undefined },
        citation: CIT_OPEN,
      }))
  }

  stats.anchors = anchors.length
  stats.islands = byIsland.size
  stats.pthBarrels = pth.length
  stats.npthHoles = npth.length
  return { findings, skips, scanned: anchors.length, stats }
}
