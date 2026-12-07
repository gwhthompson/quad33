/**
 * Geometry of the Quad 33 silkscreen marks.
 *
 * Letterforms traced from the 1973 QUAD 33-303 instruction booklet cover
 * (p.1, measured from a 300 DPI render). The logotype is a
 * compass-and-rule monoline construction; measured regularities:
 *
 *   Q = perfect circle, Ø = cap height H (no tail on the 1973 mark)
 *   U = verticals + true semicircular bottom, W = 0.87H
 *   A = semicircular-apex arch (r = W/2) + crossbar at 0.28H, W = 0.88H
 *   D = stem + true semicircular bowl (r = H/2) with short flats, W = 0.87H
 *   stroke = H/18 (clamped to the 0.15 mm JLC silk floor)
 *   letter gaps 0.09H, widened to 0.12H before D (optical, per the scan)
 *
 * All outputs are centerline polylines in mm, origin at the LEFT BASELINE
 * of the first letter, +y up (tscircuit PCB frame). Arcs are tessellated
 * to ≤0.01 mm chord error so the silk gerber shows no visible faceting.
 *
 * This module is pure data — no tscircuit imports — so build scripts and
 * preview generators can consume it without pulling the core library.
 */

export type Pt = { x: number; y: number }
export type SilkPath = { points: Pt[]; strokeWidth: number }

/** JLC minimum silkscreen aperture (scripts/lib/jlc-capabilities.ts). */
export const SILK_STROKE_FLOOR_MM = 0.15

/** Stroke for a given cap height — H/18 per the scan, floored for fab. */
export const wordmarkStroke = (H: number) =>
  Math.max(H / 18, SILK_STROKE_FLOOR_MM)

/** Tessellate an arc (degrees, CCW positive) to ≤tol chord error. */
export function arcPoints(
  cx: number,
  cy: number,
  r: number,
  a0: number,
  a1: number,
  tol = 0.01,
): Pt[] {
  const sweep = Math.abs(a1 - a0)
  const maxStep = 2 * Math.acos(Math.max(0, 1 - tol / r)) * (180 / Math.PI)
  const n = Math.max(8, Math.ceil(sweep / Math.max(maxStep, 1)))
  const pts: Pt[] = []
  for (let i = 0; i <= n; i++) {
    const a = ((a0 + ((a1 - a0) * i) / n) * Math.PI) / 180
    pts.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) })
  }
  return pts
}

const rnd = (v: number) => Math.round(v * 1000) / 1000
const rndPts = (pts: Pt[]): Pt[] => pts.map((p) => ({ x: rnd(p.x), y: rnd(p.y) }))

export interface Wordmark {
  paths: SilkPath[]
  /** total ink width (left edge of Q to right edge of D) */
  width: number
  height: number
}

/**
 * The QUAD wordmark. Origin: left-most ink of the Q at x=0, baseline y=0.
 */
export function quadWordmark(H: number): Wordmark {
  const w = wordmarkStroke(H)
  const paths: SilkPath[] = []
  let x = 0

  // Q — full circle, outer Ø = H ⇒ centerline r = (H − w)/2, plus the tail:
  // a horizontal bar at 0.058H that osculates the lower-right arc and ends
  // at the circle's right tangent (measured from the cover scan — the 1973
  // mark is NOT a plain O).
  {
    const r = (H - w) / 2
    paths.push({ points: arcPoints(x + H / 2, H / 2, r, 0, 360), strokeWidth: w })
    paths.push({
      points: [
        { x: x + 0.67 * H, y: 0.058 * H },
        { x: x + 0.96 * H, y: 0.058 * H },
      ],
      strokeWidth: w,
    })
    x += H + 0.09 * H
  }

  // U — verticals + semicircular bottom, W = 0.87H
  {
    const W = 0.87 * H
    const r = (W - w) / 2
    const xl = x + w / 2
    const xr = x + W - w / 2
    const cy = W / 2 // arc centre height
    paths.push({
      points: [
        { x: xl, y: H - w / 2 },
        { x: xl, y: cy },
        ...arcPoints(x + W / 2, cy, r, 180, 360),
        { x: xr, y: cy },
        { x: xr, y: H - w / 2 },
      ],
      strokeWidth: w,
    })
    x += W + 0.09 * H
  }

  // A — semicircular-apex arch + crossbar at 0.28H, W = 0.88H
  {
    const W = 0.88 * H
    const r = (W - w) / 2
    const xl = x + w / 2
    const xr = x + W - w / 2
    const cy = H - W / 2 // apex arc centre
    paths.push({
      points: [
        { x: xl, y: 0 },
        { x: xl, y: cy },
        ...arcPoints(x + W / 2, cy, r, 180, 0),
        { x: xr, y: cy },
        { x: xr, y: 0 },
      ],
      strokeWidth: w,
    })
    paths.push({
      points: [
        { x: xl, y: 0.28 * H },
        { x: xr, y: 0.28 * H },
      ],
      strokeWidth: w,
    })
    x += W + 0.12 * H
  }

  // D — stem + semicircular bowl (r = H/2) with short flats, W = 0.87H
  {
    const W = 0.87 * H
    const xl = x + w / 2
    const bowlCx = x + W - H / 2 // bowl centre so outer bowl reaches x+W
    const r = (H - w) / 2
    paths.push({
      points: [
        { x: xl, y: w / 2 },
        { x: xl, y: H - w / 2 },
        { x: bowlCx, y: H - w / 2 },
        ...arcPoints(bowlCx, H / 2, r, 90, -90),
        { x: bowlCx, y: w / 2 },
        { x: xl, y: w / 2 },
      ],
      strokeWidth: w,
    })
    x += W
  }

  return { paths: paths.map((p) => ({ ...p, points: rndPts(p.points) })), width: x, height: H }
}

/**
 * Bold "33" — companion digits in the cover's bold-grotesque spirit,
 * simplified to monoline arcs (stroke 0.16H). Origin: left baseline.
 */
export function digits33(H: number): Wordmark {
  const w = Math.max(0.16 * H, SILK_STROKE_FLOOR_MM)
  const W = 0.62 * H
  const gap = 0.16 * H
  const paths: SilkPath[] = []

  const three = (ox: number) => {
    const r = 0.215 * H
    const cx = ox + W - w / 2 - r
    // upper bump: open at upper-left, sweeps through the right to mid-height
    paths.push({
      points: arcPoints(cx, H - w / 2 - r, r, 150, -80),
      strokeWidth: w,
    })
    // lower bump: mirror image, meets the upper at mid-height
    paths.push({
      points: arcPoints(cx, w / 2 + r, r, 80, -150),
      strokeWidth: w,
    })
  }

  three(0)
  three(W + gap)
  return {
    paths: paths.map((p) => ({ ...p, points: rndPts(p.points) })),
    width: 2 * W + gap,
    height: H,
  }
}

/**
 * Full lockup: [filled disc] QUAD 33 — returns paths for the wordmark and
 * digits plus the disc spec (rendered as <silkscreencircle isFilled>).
 * Origin: left edge of the disc, baseline y=0.
 */
export interface Lockup {
  paths: SilkPath[]
  disc: { cx: number; cy: number; r: number } | null
  width: number
  height: number
}

export function quadLockup(
  H: number,
  opts: { withDisc?: boolean; with33?: boolean } = {},
): Lockup {
  const { withDisc = true, with33 = true } = opts
  const discR = 0.75 * H // Ø 1.5H per the cover
  const discGap = 0.35 * H
  const x0 = withDisc ? 2 * discR + discGap : 0

  const wm = quadWordmark(H)
  const paths: SilkPath[] = wm.paths.map((p) => ({
    strokeWidth: p.strokeWidth,
    points: p.points.map((pt) => ({ x: rnd(pt.x + x0), y: pt.y })),
  }))

  let width = x0 + wm.width
  if (with33) {
    const gap33 = 0.55 * H
    const d33 = digits33(H)
    for (const p of d33.paths) {
      paths.push({
        strokeWidth: p.strokeWidth,
        points: p.points.map((pt) => ({ x: rnd(pt.x + width + gap33), y: pt.y })),
      })
    }
    width += gap33 + d33.width
  }

  return {
    paths,
    disc: withDisc ? { cx: rnd(discR), cy: rnd(H / 2), r: rnd(discR) } : null,
    width: rnd(width),
    height: H,
  }
}

/** Mirror paths about a vertical axis (for bottom-layer placement). */
export function mirrorPathsX(paths: SilkPath[], axisX: number): SilkPath[] {
  return paths.map((p) => ({
    strokeWidth: p.strokeWidth,
    points: p.points.map((pt) => ({ x: rnd(2 * axisX - pt.x), y: pt.y })),
  }))
}

/**
 * Filled disc as a single stroked path: a circle of radius r/2 drawn with
 * strokeWidth r — the round aperture sweeps ink from the centre to the rim.
 * (@tscircuit/core 0.0.2491 does not pass `isFilled` on <silkscreencircle>
 * through to `pcb_silkscreen_circle`, so fills are path-drawn.)
 */
export function filledDiscPaths(cx: number, cy: number, r: number): SilkPath[] {
  return [
    {
      points: rndPts(arcPoints(cx, cy, r / 2, 0, 360)),
      strokeWidth: rnd(r),
    },
  ]
}

/** Rotate paths CCW by angleDeg about (cx, cy) — tscircuit rotation is CCW+. */
export function rotatePaths(
  paths: SilkPath[],
  angleDeg: number,
  cx: number,
  cy: number,
): SilkPath[] {
  const a = (angleDeg * Math.PI) / 180
  const cos = Math.cos(a)
  const sin = Math.sin(a)
  return paths.map((p) => ({
    strokeWidth: p.strokeWidth,
    points: p.points.map((pt) => {
      const dx = pt.x - cx
      const dy = pt.y - cy
      return { x: rnd(cx + dx * cos - dy * sin), y: rnd(cy + dx * sin + dy * cos) }
    }),
  }))
}

/** Translate paths by (dx, dy). */
export function translatePaths(paths: SilkPath[], dx: number, dy: number): SilkPath[] {
  return shift(paths, dx, dy)
}

// ---------------------------------------------------------------------------
// Authentic on-board marks — traced from the etched artwork on the original
// cards (serial 6264 photos): the tape adaptor's stacked QUAD/33 boxed badge
// and the disc adaptor's single-line QUAD33 cartouche. Letterforms are condensed geometric
// caps with a thin stroke; the 33 is very bold with flat-top threes; the
// badge Q carries a comma-curl descender.
// ---------------------------------------------------------------------------

const shift = (paths: SilkPath[], dx: number, dy: number): SilkPath[] =>
  paths.map((p) => ({
    strokeWidth: p.strokeWidth,
    points: p.points.map((pt) => ({ x: rnd(pt.x + dx), y: rnd(pt.y + dy) })),
  }))

/**
 * Per-letter widths as fractions of cap height, measured off the original
 * etch (tape adaptor photograph, panel 145×122 px, QUAD cap 33 px). The 2026-07-12 rollout assumed a uniform
 * 0.68 h for all four, which made A and U ~30 % too wide and jammed the A
 * into the D; the widths below are the measured ones.
 */
const BADGE_CAP_W: Record<"Q" | "U" | "A" | "D", number> = {
  Q: 0.697,
  U: 0.606,
  A: 0.515,
  D: 0.606,
}

/** Condensed badge capitals Q/U/A/D at cap height h (centerline paths).
 *  Returns paths + advance width. Stroke = 0.09h (measured original: 0.091). */
function badgeCap(ch: "Q" | "U" | "A" | "D", h: number): { paths: SilkPath[]; width: number } {
  const s = Math.max(0.09 * h, SILK_STROKE_FLOOR_MM)
  const W = BADGE_CAP_W[ch] * h
  const r = (W - s) / 2 // cap radius of the condensed stadium forms
  const paths: SilkPath[] = []
  switch (ch) {
    case "Q": {
      // stadium O: semicircular caps, straight sides
      paths.push({
        points: [
          { x: s / 2, y: h - W / 2 },
          ...arcPoints(W / 2, h - W / 2, r, 180, 0),
          { x: W - s / 2, y: W / 2 },
          ...arcPoints(W / 2, W / 2, r, 0, -180),
          { x: s / 2, y: h - W / 2 },
        ],
        strokeWidth: s,
      })
      // tail: a short stub dropping from the bottom-RIGHT of the bowl. The
      // original is not a comma-curl to the lower-left (2026-08-05 diagnosis,
      // original-QUAD-10x.png) — the earlier lower-left curl read as a tick.
      paths.push({
        points: [
          { x: 0.62 * W, y: 0.10 * h },
          { x: 0.70 * W, y: -0.02 * h },
          { x: 0.74 * W, y: -0.11 * h },
        ],
        strokeWidth: s,
      })
      break
    }
    case "U": {
      paths.push({
        points: [
          { x: s / 2, y: h - s / 2 },
          { x: s / 2, y: W / 2 },
          ...arcPoints(W / 2, W / 2, r, 180, 360),
          { x: W - s / 2, y: W / 2 },
          { x: W - s / 2, y: h - s / 2 },
        ],
        strokeWidth: s,
      })
      break
    }
    case "A": {
      // pointed apex, straight legs, bar at 0.30h terminating on the legs
      paths.push({
        points: [
          { x: s / 2, y: 0 },
          { x: W / 2, y: h - s / 2 },
          { x: W - s / 2, y: 0 },
        ],
        strokeWidth: s,
      })
      const legX = s / 2 + (W / 2 - s / 2) * (0.30 * h) / (h - s / 2)
      paths.push({
        points: [
          { x: legX, y: 0.30 * h },
          { x: W - legX, y: 0.30 * h },
        ],
        strokeWidth: s,
      })
      break
    }
    case "D": {
      const rr = 0.42 * W
      paths.push({
        points: [
          { x: s / 2, y: s / 2 },
          { x: s / 2, y: h - s / 2 },
          { x: W - s / 2 - rr, y: h - s / 2 },
          ...arcPoints(W - s / 2 - rr, h - s / 2 - rr, rr, 90, 0),
          { x: W - s / 2, y: s / 2 + rr },
          ...arcPoints(W - s / 2 - rr, s / 2 + rr, rr, 0, -90),
          { x: s / 2, y: s / 2 },
        ],
        strokeWidth: s,
      })
      break
    }
  }
  return { paths: paths.map((p) => ({ ...p, points: rndPts(p.points) })), width: W }
}

/**
 * Bold 3 at digit height h (the badge/cartouche style): **double-bowl, round
 * top, both bowls open to the left**, fused at a waist.
 *
 * Corrected 2026-08-05. The previous construction (flat top bar + diagonal
 * into a waist + one 215°-sweep arc at 0.22h weight) is not the original's
 * glyph family — the etch on the serial-6264 card shows a rounded top and two
 * stacked left-open bowls (original-33-10x.png). At this stroke weight the
 * single fat arc also closed on itself and read slab-shouldered, with the
 * upper counter squeezed to a slot. Both bowls are drawn as ONE polyline: the
 * straight hop between the two arc terminals *is* the waist.
 *
 * Fractions of h: stroke 0.22, lower bowl centreline r 0.25, upper r 0.20;
 * sweeps upper 150°→−80°, lower 80°→−150° (both clockwise ⇒ open left).
 */
function boldThree(h: number): { paths: SilkPath[]; width: number } {
  const s = Math.max(0.22 * h, SILK_STROKE_FLOOR_MM)
  const rLo = 0.25 * h
  const rUp = 0.20 * h
  const W = 2 * (rLo + s / 2) // outer width of the lower (widest) bowl
  const upper = arcPoints(W - (rUp + s / 2), h - s / 2 - rUp, rUp, 150, -80)
  const lower = arcPoints(rLo + s / 2, s / 2 + rLo, rLo, 80, -150)
  return {
    paths: [{ points: rndPts([...upper, ...lower]), strokeWidth: s }],
    width: W,
  }
}

export interface Badge {
  paths: SilkPath[]
  /** outline box, drawn as a silkscreenpath rect (centerline) */
  box: { x: number; y: number; width: number; height: number; strokeWidth: number }
  width: number
  height: number
}

/**
 * Stacked QUAD/33 boxed badge — the tape adaptor's mark. `boxH` = overall
 * box height in mm. Origin: bottom-left of the box outline.
 */
export function quadBadgeStacked(boxH: number): Badge {
  // Proportions measured off the original etch (2026-08-05 diagnosis). The
  // 2026-07-12 figures (cap 0.30, dig 0.42, tracking 0.10 capH, digit gap
  // 0.22 digH) put 56 % more ink on the panel than the original and let the
  // oversized 33 out-weigh the wordmark; tracking that tight also welded QUAD
  // into one wireframe mass. Original: cap 0.270 boxH, 33 0.361 boxH,
  // tracking 0.34 capH, digit gap 0.114 digH, QUAD ink 0.786 of box width,
  // margins 0.156 top / 0.107 bottom, panel aspect W/H 1.189.
  const capH = 0.270 * boxH // QUAD line cap height
  const digH = 0.361 * boxH // 33 line height (bold, but NOT dominant)
  const gapLetters = 0.34 * capH
  const q = ["Q", "U", "A", "D"].map((c) => badgeCap(c as any, capH))
  const quadW = q.reduce((w, g) => w + g.width, 0) + gapLetters * 3
  const t = boldThree(digH)
  const gap33 = 0.114 * digH
  const dig33W = 2 * t.width + gap33
  // box width set by the wordmark filling 0.786 of it (the 33 line never
  // governs at these ratios; the second term is a guard, not the driver)
  const boxW = Math.max(quadW / 0.786, dig33W * 1.35)
  const boxStroke = Math.max(0.05 * boxH, SILK_STROKE_FLOOR_MM)

  const paths: SilkPath[] = []
  // QUAD line — upper band
  let x = (boxW - quadW) / 2
  const yQuad = boxH * (1 - 0.156 - 0.270)
  for (const g of q) {
    paths.push(...shift(g.paths, x, yQuad))
    x += g.width + gapLetters
  }
  // 33 line — lower band
  const x3 = (boxW - dig33W) / 2
  const y33 = 0.107 * boxH
  paths.push(...shift(t.paths, x3, y33))
  paths.push(...shift(t.paths, x3 + t.width + gap33, y33))

  return {
    paths,
    box: { x: 0, y: 0, width: rnd(boxW), height: boxH, strokeWidth: boxStroke },
    width: rnd(boxW),
    height: boxH,
  }
}

/**
 * Single-line QUAD33 cartouche — the disc adaptor's mark. `capH` = letter
 * cap height in mm. Origin: bottom-left of the box outline.
 */
export function quadCartouche(capH: number): Badge {
  // Tracking corrected 0.14 → 0.34 capH (2026-08-05): the cartouche shares
  // badgeCap/boldThree with the stacked badge and carried the same jammed
  // wordmark. innerW is now derived from the SAME terms the layout below
  // advances through — the old expression counted 4.5 gaps where the loop
  // advanced 5.5, so the right-hand pad was silently gapLetters short. At
  // 0.14 capH that hid inside the padding; at 0.34 it would have put the
  // trailing 3 within 0.03 mm of the frame.
  const gapLetters = 0.34 * capH
  const wordGap = 0.9 * capH // QUAD | 33 word space
  const q = ["Q", "U", "A", "D"].map((c) => badgeCap(c as any, capH))
  const t = boldThree(capH)
  const gap33 = 0.114 * capH
  const padX = 0.35 * capH
  const padY = 0.30 * capH
  const descent = 0.16 * capH // Q tail dips below baseline
  const innerW =
    q.reduce((w, g) => w + g.width, 0) + gapLetters * 3 + wordGap + 2 * t.width + gap33
  const boxW = innerW + 2 * padX
  const boxH = capH + 2 * padY + descent
  const boxStroke = Math.max(0.10 * capH, SILK_STROKE_FLOOR_MM)

  const paths: SilkPath[] = []
  let x = padX
  const yBase = padY + descent
  q.forEach((g, i) => {
    paths.push(...shift(g.paths, x, yBase))
    x += g.width + (i < q.length - 1 ? gapLetters : wordGap)
  })
  paths.push(...shift(t.paths, x, yBase))
  x += t.width + gap33
  paths.push(...shift(t.paths, x, yBase))

  return {
    paths,
    box: { x: 0, y: 0, width: rnd(boxW), height: rnd(boxH), strokeWidth: boxStroke },
    width: rnd(boxW),
    height: rnd(boxH),
  }
}

/**
 * Barbed pin arrow (the tape adaptor's finger markers): straight shaft with
 * an open-V head. Points in +y; rotate at placement. `len` in mm.
 * Origin: tail of the shaft.
 */
export function pinArrow(len: number, strokeWidth = SILK_STROKE_FLOOR_MM): SilkPath[] {
  const head = Math.min(0.35 * len, 1.2)
  return [
    { points: [{ x: 0, y: 0 }, { x: 0, y: len }], strokeWidth },
    {
      points: [
        { x: -head * 0.45, y: len - head },
        { x: 0, y: len },
        { x: head * 0.45, y: len - head },
      ],
      strokeWidth,
    },
  ]
}
