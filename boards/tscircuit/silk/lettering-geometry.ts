/**
 * Lettering silk GEOMETRY: pure TypeScript, no JSX, no tscircuit imports.
 *
 * Why a separate module from `lettering-text.tsx`: the CAM fill stage in
 * `scripts/lib/normalize-silkscreen.ts` has to regenerate the exact letterform
 * polygons to write G36 regions into the shipped silk gerber, and a gate must
 * not have to import a `.tsx` (JSX runtime, tscircuit types) to learn a
 * polygon — the same split `copper-mark-geometry.ts` carries for the copper
 * marks. Board component ⇄ CAM pass therefore share THIS file as the single
 * source of truth for where the silk ink lands.
 *
 * Fill model: the letterforms are true filled regions at gerber level, not
 * scanlines, which would quantize every curve onto a 0.15 mm ladder and read as
 * a blocky bitmap beside the copper mark's exact-polygon lettering.
 *
 * Two geometries come out of the same layout, and they are NOT interchangeable:
 *   • `letteringOutlineRings` — the exact closed contours. Stroked at 0.20 mm
 *     they are the PREVIEW (board viewer / MCP / circuit-json renders), and they are
 *     what the board component emits as `<silkscreenpath>`.
 *   • `letteringFillPieces` — the same region as contiguous pieces with their
 *     counters. This is the SHIPPED ink (G36/G37 regions, counters cleared by
 *     polarity). CAM drops the preview strokes of every manifested text before
 *     adding these, because the 0.20 stroke is drawn CENTRED on the contour and
 *     would otherwise bloat each letter by half a stroke all round.
 *
 * Glyph metrics (advances, contours, even-odd nesting) come from
 * `copper-mark-geometry.ts` so silk and copper can never diverge on what a
 * letter IS — only on how it is painted.
 */
import type { MultiPolygon, Ring } from "polygon-clipping"
import { decomposeToSimple, evenOdd, ringArea, textAdvanceWidth, textContours } from "./copper-mark-geometry"
import type { Pt, SilkPath } from "./quad-geometry"

/** Ink stroke of the preview outline (mm). Above the 0.15 mm JLC silk floor. */
export const LETTERING_STROKE_MM = 0.2

/** Coordinate quantum shared by the component and the CAM matcher (mm). */
export const rnd3 = (v: number) => Math.round(v * 1000) / 1000

export interface LetteringPlacement {
  text: string
  /** CAP HEIGHT in mm (not em, not tscircuit fontSize). See ./sizes.ts. */
  cap: number
  x: number
  y: number
  layer?: "top" | "bottom"
  /** horizontal anchor on the ADVANCE box; vertical anchor is always ink centre */
  anchor?: "center" | "left" | "right"
  /** CCW degrees about (x, y) — tscircuit rotation is CCW-positive */
  rotation?: 0 | 90 | 180 | 270
}

/** Local-frame layout: x = 0 at the advance-box left, y = 0 on the baseline. */
export interface LetteringLayout {
  contours: Ring[]
  /** advance-box width (mm) */
  w: number
  inkMinX: number
  inkMaxX: number
  inkMinY: number
  inkMaxY: number
}

/** Lay `text` out at cap height `cap` in the local frame. */
export function letteringLayout(text: string, cap: number): LetteringLayout {
  const w = textAdvanceWidth(text, cap) // throws by name on a missing glyph
  const contours = textContours(text, cap)
  let inkMinX = Number.POSITIVE_INFINITY
  let inkMaxX = Number.NEGATIVE_INFINITY
  let inkMinY = Number.POSITIVE_INFINITY
  let inkMaxY = Number.NEGATIVE_INFINITY
  for (const c of contours)
    for (const [x, y] of c) {
      if (x < inkMinX) inkMinX = x
      if (x > inkMaxX) inkMaxX = x
      if (y < inkMinY) inkMinY = y
      if (y > inkMaxY) inkMaxY = y
    }
  if (!Number.isFinite(inkMinY)) {
    // empty / all-space text: no ink, so the advance box IS the box
    return { contours, w, inkMinX: 0, inkMaxX: w, inkMinY: 0, inkMaxY: cap }
  }
  return { contours, w, inkMinX, inkMaxX, inkMinY, inkMaxY }
}

/**
 * Place local-frame rings: mirror-for-bottom → anchor → rotate → translate.
 *
 * `layer="bottom"` is pre-mirrored about the block's own vertical centreline,
 * because `silkscreenpath` does not auto-mirror the way `silkscreentext` does
 * (verified on the disc-adapter prototype 2026-07-12 — see ./quad-silk.tsx).
 * Ring ORIENTATION is not preserved by the mirror and does not need to be: a
 * gerber region boundary and a stroked path are both winding-agnostic, and all
 * boolean work happens in the local frame before this runs.
 */
export function placeRings(rings: Ring[], l: LetteringLayout, p: LetteringPlacement): Ring[] {
  const ax = p.anchor === "left" ? 0 : p.anchor === "right" ? l.w : l.w / 2
  const ay = (l.inkMinY + l.inkMaxY) / 2
  const rot = ((p.rotation ?? 0) * Math.PI) / 180
  const cos = Math.cos(rot)
  const sin = Math.sin(rot)
  const mirror = p.layer === "bottom"
  return rings.map((r) =>
    r.map(([x0, y0]) => {
      const mx = mirror ? l.w - x0 : x0
      const dx = mx - ax
      const dy = y0 - ay
      return [
        rnd3(dx * cos - dy * sin + p.x),
        rnd3(dx * sin + dy * cos + p.y),
      ] as [number, number]
    }),
  )
}

/** Exact closed outline contours of `p`, in world (board) coordinates. */
export function letteringOutlineRings(p: LetteringPlacement): Ring[] {
  const l = letteringLayout(p.text, p.cap)
  return placeRings(l.contours, l, p)
}

/** One contiguous piece of ink: an outer boundary and its counters. */
export interface LetteringPiece {
  outer: Ring
  /** interior rings — counters. Painted as `%LPC*%` clear regions. */
  holes: Ring[]
}

/**
 * The SHIPPED ink, in world coordinates: contiguous pieces with their counters
 * kept as interior rings.
 *
 * Holes ride gerber POLARITY, which is what the shipped emitter itself does for
 * both knockout text and — decisively — every copper pour on this project
 * (`circuit-json-to-gerber` chunk-UPPCW5VE.js:2775-2795 draws the outer ring
 * dark, then `%LPC*%` and each inner ring; that is the mechanism all of our
 * antipad carving already depends on and it has been through six JLCDFM
 * rounds). The alternative — recursive half-plane slicing into hole-free simple
 * polygons, as the copper marks use — is exact and purely additive, but it
 * leaves the letter as several abutting sub-paths, and the SVG preview renders
 * a hairline seam down every bowl (measured on the 2026-08-11 disc-adapter
 * render: visible at ≥100 px/mm through a, d, p, o). The board is identical
 * either way; the preview is not, and the fill model exists because of how
 * the letterforms READ.
 *
 * Pieces come back sorted by descending outer area, which is what makes the
 * polarity safe for nested artwork: an ink island that sits INSIDE a counter
 * (the `@` bowl, for instance) is a separate, smaller piece, so it is always
 * emitted after the clear region that would otherwise erase it.
 */
export function letteringFillPieces(p: LetteringPlacement): LetteringPiece[] {
  const l = letteringLayout(p.text, p.cap)
  const region: MultiPolygon = evenOdd(l.contours)
  const placed = region.map((poly) => {
    const rings = placeRings(poly, l, p)
    return { outer: rings[0]!, holes: rings.slice(1) }
  })
  return placed.sort((a, b) => Math.abs(ringArea(b.outer)) - Math.abs(ringArea(a.outer)))
}

/**
 * The same ink as `letteringFillPieces`, expressed as HOLE-FREE simple rings —
 * the recursive half-plane slicing the copper marks use, applied to silk.
 *
 * This is the ESCAPE HATCH, not the default, and the docstring above says why:
 * abutting sub-paths make the SVG preview draw a hairline seam down every bowl,
 * and the fill model exists because of how the letterforms read. Polarity stays the
 * default everywhere it is safe.
 *
 * It is not safe when foreign ink lies inside a counter. A `%LPC*%` counter
 * clears everything already drawn beneath it, so the counter would silently
 * erase that ink — found live 2026-08-12 on the tape adaptor, where C1/C2's
 * body-outline rules and a CAM-placed "SW1" run through the bowls of four pin
 * names and a legend. Decomposed, the letter paints exactly the same ink and
 * clears NOTHING, so the foreign ink survives. The board is identical either
 * way (same union of regions); only the preview seam differs, and a seam on
 * five texts beats the alternative that shipped: the fill stage bailing and the
 * whole board losing its authored silk.
 */
export function letteringFillSimpleRings(p: LetteringPlacement): Ring[] {
  const l = letteringLayout(p.text, p.cap)
  const placed: MultiPolygon = evenOdd(l.contours).map((poly) => placeRings(poly, l, p))
  return decomposeToSimple(placed, `lettering ${JSON.stringify(p.text)}`)
}

/** One ring → the closed `<silkscreenpath>` route the component emits. */
export function ringToSilkPath(r: Ring, strokeWidth = LETTERING_STROKE_MM): SilkPath {
  const points: Pt[] = r.map(([x, y]) => ({ x, y }))
  const a = points[0]!
  const z = points[points.length - 1]!
  if (a.x !== z.x || a.y !== z.y) points.push({ x: a.x, y: a.y })
  return { points, strokeWidth }
}
