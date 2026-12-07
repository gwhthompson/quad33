/**
 * Mask-relief QUAD badge CAM pass — draws the inverted-relief badge into the
 * F_Mask gerber string (export-gerbers.ts, after the mask-opening check).
 *
 * Mechanism (same polarity trick as the normalize-pours antipads):
 *   %LPD*% G36 rect G37   → soldermask OPENING (the badge panel — exposed
 *                            ENIG gold over the continuous outer GND pour)
 *   %LPC*% letter strokes → mask RESTORED over the letterforms (green letters)
 *   %LPD*%                → polarity hygiene for anything appended later
 *
 * Geometry comes from boards/tscircuit/silk/quad-geometry.ts (the same traced
 * letterforms the silk marks use); placements from silk/badge-relief-config.ts.
 * FRONT face only.
 *
 * Coordinate frame: FSLAX46 (mm × 1e6), Y NOT flipped — gerber == circuit-json
 * coords (verified in normalize-mask.ts header). Panel: expands each instance's
 * board badges translated by the panel-spec instance centre.
 *
 * Hard checks (export fails, badge cannot ship wrong):
 *   - letter mask-sliver width ≥ 0.25 mm (JLC green-mask floor)
 *   - opening rect ≥ 0.8 mm from every pad / plated hole / NPTH bbox
 *   - opening rect inside the board bbox by ≥ 0.8 mm (stays on the pour)
 * Vias inside the opening are reported (gold dots — GND stitch vias in pour
 * fields are cosmetically fine) but do not fail.
 */

import {
  quadBadgeStacked,
  quadCartouche,
  rotatePaths,
  translatePaths,
  type SilkPath,
  type Pt,
} from "../../boards/tscircuit/silk/quad-geometry"
import { BADGE_RELIEF, type BadgeReliefSpec } from "../../boards/tscircuit/silk/badge-relief-config"
import { PANEL_INSTANCES } from "../../boards/tscircuit/panel-spec"

const UM = 1e6
const SLIVER_MIN_MM = 0.25
const PAD_CLEARANCE_MM = 0.8
const EDGE_CLEARANCE_MM = 0.8

export interface BadgeReliefStats {
  badges: number
  failures: string[]
  notes: string[]
}

/** Verbatim from circuit-json-to-gerber getGerberCoordinateWithPadding. */
function gcoord(coordinate_mm: number): string {
  const coordinate_um = coordinate_mm * UM
  let coordinate_str = coordinate_um.toFixed(0)
  while (coordinate_str.length < 9) {
    if (coordinate_um < 0) coordinate_str = `-0${coordinate_str.slice(1)}`
    else coordinate_str = `0${coordinate_str}`
  }
  return coordinate_str
}

interface PlacedBadge {
  spec: BadgeReliefSpec
  /** axis-aligned opening rect (cardinal rotations only) */
  rect: { minx: number; miny: number; maxx: number; maxy: number }
  /** letter strokes in board coords */
  letters: SilkPath[]
  label: string
  /** board-outline bbox this badge must stay inside (panel: the INSTANCE's
   * board bbox — the merged panel json carries six pcb_board elements, so
   * the single find() would grab an arbitrary instance's). */
  bounds?: { minx: number; miny: number; maxx: number; maxy: number }
}

function placeBadge(spec: BadgeReliefSpec, dx = 0, dy = 0): PlacedBadge {
  const b =
    spec.kind === "stacked"
      ? quadBadgeStacked(spec.boxHeight ?? 10.5)
      : quadCartouche(spec.capHeight ?? 3.2)
  const rot = spec.rotation ?? 0
  if (![0, 90, 180, 270].includes(rot)) throw new Error(`badge rotation must be cardinal, got ${rot}`)
  const cx = b.width / 2
  const cy = b.height / 2
  let letters = b.paths
  if (rot) letters = rotatePaths(letters, rot, cx, cy)
  const x0 = spec.x + dx
  const y0 = spec.y + dy
  letters = translatePaths(letters, x0 - cx, y0 - cy)
  // opening rect = box bounds through the same transform (cardinal → still AA)
  const hw = rot === 90 || rot === 270 ? b.height / 2 : b.width / 2
  const hh = rot === 90 || rot === 270 ? b.width / 2 : b.height / 2
  return {
    spec,
    rect: { minx: x0 - hw, miny: y0 - hh, maxx: x0 + hw, maxy: y0 + hh },
    letters,
    label: `${spec.kind} @ (${x0.toFixed(2)}, ${y0.toFixed(2)}) rot${rot}`,
  }
}

/** bbox of a pad-like circuit-json element, or null if not a top-side obstacle. */
function obstacleBBox(e: any): { minx: number; miny: number; maxx: number; maxy: number; kind: string } | null {
  if (e.type === "pcb_smtpad") {
    if (e.layer && e.layer !== "top") return null
    const w = e.shape === "circle" ? 2 * (e.radius ?? 0) : (e.width ?? 0)
    const h = e.shape === "circle" ? 2 * (e.radius ?? 0) : (e.height ?? 0)
    if (e.shape === "polygon" && Array.isArray(e.points) && e.points.length) {
      const xs = e.points.map((p: Pt) => p.x)
      const ys = e.points.map((p: Pt) => p.y)
      return { minx: Math.min(...xs), miny: Math.min(...ys), maxx: Math.max(...xs), maxy: Math.max(...ys), kind: "smtpad" }
    }
    return { minx: e.x - w / 2, miny: e.y - h / 2, maxx: e.x + w / 2, maxy: e.y + h / 2, kind: "smtpad" }
  }
  if (e.type === "pcb_plated_hole") {
    const w = e.outer_width ?? e.outer_diameter ?? 0
    const h = e.outer_height ?? e.outer_diameter ?? 0
    return { minx: e.x - w / 2, miny: e.y - h / 2, maxx: e.x + w / 2, maxy: e.y + h / 2, kind: "plated-hole" }
  }
  if (e.type === "pcb_hole") {
    const d = e.hole_diameter ?? 0
    return { minx: e.x - d / 2, miny: e.y - d / 2, maxx: e.x + d / 2, maxy: e.y + d / 2, kind: "npth" }
  }
  return null
}

const rectGap = (
  a: { minx: number; miny: number; maxx: number; maxy: number },
  b: { minx: number; miny: number; maxx: number; maxy: number },
): number => {
  const dx = Math.max(a.minx - b.maxx, b.minx - a.maxx, 0)
  const dy = Math.max(a.miny - b.maxy, b.miny - a.maxy, 0)
  return Math.hypot(dx, dy)
}

export function applyBadgeRelief(
  maskGbrText: string,
  circuitJson: any[],
  board: string,
  layer: "top" | "bottom",
): { gbr: string; stats: BadgeReliefStats } {
  const stats: BadgeReliefStats = { badges: 0, failures: [], notes: [] }
  if (layer !== "top") return { gbr: maskGbrText, stats } // front-only

  // resolve placements — panel expands every instance's board badges
  const placed: PlacedBadge[] = []
  if (board === "panel") {
    for (const inst of PANEL_INSTANCES) {
      for (const spec of BADGE_RELIEF[inst.board] ?? []) {
        const p = placeBadge(spec, inst.center.x, inst.center.y)
        p.label = `${inst.id}:${p.label}`
        p.bounds = {
          minx: inst.center.x - inst.width / 2,
          miny: inst.center.y - inst.height / 2,
          maxx: inst.center.x + inst.width / 2,
          maxy: inst.center.y + inst.height / 2,
        }
        placed.push(p)
      }
    }
  } else {
    const pcbBoard = circuitJson.find((e) => e.type === "pcb_board")
    for (const spec of BADGE_RELIEF[board] ?? []) {
      const p = placeBadge(spec)
      if (pcbBoard?.width && pcbBoard?.height) {
        const bcx = pcbBoard.center?.x ?? 0
        const bcy = pcbBoard.center?.y ?? 0
        p.bounds = {
          minx: bcx - pcbBoard.width / 2,
          miny: bcy - pcbBoard.height / 2,
          maxx: bcx + pcbBoard.width / 2,
          maxy: bcy + pcbBoard.height / 2,
        }
      }
      placed.push(p)
    }
  }
  if (placed.length === 0) return { gbr: maskGbrText, stats }

  // --- hard checks ---
  const obstacles = circuitJson.map(obstacleBBox).filter(Boolean) as NonNullable<
    ReturnType<typeof obstacleBBox>
  >[]
  const vias = circuitJson.filter((e) => e.type === "pcb_via")

  for (const p of placed) {
    for (const path of p.letters) {
      if (path.strokeWidth < SLIVER_MIN_MM - 1e-9) {
        stats.failures.push(
          `${p.label}: letter mask sliver ${path.strokeWidth.toFixed(3)}mm < ${SLIVER_MIN_MM}mm floor — enlarge the badge`,
        )
      }
    }
    if (p.bounds) {
      if (
        p.rect.minx < p.bounds.minx + EDGE_CLEARANCE_MM ||
        p.rect.maxx > p.bounds.maxx - EDGE_CLEARANCE_MM ||
        p.rect.miny < p.bounds.miny + EDGE_CLEARANCE_MM ||
        p.rect.maxy > p.bounds.maxy - EDGE_CLEARANCE_MM
      ) {
        stats.failures.push(`${p.label}: opening rect within ${EDGE_CLEARANCE_MM}mm of the board edge`)
      }
    }
    let worst = Infinity
    let worstKind = ""
    for (const o of obstacles) {
      const g = rectGap(p.rect, o)
      if (g < worst) {
        worst = g
        worstKind = o.kind
      }
    }
    if (worst < PAD_CLEARANCE_MM) {
      stats.failures.push(
        `${p.label}: opening rect ${worst.toFixed(3)}mm from nearest ${worstKind} (< ${PAD_CLEARANCE_MM}mm) — move the badge`,
      )
    }
    const viasInside = vias.filter(
      (v) => v.x >= p.rect.minx && v.x <= p.rect.maxx && v.y >= p.rect.miny && v.y <= p.rect.maxy,
    ).length
    if (viasInside) stats.notes.push(`${p.label}: ${viasInside} via(s) inside the panel (exposed gold dots — OK)`)
  }
  if (stats.failures.length > 0) return { gbr: maskGbrText, stats }

  // --- aperture allocation (one circle per distinct stroke width) ---
  const lines = maskGbrText.split("\n")
  let maxCode = 9
  for (const ln of lines) {
    const a = ln.match(/^%ADD(\d+)/)
    if (a) maxCode = Math.max(maxCode, Number(a[1]))
  }
  const strokeCodes = new Map<string, number>()
  const newDefs: string[] = []
  const codeFor = (w: number): number => {
    const key = w.toFixed(6)
    const hit = strokeCodes.get(key)
    if (hit) return hit
    const code = ++maxCode
    strokeCodes.set(key, code)
    newDefs.push(`%ADD${code}C,${key}*%`)
    return code
  }

  // --- emit the badge blocks ---
  const block: string[] = []
  for (const p of placed) {
    block.push(`G04 badge-relief ${p.label} BEGIN*`)
    block.push("%LPD*%")
    block.push("G36*")
    block.push(`X${gcoord(p.rect.minx)}Y${gcoord(p.rect.miny)}D02*`)
    block.push(`X${gcoord(p.rect.maxx)}Y${gcoord(p.rect.miny)}D01*`)
    block.push(`X${gcoord(p.rect.maxx)}Y${gcoord(p.rect.maxy)}D01*`)
    block.push(`X${gcoord(p.rect.minx)}Y${gcoord(p.rect.maxy)}D01*`)
    block.push(`X${gcoord(p.rect.minx)}Y${gcoord(p.rect.miny)}D01*`)
    block.push("G37*")
    block.push("%LPC*%")
    for (const path of p.letters) {
      block.push(`D${codeFor(path.strokeWidth)}*`)
      block.push(`X${gcoord(path.points[0]!.x)}Y${gcoord(path.points[0]!.y)}D02*`)
      for (let i = 1; i < path.points.length; i++) {
        block.push(`X${gcoord(path.points[i]!.x)}Y${gcoord(path.points[i]!.y)}D01*`)
      }
    }
    block.push("%LPD*%")
    block.push(`G04 badge-relief ${p.label} END*`)
    stats.badges++
    stats.notes.push(
      `${p.label}: opening ${(p.rect.maxx - p.rect.minx).toFixed(1)}×${(p.rect.maxy - p.rect.miny).toFixed(1)}mm, ${p.letters.length} letter strokes`,
    )
  }

  // aperture defs after the converter's aperture list; block before M02
  let defAt = lines.findIndex((l) => l.startsWith("G04 aperture END LIST"))
  if (defAt < 0) defAt = lines.findIndex((l) => /^D\d+\*$/.test(l)) - 1
  if (defAt < 0) defAt = 0
  lines.splice(defAt + 1, 0, ...newDefs)

  let m02 = lines.findIndex((l) => l.trim() === "M02*")
  if (m02 < 0) m02 = lines.length
  lines.splice(m02, 0, ...block)

  return { gbr: lines.join("\n"), stats }
}
