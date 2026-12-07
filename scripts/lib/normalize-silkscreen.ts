/**
 * CAM-style silkscreen normalization, applied to circuit.json IN MEMORY just
 * before gerber conversion in `export-gerbers.ts`. The on-disk circuit.json is
 * left as design intent; only the fab gerber gets normalized — exactly what a
 * real PCB CAM tool does.
 *
 * v2 (2026-07-07), driven by the systematic JLCDFM run: tape-adapter silk-to-pad 0mm ×60 DANGER +
 * silk-to-hole 0mm ×49 DANGER, power-supply silk-to-pad 0.15mm ×60 warning,
 * amp 1 danger / 11 warnings. The v1 text pass nudged from the original anchor
 * in ±x/±y only, ignored pad layers, ignored other silk, and LEFT text on pads
 * when the search failed ("COULD NOT clear … left in place"). v2 replaces it
 * with a component-anchored placer:
 *
 *   PATHS (unchanged from v1): clamp stroke to ≥0.2mm, clip geometry that runs
 *   within clearance of any pad/hole/via (same-side pads; holes are both-side).
 *   CIRCLES: an open ring becomes an ordinary path; a solid dot (pin-1 mark)
 *   becomes a marked path that is audited but never clipped.
 *
 *   REFDES TEXT (rewritten):
 *   - Only texts whose string equals a source_component name are treated as
 *     refdes. Deliberate labels ("DANGER 230V", "PRI", "SEC", "ANT", …) are
 *     left untouched.
 *   - Appearance normalized: font_size SILK_TEXT_FLOOR_FS, or the board's pcbStyle
 *     size when larger (the panel pass keeps each board's size), rotation 0°
 *     (90° fallback on E/W slots), anchor_alignment center.
 *   - Placement: candidate ring around the OWNING component's bounds (pads ∪
 *     its own silk outline), sides N,S,E,W then corners, offset growing to
 *     +3mm. A candidate is valid when the text box (+0.25mm clearance) avoids:
 *     same-side pads, all holes/vias, board edge (0.3mm margin), every other
 *     silk text (hard), and silk paths (strict pass only — relaxed pass allows
 *     path overlap so a label may sit on a courtyard tick rather than vanish).
 *   - If nothing fits by the relaxed pass, the refdes is DROPPED with a note
 *     (never left on copper — JLC assembly is CPL-driven; an on-pad label is
 *     strictly worse than none).
 *
 * v2.1 (2026-07-08), driven by JLCDFM round 2 (three root-caused bugs):
 *   RC1 — pill/stadium plated holes (J_USB shield, 1.5×1.2mm) carry NO
 *   outer_diameter; the old holeObstacle invented a phantom r=0.25 circle, so
 *   silk was cleared against a hole 6× too small. holeObstacle now derives the
 *   real copper AABB from every circuit-json plated-hole shape and FAILS CLOSED
 *   (generous block + recorded note) on any shape it can't size.
 *   RC2 — silkTextExtent modelled the glyph box as a symmetric fontSize-tall
 *   box centred on the anchor, which missed the underscore descender and let
 *   DANGER labels (R_S_L @0.124mm) pass. silkTextExtent now replays the actual
 *   glyph strokes (lineAlphabet, the renderer's own table) and returns the true
 *   ink AABB, pinned to the renderer within 0.01mm by normalize-silkscreen.test.ts.
 *   RC3 — path-clip + text clearance raised 0.2→0.25mm so clipped strokes land
 *   in JLC "good" (≥0.21mm) with margin.
 *
 * v3 (2026-10-07), opt-in per board: `<board pcbStyle={{ silkscreenTextPosition: "outside" }}>`
 * (tscircuit's own typed key for refdes outside their part, which core 0.0.2491 does not read, so the board still
 * type-checks and this pass gives it effect) makes every courtyard a hard obstacle for refdes,
 * starts the candidate ring at the part's own courtyard, accepts a label only where its own part's
 * copper is strictly nearer than any other part's, and drops clipped silk runs under 0.5 mm.
 *
 * Pour-/copper-agnostic: silk + paste layers only. Returns mutated array + stats.
 */

import {
  glyphAdvanceRatio,
  glyphWidthRatio,
  letterSpacingRatio,
  lineAlphabet,
  spaceWidthRatio,
  strokeWidthRatio,
} from "@tscircuit/alphabet"
import { JLC } from "./jlc-capabilities"
import {
  LETTERING_STROKE_MM,
  letteringFillPieces,
  letteringFillSimpleRings,
  letteringOutlineRings,
  type LetteringPlacement,
} from "../../boards/tscircuit/silk/lettering-geometry"
import { pointInRing, ringBox } from "../../boards/tscircuit/silk/copper-mark-geometry"

type Cj = Record<string, any>

/** Opening marker of a `<LetteringText>` manifest. MUST match
 *  LETTERING_MANIFEST_PREFIX in boards/tscircuit/silk/lettering-text.tsx —
 *  duplicated only because that module is a `.tsx` and a CAM pass must not pull
 *  in the JSX runtime; pinned by ./normalize-silkscreen.test.ts. */
export const LETTERING_MANIFEST_PREFIX = "LETTERING-FILL "

/** A manifest resolved to its placement: payload + the note's anchor position. */
export interface LetteringSpec extends LetteringPlacement {
  /** the manifest element's id, for messages */
  id: string
}

/**
 * Every `<LetteringText>` manifest in `circuitJson`, resolved to a placement.
 *
 * Position comes from the note's own `anchor_position`, never from the payload:
 * `build-panel.ts` translates every {x,y} inside a pcb_* element by the panel
 * instance centre, so reading the anchor is what makes this pass panel-aware by
 * construction — no PANEL_INSTANCES lookup, and no way for a payload coordinate
 * to go stale against the geometry beside it.
 */
export function readLetteringManifests(circuitJson: Cj[]): LetteringSpec[] {
  const out: LetteringSpec[] = []
  for (const e of circuitJson) {
    if (e.type !== "pcb_fabrication_note_text") continue
    if (typeof e.text !== "string" || !e.text.startsWith(LETTERING_MANIFEST_PREFIX)) continue
    const id = e.pcb_fabrication_note_text_id ?? "?"
    const a = e.anchor_position ?? { x: e.x, y: e.y }
    const m = JSON.parse(e.text.slice(LETTERING_MANIFEST_PREFIX.length))
    if (!Number.isFinite(a?.x) || !Number.isFinite(a?.y))
      throw new Error(`Lettering manifest ${id} has no finite anchor_position — cannot place the fill.`)
    out.push({ id, text: m.text, cap: m.cap, x: a.x, y: a.y, layer: m.layer, anchor: m.anchor, rotation: m.rotation })
  }
  return out
}

/** Canonical key for one closed ring / silk route — the coordinates as emitted
 *  (rnd3 in lettering-geometry), so the CAM matcher and the component agree
 *  exactly rather than by tolerance. */
const routeKey = (pts: { x: number; y: number }[]): string =>
  pts.map((p) => `${p.x.toFixed(3)},${p.y.toFixed(3)}`).join(" ")

/** Marks a pin-1 dot redrawn as a path. It survives build-panel's id prefix, so
 *  the panel's second run of this pass never clips the dot. */
const DOT_ID = "pin1dot_"
const isDot = (e: Cj): boolean => e.type === "pcb_silkscreen_path" && e.pcb_silkscreen_path_id?.includes(DOT_ID)

export interface NormalizeOptions {
  /** JLC 4-layer silkscreen min line width (mm). */
  minStroke?: number
  /** Min silk-edge → pad/hole-edge clearance for path clipping (mm). */
  clearance?: number
  /** Min clearance for placed refdes text boxes (mm). */
  textClearance?: number
  /** Polyline sampling step for clip (mm). */
  step?: number
  /** Max outward offset from component bounds when placing text (mm). */
  maxTextOffset?: number
  /** Refdes font size; raised to SILK_TEXT_FLOOR_FS when below it. */
  refdesFontSize?: number
  /** Keep each refdes's incoming size: the panel's input is each board's finished CAM output. */
  keepRefdesSize?: boolean
  /** The v3 rules: on for a board whose source asks (`boardSilkOutside`), or per element id on the
   *  panel, whose ids carry their instance's prefix. */
  outside?: boolean | ((id: string) => boolean)
}

/** A literal `key: value` in a board source's `<board pcbStyle>` (`value` a pattern), or undefined.
 *  Any other occurrence of the key throws, so a setting is never silently ignored. */
function boardStyle(source: string, key: string, value: string): string | undefined {
  const all = source.match(new RegExp(`\\b${key}\\b`, "g"))?.length ?? 0
  const m = source.match(new RegExp(`<board\\b[^>]*?\\b${key}\\s*:\\s*(["']?)(${value})(mm)?\\1\\s*[,}]`))
  if (all > (m ? 1 : 0)) throw new Error(`${key} must appear once, as a literal in <board pcbStyle> (found ${all})`)
  return m?.[2]
}
/** The board's `silkscreenFontSize` in mm (1.4, "1.4" or "1.4mm"), or undefined. */
export function boardSilkFontSize(source: string): number | undefined {
  const v = boardStyle(source, "silkscreenFontSize", "\\d*\\.?\\d+")
  return v === undefined ? undefined : Number(v)
}
/** True when the board sets `silkscreenTextPosition: "outside"` (see v3 above). */
export const boardSilkOutside = (source: string): boolean =>
  boardStyle(source, "silkscreenTextPosition", "outside") !== undefined

export interface NormalizeStats {
  strokesClamped: number
  pathsClipped: number
  pathsDropped: number
  /** silk TEXT elements whose font_size was raised to keep the stroke ≥ floor. */
  textStrokesClamped: number
  textMoved: number
  textDropped: number
  notes: string[]
  /**
   * FIXED (non-refdes) labels whose ink is inside JLC's 0.15 mm removal line of a
   * pad / plated-hole annulus, or its Danger floor of a drill barrel. HARD: the
   * export must fail. These are deliberate legends (board titles, "DANGER 230V",
   * polarity "+", pin numbers): CAM may neither clip them (it would destroy a
   * polarity mark) nor move them (it would move a mark off the feature it names),
   * so the only safe action is to stop and make a human resolve it. See the
   * fixed-label audit below. Pin-1 dots are audited the same way.
   */
  fixedLabelConflicts: string[]
  /** Same audit, [removal line, Good) band: reported, does not fail. */
  fixedLabelWarnings: string[]
  /** `<LetteringText>` manifests found — each becomes G36 fill in the gerber. */
  letteringTexts: number
  /** Preview outline strokes dropped so the G36 fill is not stacked on ink. */
  letteringStrokesDropped: number
  /**
   * HARD. A manifest whose preview strokes could not all be accounted for, or
   * whose ink lands on copper. Either one would ship silently wrong: an
   * unmatched stroke means the outline ALSO prints (letters bloat by half a
   * stroke all round), and a lettering glyph cannot be clipped off a pad the
   * way an ordinary silk path is — the fill is regenerated from the manifest
   * after clipping would have run, so a collision must be fixed in the source.
   */
  letteringFailures: string[]
}

interface Box { minx: number; maxx: number; miny: number; maxy: number }

interface PadOb { px: number; py: number; hw: number; hh: number; circ?: number; layer?: string }
// A hole obstacle is either a circle (circle=true, hw=hh=radius) or the AABB of
// a stadium/rect copper pad (circle=false). Both drill through every layer.
interface HoleOb { px: number; py: number; hw: number; hh: number; circle: boolean }

function padObstacle(p: Cj): PadOb {
  // polygon pads (e.g. TPSM82913 DRU package) carry world-coord `points`
  // and NO x/y — without this branch they become NaN boxes, and NaN
  // comparisons in boxesOverlap read as "overlaps everything" (found
  // 2026-07-07: every tape-adapter refdes was rejected by 8 phantom pads).
  if (p.shape === "polygon" && Array.isArray(p.points) && p.points.length >= 3) {
    const xs = p.points.map((q: Cj) => q.x)
    const ys = p.points.map((q: Cj) => q.y)
    const minx = Math.min(...xs), maxx = Math.max(...xs)
    const miny = Math.min(...ys), maxy = Math.max(...ys)
    return { px: (minx + maxx) / 2, py: (miny + maxy) / 2, hw: (maxx - minx) / 2, hh: (maxy - miny) / 2, layer: p.layer }
  }
  if (typeof p.radius === "number" && p.width == null) {
    return { px: p.x, py: p.y, hw: p.radius, hh: p.radius, circ: p.radius, layer: p.layer }
  }
  const w = p.width ?? (p.radius ? p.radius * 2 : 0.5)
  const h = p.height ?? (p.radius ? p.radius * 2 : 0.5)
  // rotated_rect / rotated_pill carry their size in the pad's own frame (read upright until
  // 2026-10-07, they let the amp card's K51 refdes print across a K52 land).
  const [hw, hh] = rotatedHalfExtents(w / 2, h / 2, p.ccw_rotation ?? 0)
  return { px: p.x, py: p.y, hw, hh, layer: p.layer }
}

/** AABB half-extents of a 2·hw0 × 2·hh0 rectangle rotated by `deg` degrees. */
function rotatedHalfExtents(hw0: number, hh0: number, deg: number): [number, number] {
  const r = (deg * Math.PI) / 180
  const c = Math.abs(Math.cos(r)), s = Math.abs(Math.sin(r))
  return [hw0 * c + hh0 * s, hw0 * s + hh0 * c]
}

/**
 * Copper obstacle for a plated hole or via. It is the COPPER (outer) extent —
 * not the drill — that gates silk clearance. circuit-json plated holes come in
 * several shapes (the pcb_plated_hole union):
 *   circle                          → outer_diameter
 *   oval / pill                     → outer_width × outer_height   (+ ccw_rotation)
 *   *_hole_with_rect_pad            → rect_pad_width × rect_pad_height (+ rect_ccw_rotation)
 * Vias are always circular (outer_diameter). A stadium/rounded-rect pad is
 * modelled by its axis-aligned bounding box — a superset of the real copper, so
 * clearance is never under-stated. Any shape we can't size FAILS CLOSED: emit a
 * generously-sized square (blocking silk in that area) and record a note, so a
 * mystery hole can never silently pass DFM (the RC1 phantom-r=0.25 bug).
 */
function holeObstacle(h: Cj, notes: string[]): HoleOb {
  // circular plated hole / via
  if (typeof h.outer_diameter === "number") {
    const r = h.outer_diameter / 2
    return { px: h.x, py: h.y, hw: r, hh: r, circle: true }
  }
  // stadium / oval / pill plated hole (J_USB shield holes are 1.5×1.2mm)
  if (typeof h.outer_width === "number" && typeof h.outer_height === "number") {
    const [hw, hh] = rotatedHalfExtents(h.outer_width / 2, h.outer_height / 2, h.ccw_rotation ?? 0)
    return { px: h.x, py: h.y, hw, hh, circle: false }
  }
  // hole-with-rectangular-pad variants (circular/pill/rotated_pill + rect pad)
  if (typeof h.rect_pad_width === "number" && typeof h.rect_pad_height === "number") {
    const rot = h.rect_ccw_rotation ?? h.ccw_rotation ?? 0
    const [hw, hh] = rotatedHalfExtents(h.rect_pad_width / 2, h.rect_pad_height / 2, rot)
    return { px: h.x, py: h.y, hw, hh, circle: false }
  }
  // FAIL CLOSED — unrecognized copper geometry. Block a conservative square
  // sized from the largest hint we can find (drill dims, padded for annulus),
  // and record it — never the old silent r=0.25 phantom.
  const dims = [h.outer_width, h.outer_height, h.hole_width, h.hole_height, h.hole_diameter, h.rect_pad_width, h.rect_pad_height]
    .filter((v) => typeof v === "number" && Number.isFinite(v)) as number[]
  const half = Math.max((dims.length ? Math.max(...dims) / 2 : 0) + 0.5, 1.0)
  const xs = Number.isFinite(h.x) ? h.x.toFixed(2) : "?"
  const ys = Number.isFinite(h.y) ? h.y.toFixed(2) : "?"
  notes.push(
    `plated hole ${h.pcb_plated_hole_id ?? "?"} at (${xs},${ys}) has unrecognized shape "${h.shape ?? "?"}" — blocked a ${(half * 2).toFixed(2)}mm square (fail-closed)`,
  )
  return { px: h.x, py: h.y, hw: half, hh: half, circle: false }
}

/** Distance from a point to the nearest pad/hole edge (negative = inside). */
function nearestObstacleDist(x: number, y: number, pads: PadOb[], holes: HoleOb[]): number {
  let best = Infinity
  for (const o of pads) {
    let d: number
    if (o.circ != null) {
      d = Math.hypot(x - o.px, y - o.py) - o.circ
    } else {
      const dx = Math.max(Math.abs(x - o.px) - o.hw, 0)
      const dy = Math.max(Math.abs(y - o.py) - o.hh, 0)
      d = dx === 0 && dy === 0 ? -Math.min(o.hw - Math.abs(x - o.px), o.hh - Math.abs(y - o.py)) : Math.hypot(dx, dy)
    }
    if (d < best) best = d
  }
  for (const o of holes) {
    let d: number
    if (o.circle) {
      d = Math.hypot(x - o.px, y - o.py) - o.hw
    } else {
      // stadium/rect copper → rectangular (bbox) distance; over-blocks the
      // rounded corners a stadium doesn't fill, which is the safe direction.
      const dx = Math.max(Math.abs(x - o.px) - o.hw, 0)
      const dy = Math.max(Math.abs(y - o.py) - o.hh, 0)
      d = dx === 0 && dy === 0 ? -Math.min(o.hw - Math.abs(x - o.px), o.hh - Math.abs(y - o.py)) : Math.hypot(dx, dy)
    }
    if (d < best) best = d
  }
  return best
}

/** Placement ties (a box exactly a clearance away, on the 0.1 mm candidate lattice) are decided
 *  with this margin, so they resolve the same wherever the board sits on the panel. */
const TIE_MM = 1e-9
function boxesOverlap(a: Box, b: Box): boolean {
  return !(a.maxx < b.minx + TIE_MM || a.minx > b.maxx - TIE_MM || a.maxy < b.miny + TIE_MM || a.miny > b.maxy - TIE_MM)
}
function expand(b: Box, m: number): Box {
  return { minx: b.minx - m, maxx: b.maxx + m, miny: b.miny - m, maxy: b.maxy + m }
}

/** circuit-json-to-gerber's renderVectorText draws glyphs at this fraction of font_size (its CAP_HEIGHT_SCALE). */
const WRITER_GLYPH_SCALE = 0.7
/** The stroke the writer gives a silk shape that sets none (its DEFAULT_STROKE_WIDTH). */
const WRITER_DEFAULT_SILK_STROKE = 0.1

const glyphStrokes = lineAlphabet as Record<string, SilkSeg[]>

/** Ink height per mm of font size of the shortest capital or digit, as the writer draws it. */
const shortestCapitalInkPerFs = Math.min(
  ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789".split("").map((ch) => {
    const ys = glyphStrokes[ch]!.flatMap((s) => [s.y1, s.y2])
    return (Math.max(...ys) - Math.min(...ys)) * WRITER_GLYPH_SCALE + strokeWidthRatio
  }),
)

/** The smallest font size, in 0.05 mm steps, whose glyph stroke and capital ink height both meet
 *  JLC's minimums. Refdes are raised to it and so are fixed labels authored below it. */
export const SILK_TEXT_FLOOR_FS =
  Math.ceil(
    Math.max(JLC.silkStrokeFloorMm / strokeWidthRatio, JLC.silkTextHeightFloorMm / shortestCapitalInkPerFs) * 20 - 1e-9,
  ) / 20

/** The writer's horizontal advance for one character. */
const glyphAdvance = (ch: string, fontSize: number): number =>
  fontSize * (ch === " " ? spaceWidthRatio : (glyphAdvanceRatio[ch] ?? glyphWidthRatio))

/**
 * True ink extent of a pcb_silkscreen_text: the bounding box of `silkTextStrokes`,
 * inflated by the stroke half-width. Pinned to the installed writer within 0.01mm
 * by normalize-silkscreen.test.ts.
 * Returns the ink-box CENTRE offset from the anchor (dx,dy) and half-extents (hw,hh).
 */
export function silkTextExtent(e: Cj): { dx: number; dy: number; hw: number; hh: number } {
  const { segs, strokeHalf, nominal } = silkTextStrokes(e)
  if (segs.length === 0) return nominal
  let minx = Infinity, maxx = -Infinity, miny = Infinity, maxy = -Infinity
  for (const s of segs) {
    minx = Math.min(minx, s.x1, s.x2); maxx = Math.max(maxx, s.x1, s.x2)
    miny = Math.min(miny, s.y1, s.y2); maxy = Math.max(maxy, s.y1, s.y2)
  }
  minx -= strokeHalf; maxx += strokeHalf; miny -= strokeHalf; maxy += strokeHalf
  return { dx: (minx + maxx) / 2, dy: (miny + maxy) / 2, hw: (maxx - minx) / 2, hh: (maxy - miny) / 2 }
}

export interface SilkSeg { x1: number; y1: number; x2: number; y2: number }

/**
 * The glyph stroke segments the writer draws, in the ANCHOR frame, plus the
 * stroke half-width. It replays circuit-json-to-gerber's renderVectorText: glyphs
 * from `lineAlphabet` at font_size × WRITER_GLYPH_SCALE, advances and stroke from
 * the alphabet's ratios at the full font_size, the anchor_alignment offset, then
 * rotation and bottom-layer mirroring about the nominal block centre.
 * `silkTextExtent` is the AABB of these, and the fixed-label clearance audit
 * samples them directly, so the placer's model and the audit's ink cannot drift.
 * `nominal` is the advance-box fallback for glyphless text (empty / all-space).
 */
export function silkTextStrokes(e: Cj): {
  segs: SilkSeg[]
  strokeHalf: number
  nominal: { dx: number; dy: number; hw: number; hh: number }
} {
  const rawFs: number = e.font_size ?? 1
  const fontSize = rawFs * WRITER_GLYPH_SCALE
  const letterSpacing = rawFs * letterSpacingRatio
  const text: string = e.text ?? ""
  const chars = text.split("")
  const textWidth =
    chars.reduce((w, ch) => w + glyphAdvance(ch, rawFs), 0) + Math.max(0, chars.length - 1) * letterSpacing
  const textHeight = fontSize
  const side = e.anchor_side
  const align: string =
    e.anchor_alignment ??
    (side === "top"
      ? "top_center"
      : side === "bottom"
        ? "bottom_center"
        : side === "left"
          ? "center_left"
          : side === "right"
            ? "center_right"
            : "center")
  let ix = 0
  let iy = 0
  switch (align) {
    case "top_left": break
    case "top_center": ix = -textWidth / 2; break
    case "top_right": ix = -textWidth; break
    case "center_right": iy = -textHeight / 2; break
    case "center_left": ix = -textWidth; iy = -textHeight / 2; break
    case "bottom_left": iy = -textHeight; break
    case "bottom_center": ix = -textWidth / 2; iy = -textHeight; break
    case "bottom_right": ix = -textWidth; iy = -textHeight; break
    default: ix = -textWidth / 2; iy = -textHeight / 2; break
  }
  // work in the anchor frame (anchor at origin): initialX/Y are the renderer's
  // post-alignment start, cx/cy the nominal block centre the transform pivots on
  const initialX = ix
  const initialY = iy
  const cx = initialX + textWidth / 2
  const cy = initialY + textHeight / 2
  let rotation = e.ccw_rotation ?? 0
  const shouldMirror = e.is_mirrored !== undefined ? e.is_mirrored : e.layer === "bottom"
  if (shouldMirror) rotation = -rotation
  const rad = (rotation * Math.PI) / 180
  const cos = Math.cos(rad), sin = Math.sin(rad)
  const tf = (x: number, y: number): [number, number] => {
    const px = x - cx, py = y - cy
    let rx = px * cos - py * sin
    const ry = px * sin + py * cos
    if (shouldMirror) rx = -rx
    return [rx + cx, ry + cy]
  }

  const segs: SilkSeg[] = []
  let anchoredX = initialX
  const anchoredY = initialY
  for (const ch of text) {
    for (const p of glyphStrokes[ch] ?? []) {
      const [x1, y1] = tf(anchoredX + p.x1 * fontSize, anchoredY + p.y1 * fontSize)
      const [x2, y2] = tf(anchoredX + p.x2 * fontSize, anchoredY + p.y2 * fontSize)
      segs.push({ x1, y1, x2, y2 })
    }
    anchoredX += glyphAdvance(ch, rawFs) + letterSpacing
  }

  const strokeHalf = (rawFs * strokeWidthRatio) / 2
  const hw0 = textWidth / 2
  const hh0 = textHeight / 2
  return {
    segs,
    strokeHalf,
    // empty / all-space / glyphless text: the nominal advance box
    nominal: {
      dx: ix + hw0,
      dy: iy + hh0,
      hw: Math.abs(cos) * hw0 + Math.abs(sin) * hh0 + strokeHalf,
      hh: Math.abs(sin) * hw0 + Math.abs(cos) * hh0 + strokeHalf,
    },
  }
}

export function normalizeSilkscreen(circuitJson: Cj[], opts: NormalizeOptions = {}): {
  circuitJson: Cj[]
  stats: NormalizeStats
} {
  const MIN_STROKE = opts.minStroke ?? 0.2 // JLC min is 0.15 (="warning"); ≥0.2 = "good"
  const CLEAR = opts.clearance ?? 0.25 // path-clip clearance → clipped strokes land ≥0.21 "good"
  const TEXT_CLEAR = opts.textClearance ?? 0.25 // silk-to-pad "good" zone with margin
  const STEP = opts.step ?? 0.05
  const MAX_OFFSET = opts.maxTextOffset ?? 3.0
  const EDGE_MARGIN = 0.3
  const MIN_TEXT_FS = SILK_TEXT_FLOOR_FS
  const REFDES_FS = Math.max(opts.refdesFontSize ?? MIN_TEXT_FS, MIN_TEXT_FS)
  const outside = (id?: string) => (typeof opts.outside === "function" ? opts.outside(id ?? "") : !!opts.outside)

  const stats: NormalizeStats = {
    strokesClamped: 0,
    pathsClipped: 0,
    pathsDropped: 0,
    textStrokesClamped: 0,
    textMoved: 0,
    textDropped: 0,
    notes: [],
    fixedLabelConflicts: [],
    fixedLabelWarnings: [],
    letteringTexts: 0,
    letteringStrokesDropped: 0,
    letteringFailures: [],
  }

  // ---- 0: lettering preview strokes dropped (the fill replaces them) ----
  // `<LetteringText>` emits its exact outline contours as silkscreenpaths for
  // the circuit-json preview, plus a manifest. The SHIPPED ink is a G36 region
  // written straight into the gerber by `fillLetteringSilk` below, so these
  // strokes must go: the 0.20 aperture is CENTRED on the contour, so keeping
  // them would print every letter half a stroke fatter all round (spec
  // Amendment 2's "no ink stacking" rule). Matching is by exact emitted
  // coordinates — regenerating from the manifest's own anchor_position, which
  // carries the same group/panel translation the routes carry, so the two
  // agree exactly instead of by tolerance.
  const letteringExpect = new Map<string, string>() // routeKey → label
  const letteringOutstanding = new Map<string, number>() // routeKey → count still to drop
  for (const spec of readLetteringManifests(circuitJson)) {
    stats.letteringTexts++
    const label = `"${spec.text}" (${spec.layer ?? "top"}, cap ${spec.cap}) at (${spec.x.toFixed(3)}, ${spec.y.toFixed(3)})`
    for (const ring of letteringOutlineRings(spec)) {
      const key = routeKey(ring.map(([x, y]) => ({ x, y })))
      letteringExpect.set(key, label)
      letteringOutstanding.set(key, (letteringOutstanding.get(key) ?? 0) + 1)
    }
  }

  // Non-finite guard: an obstacle with NaN coords would "overlap everything"
  // in boxesOverlap (all NaN comparisons false → negated to true). Dropping it is
  // correct, but a SILENT drop means silk clearance is never checked against that
  // pad/hole — the DFM equivalent of a fail-open. Every drop is recorded as a note
  // (fail-closed: the rejection is visible in the pass's returned stats).
  const finite = (o: { px: number; py: number }) => Number.isFinite(o.px) && Number.isFinite(o.py)
  const keepFinite = (o: { px: number; py: number }, id: string, kind: string): boolean => {
    if (finite(o)) return true
    stats.notes.push(`${kind} ${id} dropped from silk-clearance: non-finite obstacle coords (px=${o.px}, py=${o.py}) — silk NOT checked against it (fail-closed)`)
    return false
  }
  const allPads: PadOb[] = []
  for (const e of circuitJson)
    if (e.type === "pcb_smtpad") {
      const o = padObstacle(e)
      if (keepFinite(o, e.pcb_smtpad_id ?? "?", "pcb_smtpad")) allPads.push(o)
    }
  // Holes = plated holes AND vias — both are drilled copper on every layer.
  const holes: HoleOb[] = []
  for (const e of [
    ...circuitJson.filter((e) => e.type === "pcb_plated_hole"),
    ...circuitJson.filter((e) => e.type === "pcb_via"),
  ]) {
    const o = holeObstacle(e, stats.notes)
    if (keepFinite(o, e.pcb_plated_hole_id ?? e.pcb_via_id ?? "?", e.type)) holes.push(o)
  }
  // UNPLATED holes belong here too. The set is described as "drilled copper"
  // because it started life copper-scoped, but what it actually gates is SILK,
  // and ink must not print into a drilled hole whether or not the barrel is
  // plated — check:fabdfm's silk-over-hole scan has said so since 2026-08-03
  // (JLCDFM round-4, PSC5), when it was extended to via AND NPTH drills at the
  // 0.15 mm floor. This pass was never extended to match, so the CAM could emit
  // silk the gate then hard-fails. Found live 2026-08-24 by J1: the TE
  // MATE-N-LOK's Ø3.18 nylon locating boss is the fleet's first component-owned
  // NPTH sitting OUTSIDE its part's pad span, and both the placed "J1" refdes
  // and the footprint's own body outline landed in it (8 hard findings across
  // power-supply + panel). There is no copper extent to use for an NPTH, so the
  // obstacle IS the drill.
  for (const e of circuitJson) {
    if (e.type !== "pcb_hole") continue
    const w = (e as any).hole_width, h = (e as any).hole_height
    let o: HoleOb | null = null
    if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
      const [hw, hh] = rotatedHalfExtents(w / 2, h / 2, (e as any).ccw_rotation ?? 0)
      o = { px: (e as any).x, py: (e as any).y, hw, hh, circle: false }
    } else if (Number.isFinite((e as any).hole_diameter) && (e as any).hole_diameter > 0) {
      const r = (e as any).hole_diameter / 2
      o = { px: (e as any).x, py: (e as any).y, hw: r, hh: r, circle: true }
    } else {
      stats.notes.push(
        `pcb_hole ${(e as any).pcb_hole_id ?? "?"} has no sizable drill — excluded from silk obstacles (fail-open noted)`,
      )
      continue
    }
    if (keepFinite(o, (e as any).pcb_hole_id ?? "?", "pcb_hole")) holes.push(o)
  }

  // Board bboxes for edge containment (outline polygon if present). A merged
  // panel circuit json carries one pcb_board per instance — a refdes candidate
  // must land fully inside SOME board (boxes are disjoint, so this equals "its
  // own board"). Single-board case: identical to the old single-box behavior.
  const boardBoxes: Box[] = []
  for (const board of circuitJson.filter((e) => e.type === "pcb_board")) {
    if (Array.isArray(board.outline) && board.outline.length >= 3) {
      boardBoxes.push({
        minx: Math.min(...board.outline.map((p: Cj) => p.x)),
        maxx: Math.max(...board.outline.map((p: Cj) => p.x)),
        miny: Math.min(...board.outline.map((p: Cj) => p.y)),
        maxy: Math.max(...board.outline.map((p: Cj) => p.y)),
      })
    } else if (board.width && board.height) {
      const cx = board.center?.x ?? 0
      const cy = board.center?.y ?? 0
      boardBoxes.push({ minx: cx - board.width / 2, maxx: cx + board.width / 2, miny: cy - board.height / 2, maxy: cy + board.height / 2 })
    }
  }
  const insideSomeBoard = (tb: Box): boolean =>
    boardBoxes.length === 0 ||
    boardBoxes.some(
      (bb) =>
        tb.minx >= bb.minx + EDGE_MARGIN - TIE_MM &&
        tb.maxx <= bb.maxx - EDGE_MARGIN + TIE_MM &&
        tb.miny >= bb.miny + EDGE_MARGIN - TIE_MM &&
        tb.maxy <= bb.maxy - EDGE_MARGIN + TIE_MM,
    )

  // ---- 0b: silk circles become the 48-gon paths the writer would stroke ----
  // A ring is then clamped, clipped and seen by the placer like any outline. A
  // dot (filled, or its stroke covering its diameter) keeps its ink exactly but is
  // marked, so it is never clipped and is audited and avoided as a hard obstacle.
  const nameOf = (pcbId?: string): string => {
    const sc = circuitJson.find((s) => s.type === "pcb_component" && s.pcb_component_id === pcbId)?.source_component_id
    return circuitJson.find((s) => s.type === "source_component" && s.source_component_id === sc)?.name ?? "board"
  }
  const circleRoute = (c: { x: number; y: number }, r: number) =>
    Array.from({ length: 49 }, (_, k) => ({ x: c.x + r * Math.cos((2 * Math.PI * k) / 48), y: c.y + r * Math.sin((2 * Math.PI * k) / 48) }))
  const silk = circuitJson.map((e): Cj => {
    if (e.type !== "pcb_silkscreen_circle") return e
    const s: number = e.stroke_width ?? WRITER_DEFAULT_SILK_STROKE
    const path = { type: "pcb_silkscreen_path", pcb_component_id: e.pcb_component_id, layer: e.layer ?? "top" }
    if (e.is_filled === true || s >= 2 * e.radius) {
      // a filled circle with a thin stroke inks out to R: one stroke R wide on the R/2 circle
      const R = e.radius + s / 2, w = Math.max(s, R)
      return { ...path, pcb_silkscreen_path_id: `${DOT_ID}${e.pcb_silkscreen_circle_id}`, stroke_width: w, route: circleRoute(e.center, w === s ? e.radius : R / 2) }
    }
    stats.notes.push(`silk ring on ${nameOf(e.pcb_component_id)} (r ${e.radius}, stroke ${s}) drawn as a path`)
    return { ...path, pcb_silkscreen_path_id: e.pcb_silkscreen_circle_id, stroke_width: s, route: circleRoute(e.center, e.radius) }
  })

  // ---- 1: clamp stroke, clip paths off pads/holes (v1 behavior, wider CLEAR) ----
  const out: Cj[] = []
  for (const e of silk) {
    if (e.type !== "pcb_silkscreen_path" || isDot(e)) {
      out.push(e)
      continue
    }
    if (e.stroke_width < MIN_STROKE) {
      e.stroke_width = MIN_STROKE
      stats.strokesClamped++
    }
    const half = e.stroke_width / 2
    const route: { x: number; y: number }[] = e.route ?? []
    if (route.length < 2) {
      out.push(e)
      continue
    }
    // silk exists per side: only same-side pads block it; holes block both sides
    const sidePads = allPads.filter((p) => !p.layer || p.layer === e.layer)
    const psLabel = letteringExpect.get(routeKey(route))
    // CLEAR is an INK-EDGE target (0.25 → clipped strokes land ≥0.21 "good"), so
    // a stroked path is measured on its CENTRELINE at CLEAR + half. A lettering
    // preview stroke is DROPPED below and never reaches the board: what ships is
    // the exact contour written as a G36 fill, whose boundary IS the ink edge.
    // Adding `half` there would reject 0.10 mm of ink that does not exist — it
    // is the same preview-vs-shipped inflation the amplifier's silk audit
    // reconciled (0.117 preview / 0.217 shipped). Measured live 2026-08-12: it
    // failed all 8 preamplifier pin names at 0.332–0.339 mm against a 0.35 mm
    // trip, when the shipped contour clears the fingers by 0.332 — comfortably
    // over CLEAR and over check:fabdfm's 0.21 "good" floor.
    const clearNeeded = psLabel !== undefined ? CLEAR : CLEAR + half
    const blockedAt = (x: number, y: number) => nearestObstacleDist(x, y, sidePads, holes) < clearNeeded
    let anyBlocked = false
    for (let i = 0; i + 1 < route.length && !anyBlocked; i++) {
      const a = route[i], b = route[i + 1]
      const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / STEP))
      for (let k = 0; k <= n; k++) {
        const t = k / n
        if (blockedAt(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t)) { anyBlocked = true; break }
      }
    }
    // Lettering preview stroke: never clipped, never shipped — dropped here so
    // the regenerated G36 fill is the only ink. Clipping is not an option (it
    // would carve a letterform the way it once destroyed PSC5's "+"), so a
    // collision with copper is reported HARD for the board source to fix.
    if (psLabel !== undefined) {
      const left = letteringOutstanding.get(routeKey(route)) ?? 0
      if (left > 0) letteringOutstanding.set(routeKey(route), left - 1)
      if (anyBlocked)
        stats.letteringFailures.push(
          `Lettering text ${psLabel} has a glyph contour within ${CLEAR}mm of a pad or hole — CAM may not clip a letterform, so move the text in the board source.`,
        )
      stats.letteringStrokesDropped++
      continue
    }
    if (!anyBlocked) {
      out.push(e)
      continue
    }
    const subPaths: { x: number; y: number }[][] = []
    let cur: { x: number; y: number }[] = []
    // v3: a clipped run under 0.5 mm prints as a speck, so it goes
    const minRun = outside(e.pcb_silkscreen_path_id) ? 0.5 : 0
    const flush = () => {
      const len = cur.reduce((s, p, i) => (i ? s + Math.hypot(p.x - cur[i - 1]!.x, p.y - cur[i - 1]!.y) : 0), 0)
      if (cur.length >= 2 && len >= minRun) subPaths.push(cur)
      cur = []
    }
    const pushSample = (x: number, y: number) => {
      if (blockedAt(x, y)) flush()
      else cur.push({ x, y })
    }
    for (let i = 0; i + 1 < route.length; i++) {
      const a = route[i], b = route[i + 1]
      const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / STEP))
      for (let k = 0; k <= n; k++) {
        const t = k / n
        pushSample(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t)
      }
    }
    flush()
    if (subPaths.length === 0) {
      stats.pathsDropped++
      continue
    }
    stats.pathsClipped++
    subPaths.forEach((sp, idx) => {
      out.push({
        ...e,
        pcb_silkscreen_path_id: `${e.pcb_silkscreen_path_id ?? "silk"}_clip${idx}`,
        route: sp,
      })
    })
  }

  // Fail closed on any manifest stroke we did not find. A miss means the source
  // and the regenerated geometry disagree (a rotated parent group, an edited
  // glyph table, a hand-written manifest) — and the consequence is silent: the
  // fill gets written anyway and the unmatched outline prints on top of it.
  //
  // PANEL EXEMPTION (2026-08-12): build-panel.ts merges the boards' POST-CAM
  // fab.circuit.json, in which this very pass already dropped every preview
  // stroke. The manifests survive the merge (translated with the geometry) so
  // the fill still regenerates correctly, but there is by construction nothing
  // left to match — the panel reports 122 manifests and 0 strokes. The harm the
  // guard names ("the unmatched outline prints on top of it") cannot occur when
  // no outline exists, so demanding a match there is a false positive. The
  // discriminator is all-or-nothing: a genuine geometry disagreement misses SOME
  // strokes while others match, whereas a post-CAM input matches NONE.
  const postCam = stats.letteringTexts > 0 && stats.letteringStrokesDropped === 0
  if (postCam)
    stats.notes.push(
      `lettering: input is already CAM-normalized (${stats.letteringTexts} manifest(s), 0 preview strokes present) — stroke accounting skipped, fill regenerated from the manifests.`,
    )
  else
    for (const [key, left] of letteringOutstanding)
      if (left > 0)
        stats.letteringFailures.push(
          `Lettering text ${letteringExpect.get(key)}: ${left} regenerated outline contour(s) had no matching silkscreenpath in the build — the manifest and the emitted geometry disagree, so the fill cannot replace the strokes.`,
        )

  const componentNames = new Set(
    circuitJson.filter((e) => e.type === "source_component").map((e) => e.name),
  )

  // ---- 1b: raise FIXED-label text to the JLC text floor ----
  // Runs BEFORE any silkTextExtent measurement below, so the (now bolder+larger)
  // clamped glyph is reflected in every obstacle box and placement clearance —
  // stroke grows with font_size and silkTextExtent reads font_size, so truth is
  // preserved automatically. Refdes are re-sized to REFDES_FS (≥ MIN_TEXT_FS) in
  // section 2, so we only backstop FIXED labels authored below the floor here.
  for (const e of out) {
    if (e.type !== "pcb_silkscreen_text") continue
    if (componentNames.has(e.text) && e.pcb_component_id) continue // refdes → section 2
    if ((e.font_size ?? 1) < MIN_TEXT_FS) {
      e.font_size = MIN_TEXT_FS
      stats.textStrokesClamped++
    }
  }

  // ---- 1c: FIXED-label clearance audit (fail-closed) ----
  // The third silk class. Paths get clipped, refdes get re-placed or dropped —
  // but a fixed label was only ever stroke-clamped, so NOTHING measured it
  // against copper. That gap shipped the 2026-08-04 blocker: a board-geometry
  // change slid C60's pin-2 barrel under the static "pre-amplifier" title and the
  // collision reached the gerber, where only check:fabdfm (reading emitted ink,
  // and naming coordinates rather than legends) could see it.
  //
  // We cannot auto-resolve: clipping would destroy polarity / pin-1 marks (the
  // exact reason those are TEXT and not paths), and moving would slide a mark
  // off the feature it names. So this AUDITS and FAILS CLOSED, computed from
  // design intent and naming the label: hard inside JLC's 0.15 mm removal line
  // (check:fabdfm's Danger is 0.13, but a deleted polarity mark is the fault),
  // warning below Good, and hard at check:fabdfm's drill-barrel floor.
  const dotBoxes: { box: Box; layer: string }[] = []
  {
    // Copper obstacles here are same-side pads + PLATED-HOLE annuli only — via
    // annuli are excluded, matching check:fabdfm (a tented via's annulus under
    // ink is cosmetic; its BARREL is caught by the drill set below). Using the
    // section-1 `holes` set, which includes via copper, would make this audit
    // strictly stricter than the gate it is meant to pre-empt.
    const platedCu: HoleOb[] = []
    for (const e of circuitJson)
      if (e.type === "pcb_plated_hole") {
        const o = holeObstacle(e, stats.notes)
        if (finite(o)) platedCu.push(o)
      }
    const drillObs: HoleOb[] = []
    for (const e of circuitJson) {
      if (e.type !== "pcb_plated_hole" && e.type !== "pcb_via" && e.type !== "pcb_hole") continue
      const w = e.hole_width, h = e.hole_height
      if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
        const [hw, hh] = rotatedHalfExtents(w / 2, h / 2, e.ccw_rotation ?? 0)
        drillObs.push({ px: e.x, py: e.y, hw, hh, circle: false })
      } else if (Number.isFinite(e.hole_diameter) && e.hole_diameter > 0) {
        const r = e.hole_diameter / 2
        const sq = (e.hole_shape ?? e.shape) === "square" || (e.hole_shape ?? e.shape) === "rect"
        drillObs.push({ px: e.x, py: e.y, hw: r, hh: r, circle: !sq })
      } else {
        stats.notes.push(`${e.type} ${e.pcb_plated_hole_id ?? e.pcb_via_id ?? e.pcb_hole_id ?? "?"} has no sizable drill — excluded from the fixed-label audit (fail-open noted)`)
        continue
      }
      if (!finite(drillObs[drillObs.length - 1])) drillObs.pop()
    }
    for (const e of out) {
      if (e.type !== "pcb_silkscreen_text") continue
      if (componentNames.has(e.text) && e.pcb_component_id) continue // refdes → section 2
      const { segs, strokeHalf } = silkTextStrokes(e)
      if (!segs.length) continue
      const a = e.anchor_position ?? { x: e.x ?? 0, y: e.y ?? 0 }
      if (!Number.isFinite(a.x) || !Number.isFinite(a.y)) continue
      const layer = e.layer ?? "top"
      const sidePads = allPads.filter((p) => !p.layer || p.layer === layer)
      let cu = { d: Infinity, x: 0, y: 0 }
      let dr = { d: Infinity, x: 0, y: 0 }
      for (const s of segs) {
        const n = Math.max(1, Math.ceil(Math.hypot(s.x2 - s.x1, s.y2 - s.y1) / STEP))
        for (let k = 0; k <= n; k++) {
          const t = k / n
          const x = a.x + s.x1 + (s.x2 - s.x1) * t
          const y = a.y + s.y1 + (s.y2 - s.y1) * t
          const dc = nearestObstacleDist(x, y, sidePads, platedCu) - strokeHalf
          if (dc < cu.d) cu = { d: dc, x, y }
          const dd = nearestObstacleDist(x, y, [], drillObs) - strokeHalf
          if (dd < dr.d) dr = { d: dd, x, y }
        }
      }
      const where = (v: { x: number; y: number }) => `(${v.x.toFixed(3)}, ${v.y.toFixed(3)})`
      if (cu.d < JLC.silkRemovedWithinMm)
        stats.fixedLabelConflicts.push(`fixed label "${e.text}" (${layer}, fs ${e.font_size}) ink is ${cu.d.toFixed(4)}mm from exposed copper at ${where(cu)}, inside the ${JLC.silkRemovedWithinMm}mm where JLC deletes silk. CAM must not clip or move a deliberate label; move it in the board source.`)
      else if (cu.d < JLC.silkToPadGoodMm)
        stats.fixedLabelWarnings.push(`fixed label "${e.text}" ${cu.d.toFixed(4)}mm from copper at ${where(cu)} (below Good ${JLC.silkToPadGoodMm}mm)`)
      if (dr.d < JLC.silkToHoleFloorMm)
        stats.fixedLabelConflicts.push(`fixed label "${e.text}" (${layer}, fs ${e.font_size}) ink is ${dr.d.toFixed(4)}mm from a DRILL BARREL at ${where(dr)} — JLC Danger (<${JLC.silkToHoleFloorMm}mm). Ink over a barrel smears; move the label in the board source.`)
    }
    // Pin-1 dots are never clipped or moved either: fail at JLC's removal line,
    // warn inside CLEAR. Disc ink: the gap is the centre's distance less its radius.
    for (const e of out) {
      if (!isDot(e)) continue
      const xs = e.route.map((p: Cj) => p.x), ys = e.route.map((p: Cj) => p.y), h = e.stroke_width / 2
      const box: Box = { minx: Math.min(...xs) - h, maxx: Math.max(...xs) + h, miny: Math.min(...ys) - h, maxy: Math.max(...ys) + h }
      const cx = (box.minx + box.maxx) / 2, cy = (box.miny + box.maxy) / 2, layer = e.layer ?? "top"
      const sidePads = allPads.filter((p) => !p.layer || p.layer === layer)
      const d = nearestObstacleDist(cx, cy, sidePads, [...platedCu, ...drillObs]) - (box.maxx - box.minx) / 2
      const what = `pin-1 dot on ${nameOf(e.pcb_component_id)} at (${cx.toFixed(3)}, ${cy.toFixed(3)}): ink ${d.toFixed(4)}mm from a pad or hole`
      if (d < JLC.silkRemovedWithinMm)
        stats.fixedLabelConflicts.push(`${what}, inside the ${JLC.silkRemovedWithinMm}mm where JLC deletes silk. Move the dot in the board source.`)
      else if (d < CLEAR) stats.fixedLabelWarnings.push(`${what} (below the ${CLEAR}mm target)`)
      dotBoxes.push({ box, layer })
    }
  }

  // ---- 2: component-anchored refdes placement ----
  //
  // MARK* copper identity marks (`<CopperMark>`, spec 2026-08-11 §4/§6) MUST BE
  // EXCLUDED from any future refdes SYNTHESIS. No code change is needed today:
  // this placer only relocates texts that already exist, the mark's footprint
  // emits none, and its name is never a `componentNames` hit because nothing
  // prints it. The Tier-1 audit fix (2026-08-10 silk audit: "synthesize missing
  // refdes … skip zero-pad pseudo-parts") WOULD invent one — printing "MARK1"
  // beside the drawing-number etch, which is both meaningless to a builder and
  // a second typographic voice next to the artwork. Skip components whose name
  // starts with MARK_NAME_PREFIX (exported from ./normalize-paste, the same key
  // the paste + assembly exclusions use) alongside the zero-pad skip.
  //
  // Their pads DO belong in the obstacle sets below, and already are: a mark is
  // a normal pcb_component with polygon smtpads, so refdes candidates clear it
  // like any other copper — which is what we want, since the marks are
  // mask-opened and silk over them would be a silk-on-pad finding.
  const pcbCompById = new Map<string, Cj>()
  for (const e of out) {
    if (e.type === "pcb_component") pcbCompById.set(e.pcb_component_id, e)
  }

  // Component bounds: its pads + plated holes + its own silk paths.
  const boundsByComp = new Map<string, Box>()
  const growBox = (id: string, x: number, y: number, hw = 0, hh = 0) => {
    const b = boundsByComp.get(id)
    if (!b) {
      boundsByComp.set(id, { minx: x - hw, maxx: x + hw, miny: y - hh, maxy: y + hh })
    } else {
      b.minx = Math.min(b.minx, x - hw)
      b.maxx = Math.max(b.maxx, x + hw)
      b.miny = Math.min(b.miny, y - hh)
      b.maxy = Math.max(b.maxy, y + hh)
    }
  }
  const scratchNotes: string[] = [] // bounds pass: obstacles already noted above
  for (const e of out) {
    if (!e.pcb_component_id) continue
    if (e.type === "pcb_smtpad") {
      const o = padObstacle(e)
      growBox(e.pcb_component_id, o.px, o.py, o.hw, o.hh)
    } else if (e.type === "pcb_plated_hole") {
      const o = holeObstacle(e, scratchNotes)
      growBox(e.pcb_component_id, o.px, o.py, o.hw, o.hh)
    } else if (e.type === "pcb_silkscreen_path") {
      for (const p of e.route ?? []) growBox(e.pcb_component_id, p.x, p.y, (e.stroke_width ?? 0.2) / 2, (e.stroke_width ?? 0.2) / 2)
    }
  }

  // Silk path segment AABBs per layer (soft obstacles for text).
  const pathBoxes: { box: Box; layer: string }[] = []
  for (const e of out) {
    if (e.type !== "pcb_silkscreen_path") continue
    const half = (e.stroke_width ?? 0.2) / 2
    const r: { x: number; y: number }[] = e.route ?? []
    for (let i = 0; i + 1 < r.length; i++) {
      pathBoxes.push({
        box: {
          minx: Math.min(r[i].x, r[i + 1].x) - half,
          maxx: Math.max(r[i].x, r[i + 1].x) + half,
          miny: Math.min(r[i].y, r[i + 1].y) - half,
          maxy: Math.max(r[i].y, r[i + 1].y) + half,
        },
        layer: e.layer,
      })
    }
  }

  const texts = out.filter((e) => e.type === "pcb_silkscreen_text")
  const refdes = texts
    .filter((e) => componentNames.has(e.text) && e.pcb_component_id)
    .sort((a, b) => String(a.text).localeCompare(String(b.text)))
  // Fixed (non-refdes) texts are hard obstacles from the start.
  const placedBoxes: { box: Box; layer: string }[] = texts
    .filter((e) => !(componentNames.has(e.text) && e.pcb_component_id))
    .map((e) => {
      const ext = silkTextExtent(e)
      const a = e.anchor_position ?? { x: e.x ?? 0, y: e.y ?? 0 }
      return {
        box: {
          minx: a.x + ext.dx - ext.hw, maxx: a.x + ext.dx + ext.hw,
          miny: a.y + ext.dy - ext.hh, maxy: a.y + ext.dy + ext.hh,
        },
        layer: e.layer,
      }
    })

  // Lettering ink is a HARD obstacle too: it is authored silk, and before the
  // outline-lettering conversion these labels WERE `pcb_silkscreen_text` and so were
  // already in `placedBoxes`. They are invisible to every other obstacle set
  // here: the preview strokes were dropped in stage 0 (never reaching
  // `pathBoxes`) and the shipped ink is a G36 fill painted later from a
  // `pcb_fabrication_note_text` manifest, so it is never a silkscreen_text.
  // Without this the placer treats the whole authored layer as free space and
  // prints refdes across it — measured 2026-08-12 before the fix: 9 ink-on-ink
  // overlaps fleet-wide, including 5 of the preamplifier's 8 edge-finger pin
  // numerals and the amplifier's pin-1 "IN" label.
  // Geometry comes from `letteringFillPieces` — the SHIPPED fill in WORLD
  // coords (anchor, rotation and bottom-mirror already applied), i.e. the same
  // oracle the gerber stage paints from, never a second implementation. One box
  // per text is the granularity `placedBoxes` uses for a fixed label.
  for (const spec of readLetteringManifests(circuitJson)) {
    let b: Box | null = null
    for (const piece of letteringFillPieces(spec)) {
      const r = ringBox(piece.outer)
      b = b
        ? { minx: Math.min(b.minx, r.minX), maxx: Math.max(b.maxx, r.maxX), miny: Math.min(b.miny, r.minY), maxy: Math.max(b.maxy, r.maxY) }
        : { minx: r.minX, maxx: r.maxX, miny: r.minY, maxy: r.maxY }
    }
    if (b) placedBoxes.push({ box: b, layer: spec.layer ?? "top" })
  }
  // Pin-1 dots are hard obstacles too: a refdes printed over one buries the mark.
  placedBoxes.push(...dotBoxes)

  const padBox = (o: PadOb): Box => ({
    minx: o.px - (o.circ ?? o.hw), maxx: o.px + (o.circ ?? o.hw),
    miny: o.py - (o.circ ?? o.hh), maxy: o.py + (o.circ ?? o.hh),
  })
  const holeBox = (o: HoleOb): Box => ({ minx: o.px - o.hw, maxx: o.px + o.hw, miny: o.py - o.hh, maxy: o.py + o.hh })
  const holeBoxes = holes.map(holeBox)
  // v3: each part's copper and courtyards, a shape being its box, or a disc when `r` is set. A rotated
  // rect or an outline counts as its bounding box, which only over-blocks. On a v3 board a part's own
  // courtyard joins its bounds, so the candidate ring starts outside it.
  type Shape = { id: string; layer?: string; box: Box; r?: number }
  const copper: Shape[] = []
  const yards: Shape[] = []
  for (const e of out) {
    const id = e.pcb_component_id
    if (!id) continue
    if (e.type === "pcb_smtpad") {
      const o = padObstacle(e)
      if (finite(o)) copper.push({ id, layer: o.layer, box: padBox(o), r: o.circ })
    } else if (e.type === "pcb_plated_hole") {
      const o = holeObstacle(e, scratchNotes)
      if (finite(o)) copper.push({ id, box: holeBox(o), r: o.circle ? o.hw : undefined })
    } else if (e.type.startsWith("pcb_courtyard_")) {
      const xs: number[] = e.outline?.map((p: Cj) => p.x) ?? [], ys: number[] = e.outline?.map((p: Cj) => p.y) ?? []
      const [hw, hh] = e.radius != null ? [e.radius, e.radius] : rotatedHalfExtents((e.width ?? 0) / 2, (e.height ?? 0) / 2, e.ccw_rotation ?? 0)
      const box = e.outline
        ? { minx: Math.min(...xs), maxx: Math.max(...xs), miny: Math.min(...ys), maxy: Math.max(...ys) }
        : { minx: e.center.x - hw, maxx: e.center.x + hw, miny: e.center.y - hh, maxy: e.center.y + hh }
      yards.push({ id, layer: e.layer ?? "top", box, r: e.radius })
      if (outside(id)) growBox(id, (box.minx + box.maxx) / 2, (box.miny + box.maxy) / 2, (box.maxx - box.minx) / 2, (box.maxy - box.miny) / 2)
    }
  }
  /** Edge gap from box `b` to a shape, 0 where they meet. */
  const gap = (b: Box, s: Shape): number => {
    const cx = (s.box.minx + s.box.maxx) / 2, cy = (s.box.miny + s.box.maxy) / 2
    if (s.r != null) return Math.max(Math.hypot(Math.max(b.minx - cx, 0, cx - b.maxx), Math.max(b.miny - cy, 0, cy - b.maxy)) - s.r, 0)
    return Math.hypot(Math.max(s.box.minx - b.maxx, b.minx - s.box.maxx, 0), Math.max(s.box.miny - b.maxy, b.miny - s.box.maxy, 0))
  }
  const padBoxesByLayer = new Map<string, Box[]>()
  for (const p of allPads) {
    const l = p.layer ?? "top"
    if (!padBoxesByLayer.has(l)) padBoxesByLayer.set(l, [])
    padBoxesByLayer.get(l)!.push(padBox(p))
  }

  for (const e of refdes) {
    const comp = pcbCompById.get(e.pcb_component_id)
    const anchor0 = e.anchor_position ?? { x: e.x ?? comp?.center?.x ?? 0, y: e.y ?? comp?.center?.y ?? 0 }
    let bounds = boundsByComp.get(e.pcb_component_id)
    if (!bounds) bounds = { minx: anchor0.x, maxx: anchor0.x, miny: anchor0.y, maxy: anchor0.y }
    bounds = expand(bounds, 0.25)
    const ccx = (bounds.minx + bounds.maxx) / 2
    const ccy = (bounds.miny + bounds.maxy) / 2

    // normalize appearance BEFORE extent measurement
    if (!opts.keepRefdesSize) e.font_size = REFDES_FS
    e.anchor_alignment = "center"

    const layer = e.layer ?? "top"
    const sidePadBoxes = padBoxesByLayer.get(layer) ?? []
    const sideTextBoxes = () => placedBoxes.filter((t) => t.layer === layer).map((t) => t.box)
    const sidePathBoxes = pathBoxes.filter((p) => p.layer === layer).map((p) => p.box)
    const strict = outside(e.pcb_component_id)
    const sideYards = strict ? yards.filter((y) => y.layer === layer) : []
    const sideCopper = strict ? copper.filter((c) => !c.layer || c.layer === layer) : []
    /** v3: clear of every courtyard, and its own part's copper strictly the nearest. */
    const owned = (tb: Box): boolean => {
      if (sideYards.some((y) => gap(tb, y) < TIE_MM)) return false
      let own = Infinity, other = Infinity
      for (const c of sideCopper) {
        const d = gap(tb, c)
        if (c.id === e.pcb_component_id) own = Math.min(own, d)
        else other = Math.min(other, d)
      }
      return own < other
    }

    // Candidate `c` is the intended INK-BOX CENTRE (not the anchor). The renderer
    // anchors at a post-alignment offset, so the true ink box sits at anchor +
    // (dx,dy); we search over box centres and back out (dx,dy) once placed.
    const tryPlace = (relaxed: boolean, textGap: number): { x: number; y: number; rot: number } | null => {
      for (let off = 0; off <= MAX_OFFSET; off += 0.1) {
        // sides: N, S, E, W, then corners
        const candidates: { x: number; y: number; rot: number }[] = []
        for (const rot of [0, 90]) {
          e.ccw_rotation = rot
          const ext = silkTextExtent(e)
          const gap = TEXT_CLEAR
          const cN = { x: ccx, y: bounds.maxy + gap + ext.hh + off, rot }
          const cS = { x: ccx, y: bounds.miny - gap - ext.hh - off, rot }
          const cE = { x: bounds.maxx + gap + ext.hw + off, y: ccy, rot }
          const cW = { x: bounds.minx - gap - ext.hw - off, y: ccy, rot }
          const cNE = { x: bounds.maxx + gap + ext.hw + off, y: bounds.maxy + gap + ext.hh + off, rot }
          const cNW = { x: bounds.minx - gap - ext.hw - off, y: bounds.maxy + gap + ext.hh + off, rot }
          const cSE = { x: bounds.maxx + gap + ext.hw + off, y: bounds.miny - gap - ext.hh - off, rot }
          const cSW = { x: bounds.minx - gap - ext.hw - off, y: bounds.miny - gap - ext.hh - off, rot }
          if (rot === 0) candidates.push(cN, cS, cE, cW, cNE, cNW, cSE, cSW)
          else candidates.push(cE, cW) // vertical text only makes sense beside the part
        }
        for (const c of candidates) {
          e.ccw_rotation = c.rot
          const ext = silkTextExtent(e)
          const tb: Box = {
            minx: c.x - ext.hw, maxx: c.x + ext.hw,
            miny: c.y - ext.hh, maxy: c.y + ext.hh,
          }
          const tbClear = expand(tb, TEXT_CLEAR)
          if (!insideSomeBoard(tb)) continue
          if (sidePadBoxes.some((b) => boxesOverlap(tbClear, b))) continue
          if (holeBoxes.some((b) => boxesOverlap(tbClear, b))) continue
          if (sideTextBoxes().some((b) => boxesOverlap(expand(tb, textGap), b))) continue
          if (!relaxed && sidePathBoxes.some((b) => boxesOverlap(tb, b))) continue
          if (strict && !owned(tb)) continue
          return c
        }
      }
      return null
    }

    // Label-to-label spacing is tried COMFORTABLE first, then at the old floor.
    // 0.15 mm is enough to prove two labels are not the same ink, but not enough
    // to read as two labels: it is TIGHTER than the gap between characters inside
    // one label, and dense clusters shipped as run-ons ("C58 R51", "U3 C80",
    // "R61 R62" all read as single tokens in the emitted gerber).
    // Ordering the attempts this way is what makes it safe: the last two passes
    // are exactly the old search, so anything that could be placed before is
    // still placed now — the wider gap can only move a label, never drop one.
    const placed = tryPlace(false, 0.40) ?? tryPlace(true, 0.40)
      ?? tryPlace(false, 0.15) ?? tryPlace(true, 0.15)
    if (!placed && process.env.SILK_DEBUG === e.text) {
      console.log(`[silk-debug] ${e.text}: bounds=(${bounds.minx.toFixed(2)}..${bounds.maxx.toFixed(2)}, ${bounds.miny.toFixed(2)}..${bounds.maxy.toFixed(2)}) layer=${layer}`)
      e.ccw_rotation = 0
      const ext = silkTextExtent(e)
      const cx0 = ccx
      const cy0 = bounds.maxy + TEXT_CLEAR + ext.hh
      const tb: Box = { minx: cx0 - ext.hw, maxx: cx0 + ext.hw, miny: cy0 - ext.hh, maxy: cy0 + ext.hh }
      const tbClear = expand(tb, TEXT_CLEAR)
      console.log(`[silk-debug] N@0 tb=(${tb.minx.toFixed(2)}..${tb.maxx.toFixed(2)}, ${tb.miny.toFixed(2)}..${tb.maxy.toFixed(2)}) ext=(hw=${ext.hw.toFixed(2)},hh=${ext.hh.toFixed(2)})`)
      console.log(`[silk-debug]   edge-ok=${insideSomeBoard(tb)}`)
      console.log(`[silk-debug]   pad-hits=${sidePadBoxes.filter((b) => boxesOverlap(tbClear, b)).length} hole-hits=${holeBoxes.filter((b) => boxesOverlap(tbClear, b)).length} text-hits=${sideTextBoxes().filter((b) => boxesOverlap(expand(tb, 0.15), b)).length} path-hits=${sidePathBoxes.filter((b) => boxesOverlap(tb, b)).length}`)
      const hh = holeBoxes.filter((b) => boxesOverlap(tbClear, b)).slice(0, 5)
      for (const b of hh) console.log(`[silk-debug]   hole at (${((b.minx + b.maxx) / 2).toFixed(2)}, ${((b.miny + b.maxy) / 2).toFixed(2)})`)
    }
    if (!placed) {
      // never leave a refdes on copper — drop it
      const i = out.indexOf(e)
      if (i >= 0) out.splice(i, 1)
      stats.textDropped++
      stats.notes.push(`dropped refdes "${e.text}" — no clear spot within ${MAX_OFFSET}mm of component`)
      continue
    }
    e.ccw_rotation = placed.rot
    const ext = silkTextExtent(e)
    // placed is the ink-box centre; back out (dx,dy) so the box lands ON `placed`.
    const ax = placed.x - ext.dx
    const ay = placed.y - ext.dy
    e.anchor_position = { x: ax, y: ay }
    if (e.x != null) e.x = ax
    if (e.y != null) e.y = ay
    stats.textMoved++
    placedBoxes.push({
      box: {
        minx: placed.x - ext.hw, maxx: placed.x + ext.hw,
        miny: placed.y - ext.hh, maxy: placed.y + ext.hh,
      },
      layer,
    })
  }

  return { circuitJson: out, stats }
}

// ─────────────────────────── Lettering G36 fill (gerber pass) ────────────────
/** Verbatim from circuit-json-to-gerber getGerberCoordinateWithPadding. */
function gcoord(coordinate_mm: number): string {
  const coordinate_um = coordinate_mm * 1e6
  let s = coordinate_um.toFixed(0)
  while (s.length < 9) s = coordinate_um < 0 ? `-0${s.slice(1)}` : `0${s}`
  return s
}

/**
 * Every OTHER silk object on `side`, sampled densely enough (0.05 mm — the step
 * the clearance passes use) that nothing can slip through a counter: the
 * narrowest counter any board legend draws at the 1.2 mm fleet floor is 0.21 mm
 * (the 4). The #, e and @ have narrower ones (# 0.04 mm), and no board uses them.
 * By the time this runs, normalizeSilkscreen has already removed the lettering
 * preview strokes, so anything still here is genuinely foreign ink.
 */
function foreignSilkSamples(circuitJson: Cj[], side: "top" | "bottom"): { x: number; y: number; id: string }[] {
  const out: { x: number; y: number; id: string }[] = []
  const STEP = 0.05
  const walk = (a: { x: number; y: number }, b: { x: number; y: number }, id: string) => {
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / STEP))
    for (let k = 0; k <= n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n, id })
  }
  for (const e of circuitJson) {
    if ((e.layer ?? "top") !== side) continue
    if (e.type === "pcb_silkscreen_path") {
      const r: { x: number; y: number }[] = e.route ?? []
      for (let i = 0; i + 1 < r.length; i++) walk(r[i]!, r[i + 1]!, `silk path ${e.pcb_silkscreen_path_id ?? "?"}`)
    } else if (e.type === "pcb_silkscreen_text") {
      const { segs } = silkTextStrokes(e)
      const a = e.anchor_position ?? { x: e.x ?? 0, y: e.y ?? 0 }
      for (const s of segs)
        walk({ x: a.x + s.x1, y: a.y + s.y1 }, { x: a.x + s.x2, y: a.y + s.y2 }, `silk text "${e.text}"`)
    }
  }
  return out
}

export interface LetteringFillStats {
  texts: number
  regions: number
  vertices: number
  /** texts painted as hole-free rings because foreign ink sat in a counter */
  decomposed: number
  notes: string[]
  failures: string[]
}

/**
 * Write every `<LetteringText>` on `side` into the silk gerber as G36/G37
 * FILLED REGIONS (spec Amendment 2). Runs in export-gerbers.ts after
 * normalizeSilkscreen has dropped the matching preview strokes, so the region
 * is the only ink — outline and fill never stack.
 *
 * Region model, the one circuit-json-to-gerber uses for knockout text and copper
 * pours: select an aperture, G36, D02 to the first vertex, D01 round the contour,
 * G37; counters follow under `%LPC*%` and the polarity is restored to D. Every
 * pour on this project already expresses its holes exactly this way, which is
 * why our antipad carving works at all.
 *
 * A clear region erases whatever else was drawn under it, so the counters are
 * audited first: any other silk object inside one is a HARD failure, never a
 * silent erase. Pieces are emitted largest-first (lettering-geometry.ts) so a
 * legitimate ink island inside a counter — the bowl of `@` — always lands after
 * the clear that would have removed it.
 *
 * The selected aperture is 0.20 mm and is not arbitrary: gerber ignores the
 * aperture inside a region, but check:fabdfm's silk scan reads the region
 * boundary as strokes of the SELECTED aperture, so 0.20 makes its measured ink
 * a superset of the real ink (conservative) and keeps it clear of the 0.15 mm
 * `silk-stroke` floor that a hairline aperture would trip.
 *
 * Panel-aware: placements come from the manifests in `circuitJson`, whose
 * anchor positions build-panel.ts has already translated per instance.
 */
export function fillLetteringSilk(
  silkGbrText: string,
  circuitJson: Cj[],
  side: "top" | "bottom",
): { gbr: string; stats: LetteringFillStats } {
  const stats: LetteringFillStats = { texts: 0, regions: 0, vertices: 0, decomposed: 0, notes: [], failures: [] }
  const specs = readLetteringManifests(circuitJson).filter((s) => (s.layer ?? "top") === side)
  if (specs.length === 0) return { gbr: silkGbrText, stats }

  const lines = silkGbrText.split("\n")
  let maxCode = 9
  for (const ln of lines) {
    const a = ln.match(/^%ADD(\d+)/)
    if (a) maxCode = Math.max(maxCode, Number(a[1]))
  }
  const code = maxCode + 1
  const block: string[] = []
  const foreign = foreignSilkSamples(circuitJson, side)
  const region = (r: [number, number][]) => {
    const pts = r[0]![0] === r[r.length - 1]![0] && r[0]![1] === r[r.length - 1]![1] ? r.slice(0, -1) : r
    block.push("G36*")
    block.push(`X${gcoord(pts[0]![0])}Y${gcoord(pts[0]![1])}D02*`)
    for (let i = 1; i < pts.length; i++) block.push(`X${gcoord(pts[i]![0])}Y${gcoord(pts[i]![1])}D01*`)
    block.push(`X${gcoord(pts[0]![0])}Y${gcoord(pts[0]![1])}D01*`)
    block.push("G37*")
    stats.regions++
    stats.vertices += pts.length
  }
  for (const spec of specs) {
    const label = `"${spec.text}" cap ${spec.cap} @ (${spec.x.toFixed(2)}, ${spec.y.toFixed(2)})`
    let pieces: ReturnType<typeof letteringFillPieces>
    try {
      pieces = letteringFillPieces(spec)
    } catch (err) {
      stats.failures.push(`${label}: ${(err as Error).message}`)
      continue
    }
    if (pieces.length === 0) {
      // all-space / empty text: nothing to paint, but a manifest that paints
      // nothing is exactly the vacuous pass this gate exists to prevent.
      stats.failures.push(`${label}: manifest produced no fill region (vacuous) — the text has no ink.`)
      continue
    }
    const trapped: { x: number; y: number; id: string }[] = []
    for (const h of pieces.flatMap((p) => p.holes)) {
      const b = ringBox(h)
      for (const f of foreign)
        if (f.x >= b.minX && f.x <= b.maxX && f.y >= b.minY && f.y <= b.maxY && pointInRing(f.x, f.y, h)) {
          trapped.push(f)
          break
        }
    }
    // Foreign ink inside a counter: paint this text as HOLE-FREE simple rings
    // instead of outer + %LPC*% counters. Same ink, but nothing is cleared, so
    // the trapped ink survives. Only the offending text switches — every other
    // text on every other board keeps polarity and therefore keeps its bytes.
    block.push(`G04 lettering-fill ${label} BEGIN*`)
    if (trapped.length) {
      const t = trapped[0]!
      stats.decomposed++
      stats.notes.push(
        `${label}: DECOMPOSED (${trapped.length} foreign ink sample(s) inside counters, first ${t.id} at (${t.x.toFixed(3)}, ${t.y.toFixed(3)})) — polarity would have erased it`,
      )
      block.push(`G04 lettering-fill ${label} decomposed: ${t.id} lies inside a counter*`)
      block.push("%LPD*%")
      block.push(`D${code}*`)
      for (const r of letteringFillSimpleRings(spec)) region(r)
    } else {
      for (const p of pieces) {
        block.push("%LPD*%")
        block.push(`D${code}*`)
        region(p.outer)
        if (p.holes.length) {
          block.push("%LPC*%")
          for (const h of p.holes) region(h)
          block.push("%LPD*%")
        }
      }
    }
    block.push(`G04 lettering-fill ${label} END*`)
    stats.texts++
    stats.notes.push(
      `${label}: ${pieces.length} piece(s), ${pieces.reduce((n, p) => n + p.holes.length, 0)} counter(s)`,
    )
  }
  if (stats.failures.length > 0 || block.length === 0) return { gbr: silkGbrText, stats }

  let defAt = lines.findIndex((l) => l.startsWith("G04 aperture END LIST"))
  if (defAt < 0) defAt = lines.findIndex((l) => /^D\d+\*$/.test(l)) - 1
  if (defAt < 0) defAt = 0
  lines.splice(defAt + 1, 0, `%ADD${code}C,${LETTERING_STROKE_MM.toFixed(6)}*%`)

  let m02 = lines.findIndex((l) => l.trim() === "M02*")
  if (m02 < 0) m02 = lines.length
  lines.splice(m02, 0, ...block)
  return { gbr: lines.join("\n"), stats }
}
