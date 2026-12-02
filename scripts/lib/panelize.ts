/**
 * Panel CAM pass — turns the pure 6-board <panel> gerbers into a JLCPCB
 * production panel. Applied by export-gerbers.ts to the `panel` build only,
 * at the same tier as the six normalize passes (this repo's post-F0 doctrine:
 * panel furniture must exist in the SHIPPED BYTES, where gates can see it).
 *
 * What it injects (all geometry from boards/tscircuit/panel-spec.ts):
 *
 *  1. Edge_Cuts — the tab-routing material boundary, drawn KiCad/KiKit-style
 *     as boundary CURVES (no filled regions, no overlapping cutout polygons):
 *       - each board's true outline (incl. keying slits + the amp T-shape),
 *         with gaps where tabs bridge;
 *       - the rail inner rectangle, with gaps at rail-side tabs;
 *       - two flank segments per tab connecting the gap ends across the channel.
 *     circuit-json-to-gerber draws only the pcb_panel outer rect when a panel
 *     is present (source-verified 0.0.79, output unchanged at 0.0.126) — everything else is drawn here with
 *     the same Ø0.05 mm aperture (D10) the converter defined.
 *
 *  2. drill_npth — mouse-bite rows (BITE_COUNT × Ø BITE_DIAMETER at BITE_PITCH,
 *     centred on the tab, ON the board outline line so the break is flush) and
 *     the four Ø2 mm rail tooling holes. Bites go on the board side of rail
 *     tabs (rail keeps the stub) and on BOTH sides of board↔board tabs.
 *     Insertion (card-edge) edges get neither tabs nor bites — spec-validated.
 *
 *  3. F_Cu / F_Mask — three Ø1 mm copper fiducials with Ø2 mm mask openings on
 *     the rails (asymmetric pattern, centres ≥3.85 mm from the panel edge, 3 mm
 *     keepout — JLC SMT spec).
 *
 *  4. F_SilkScreen — rail title + the JLCJLCJLCJLC order-number marker, drawn
 *     with @tscircuit/alphabet lineAlphabet strokes (the renderer's own glyph
 *     table, same model as normalize-silkscreen: cap height = font_size·0.7,
 *     stroke = font_size/8, advance = cap + 0.4·cap).
 *
 * Everything is exported so check-panel.ts re-derives the same geometry and
 * asserts it against the emitted files instead of trusting this pass.
 */

import { lineAlphabet } from "@tscircuit/alphabet"
import {
  BITE_COUNT,
  BITE_DIAMETER,
  BITE_PITCH,
  CHANNEL_WIDTH,
  FIDUCIAL_COPPER,
  FIDUCIAL_MASK,
  PANEL_FIDUCIALS,
  PANEL_HEIGHT,
  PANEL_INSTANCES,
  PANEL_SILK,
  PANEL_TABS,
  PANEL_TOOLING_HOLES,
  PANEL_WIDTH,
  RAIL_INNER,
  TAB_WIDTH,
  TOOLING_DIAMETER,
  getInstance,
  instanceEdges,
  type PanelEdge,
  type PanelInstance,
  type Point,
} from "../../boards/tscircuit/panel-spec"

const EPS = 1e-6
/** Segments must sit on a gapped edge line within this to be split (mm). */
const LINE_TOL = 1e-3
/** Min distance from a tab span end to the end of its host segment (arc facet,
 *  slit corner, board corner) — keeps bites off curved/notched geometry. */
const TAB_END_MARGIN = 1

export interface Seg {
  x1: number
  y1: number
  x2: number
  y2: number
}

// ── Spec validation ──────────────────────────────────────────

const OPPOSITE: Record<PanelEdge, PanelEdge> = {
  top: "bottom",
  bottom: "top",
  left: "right",
  right: "left",
}

export function validatePanelSpec(): void {
  const problems: string[] = []

  // Panel fits JLC assembly ceiling
  if (PANEL_WIDTH > 250 || PANEL_HEIGHT > 250)
    problems.push(`panel ${PANEL_WIDTH}×${PANEL_HEIGHT} exceeds JLC assembly max 250×250`)

  // Instances inside the interior frame
  for (const inst of PANEL_INSTANCES) {
    const e = instanceEdges(inst)
    if (
      e.left < RAIL_INNER.left + CHANNEL_WIDTH - EPS ||
      e.right > RAIL_INNER.right - CHANNEL_WIDTH + EPS ||
      e.bottom < RAIL_INNER.bottom + CHANNEL_WIDTH - EPS ||
      e.top > RAIL_INNER.top - CHANNEL_WIDTH + EPS
    )
      problems.push(`${inst.id}: bbox leaves the interior frame (rail channel < ${CHANNEL_WIDTH}mm)`)
  }

  // Pairwise channel width (bbox separation ≥ CHANNEL_WIDTH on some axis)
  for (let i = 0; i < PANEL_INSTANCES.length; i++)
    for (let j = i + 1; j < PANEL_INSTANCES.length; j++) {
      const a = instanceEdges(PANEL_INSTANCES[i]!)
      const b = instanceEdges(PANEL_INSTANCES[j]!)
      const gapX = Math.max(b.left - a.right, a.left - b.right)
      const gapY = Math.max(b.bottom - a.top, a.bottom - b.top)
      if (Math.max(gapX, gapY) < CHANNEL_WIDTH - EPS)
        problems.push(
          `${PANEL_INSTANCES[i]!.id}↔${PANEL_INSTANCES[j]!.id}: channel ${Math.max(gapX, gapY).toFixed(3)}mm < ${CHANNEL_WIDTH}mm`,
        )
    }

  // Tabs: never on insertion edges (either side of the channel)
  for (const tab of PANEL_TABS) {
    const from = getInstance(tab.from)
    if (from.insertionEdges.includes(tab.edge))
      problems.push(`tab ${tab.from}.${tab.edge}@${tab.at}: on an insertion (card-edge) edge`)
    if (tab.to !== "rail") {
      const to = getInstance(tab.to)
      if (to.insertionEdges.includes(OPPOSITE[tab.edge]))
        problems.push(`tab ${tab.from}.${tab.edge}@${tab.at}→${tab.to}: lands on ${tab.to}'s insertion edge`)
    }
  }

  // Fiducials: JLC ≥3.85mm from panel edge, inside rails
  for (const f of PANEL_FIDUCIALS) {
    const dEdge = Math.min(
      PANEL_WIDTH / 2 - Math.abs(f.x),
      PANEL_HEIGHT / 2 - Math.abs(f.y),
    )
    if (dEdge < 3.85 - EPS) problems.push(`fiducial (${f.x},${f.y}): ${dEdge.toFixed(2)}mm from panel edge < 3.85`)
    if (!onRail(f, FIDUCIAL_MASK / 2)) problems.push(`fiducial (${f.x},${f.y}) not fully on a rail`)
  }
  for (const t of PANEL_TOOLING_HOLES)
    if (!onRail(t, TOOLING_DIAMETER / 2)) problems.push(`tooling hole (${t.x},${t.y}) not fully on a rail`)

  if (problems.length) throw new Error(`panel-spec invalid:\n  - ${problems.join("\n  - ")}`)

  // Gap subtraction below throws on any tab that doesn't sit on a straight
  // material edge — running it validates the remaining geometry.
  computePanelGeometry()
}

function onRail(p: Point, r: number): boolean {
  const inPanel =
    Math.abs(p.x) <= PANEL_WIDTH / 2 - r && Math.abs(p.y) <= PANEL_HEIGHT / 2 - r
  const outsideRailInner =
    p.x - r >= RAIL_INNER.right ||
    p.x + r <= RAIL_INNER.left ||
    p.y - r >= RAIL_INNER.top ||
    p.y + r <= RAIL_INNER.bottom
  return inPanel && outsideRailInner
}

// ── Geometry ─────────────────────────────────────────────────

interface Gap {
  /** axis the interval runs along ("x" for top/bottom edges, "y" for left/right) */
  axis: "x" | "y"
  /** the fixed coordinate of the edge line on the other axis */
  line: number
  a: number
  b: number
  label: string
}

function outlineWorld(inst: PanelInstance): Point[] {
  const pts = inst.outline.map((p) => ({ x: p.x + inst.center.x, y: p.y + inst.center.y }))
  const first = pts[0]!
  const last = pts[pts.length - 1]!
  if (Math.abs(first.x - last.x) > EPS || Math.abs(first.y - last.y) > EPS) pts.push({ ...first })
  return pts
}

function toSegments(pts: Point[]): Seg[] {
  const segs: Seg[] = []
  for (let i = 0; i < pts.length - 1; i++) {
    const p = pts[i]!
    const q = pts[i + 1]!
    if (Math.abs(p.x - q.x) < EPS && Math.abs(p.y - q.y) < EPS) continue
    segs.push({ x1: p.x, y1: p.y, x2: q.x, y2: q.y })
  }
  return segs
}

/** Edge line (fixed coordinate) of an instance edge, world coords. */
function edgeLine(inst: PanelInstance, edge: PanelEdge): number {
  const e = instanceEdges(inst)
  return edge === "top" ? e.top : edge === "bottom" ? e.bottom : edge === "left" ? e.left : e.right
}

function gapAxis(edge: PanelEdge): "x" | "y" {
  return edge === "top" || edge === "bottom" ? "x" : "y"
}

/** All gap intervals to cut into an instance's outline. */
function gapsForInstance(id: string): Gap[] {
  const gaps: Gap[] = []
  for (const tab of PANEL_TABS) {
    if (tab.from === id) {
      const inst = getInstance(id)
      gaps.push({
        axis: gapAxis(tab.edge),
        line: edgeLine(inst, tab.edge),
        a: tab.at - TAB_WIDTH / 2,
        b: tab.at + TAB_WIDTH / 2,
        label: `${tab.from}.${tab.edge}@${tab.at}`,
      })
    }
    if (tab.to === id) {
      const inst = getInstance(id)
      const edge = OPPOSITE[tab.edge]
      gaps.push({
        axis: gapAxis(edge),
        line: edgeLine(inst, edge),
        a: tab.at - TAB_WIDTH / 2,
        b: tab.at + TAB_WIDTH / 2,
        label: `${tab.from}.${tab.edge}@${tab.at}→${id}`,
      })
    }
  }
  return gaps
}

/** Gap intervals on the rail inner rectangle. */
function railGaps(): Gap[] {
  const gaps: Gap[] = []
  for (const tab of PANEL_TABS) {
    if (tab.to !== "rail") continue
    const line =
      tab.edge === "top"
        ? RAIL_INNER.top
        : tab.edge === "bottom"
          ? RAIL_INNER.bottom
          : tab.edge === "left"
            ? RAIL_INNER.left
            : RAIL_INNER.right
    gaps.push({
      axis: gapAxis(tab.edge),
      line,
      a: tab.at - TAB_WIDTH / 2,
      b: tab.at + TAB_WIDTH / 2,
      label: `rail.${tab.edge}@${tab.at}`,
    })
  }
  return gaps
}

/** Remove gap intervals from axis-aligned segments lying on the gap line.
 *  Throws unless every gap consumes exactly its full width from one segment
 *  with ≥ TAB_END_MARGIN clearance to the segment ends (tab on straight
 *  material, clear of arc facets / slits / corners). */
function subtractGaps(segs: Seg[], gaps: Gap[], context: string): Seg[] {
  let out = segs
  for (const gap of gaps) {
    let consumed = 0
    const next: Seg[] = []
    for (const seg of out) {
      const onLine =
        gap.axis === "x"
          ? Math.abs(seg.y1 - gap.line) < LINE_TOL && Math.abs(seg.y2 - gap.line) < LINE_TOL
          : Math.abs(seg.x1 - gap.line) < LINE_TOL && Math.abs(seg.x2 - gap.line) < LINE_TOL
      if (!onLine) {
        next.push(seg)
        continue
      }
      const [c1, c2] = gap.axis === "x" ? [seg.x1, seg.x2] : [seg.y1, seg.y2]
      const lo = Math.min(c1, c2)
      const hi = Math.max(c1, c2)
      const ovLo = Math.max(lo, gap.a)
      const ovHi = Math.min(hi, gap.b)
      if (ovHi - ovLo <= EPS) {
        next.push(seg)
        continue
      }
      consumed += ovHi - ovLo
      if (ovLo - lo > EPS && ovLo - lo < TAB_END_MARGIN - EPS)
        throw new Error(`panelize: tab ${gap.label} within ${TAB_END_MARGIN}mm of outline feature (${context})`)
      if (hi - ovHi > EPS && hi - ovHi < TAB_END_MARGIN - EPS)
        throw new Error(`panelize: tab ${gap.label} within ${TAB_END_MARGIN}mm of outline feature (${context})`)
      const mk = (a: number, b: number): Seg =>
        gap.axis === "x" ? { x1: a, y1: gap.line, x2: b, y2: gap.line } : { x1: gap.line, y1: a, x2: gap.line, y2: b }
      // preserve original direction
      const pieces: Seg[] = []
      if (ovLo - lo > EPS) pieces.push(mk(lo, ovLo))
      if (hi - ovHi > EPS) pieces.push(mk(ovHi, hi))
      if (c1 > c2) pieces.reverse()
      for (const p of pieces) {
        if (c1 > c2) next.push({ x1: p.x2, y1: p.y2, x2: p.x1, y2: p.y1 })
        else next.push(p)
      }
    }
    if (Math.abs(consumed - TAB_WIDTH) > 1e-3)
      throw new Error(
        `panelize: tab ${gap.label} consumed ${consumed.toFixed(3)}mm of outline (expected ${TAB_WIDTH}) — not on a straight edge? (${context})`,
      )
    out = next
  }
  return out
}

/** The line the far side of a tab's channel sits on (rail inner or neighbour edge). */
function tabFarLine(tab: (typeof PANEL_TABS)[number]): number {
  if (tab.to === "rail") {
    return tab.edge === "top"
      ? RAIL_INNER.top
      : tab.edge === "bottom"
        ? RAIL_INNER.bottom
        : tab.edge === "left"
          ? RAIL_INNER.left
          : RAIL_INNER.right
  }
  return edgeLine(getInstance(tab.to), OPPOSITE[tab.edge])
}

export interface PanelGeometry {
  /** Material-boundary segments to draw on Edge_Cuts (beyond the panel rect). */
  edgeCutSegments: Seg[]
  /** Mouse-bite NPTH drill centres (Ø BITE_DIAMETER). */
  biteHoles: Point[]
  /** Tooling NPTH drill centres (Ø TOOLING_DIAMETER). */
  toolingHoles: Point[]
  /** Fiducial centres (Ø FIDUCIAL_COPPER copper / Ø FIDUCIAL_MASK mask). */
  fiducials: Point[]
  /** Silkscreen stroke segments + width. */
  silkSegments: Seg[]
  silkStrokeWidth: number
}

export function computePanelGeometry(): PanelGeometry {
  const edgeCutSegments: Seg[] = []

  // Board outlines with tab gaps
  for (const inst of PANEL_INSTANCES) {
    const segs = toSegments(outlineWorld(inst))
    edgeCutSegments.push(...subtractGaps(segs, gapsForInstance(inst.id), inst.id))
  }

  // Rail inner rectangle with gaps
  const railRect: Point[] = [
    { x: RAIL_INNER.left, y: RAIL_INNER.bottom },
    { x: RAIL_INNER.right, y: RAIL_INNER.bottom },
    { x: RAIL_INNER.right, y: RAIL_INNER.top },
    { x: RAIL_INNER.left, y: RAIL_INNER.top },
    { x: RAIL_INNER.left, y: RAIL_INNER.bottom },
  ]
  edgeCutSegments.push(...subtractGaps(toSegments(railRect), railGaps(), "rail"))

  // Tab flanks
  for (const tab of PANEL_TABS) {
    const from = getInstance(tab.from)
    const near = edgeLine(from, tab.edge)
    const far = tabFarLine(tab)
    const a = tab.at - TAB_WIDTH / 2
    const b = tab.at + TAB_WIDTH / 2
    if (gapAxis(tab.edge) === "x") {
      edgeCutSegments.push({ x1: a, y1: near, x2: a, y2: far })
      edgeCutSegments.push({ x1: b, y1: near, x2: b, y2: far })
    } else {
      edgeCutSegments.push({ x1: near, y1: a, x2: far, y2: a })
      edgeCutSegments.push({ x1: near, y1: b, x2: far, y2: b })
    }
  }

  // Mouse bites: a row on the from-board's edge line; both sides for board↔board
  const biteHoles: Point[] = []
  const biteRow = (line: number, axis: "x" | "y", at: number) => {
    for (let i = 0; i < BITE_COUNT; i++) {
      const c = at + (i - (BITE_COUNT - 1) / 2) * BITE_PITCH
      biteHoles.push(axis === "x" ? { x: c, y: line } : { x: line, y: c })
    }
  }
  for (const tab of PANEL_TABS) {
    const axis = gapAxis(tab.edge)
    biteRow(edgeLine(getInstance(tab.from), tab.edge), axis, tab.at)
    if (tab.to !== "rail") biteRow(edgeLine(getInstance(tab.to), OPPOSITE[tab.edge]), axis, tab.at)
  }

  // Silkscreen
  const silkSegments: Seg[] = []
  let silkStrokeWidth = 0.2
  for (const s of PANEL_SILK) {
    const { segs, strokeWidth } = textStrokes(s.text, s.heightMm, s.at)
    silkSegments.push(...segs)
    silkStrokeWidth = Math.max(silkStrokeWidth, strokeWidth)
  }

  return {
    edgeCutSegments,
    biteHoles,
    toolingHoles: PANEL_TOOLING_HOLES,
    fiducials: PANEL_FIDUCIALS,
    silkSegments,
    silkStrokeWidth,
  }
}

// ── Silk text (lineAlphabet stroke model, as normalize-silkscreen) ──

function textStrokes(
  text: string,
  capHeightMm: number,
  anchor: Point,
): { segs: Seg[]; strokeWidth: number } {
  const fontSize = capHeightMm // glyph unit scale (cap height)
  const rawFs = capHeightMm / 0.7 // renderer font_size for this cap height
  const strokeWidth = rawFs / 8
  const letterSpacing = fontSize * 0.4
  const spaceWidth = fontSize * 0.5

  const segs: Seg[] = []
  let x = 0
  let minx = Infinity
  let maxx = -Infinity
  let miny = Infinity
  let maxy = -Infinity
  for (const ch of text.toUpperCase()) {
    if (ch === " ") {
      x += spaceWidth + letterSpacing
      continue
    }
    const paths =
      (lineAlphabet as Record<string, Array<{ x1: number; y1: number; x2: number; y2: number }>>)[ch] ?? []
    for (const p of paths) {
      const s: Seg = {
        x1: x + p.x1 * fontSize,
        y1: p.y1 * fontSize,
        x2: x + p.x2 * fontSize,
        y2: p.y2 * fontSize,
      }
      segs.push(s)
      minx = Math.min(minx, s.x1, s.x2)
      maxx = Math.max(maxx, s.x1, s.x2)
      miny = Math.min(miny, s.y1, s.y2)
      maxy = Math.max(maxy, s.y1, s.y2)
    }
    x += fontSize + letterSpacing
  }
  if (!segs.length) return { segs, strokeWidth }
  const dx = anchor.x - (minx + maxx) / 2
  const dy = anchor.y - (miny + maxy) / 2
  return {
    segs: segs.map((s) => ({ x1: s.x1 + dx, y1: s.y1 + dy, x2: s.x2 + dx, y2: s.y2 + dy })),
    strokeWidth,
  }
}

// ── Gerber / Excellon writers ────────────────────────────────

const UM = 1e6

/** Verbatim from circuit-json-to-gerber getGerberCoordinateWithPadding.
 *  Exported for the gates-selftest's synthetic gerber fixtures. */
export function gcoord(mm: number): string {
  const um = mm * UM
  let s = um.toFixed(0)
  while (s.length < 9) {
    if (um < 0) s = `-0${s.slice(1)}`
    else s = `0${s}`
  }
  return s
}

/** Chain segments into D02/D01 polylines (consecutive segments sharing an endpoint). */
function emitSegmentDraws(segs: Seg[]): string[] {
  const lines: string[] = []
  let cx = Infinity
  let cy = Infinity
  for (const s of segs) {
    if (Math.abs(s.x1 - cx) > EPS || Math.abs(s.y1 - cy) > EPS)
      lines.push(`X${gcoord(s.x1)}Y${gcoord(s.y1)}D02*`)
    lines.push(`X${gcoord(s.x2)}Y${gcoord(s.y2)}D01*`)
    cx = s.x2
    cy = s.y2
  }
  return lines
}

function nextApertureNumber(gbr: string): number {
  let max = 10
  for (const m of gbr.matchAll(/%ADD(\d+)/g)) max = Math.max(max, Number(m[1]))
  return max + 1
}

/** Insert payload lines immediately before the trailing M02*. */
function insertBeforeEnd(gbr: string, payload: string[]): string {
  const lines = gbr.split("\n")
  let endIdx = lines.length - 1
  while (endIdx >= 0 && lines[endIdx]!.trim() !== "M02*") endIdx--
  if (endIdx < 0) throw new Error("panelize: gerber has no M02* terminator")
  return [...lines.slice(0, endIdx), ...payload, ...lines.slice(endIdx)].join("\n")
}

export interface PanelCamStats {
  edgeSegments: number
  biteHoles: number
  toolingHoles: number
  fiducials: number
  silkStrokes: number
  notes: string[]
}

/** Edge_Cuts: append channel/tab boundary geometry (aperture D10 = Ø0.05 already
 *  defined by the converter for the panel rect). */
export function panelizeEdgeCuts(gbr: string, geo: PanelGeometry): string {
  if (!/%ADD10C,0\.05/.test(gbr))
    throw new Error("panelize: Edge_Cuts is missing the converter's D10 Ø0.05 aperture")
  const payload = ["G04 panelize: tab-routing channels, board outlines, tab flanks*", "D10*", ...emitSegmentDraws(geo.edgeCutSegments)]
  return insertBeforeEnd(gbr, payload)
}

/** F_Cu: flash fiducial copper dots. */
export function panelizeTopCopper(gbr: string, geo: PanelGeometry): string {
  const ap = nextApertureNumber(gbr)
  const payload = [
    "G04 panelize: rail fiducials (copper)*",
    `%ADD${ap}C,${FIDUCIAL_COPPER.toFixed(6)}*%`,
    `D${ap}*`,
    ...geo.fiducials.map((f) => `X${gcoord(f.x)}Y${gcoord(f.y)}D03*`),
  ]
  return insertBeforeEnd(gbr, payload)
}

/** F_Mask: flash fiducial mask openings. */
export function panelizeTopMask(gbr: string, geo: PanelGeometry): string {
  const ap = nextApertureNumber(gbr)
  const payload = [
    "G04 panelize: rail fiducials (mask opening)*",
    `%ADD${ap}C,${FIDUCIAL_MASK.toFixed(6)}*%`,
    `D${ap}*`,
    ...geo.fiducials.map((f) => `X${gcoord(f.x)}Y${gcoord(f.y)}D03*`),
  ]
  return insertBeforeEnd(gbr, payload)
}

/** F_SilkScreen: rail title + JLC order-number marker. */
export function panelizeTopSilk(gbr: string, geo: PanelGeometry): string {
  const ap = nextApertureNumber(gbr)
  const payload = [
    "G04 panelize: rail silkscreen*",
    `%ADD${ap}C,${geo.silkStrokeWidth.toFixed(6)}*%`,
    `D${ap}*`,
    ...emitSegmentDraws(geo.silkSegments),
  ]
  return insertBeforeEnd(gbr, payload)
}

/** drill_npth: append mouse-bite + tooling holes. Creates the file if the
 *  panel had no NPTH drills (it does — PSU/tape mounting holes — but be safe). */
export function panelizeNpthDrill(drl: string | undefined, geo: PanelGeometry): string {
  const header = [
    "M48",
    "; DRILL file {tscircuit} panelize",
    "; FORMAT={-:-/ absolute / metric / decimal}",
    "; #@! TF.FileFunction,NonPlated,1,4,NPTH",
    "FMAT,2",
    "METRIC",
  ]
  const body = ["%", "G90", "G05"]
  let lines: string[]
  if (drl === undefined) {
    lines = [...header, ...body, "M30"]
  } else {
    lines = drl.trimEnd().split("\n")
  }

  // next tool number
  let maxTool = 0
  for (const l of lines) {
    const m = /^T(\d+)C/.exec(l)
    if (m) maxTool = Math.max(maxTool, Number(m[1]))
  }
  const biteTool = maxTool + 1
  const toolingTool = maxTool + 2

  const percentIdx = lines.findIndex((l) => l.trim() === "%")
  if (percentIdx < 0) throw new Error("panelize: NPTH drill file has no % header terminator")
  const toolDefs = [
    "; #@! TA.AperFunction,NonPlated,NPTH,MechanicalDrill",
    `T${biteTool}C${BITE_DIAMETER.toFixed(6)}`,
    "; #@! TA.AperFunction,NonPlated,NPTH,MechanicalDrill",
    `T${toolingTool}C${TOOLING_DIAMETER.toFixed(6)}`,
  ]
  lines = [...lines.slice(0, percentIdx), ...toolDefs, ...lines.slice(percentIdx)]

  const m30Idx = lines.findIndex((l) => l.trim() === "M30")
  if (m30Idx < 0) throw new Error("panelize: NPTH drill file has no M30 terminator")
  const xy = (p: Point) => `X${p.x.toFixed(4)}Y${p.y.toFixed(4)}`
  const hits = [
    `T${biteTool}`,
    ...geo.biteHoles.map(xy),
    `T${toolingTool}`,
    ...geo.toolingHoles.map(xy),
  ]
  return [...lines.slice(0, m30Idx), ...hits, ...lines.slice(m30Idx), ""].join("\n")
}

/** Orchestrator: mutate the gerber/drill string records for the panel. */
export function applyPanelCam(
  gerbers: Record<string, string>,
  drills: Record<string, string>,
): PanelCamStats {
  validatePanelSpec()
  const geo = computePanelGeometry()

  const need = ["Edge_Cuts", "F_Cu", "F_Mask", "F_SilkScreen"] as const
  for (const k of need) {
    if (typeof gerbers[k] !== "string") throw new Error(`panelize: missing gerber layer ${k}`)
  }
  gerbers.Edge_Cuts = panelizeEdgeCuts(gerbers.Edge_Cuts!, geo)
  gerbers.F_Cu = panelizeTopCopper(gerbers.F_Cu!, geo)
  gerbers.F_Mask = panelizeTopMask(gerbers.F_Mask!, geo)
  gerbers.F_SilkScreen = panelizeTopSilk(gerbers.F_SilkScreen!, geo)

  const npthKey = Object.keys(drills).find((k) => k.includes("npth"))
  if (npthKey) drills[npthKey] = panelizeNpthDrill(drills[npthKey], geo)
  else drills["drill_npth"] = panelizeNpthDrill(undefined, geo)

  return {
    edgeSegments: geo.edgeCutSegments.length,
    biteHoles: geo.biteHoles.length,
    toolingHoles: geo.toolingHoles.length,
    fiducials: geo.fiducials.length,
    silkStrokes: geo.silkSegments.length,
    notes: [],
  }
}
