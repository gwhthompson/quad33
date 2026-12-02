/**
 * Lettered silkscreen text: real glyph outlines, gerber-filled.
 *
 * Why not `<silkscreentext>`: the gerber emitter (circuit-json-to-gerber
 * chunk-UPPCW5VE.js:2668) UPPERCASES every silkscreentext and draws it in a
 * stock vector line alphabet. Emitting our own geometry bypasses both —
 * lowercase ships, and the letterforms are a drafting hand chosen to
 * match Quad's original cards.
 *
 * What this component emits:
 *   1. the EXACT closed outline contours as `<silkscreenpath>` at 0.20 mm —
 *      the PREVIEW geometry (board viewer / MCP / circuit-json renders), and
 *   2. ONE `<fabricationnotetext>` MANIFEST carrying {text, cap, rotation,
 *      layer, anchor} as JSON at the text's anchor point.
 *
 * The shipped silk is neither of those: `scripts/lib/normalize-silkscreen.ts`
 * reads the manifests, regenerates the letterform polygons from the same shared
 * oracle (./lettering-geometry.ts), writes them into the silk gerber as G36/G37
 * FILLED REGIONS, and DROPS the preview strokes so ink is never stacked on ink
 * (the 0.20 stroke is centred on the contour, so keeping it would bloat every
 * letter by half a stroke all round).
 *
 * The manifest is the only durable link between the two, so it travels IN the
 * circuit json: `build-panel.ts` translates every pcb_* {x,y} by the instance
 * centre, which makes the fill stage panel-aware by construction. The F_Fab
 * layer it lands on is dropped from every shipped zip (export-gerbers.ts).
 *
 * `letteringStrokes` is the ORACLE: the component renders exactly what it
 * returns. Gates, audits and window-sizing code must import it (and
 * `letteringExtent`) rather than re-deriving glyph metrics — the same rule
 * that `silkTextStrokes` carries for the stock font.
 */
import { Fragment } from "react"
import {
  placeRings,
  letteringLayout,
  ringToSilkPath,
  rnd3,
  type LetteringPlacement,
} from "./lettering-geometry"
import type { SilkPath } from "./quad-geometry"

export { LETTERING_STROKE_MM } from "./lettering-geometry"

/**
 * Marker that opens every manifest string. `normalize-silkscreen.ts` (the fill
 * stage) and `fab-notes.ts` (which must NOT reprint machine payloads as
 * operator notes) both key on it — exported so neither can drift.
 */
export const LETTERING_MANIFEST_PREFIX = "LETTERING-FILL "

/**
 * THE ORACLE — the exact strokes `<LetteringText>` renders, in the LOCAL text
 * frame: x = 0 at the advance-box left edge, y = 0 on the baseline, +y up.
 * Each path is one CLOSED glyph contour (outer rings and counters alike).
 * Callers comparing against placed geometry must apply the same transform the
 * component does (mirror-for-bottom → anchor → rotate → translate), or use
 * `letteringOutlineRings` from ./lettering-geometry, which does it for them.
 */
export function letteringStrokes(text: string, cap: number): SilkPath[] {
  const l = letteringLayout(text, cap)
  return l.contours.map((r) => ringToSilkPath(r.map(([x, y]) => [rnd3(x), rnd3(y)])))
}

/**
 * Extent of `text` at cap height `cap`:
 *   w = ADVANCE width (sum of per-glyph advances, space = 0.5 em) — the number
 *       to use for centring, window sizing and fit checks;
 *   h = INK height (ymax − ymin of the actual glyphs, so "M12021" is one cap
 *       tall while "disc adaptor" includes the ascender/descender reach).
 */
export function letteringExtent(text: string, cap: number): { w: number; h: number } {
  const l = letteringLayout(text, cap)
  return { w: rnd3(l.w), h: rnd3(l.inkMaxY - l.inkMinY) }
}

/**
 * Ink bounding box in the LOCAL frame (x=0 advance-box left, y=0 baseline).
 * Use this — not `letteringExtent` — when sizing something that must hug the
 * letterforms (a copper window, a box rule): the advance box is wider by the
 * first and last sidebearings, ~0.35 mm total at cap 3.4.
 */
export function letteringInkBox(
  text: string,
  cap: number,
): { minX: number; maxX: number; minY: number; maxY: number } {
  const l = letteringLayout(text, cap)
  return { minX: rnd3(l.inkMinX), maxX: rnd3(l.inkMaxX), minY: rnd3(l.inkMinY), maxY: rnd3(l.inkMaxY) }
}

export interface LetteringTextProps {
  text: string
  /** CAP HEIGHT in mm (not em, not tscircuit fontSize). See ./sizes.ts. */
  cap: number
  pcbX: number
  pcbY: number
  layer?: "top" | "bottom"
  /** horizontal anchor on the ADVANCE box; vertical anchor is always ink centre */
  anchor?: "center" | "left" | "right"
  /** CCW degrees about (pcbX, pcbY) — tscircuit rotation is CCW-positive */
  rotation?: 0 | 90 | 180 | 270
  key?: string | number
}

/** The manifest payload, as the CAM fill stage parses it back. */
export interface LetteringManifest {
  text: string
  cap: number
  layer: "top" | "bottom"
  anchor: "center" | "left" | "right"
  rotation: 0 | 90 | 180 | 270
}

/**
 * Serialize a manifest. Position is deliberately NOT in the payload — it is the
 * fabrication note's own `anchor_position`, so the panel merge's coordinate
 * translation carries it for free and it can never go stale.
 */
export function encodeLetteringManifest(m: LetteringManifest): string {
  if (m.text.includes("\\"))
    throw new Error(
      `LetteringText: text ${JSON.stringify(m.text)} contains a backslash — tscircuit's ` +
        "normalizeTextForCircuitJson rewrites the literal sequence \\n inside note text, " +
        "which would corrupt the manifest payload.",
    )
  return LETTERING_MANIFEST_PREFIX + JSON.stringify(m)
}

/**
 * Authored board silk in the lettering face.
 *
 *   <LetteringText text="disc adaptor" cap={SILK.name} pcbX={0} pcbY={12} />
 *
 * (pcbX, pcbY) is the anchor: horizontally the advance box's centre/left/right
 * edge, vertically ALWAYS the ink centre (so a row of caps sits visually
 * centred on pcbY regardless of descenders). `rotation` turns the block about
 * that same point. On layer="bottom" the artwork is pre-mirrored about its own
 * vertical centreline (see ./lettering-geometry.ts).
 */
export const LetteringText = (props: LetteringTextProps) => {
  const { text, cap, pcbX, pcbY, layer = "top", anchor = "center", rotation = 0 } = props
  const placement: LetteringPlacement = { text, cap, x: pcbX, y: pcbY, layer, anchor, rotation }
  const l = letteringLayout(text, cap)
  const rings = placeRings(l.contours, l, placement)
  const manifest = encodeLetteringManifest({ text, cap, layer, anchor, rotation })
  return (
    <>
      {rings.map((r, i) => {
        const s = ringToSilkPath(r)
        return (
          <Fragment key={`pst${i}`}>
            <silkscreenpath
              layer={layer}
              strokeWidth={s.strokeWidth}
              route={s.points}
            />
          </Fragment>
        )
      })}
      <fabricationnotetext
        text={manifest}
        pcbX={pcbX}
        pcbY={pcbY}
        fontSize={0.4}
        anchorAlignment="center"
      />
    </>
  )
}
