#!/usr/bin/env bun
/**
 * check:panel — structural gate for the JLCPCB production panel.
 *
 *   bun run check:panel
 *
 * The panel pipeline is: build-panel.ts merges the six instances' verified
 * per-board POST-CAM fab.circuit.json (id-prefix + translate) → export-gerbers
 * re-runs the six CAM passes (no-ops on already-CAM'd content, which is the
 * point — see build-panel.ts "WHY POST-CAM") + the panelize CAM pass on the
 * merged json. This gate verifies the RESULT (shipped bytes + as-fabricated
 * json), independently of the code that produced it:
 *
 *   1. EQUIVALENCE — for every instance, the multiset of pcb geometry in
 *      dist/fab/panel/fab.circuit.json equals the standalone
 *      dist/fab/<board>/fab.circuit.json translated by the spec centre
 *      (independent translation implemented here on purpose — the gate must
 *      not share build-panel.ts's transform code, else a transform bug passes
 *      its own check). This is what transfers the boards' round-3 DFM
 *      verification to the panel: any panel-context divergence (the exact
 *      failure mode that killed the native <panel> build: edge-anchored J1s
 *      at local coords, pcbPack double-offsets) fails here.
 *   2. EDGE_CUTS — the emitted panel-Edge_Cuts.gbr contains exactly the
 *      material-boundary segments recomputed from panel-spec (board outlines
 *      with tab gaps, rail inner boundary, tab flanks) plus the converter's
 *      panel rect — no missing, no extra, no strays.
 *   3. DRILLS — the emitted NPTH file contains exactly: each board's own NPTH
 *      holes (translated), the mouse-bite rows, and the tooling holes.
 *   4. FIDUCIALS — Ø1 copper flashes on F_Cu + Ø2 openings on F_Mask at the
 *      three spec positions.
 *   4b. CPL ROTATION TRUTH — every CPL row's Rotation is re-derived from the
 *      copper: the part's canonical footprint, rotated by the stated angle and
 *      centroid-aligned onto the pads the panel actually emits, must land every
 *      pad within 20 µm. Deliberately a FORWARD check (evaluate the claim)
 *      rather than a second fit, so it shares no solver with the exporter that
 *      produced the number. Guards the 2026-07-26 class where the exporter
 *      wrote `pcb_component.rotation` — the LOCAL pcbRotation prop, missing
 *      every ancestor group's rotation — mis-orienting 23 of 134 placements.
 *   5. ASSEMBLY CSVs — panel-bom.csv / panel-cpl.csv exist; designators unique
 *      and BOM↔CPL consistent; every BOM line carries a C-number; CPL rows sit
 *      inside their instance's bbox; CPL row count matches an independent
 *      SMD-classification walk of fab.circuit.json; bottom-layer rows are
 *      flagged (soft — all-top is the design expectation).
 *
 * Plus validatePanelSpec() (panel ≤250×250, channels ≥2 mm, tabs never on
 * card-insertion edges, fiducial rules) — the spec-level constraints.
 *
 * Sidecar: dist/check-panel-result.json (uniform structural-gate shape).
 * Exit 0 pass / 1 hard fails / 2 harness error.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import {
  BITE_DIAMETER,
  PANEL_FIDUCIALS,
  PANEL_INSTANCES,
  TOOLING_DIAMETER,
  instanceEdges,
  type PanelInstance,
} from "../boards/tscircuit/panel-spec"
import { computePanelGeometry, validatePanelSpec, type PanelGeometry, type Seg } from "./lib/panelize"
import { assertFreshExports } from "./lib/gates/export-freshness"
import { buildImportIndex, padCentre, padSpanCentre, type Canonical, type Pt } from "./lib/world-rotation"

type Cj = Record<string, any>

export interface Finding {
  rule: string
  severity: "hard" | "soft"
  message: string
}

const round3 = (n: number) => Math.round(n * 1000) / 1000

// ── 1. Equivalence ───────────────────────────────────────────

/** Element types whose geometry must match per instance. Everything that ships
 *  (copper, drills, paste, silk, mask-relevant) + pcb_component (drives CPL). */
const EQUIV_TYPES = new Set([
  "pcb_smtpad",
  "pcb_plated_hole",
  "pcb_via",
  "pcb_hole",
  "pcb_trace",
  "pcb_copper_pour",
  "pcb_solder_paste",
  "pcb_silkscreen_path",
  "pcb_silkscreen_text",
  "pcb_silkscreen_circle",
  "pcb_cutout",
  "pcb_component",
])

/** Strip ids (instance prefixes differ by design), keep raw numbers. */
function stripIds(node: any): any {
  if (Array.isArray(node)) return node.map(stripIds)
  if (node === null || typeof node !== "object") return node
  const out: Record<string, any> = {}
  for (const k of Object.keys(node).sort()) {
    if (/_ids?$/.test(k)) continue
    out[k] = stripIds(node[k])
  }
  return out
}

/** Canonical geometry key: stripped element, numbers rounded to 1e-3 mm. */
function canonKey(stripped: any): string {
  const roundNums = (node: any): any => {
    if (Array.isArray(node)) return node.map(roundNums)
    if (node === null || typeof node !== "object") return typeof node === "number" ? round3(node) : node
    const out: Record<string, any> = {}
    for (const k of Object.keys(node)) out[k] = roundNums(node[k])
    return out
  }
  return JSON.stringify(roundNums(stripped))
}

/** Structure skeleton (numbers → "#") + flat number list, for the fuzzy pass. */
function skeletonOf(stripped: any): { skeleton: string; nums: number[] } {
  const nums: number[] = []
  const walk = (node: any): any => {
    if (Array.isArray(node)) return node.map(walk)
    if (node === null || typeof node !== "object") {
      if (typeof node === "number") {
        nums.push(node)
        return "#"
      }
      return node
    }
    const out: Record<string, any> = {}
    for (const k of Object.keys(node)) out[k] = walk(node[k])
    return out
  }
  const sk = walk(stripped)
  return { skeleton: JSON.stringify(sk), nums }
}

/** Independent {x,y}-visitor translation (deliberately NOT imported from
 *  build-panel.ts — see header). */
function translateEl(el: Cj, dx: number, dy: number): Cj {
  const walk = (node: any): any => {
    if (Array.isArray(node)) return node.map(walk)
    if (node === null || typeof node !== "object") return node
    const out: Record<string, any> = { ...node }
    if (typeof out.x === "number" && typeof out.y === "number") {
      out.x += dx
      out.y += dy
    }
    for (const [k, v] of Object.entries(out)) {
      if (k === "x" || k === "y") continue
      out[k] = walk(v)
    }
    return out
  }
  return walk(el)
}

/** A representative point for instance assignment. */
function repPoint(el: Cj): { x: number; y: number } | null {
  if (typeof el.x === "number" && typeof el.y === "number") return { x: el.x, y: el.y }
  if (el.center && typeof el.center.x === "number") return { x: el.center.x, y: el.center.y }
  if (el.anchor_position && typeof el.anchor_position.x === "number")
    return { x: el.anchor_position.x, y: el.anchor_position.y }
  const first = (arr: any[] | undefined) =>
    Array.isArray(arr) && arr[0] && typeof arr[0].x === "number" ? { x: arr[0].x, y: arr[0].y } : null
  return (
    first(el.route) ??
    first(el.points) ??
    first(el.outline) ??
    first(el.brep_shape?.outer_ring?.vertices) ??
    first(el.brep_shape?.outer_ring) ??
    first(el.brep_shape?.boundary?.outer_ring?.vertices) ??
    null
  )
}

export function diffInstanceGeometry(
  panelCj: Cj[],
  soloCj: Cj[],
  inst: Pick<PanelInstance, "id" | "center" | "width" | "height">,
): { expected: number; missing: number; extra: number; samples: string[] } {
  const e = instanceEdges(inst as PanelInstance)
  const margin = 0.05
  const inBox = (p: { x: number; y: number }) =>
    p.x >= e.left - margin && p.x <= e.right + margin && p.y >= e.bottom - margin && p.y <= e.top + margin

  // Pass 1: exact multiset match on 1e-3-rounded canonical keys. Leftovers go
  // to Pass 2: fuzzy pairing (identical structure skeleton, every number within
  // 5 µm) — CAM passes compute pour-carve rings / silk clips at ABSOLUTE
  // coordinates, so translated-frame results differ from standalone results by
  // float ulps that can flip a 1e-3 rounding boundary. 5 µm is far below any
  // fab-relevant scale and far above ulp noise; anything bigger stays a fail.
  const FUZZ = 0.005

  interface Entry {
    stripped: any
    count: number
  }
  const expected = new Map<string, Entry>()
  let expectedN = 0
  for (const el of soloCj) {
    if (!EQUIV_TYPES.has(el.type)) continue
    expectedN++
    const stripped = stripIds(translateEl(el, inst.center.x, inst.center.y))
    const k = canonKey(stripped)
    const e0 = expected.get(k)
    if (e0) e0.count++
    else expected.set(k, { stripped, count: 1 })
  }

  const samples: string[] = []
  const extraEls: any[] = []
  for (const el of panelCj) {
    if (!EQUIV_TYPES.has(el.type)) continue
    const p = repPoint(el)
    if (!p || !inBox(p)) continue
    const stripped = stripIds(el)
    const k = canonKey(stripped)
    const e0 = expected.get(k)
    if (!e0 || e0.count <= 0) extraEls.push(stripped)
    else e0.count--
  }
  const missingEls: any[] = []
  for (const e0 of expected.values()) for (let i = 0; i < e0.count; i++) missingEls.push(e0.stripped)

  // Pass 2: fuzzy pairing of leftovers.
  const missBySkeleton = new Map<string, { nums: number[]; used: boolean }[]>()
  for (const m of missingEls) {
    const { skeleton, nums } = skeletonOf(m)
    const arr = missBySkeleton.get(skeleton) ?? []
    arr.push({ nums, used: false })
    missBySkeleton.set(skeleton, arr)
  }
  let extra = 0
  for (const x of extraEls) {
    const { skeleton, nums } = skeletonOf(x)
    const cands = missBySkeleton.get(skeleton) ?? []
    const hit = cands.find(
      (c) => !c.used && c.nums.length === nums.length && c.nums.every((v, i) => Math.abs(v - nums[i]!) <= FUZZ),
    )
    if (hit) {
      hit.used = true
      continue
    }
    extra++
    if (samples.length < 5) {
      const p = repPoint(x)
      samples.push(`extra ${x.type} @ (${p?.x.toFixed(2)}, ${p?.y.toFixed(2)})`)
    }
  }
  let missing = 0
  for (const arr of missBySkeleton.values())
    for (const c of arr)
      if (!c.used) {
        missing++
        if (samples.length < 5) samples.push(`missing element (skeleton unmatched)`)
      }
  return { expected: expectedN, missing, extra, samples }
}

// ── 2. Edge_Cuts ─────────────────────────────────────────────

/** Parse D02/D01 polylines drawn with a given aperture into segments. */
export function parseGerberSegments(gbr: string, apertureNum: number): Seg[] {
  const segs: Seg[] = []
  let active = false
  let cx = NaN
  let cy = NaN
  for (const raw of gbr.split("\n")) {
    const line = raw.trim()
    const sel = /^D(\d+)\*$/.exec(line)
    if (sel) {
      active = Number(sel[1]) === apertureNum
      continue
    }
    const m = /^X(-?\d+)Y(-?\d+)D0([123])\*$/.exec(line)
    if (!m) continue
    const x = Number(m[1]) / 1e6
    const y = Number(m[2]) / 1e6
    if (m[3] === "1" && active) segs.push({ x1: cx, y1: cy, x2: x, y2: y })
    cx = x
    cy = y
  }
  return segs
}

const segKey = (s: Seg): string => {
  const a: [number, number] = [round3(s.x1), round3(s.y1)]
  const b: [number, number] = [round3(s.x2), round3(s.y2)]
  const [p, q] = a[0] < b[0] || (a[0] === b[0] && a[1] <= b[1]) ? [a, b] : [b, a]
  return `${p[0]},${p[1]}|${q[0]},${q[1]}`
}

export function checkPanelEdgeCuts(edgeGbr: string, geo: PanelGeometry, panelW: number, panelH: number): Finding[] {
  const findings: Finding[] = []
  const emitted = parseGerberSegments(edgeGbr, 10)
  const hw = panelW / 2
  const hh = panelH / 2
  const rect: Seg[] = [
    { x1: -hw, y1: -hh, x2: hw, y2: -hh },
    { x1: hw, y1: -hh, x2: hw, y2: hh },
    { x1: hw, y1: hh, x2: -hw, y2: hh },
    { x1: -hw, y1: hh, x2: -hw, y2: -hh },
  ]
  const expect = new Map<string, number>()
  for (const s of [...geo.edgeCutSegments, ...rect]) expect.set(segKey(s), (expect.get(segKey(s)) ?? 0) + 1)
  let extra = 0
  for (const s of emitted) {
    const k = segKey(s)
    const n = expect.get(k) ?? 0
    if (n <= 0) {
      extra++
      if (extra <= 3)
        findings.push({
          rule: "edgecuts-extra-segment",
          severity: "hard",
          message: `unexpected Edge_Cuts segment (${s.x1.toFixed(2)},${s.y1.toFixed(2)})→(${s.x2.toFixed(2)},${s.y2.toFixed(2)})`,
        })
    } else expect.set(k, n - 1)
  }
  if (extra > 3)
    findings.push({ rule: "edgecuts-extra-segment", severity: "hard", message: `…and ${extra - 3} more extra segments` })
  const missing = [...expect.values()].reduce((a, b) => a + b, 0)
  if (missing > 0)
    findings.push({
      rule: "edgecuts-missing-segment",
      severity: "hard",
      message: `${missing} expected material-boundary segment(s) absent from Edge_Cuts`,
    })
  return findings
}

// ── 3. Drills ────────────────────────────────────────────────

export function parseExcellon(drl: string): { d: number; x: number; y: number }[] {
  const dia = new Map<string, number>()
  for (const m of drl.matchAll(/^T(\d+)C([\d.]+)\s*$/gm)) dia.set(m[1]!, Number(m[2]))
  const out: { d: number; x: number; y: number }[] = []
  let cur = 0
  for (const raw of drl.split("\n")) {
    const line = raw.trim()
    const sel = /^T(\d+)$/.exec(line)
    if (sel) {
      cur = dia.get(sel[1]!) ?? 0
      continue
    }
    const m = /^X(-?[\d.]+)Y(-?[\d.]+)$/.exec(line)
    if (m) out.push({ d: cur, x: Number(m[1]), y: Number(m[2]) })
  }
  return out
}

/**
 * CAM-only hole vs copper clearance (completeness workflow 2026-07-28,
 * panel-covered-by-artifact-gates): 144 of the panel's NPTH hits (mouse bites +
 * tooling) exist only in the CAM output — no circuit-json element, so no board
 * gate ever measured them against copper. Known systematic geometry: pour
 * setback 0.5 mm from the instance outline, Ø0.6 bite centred ON the outline
 * ⇒ exactly 0.200 mm edge clearance to inner-plane pours. JLC NPTH-to-copper
 * capability floor is 0.20 mm — at the edge, arbitrated by JLCDFM round 4.
 * Hard below 0.20 (−1 µm FP guard); the [0.20, 0.30) systematic class is
 * summarized as ONE soft (not 90 rows).
 */
export function checkCamHoleCopperClearance(geo: PanelGeometry, panelCj: Cj[]): Finding[] {
  const findings: Finding[] = []
  const HARD = 0.2 - 1e-6
  const SOFT = 0.3
  type Pt = { x: number; y: number }
  const segDist = (p: Pt, a: Pt, b: Pt) => {
    const dx = b.x - a.x, dy = b.y - a.y
    const L2 = dx * dx + dy * dy
    const t = L2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2))
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
  }
  const inRing = (p: Pt, ring: Pt[]) => {
    let inside = false
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i]!, b = ring[j]!
      if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside
    }
    return inside
  }
  const ringMin = (p: Pt, ring: Pt[]) => {
    let m = Infinity
    for (let i = 0; i < ring.length; i++) m = Math.min(m, segDist(p, ring[i]!, ring[(i + 1) % ring.length]!))
    return m
  }

  const pours = panelCj.filter((e) => e.type === "pcb_copper_pour" && e.brep_shape?.outer_ring?.vertices)
  // point features with a conservative radius (pads/vias/plated holes/trace verts)
  const points: { x: number; y: number; r: number }[] = []
  for (const e of panelCj) {
    if (e.type === "pcb_via" && Number.isFinite(e.x)) points.push({ x: e.x, y: e.y, r: (e.outer_diameter ?? 0.6) / 2 })
    else if (e.type === "pcb_smtpad" && Number.isFinite(e.x)) points.push({ x: e.x, y: e.y, r: Math.hypot(e.width ?? 0.5, e.height ?? 0.5) / 2 })
    else if (e.type === "pcb_plated_hole" && Number.isFinite(e.x)) points.push({ x: e.x, y: e.y, r: (e.outer_diameter ?? Math.max(e.outer_width ?? 0, e.outer_height ?? 0)) / 2 })
    else if (e.type === "pcb_trace" && Array.isArray(e.route))
      for (const r of e.route) if (Number.isFinite(r.x)) points.push({ x: r.x, y: r.y, r: (r.width ?? 0.15) / 2 })
  }

  const holes = [
    ...geo.biteHoles.map((b: Pt) => ({ ...b, r: BITE_DIAMETER / 2, kind: "bite" })),
    ...geo.toolingHoles.map((t: Pt) => ({ ...t, r: TOOLING_DIAMETER / 2, kind: "tooling" })),
  ]
  let softBand = 0
  let softMin = Infinity
  for (const h of holes) {
    let clear = Infinity
    for (const p of points) clear = Math.min(clear, Math.hypot(h.x - p.x, h.y - p.y) - p.r - h.r)
    for (const pour of pours) {
      const outer: Pt[] = pour.brep_shape.outer_ring.vertices
      const inners: Pt[][] = (pour.brep_shape.inner_rings ?? []).map((r: any) => r.vertices)
      let d = ringMin(h, outer)
      for (const ir of inners) d = Math.min(d, ringMin(h, ir))
      const insideCopper = inRing(h, outer) && !inners.some((ir) => inRing(h, ir))
      clear = Math.min(clear, insideCopper ? -d - h.r : d - h.r)
    }
    if (clear < HARD) {
      findings.push({
        rule: "cam-hole-copper",
        severity: "hard",
        message: `${h.kind} NPTH Ø${(h.r * 2).toFixed(1)} @ (${h.x.toFixed(2)}, ${h.y.toFixed(2)}) is ${clear.toFixed(3)} mm from copper < 0.20 mm JLC NPTH-to-copper floor`,
      })
    } else if (clear < SOFT) {
      softBand++
      softMin = Math.min(softMin, clear)
    }
  }
  if (softBand > 0) {
    findings.push({
      rule: "cam-hole-copper",
      severity: "soft",
      message: `${softBand} CAM hole(s) within [0.20, 0.30) mm of copper (min ${softMin.toFixed(4)}) — systematic bite-on-outline vs 0.5 mm pour setback; at JLC capability floor, JLCDFM round-4 arbitrates`,
    })
  }
  return findings
}

export function checkPanelNpth(
  drl: string,
  geo: PanelGeometry,
  boardHoles: { d: number; x: number; y: number }[],
): Finding[] {
  const findings: Finding[] = []
  const key = (h: { d: number; x: number; y: number }) => `${round3(h.d)}|${round3(h.x)},${round3(h.y)}`
  const expect = new Map<string, number>()
  const add = (h: { d: number; x: number; y: number }) => expect.set(key(h), (expect.get(key(h)) ?? 0) + 1)
  for (const h of boardHoles) add(h)
  for (const b of geo.biteHoles) add({ d: BITE_DIAMETER, x: b.x, y: b.y })
  for (const t of geo.toolingHoles) add({ d: TOOLING_DIAMETER, x: t.x, y: t.y })
  const got = parseExcellon(drl)
  let extra = 0
  for (const h of got) {
    const k = key(h)
    const n = expect.get(k) ?? 0
    if (n <= 0) {
      extra++
      if (extra <= 3)
        findings.push({
          rule: "npth-extra-hole",
          severity: "hard",
          message: `unexpected NPTH Ø${h.d} @ (${h.x}, ${h.y})`,
        })
    } else expect.set(k, n - 1)
  }
  if (extra > 3) findings.push({ rule: "npth-extra-hole", severity: "hard", message: `…and ${extra - 3} more` })
  const missing = [...expect.entries()].filter(([, n]) => n > 0)
  if (missing.length)
    findings.push({
      rule: "npth-missing-hole",
      severity: "hard",
      message: `${missing.reduce((a, [, n]) => a + n, 0)} expected NPTH hole(s) absent (first: ${missing[0]![0]})`,
    })
  return findings
}

// ── 4. Fiducials ─────────────────────────────────────────────

export function parseFlashes(gbr: string, diameter: number): { x: number; y: number }[] {
  const aps = new Set<string>()
  for (const m of gbr.matchAll(/%ADD(\d+)C,([\d.]+)\*%/g)) {
    if (Math.abs(Number(m[2]) - diameter) < 1e-4) aps.add(m[1]!)
  }
  const out: { x: number; y: number }[] = []
  let active = false
  for (const raw of gbr.split("\n")) {
    const line = raw.trim()
    const sel = /^D(\d+)\*$/.exec(line)
    if (sel) {
      active = aps.has(sel[1]!)
      continue
    }
    const m = /^X(-?\d+)Y(-?\d+)D03\*$/.exec(line)
    if (m && active) out.push({ x: Number(m[1]) / 1e6, y: Number(m[2]) / 1e6 })
  }
  return out
}

export function checkPanelFiducials(fcuGbr: string, fmaskGbr: string): Finding[] {
  const findings: Finding[] = []
  for (const [layer, gbr, dia] of [
    ["F_Cu", fcuGbr, 1],
    ["F_Mask", fmaskGbr, 2],
  ] as const) {
    const flashes = parseFlashes(gbr, dia)
    for (const f of PANEL_FIDUCIALS) {
      if (!flashes.some((g) => Math.abs(g.x - f.x) < 1e-3 && Math.abs(g.y - f.y) < 1e-3))
        findings.push({
          rule: "fiducial-missing",
          severity: "hard",
          message: `${layer}: no Ø${dia} flash at fiducial (${f.x}, ${f.y})`,
        })
    }
  }
  return findings
}

// ── 4b. CPL rotation truth ───────────────────────────────────

/** Per-pad slop allowed between the CPL's claimed orientation and the emitted
 *  copper. Correct rows land at ~1e-6 mm; the smallest wrong answer (a 90° step
 *  on the tightest 0402) is off by ~0.5 mm, so the band is enormous. */
export const ROTATION_FIT_TOLERANCE_MM = 0.02

/** tscircuit's generic two-terminal footprints put pin 1 at −x, pin 2 at +x.
 *  Restated here rather than imported: this is the one canonical fact the
 *  exporter also relies on, so the gate asserts it independently. The
 *  convention fixes direction only, so the canonical is laid out at the part's
 *  own observed pad separation. */
function genericTwoPad(observed: Map<number, Pt>): Canonical | null {
  const p1 = observed.get(1)
  const p2 = observed.get(2)
  if (observed.size !== 2 || !p1 || !p2) return null
  const half = Math.hypot(p2.x - p1.x, p2.y - p1.y) / 2
  if (!(half > 0)) return null
  return new Map([
    [1, { x: -half, y: 0 }],
    [2, { x: half, y: 0 }],
  ])
}

const mean = (pts: Pt[]): Pt => ({
  x: pts.reduce((a, p) => a + p.x, 0) / pts.length,
  y: pts.reduce((a, p) => a + p.y, 0) / pts.length,
})

/** Worst per-pad error when the canonical footprint is rotated by `deg` and
 *  centroid-aligned onto the observed pads. Forward evaluation only — no
 *  solving, no atan2. */
export function rotationErrorMm(pairs: { p: Pt; q: Pt }[], deg: number): number {
  const pc = mean(pairs.map((r) => r.p))
  const qc = mean(pairs.map((r) => r.q))
  const th = (deg * Math.PI) / 180
  const c = Math.cos(th)
  const s = Math.sin(th)
  let worst = 0
  for (const { p, q } of pairs) {
    const px = p.x - pc.x
    const py = p.y - pc.y
    worst = Math.max(worst, Math.hypot(px * c - py * s + qc.x - q.x, px * s + py * c + qc.y - q.y))
  }
  return worst
}

/** Coarse 1° sweep for the failure message — reports what the copper actually
 *  says when the CPL disagrees. Not used to pass anything. */
function bestAngleDeg(pairs: { p: Pt; q: Pt }[]): { deg: number; err: number } {
  let best = { deg: 0, err: Number.POSITIVE_INFINITY }
  for (let d = 0; d < 360; d++) {
    const err = rotationErrorMm(pairs, d)
    if (err < best.err) best = { deg: d, err }
  }
  return best
}

interface PlacedComponent {
  pins: Map<number, Pt>
  canonical: Canonical | null
  source: string
  placement: Pt | null
}

/** Everything the rotation and placement checks need about one placed component, keyed by the
 *  CPL designator (instance prefix + refdes). */
export function indexPlacedComponents(
  panelCj: Cj[],
  imports = buildImportIndex(),
): Map<string, PlacedComponent> {
  const sources = new Map<string, Cj>(
    panelCj.filter((e) => e.type === "source_component").map((s) => [s.source_component_id, s]),
  )
  const pcbPorts = new Map<string, Cj>(panelCj.filter((e) => e.type === "pcb_port").map((p) => [p.pcb_port_id, p]))
  const srcPorts = new Map<string, Cj>(panelCj.filter((e) => e.type === "source_port").map((p) => [p.source_port_id, p]))
  const padsBy = new Map<string, Cj[]>()
  for (const p of panelCj) {
    if ((p.type !== "pcb_smtpad" && p.type !== "pcb_plated_hole") || !p.pcb_component_id) continue
    const a = padsBy.get(p.pcb_component_id) ?? []
    a.push(p)
    padsBy.set(p.pcb_component_id, a)
  }
  const out = new Map<string, PlacedComponent>()
  for (const c of panelCj) {
    if (c.type !== "pcb_component") continue
    const s = sources.get(c.source_component_id) ?? {}
    if (!s.name) continue
    const inst = PANEL_INSTANCES.find((i) => {
      const e = instanceEdges(i)
      return c.center.x >= e.left && c.center.x <= e.right && c.center.y >= e.bottom && c.center.y <= e.top
    })
    const pins = new Map<number, Pt>()
    for (const p of padsBy.get(c.pcb_component_id) ?? []) {
      const sp = srcPorts.get(pcbPorts.get(p.pcb_port_id)?.source_port_id ?? "")
      const pin = Number(sp?.pin_number)
      const pt = padCentre(p)
      if (Number.isFinite(pin) && pt) pins.set(pin, pt)
    }
    const mpn: string | undefined = s.manufacturer_part_number
    const lcsc: string | undefined = s.supplier_part_numbers?.jlcpcb?.[0] ?? s.supplier_part_numbers?.lcsc?.[0]
    const fromImport = (mpn ? imports.get(mpn) : undefined) ?? (lcsc ? imports.get(lcsc) : undefined)
    const canonical = fromImport ?? genericTwoPad(pins)
    out.set(`${inst?.id ?? ""}${s.name}`, {
      pins,
      canonical,
      source: fromImport ? `import ${mpn ?? lcsc}` : canonical ? "generic two-pad" : "none",
      placement: padSpanCentre(padsBy.get(c.pcb_component_id) ?? []),
    })
  }
  return out
}

/** Hard-fails any CPL row whose Rotation is not what the panel's own copper
 *  says — and any row whose orientation cannot be checked at all, so the gate
 *  can never pass vacuously. */
export function checkCplRotations(cplCsv: string, panelCj: Cj[]): { findings: Finding[]; verified: number } {
  const findings: Finding[] = []
  const index = indexPlacedComponents(panelCj)
  let verified = 0
  for (const r of parseCsv(cplCsv).slice(1)) {
    const [designator, , , , rot] = r
    const entry = index.get(designator ?? "")
    if (!entry) {
      findings.push({ rule: "cpl-rotation-unverifiable", severity: "hard", message: `${designator}: no placed component in fab.circuit.json` })
      continue
    }
    if (!entry.canonical) {
      findings.push({
        rule: "cpl-rotation-unverifiable",
        severity: "hard",
        message: `${designator}: no canonical footprint to check the rotation against (${entry.pins.size} pin-mapped pads)`,
      })
      continue
    }
    const pairs: { p: Pt; q: Pt }[] = []
    for (const [pin, p] of entry.canonical) {
      const q = entry.pins.get(pin)
      if (q) pairs.push({ p, q })
    }
    const deg = Number(rot)
    if (pairs.length < 2 || !Number.isFinite(deg)) {
      findings.push({
        rule: "cpl-rotation-unverifiable",
        severity: "hard",
        message: `${designator}: rotation "${rot}" / ${pairs.length} matched pad(s) — cannot verify`,
      })
      continue
    }
    const err = rotationErrorMm(pairs, deg)
    if (err > ROTATION_FIT_TOLERANCE_MM) {
      const best = bestAngleDeg(pairs)
      findings.push({
        rule: "cpl-rotation-wrong",
        severity: "hard",
        message: `${designator}: CPL says ${deg}° but the emitted pads fit ~${best.deg}° (${entry.source}; pad error ${err.toFixed(3)} mm at ${deg}°, ${best.err.toFixed(3)} mm at ${best.deg}°)`,
      })
      continue
    }
    verified++
  }
  return { findings, verified }
}

/** Rows are written to 0.001 mm, so a correct one sits within half of that of the pad-span centre. */
const PLACEMENT_TOLERANCE_MM = 0.001

/** Hard-fails any CPL row whose Mid X/Y is not the centre of its part's emitted pad centres. */
export function checkCplCentres(cplCsv: string, panelCj: Cj[]): { findings: Finding[]; verified: number } {
  const findings: Finding[] = []
  const index = indexPlacedComponents(panelCj)
  let verified = 0
  for (const [designator, midX, midY] of parseCsv(cplCsv).slice(1)) {
    const placement = index.get(designator ?? "")?.placement
    if (!placement) {
      findings.push({ rule: "cpl-centre-unverifiable", severity: "hard", message: `${designator}: no pads in fab.circuit.json to place it by` })
      continue
    }
    const offset = Math.hypot(Number(midX) - placement.x, Number(midY) - placement.y)
    if (!(offset <= PLACEMENT_TOLERANCE_MM)) {
      findings.push({
        rule: "cpl-centre-wrong",
        severity: "hard",
        message: `${designator}: CPL places it at (${midX}, ${midY}) but its pads centre on (${placement.x.toFixed(3)}, ${placement.y.toFixed(3)}), ${offset.toFixed(3)} mm away`,
      })
      continue
    }
    verified++
  }
  return { findings, verified }
}

// ── 5. Assembly CSVs ─────────────────────────────────────────

export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ""
  let inQ = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (inQ) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"'
        i++
      } else if (c === '"') inQ = false
      else field += c
    } else if (c === '"') inQ = true
    else if (c === ",") {
      row.push(field)
      field = ""
    } else if (c === "\n") {
      row.push(field)
      field = ""
      if (row.some((f) => f !== "")) rows.push(row)
      row = []
    } else if (c !== "\r") field += c
  }
  if (field !== "" || row.length) {
    row.push(field)
    if (row.some((f) => f !== "")) rows.push(row)
  }
  return rows
}

/** Independent SMD-classification walk (same rules as export-assembly.ts,
 *  reimplemented so the CSVs are cross-checked, not self-checked). */
export function expectedPlacements(panelCj: Cj[]): number {
  const sources = new Map<string, Cj>(
    panelCj.filter((e) => e.type === "source_component").map((s) => [s.source_component_id, s]),
  )
  const smt = new Set<string>()
  for (const p of panelCj) if (p.type === "pcb_smtpad" && p.pcb_component_id) smt.add(p.pcb_component_id)
  const pth = new Set<string>()
  for (const p of panelCj) if (p.type === "pcb_plated_hole" && p.pcb_component_id) pth.add(p.pcb_component_id)
  let n = 0
  for (const c of panelCj) {
    if (c.type !== "pcb_component" || c.do_not_place) continue
    const s = sources.get(c.source_component_id)
    if (!s?.name) continue
    const lcsc = s.supplier_part_numbers?.jlcpcb?.[0] ?? s.supplier_part_numbers?.lcsc?.[0]
    if (!lcsc) continue
    if (!smt.has(c.pcb_component_id)) continue // THT-only → hand-solder
    void pth
    n++
  }
  return n
}

export function checkAssemblyCsvs(bomCsv: string, cplCsv: string, panelCj: Cj[]): Finding[] {
  const findings: Finding[] = []
  const bom = parseCsv(bomCsv)
  const cpl = parseCsv(cplCsv)
  if (bom[0]?.join(",") !== "Comment,Designator,Footprint,JLCPCB Part #")
    findings.push({ rule: "bom-header", severity: "hard", message: `unexpected BOM header: ${bom[0]?.join(",")}` })
  if (cpl[0]?.join(",") !== "Designator,Mid X,Mid Y,Layer,Rotation")
    findings.push({ rule: "cpl-header", severity: "hard", message: `unexpected CPL header: ${cpl[0]?.join(",")}` })

  const bomDes = new Map<string, number>()
  for (const r of bom.slice(1)) {
    if (!/^C\d+$/.test(r[3] ?? ""))
      findings.push({ rule: "bom-lcsc", severity: "hard", message: `BOM line "${r[0]}" has invalid JLCPCB Part # "${r[3]}"` })
    for (const d of (r[1] ?? "").split(",").map((s) => s.trim()).filter(Boolean))
      bomDes.set(d, (bomDes.get(d) ?? 0) + 1)
  }
  const cplDes = new Map<string, number>()
  for (const r of cpl.slice(1)) cplDes.set(r[0] ?? "", (cplDes.get(r[0] ?? "") ?? 0) + 1)

  for (const [d, n] of bomDes) if (n > 1) findings.push({ rule: "designator-dup", severity: "hard", message: `BOM designator ${d} appears ${n}×` })
  for (const [d, n] of cplDes) if (n > 1) findings.push({ rule: "designator-dup", severity: "hard", message: `CPL designator ${d} appears ${n}×` })
  for (const d of bomDes.keys())
    if (!cplDes.has(d)) findings.push({ rule: "bom-cpl-mismatch", severity: "hard", message: `BOM designator ${d} missing from CPL` })
  for (const d of cplDes.keys())
    if (!bomDes.has(d)) findings.push({ rule: "bom-cpl-mismatch", severity: "hard", message: `CPL designator ${d} missing from BOM` })

  // instance prefix + bbox containment + rotation/layer sanity
  const byId = new Map(PANEL_INSTANCES.map((i) => [i.id, i]))
  for (const r of cpl.slice(1)) {
    const [d, xs, ys, layer, rot] = r
    const inst = byId.get((d ?? "").slice(0, 2))
    if (!inst) {
      findings.push({ rule: "cpl-prefix", severity: "hard", message: `CPL designator ${d} has no instance prefix` })
      continue
    }
    const e = instanceEdges(inst)
    const x = Number(xs)
    const y = Number(ys)
    if (!(x >= e.left && x <= e.right && y >= e.bottom && y <= e.top))
      findings.push({ rule: "cpl-out-of-instance", severity: "hard", message: `${d} at (${x}, ${y}) outside ${inst.id} bbox` })
    if (layer !== "Top")
      findings.push({ rule: "cpl-bottom-layer", severity: "soft", message: `${d} on ${layer} — double-sided assembly? verify intent` })
    const rn = Number(rot)
    if (!(rn >= 0 && rn < 360))
      findings.push({ rule: "cpl-rotation-range", severity: "hard", message: `${d} rotation ${rot} outside [0,360)` })
  }

  const expected = expectedPlacements(panelCj)
  const gotRows = cpl.length - 1
  if (expected !== gotRows)
    findings.push({
      rule: "cpl-count",
      severity: "hard",
      message: `CPL has ${gotRows} placements; independent classification expects ${expected}`,
    })
  return findings
}

// ── main ─────────────────────────────────────────────────────

async function main() {
  const projectRoot = process.cwd()
  const fabDir = join(projectRoot, "dist", "fab")
  const panelDir = join(fabDir, "panel")
  const read = (p: string) => readFileSync(p, "utf8")

  const required = [
    join(panelDir, "fab.circuit.json"),
    join(panelDir, "panel-Edge_Cuts.gbr"),
    join(panelDir, "panel-F_Cu.gbr"),
    join(panelDir, "panel-F_Mask.gbr"),
    join(panelDir, "panel-drill_npth.drl"),
    join(panelDir, "panel-bom.csv"),
    join(panelDir, "panel-cpl.csv"),
  ]
  for (const p of required) {
    if (!existsSync(p)) {
      console.error(`✗ missing ${p} — run \`bun run export:gerbers panel\` + \`bun run export:assembly\` first`)
      process.exit(2)
    }
  }

  // Freshness (C7 / C4 §5). The panel is MERGE-built from the per-board fab
  // artifacts, so it is the most staleness-prone target in the tree: exporting
  // one board leaves the panel holding the previous merge. That is not
  // hypothetical — it happened on 2026-07-27 with the F-A fix. Assert the
  // panel's own export edge AND every instance it was merged from.
  const panelStaleSkips = assertFreshExports(
    "check:panel", projectRoot, ["panel", ...new Set(PANEL_INSTANCES.map((i) => i.board))], process.argv.slice(2),
  )

  const findings: (Finding & { board: string })[] = []
  const boards: { board: string; hardFails: number; softFails: number; scanned: number }[] = []

  // 0. spec-level constraints (+ geometry derivability)
  let geo: PanelGeometry
  try {
    validatePanelSpec()
    geo = computePanelGeometry()
  } catch (err) {
    console.error(`✗ panel-spec invalid: ${(err as Error).message}`)
    process.exit(1)
  }

  const panelCj = JSON.parse(read(join(panelDir, "fab.circuit.json"))) as Cj[]

  // 1. equivalence per instance
  for (const inst of PANEL_INSTANCES) {
    const soloPath = join(fabDir, inst.board, "fab.circuit.json")
    if (!existsSync(soloPath)) {
      findings.push({ board: inst.id, rule: "equiv-no-solo", severity: "hard", message: `${soloPath} missing` })
      continue
    }
    const solo = JSON.parse(read(soloPath)) as Cj[]
    const d = diffInstanceGeometry(panelCj, solo, inst)
    if (d.missing || d.extra) {
      findings.push({
        board: inst.id,
        rule: "equiv-geometry",
        severity: "hard",
        message: `${inst.id}: ${d.missing} missing + ${d.extra} extra of ${d.expected} elements vs ${inst.board} standalone (${d.samples.join("; ")})`,
      })
    }
    boards.push({ board: inst.id, hardFails: 0, softFails: 0, scanned: d.expected })
  }

  // 2-4. shipped-bytes checks
  const { PANEL_WIDTH, PANEL_HEIGHT } = await import("../boards/tscircuit/panel-spec")
  for (const f of checkPanelEdgeCuts(read(join(panelDir, "panel-Edge_Cuts.gbr")), geo, PANEL_WIDTH, PANEL_HEIGHT))
    findings.push({ ...f, board: "panel" })

  const boardHoles: { d: number; x: number; y: number }[] = []
  for (const inst of PANEL_INSTANCES) {
    const soloPath = join(fabDir, inst.board, "fab.circuit.json")
    if (!existsSync(soloPath)) continue
    const solo = JSON.parse(read(soloPath)) as Cj[]
    for (const h of solo) {
      if (h.type === "pcb_hole" && typeof h.hole_diameter === "number")
        boardHoles.push({ d: h.hole_diameter, x: h.x + inst.center.x, y: h.y + inst.center.y })
    }
  }
  for (const f of checkPanelNpth(read(join(panelDir, "panel-drill_npth.drl")), geo, boardHoles))
    findings.push({ ...f, board: "panel" })

  for (const f of checkCamHoleCopperClearance(geo, panelCj))
    findings.push({ ...f, board: "panel" })

  for (const f of checkPanelFiducials(read(join(panelDir, "panel-F_Cu.gbr")), read(join(panelDir, "panel-F_Mask.gbr"))))
    findings.push({ ...f, board: "panel" })

  // 5. assembly CSVs
  const cplCsv = read(join(panelDir, "panel-cpl.csv"))
  for (const f of checkAssemblyCsvs(read(join(panelDir, "panel-bom.csv")), cplCsv, panelCj))
    findings.push({ ...f, board: "panel" })

  // 4b. rotation truth (after the CSVs are known well-formed)
  const rotCheck = checkCplRotations(cplCsv, panelCj)
  for (const f of rotCheck.findings) findings.push({ ...f, board: "panel" })
  const centreCheck = checkCplCentres(cplCsv, panelCj)
  for (const f of centreCheck.findings) findings.push({ ...f, board: "panel" })

  const hardFails = findings.filter((f) => f.severity === "hard").length
  const softFails = findings.filter((f) => f.severity === "soft").length

  // sidecar (uniform structural-gate shape parsed by check-fab)
  const sidecar = {
    gate: "check:panel",
    generatedAt: new Date().toISOString(),
    overallStatus: hardFails > 0 ? "fail" : "pass",
    hardFails,
    softFails,
    waived: 0,
    boards: boards.map((b) => ({
      ...b,
      findings: findings.filter((f) => f.board === b.board),
    })),
    panelFindings: findings.filter((f) => f.board === "panel"),
    // Recorded, never silent: a run that knowingly graded stale artifacts.
    staleSkips: panelStaleSkips,
  }
  const sidecarPath = join(projectRoot, "dist", "check-panel-result.json")
  mkdirSync(dirname(sidecarPath), { recursive: true })
  writeFileSync(sidecarPath, JSON.stringify(sidecar, null, 2))

  console.log(`\ncheck:panel — ${PANEL_INSTANCES.length} instances, ${geo.edgeCutSegments.length} boundary segs, ${geo.biteHoles.length} bites`)
  console.log(`  CPL rotation truth: ${rotCheck.verified} placement(s) re-derived from pad geometry`)
  console.log(`  CPL placement centre: ${centreCheck.verified} placement(s) re-derived from pad geometry`)
  if (findings.length === 0) console.log("  all checks passed ✓")
  for (const f of findings) console.log(`  ${f.severity === "hard" ? "✗" : "⚠"} [${f.rule}] ${f.message}`)
  console.log(`  → dist/check-panel-result.json (${hardFails} hard, ${softFails} soft)`)
  process.exit(hardFails > 0 ? 1 : 0)
}

if (import.meta.main) {
  main().catch((err) => {
    console.error(`harness error: ${err?.stack ?? err}`)
    process.exit(2)
  })
}
