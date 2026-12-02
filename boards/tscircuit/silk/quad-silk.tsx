/**
 * Quad 33 silkscreen marks as board-level components: the QUAD 33 lockup, the stacked badge, the
 * cartouche and the barbed pin arrow. Their geometry is in ./quad-geometry.ts, traced from the 1973
 * booklet cover and the etched marks on the serial-6264 cards.
 *
 * Every mark is centre-anchored at (pcbX, pcbY) in board coordinates and takes `layer` and a CCW
 * `rotation`. On layer="bottom" the artwork is mirrored about its own vertical centreline so it
 * reads from the back, because silkscreenpath does not mirror itself as silkscreentext does.
 */
import { Fragment } from "react"
import {
  quadLockup,
  quadBadgeStacked,
  quadCartouche,
  pinArrow,
  filledDiscPaths,
  mirrorPathsX,
  rotatePaths,
  translatePaths,
  SILK_STROKE_FLOOR_MM,
  type SilkPath,
} from "./quad-geometry"

type Layer = "top" | "bottom"

interface MarkProps {
  pcbX: number
  pcbY: number
  layer?: Layer
  /** CCW degrees, {0, 90, 180, 270} for JLC-friendly artwork */
  rotation?: number
  name?: string
}

/** Place centerline paths: center-anchor, rotate, mirror-for-bottom. */
function placePaths(
  paths: SilkPath[],
  width: number,
  height: number,
  { pcbX, pcbY, layer = "top", rotation = 0 }: MarkProps,
  /** y of the artwork's visual centre in its local frame (default height/2) */
  centerY = height / 2,
): SilkPath[] {
  let p = paths
  if (layer === "bottom") p = mirrorPathsX(p, width / 2)
  if (rotation) p = rotatePaths(p, rotation, width / 2, centerY)
  return translatePaths(p, pcbX - width / 2, pcbY - centerY)
}

const pathElems = (paths: SilkPath[], layer: Layer, keyPrefix: string) =>
  paths.map((p, i) => (
    <Fragment key={`${keyPrefix}${i}`}>
      <silkscreenpath
        layer={layer}
        strokeWidth={p.strokeWidth}
        route={p.points}
      />
    </Fragment>
  ))

/**
 * Cover lockup: filled disc + QUAD wordmark + bold 33.
 * `capHeight` ≥ 2.8 mm keeps the H/18 stroke above the JLC floor.
 * Footprint: width ≈ 6.6×capHeight, height ≈ 1.5×capHeight (disc).
 *
 * ⚠ DORMANT since 2026-08-05 — no board calls this. When the badges became
 * silk, every board showed the QUAD 33 mark twice in the same visual
 * register (the badge had been mask relief, a different register, and was
 * invisible in the circuit.json render path). The lockup was dropped
 * fleet-wide: the original cards carry ONE mark, and the badge/cartouche is
 * the period-correct card mark. Kept — like scripts/lib/badge-relief.ts — as
 * working, tested code in case the lockup is ever wanted again.
 */
export const QuadLockup = (props: MarkProps & { capHeight?: number }) => {
  const H = props.capHeight ?? 3.5
  const { paths, disc, width, height } = quadLockup(H, { withDisc: true, with33: true })
  const layer = props.layer ?? "top"
  const all = disc ? [...filledDiscPaths(disc.cx, disc.cy, disc.r), ...paths] : paths
  const placed = placePaths(all, width, height, props)
  return <>{pathElems(placed, layer, "ql")}</>
}

/**
 * Stacked QUAD/33 boxed badge (tape-adaptor style). `boxHeight` default 8 mm
 * → box ≈ 8×8.4 mm. Q descender reaches ~0.14×boxHeight below the QUAD band
 * (inside the box).
 */
export const QuadBadgeStacked = (props: MarkProps & { boxHeight?: number }) => {
  const b = quadBadgeStacked(props.boxHeight ?? 8)
  const layer = props.layer ?? "top"
  const boxPath: SilkPath = {
    strokeWidth: b.box.strokeWidth,
    points: [
      { x: b.box.x, y: b.box.y },
      { x: b.box.x + b.box.width, y: b.box.y },
      { x: b.box.x + b.box.width, y: b.box.y + b.box.height },
      { x: b.box.x, y: b.box.y + b.box.height },
      { x: b.box.x, y: b.box.y },
    ],
  }
  const placed = placePaths([boxPath, ...b.paths], b.width, b.height, props)
  return <>{pathElems(placed, layer, "qb")}</>
}

/**
 * Single-line QUAD33 cartouche (disc-adaptor style). `capHeight` default
 * 3.2 mm → box ≈ 17×4.6 mm.
 */
export const QuadCartouche = (props: MarkProps & { capHeight?: number }) => {
  const b = quadCartouche(props.capHeight ?? 3.2)
  const layer = props.layer ?? "top"
  const boxPath: SilkPath = {
    strokeWidth: b.box.strokeWidth,
    points: [
      { x: b.box.x, y: b.box.y },
      { x: b.box.x + b.box.width, y: b.box.y },
      { x: b.box.x + b.box.width, y: b.box.y + b.box.height },
      { x: b.box.x, y: b.box.y + b.box.height },
      { x: b.box.x, y: b.box.y },
    ],
  }
  const placed = placePaths([boxPath, ...b.paths], b.width, b.height, props)
  return <>{pathElems(placed, layer, "qc")}</>
}

/**
 * Barbed pin arrow (tape-adaptor finger-marker style). Tail at (pcbX, pcbY),
 * pointing +y at rotation 0 (rotation is about the TAIL for arrows, so the
 * tail stays where you put it).
 */
export const PinArrow = (props: MarkProps & { length?: number; strokeWidth?: number }) => {
  const len = props.length ?? 3
  const layer = props.layer ?? "top"
  let p = pinArrow(len, props.strokeWidth ?? SILK_STROKE_FLOOR_MM)
  if (layer === "bottom") p = mirrorPathsX(p, 0)
  if (props.rotation) p = rotatePaths(p, props.rotation, 0, 0)
  return <>{pathElems(translatePaths(p, props.pcbX, props.pcbY), layer, "pa")}</>
}
