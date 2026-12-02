/**
 * rs274x.ts — an INDEPENDENT RS-274X (extended Gerber) reader for the
 * round-trip ERC gate (check:gerber-erc).
 *
 * Independence is the whole point of this module: it shares no code — and no
 * intermediate representation — with the emission/CAM path
 * (circuit-json-to-gerber, scripts/lib/normalize-*.ts, scripts/lib/gerber-
 * antipads.ts). It reads only the bytes that ship to the fab, so a defect
 * introduced anywhere in emission or CAM shows up here as geometry that
 * disagrees with the netlist.
 *
 * FAIL-CLOSED BY CONSTRUCTION. Every line must match a construct this reader
 * understands; anything else throws GerberParseError (the CLI maps that to
 * exit 2, a harness error, never a silent pass). A gate that skips what it
 * cannot read is a gate that certifies its own blind spots.
 *
 * Supported surface (enumerated from the shipped bytes, 2026-07-27):
 *   %FSLAXaYb%, %MOMM%, %LPD%/%LPC%, %ADDnn{C,R,O,<macro>}%, %AM…%,
 *   %TF…%/%TA…%/%TO…%/%TD%, G01/G36/G37/G74/G75, G04 comments,
 *   Dnn aperture select, X…Y…D01/D02/D03, M02.
 * Aperture macros: primitive codes 1 (circle), 4 (outline), 20 (vector line),
 * 21 (centre line), 0 (comment), with a full $-parameter expression evaluator.
 *
 * NOT supported, and therefore hard errors rather than approximations:
 *   arcs (G02/G03 — zero in the fleet), inches (%MOIN%), apertures with a
 *   hole parameter, strokes with a non-circular aperture, macro exposure 0
 *   (clear inside an aperture), step-and-repeat (%SR%), G54/G55, multi-contour
 *   regions with unclosed contours.
 */

export class GerberParseError extends Error {
  constructor(
    message: string,
    readonly file: string,
    readonly line: number,
    readonly text: string,
  ) {
    super(`${file}:${line}: ${message} — ${JSON.stringify(text)}`)
    this.name = "GerberParseError"
  }
}

export interface Disc {
  k: "disc"
  x: number
  y: number
  r: number
}
/** Axis-aligned only. Anything rotated is emitted as a Poly at parse time. */
export interface Rect {
  k: "rect"
  x: number
  y: number
  w: number
  h: number
}
/** Stadium: every point within `r` of segment a→b. */
export interface Cap {
  k: "cap"
  ax: number
  ay: number
  bx: number
  by: number
  r: number
}
/** Closed simple contour, flat [x0,y0,x1,y1,…]; filled even-odd. */
export interface Poly {
  k: "poly"
  pts: number[]
}
export type Shape = Disc | Rect | Cap | Poly

export interface Prim {
  s: Shape
  /** true = LPD (add copper), false = LPC (clear copper). */
  dark: boolean
  /** 0-based index of the maximal same-polarity block this primitive sits in. */
  block: number
  y0: number
  y1: number
  x0: number
  x1: number
}

export interface ParsedGerber {
  prims: Prim[]
  /** number of maximal same-polarity blocks (blocks alternate D/C). */
  blockCount: number
  /** polarity of each block, indexed by block number. */
  blockDark: boolean[]
  counts: Record<string, number>
}

/** Axis-aligned bounds of one gerber primitive, as a flat tuple.
 *  NAMED `primBounds`, not `shapeBounds`, on purpose: `geometry.ts` exports an
 *  unrelated `shapeBounds()` over the DESIGN-side shape union returning a
 *  `Bounds` object. The two live on opposite sides of the round-trip
 *  independence boundary and must never be mistaken for one another. */
export function primBounds(s: Shape): [number, number, number, number] {
  switch (s.k) {
    case "disc":
      return [s.x - s.r, s.y - s.r, s.x + s.r, s.y + s.r]
    case "rect":
      return [s.x - s.w / 2, s.y - s.h / 2, s.x + s.w / 2, s.y + s.h / 2]
    case "cap":
      return [
        Math.min(s.ax, s.bx) - s.r,
        Math.min(s.ay, s.by) - s.r,
        Math.max(s.ax, s.bx) + s.r,
        Math.max(s.ay, s.by) + s.r,
      ]
    case "poly": {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
      for (let i = 0; i < s.pts.length; i += 2) {
        const x = s.pts[i]!, y = s.pts[i + 1]!
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
      }
      return [x0, y0, x1, y1]
    }
  }
}

// ─────────────────────────────────────────────────── aperture macro support

type MacroBody = string[]

/** Tiny arithmetic evaluator over macro parameters ($1…$n). Gerber macro
 *  expressions use `x`/`X` for multiply and `/` for divide. */
function evalExpr(src: string, args: number[], err: (m: string) => never): number {
  const s = src.replace(/\s+/g, "")
  let i = 0
  const peek = () => s[i]
  const expr = (): number => {
    let v = term()
    for (;;) {
      const c = peek()
      if (c === "+") { i++; v += term() }
      else if (c === "-") { i++; v -= term() }
      else return v
    }
  }
  const term = (): number => {
    let v = unary()
    for (;;) {
      const c = peek()
      if (c === "x" || c === "X") { i++; v *= unary() }
      else if (c === "/") { i++; v /= unary() }
      else return v
    }
  }
  const unary = (): number => {
    if (peek() === "-") { i++; return -unary() }
    if (peek() === "+") { i++; return unary() }
    return atom()
  }
  const atom = (): number => {
    if (peek() === "(") {
      i++
      const v = expr()
      if (peek() !== ")") err(`macro expression: expected ')' in ${JSON.stringify(src)}`)
      i++
      return v
    }
    if (peek() === "$") {
      i++
      let d = ""
      while (i < s.length && s[i]! >= "0" && s[i]! <= "9") d += s[i++]!
      if (!d) err(`macro expression: bare '$' in ${JSON.stringify(src)}`)
      const n = Number(d)
      if (!(n >= 1) || args[n - 1] === undefined)
        err(`macro expression: $${n} has no argument in ${JSON.stringify(src)}`)
      return args[n - 1]!
    }
    let d = ""
    while (i < s.length && /[0-9.]/.test(s[i]!)) d += s[i++]!
    if (!d) err(`macro expression: unparsable at offset ${i} of ${JSON.stringify(src)}`)
    const v = Number(d)
    if (!Number.isFinite(v)) err(`macro expression: non-finite literal ${JSON.stringify(d)}`)
    return v
  }
  const v = expr()
  if (i !== s.length) err(`macro expression: trailing ${JSON.stringify(s.slice(i))} in ${JSON.stringify(src)}`)
  return v
}

const rot = (x: number, y: number, deg: number): [number, number] => {
  if (deg === 0) return [x, y]
  const a = (deg * Math.PI) / 180
  const c = Math.cos(a), s = Math.sin(a)
  return [x * c - y * s, x * s + y * c]
}

/** Instantiate a macro at (cx,cy) → the shapes its primitives cover. */
function expandMacro(
  name: string,
  body: MacroBody,
  args: number[],
  cx: number,
  cy: number,
  err: (m: string) => never,
): Shape[] {
  const out: Shape[] = []
  for (const raw of body) {
    const stmt = raw.trim()
    if (!stmt) continue
    if (/^0(\s|$)/.test(stmt)) continue // primitive code 0 = comment
    if (stmt.includes("=")) err(`macro ${name}: variable assignment is unsupported (${stmt})`)
    const f = stmt.split(",")
    const num = (idx: number): number => {
      if (f[idx] === undefined) err(`macro ${name}: missing field ${idx} in ${stmt}`)
      return evalExpr(f[idx]!, args, err)
    }
    const code = num(0)
    const exposure = num(1)
    if (exposure !== 1) err(`macro ${name}: exposure ${exposure} (clear-inside-aperture) is unsupported`)
    if (code === 1) {
      // circle: exposure, diameter, x, y [, rotation]
      const d = num(2)
      const [px, py] = rot(num(3), num(4), f[5] !== undefined ? num(5) : 0)
      out.push({ k: "disc", x: cx + px, y: cy + py, r: d / 2 })
    } else if (code === 21) {
      // centre line: exposure, w, h, x, y, rotation
      const w = num(2), h = num(3)
      const r = f[6] !== undefined ? num(6) : 0
      const [px, py] = rot(num(4), num(5), r)
      out.push(rectShape(cx + px, cy + py, w, h, r))
    } else if (code === 20) {
      // vector line: exposure, width, x1, y1, x2, y2, rotation
      const w = num(2)
      const r = f[7] !== undefined ? num(7) : 0
      const [ax, ay] = rot(num(3), num(4), r)
      const [bx, by] = rot(num(5), num(6), r)
      // Butt-capped in the spec; modelled as the exact rectangle, not a capsule.
      out.push(vectorLine(cx + ax, cy + ay, cx + bx, cy + by, w))
    } else if (code === 4) {
      // outline: exposure, n, x0,y0, …, xn,yn, rotation
      const n = num(2)
      if (!Number.isInteger(n) || n < 1) err(`macro ${name}: bad outline vertex count ${n}`)
      const r = f[4 + 2 * n] !== undefined ? num(4 + 2 * n) : 0
      const pts: number[] = []
      for (let v = 0; v <= n; v++) {
        const [px, py] = rot(num(3 + 2 * v), num(4 + 2 * v), r)
        pts.push(cx + px, cy + py)
      }
      out.push({ k: "poly", pts })
    } else {
      err(`macro ${name}: primitive code ${code} is unsupported`)
    }
  }
  if (!out.length) err(`macro ${name}: expanded to no shapes`)
  return out
}

function rectShape(x: number, y: number, w: number, h: number, deg: number): Shape {
  const d = ((deg % 360) + 360) % 360
  if (d === 0 || d === 180) return { k: "rect", x, y, w, h }
  if (d === 90 || d === 270) return { k: "rect", x, y, w: h, h: w }
  const hw = w / 2, hh = h / 2
  const pts: number[] = []
  for (const [dx, dy] of [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]] as const) {
    const [px, py] = rot(dx, dy, deg)
    pts.push(x + px, y + py)
  }
  return { k: "poly", pts }
}

function vectorLine(ax: number, ay: number, bx: number, by: number, w: number): Shape {
  const dx = bx - ax, dy = by - ay
  const len = Math.hypot(dx, dy)
  if (len === 0) return { k: "rect", x: ax, y: ay, w, h: w }
  const nx = (-dy / len) * (w / 2), ny = (dx / len) * (w / 2)
  return { k: "poly", pts: [ax + nx, ay + ny, bx + nx, by + ny, bx - nx, by - ny, ax - nx, ay - ny] }
}

// ────────────────────────────────────────────────────────────────── parser

interface Aperture {
  kind: "C" | "R" | "O" | "macro"
  /** C: [dia]; R/O: [w,h]; macro: the %ADD arguments. */
  params: number[]
  macro?: string
}

export function parseGerber(text: string, file: string): ParsedGerber {
  const lines = text.split("\n")
  const prims: Prim[] = []
  const counts: Record<string, number> = {}
  const bump = (k: string) => { counts[k] = (counts[k] ?? 0) + 1 }

  let ln = 0
  const err: (m: string) => never = (m) => { throw new GerberParseError(m, file, ln, lines[ln - 1] ?? "") }

  let intDigits = 0, decDigits = 0, fmtSeen = false, unitSeen = false
  const macros = new Map<string, MacroBody>()
  const apertures = new Map<number, Aperture>()
  let cur: Aperture | null = null
  let curCode = -1
  let dark = true
  let block = 0
  const blockDark: boolean[] = [true]
  let inRegion = false
  let regionPts: number[] = []
  let px: number | null = null
  let py: number | null = null
  let ended = false

  const pushShape = (s: Shape) => {
    const [x0, y0, x1, y1] = primBounds(s)
    if (![x0, y0, x1, y1].every(Number.isFinite)) err(`primitive has non-finite bounds`)
    prims.push({ s, dark, block, x0, y0, x1, y1 })
  }

  const coord = (raw: string): number => {
    const neg = raw.startsWith("-")
    const digits = raw.replace(/^[+-]/, "")
    if (!/^\d+$/.test(digits)) err(`bad coordinate ${JSON.stringify(raw)}`)
    if (digits.length > intDigits + decDigits)
      err(`coordinate ${JSON.stringify(raw)} exceeds ${intDigits}.${decDigits} format`)
    const v = Number(digits) / 10 ** decDigits
    return neg ? -v : v
  }

  const closeRegion = () => {
    if (regionPts.length >= 6) {
      // Drop an explicit closing vertex; the fill treats the contour as closed.
      const n = regionPts.length
      if (
        Math.abs(regionPts[0]! - regionPts[n - 2]!) < 1e-9 &&
        Math.abs(regionPts[1]! - regionPts[n - 1]!) < 1e-9
      ) regionPts = regionPts.slice(0, n - 2)
    }
    if (regionPts.length >= 6) { pushShape({ k: "poly", pts: regionPts }); bump("region") }
    else if (regionPts.length) err(`region contour with only ${regionPts.length / 2} vertices`)
    regionPts = []
  }

  for (let i = 0; i < lines.length; i++) {
    ln = i + 1
    const L = lines[i]!.trim()
    if (L === "") continue
    if (ended) err(`content after M02`)

    // ---- aperture macro definition: %AM<name>* … *% ----
    if (L.startsWith("%AM")) {
      const nm = /^%AM([A-Za-z0-9_.$]+)\*$/.exec(L)
      if (!nm) err(`malformed %AM header`)
      // Macro bodies are '*'-terminated STATEMENTS, not lines: the shipped
      // HORZPILL/VERTPILL macros both carry a comment primitive with no '*'
      // ("0 $4 = Circle center offset"), which a spec reader folds into the
      // next statement. Accumulate raw text, then split on '*'.
      let raw = ""
      let closed = false
      while (++i < lines.length) {
        ln = i + 1
        const B = lines[i]!.trim()
        if (B.endsWith("*%")) { raw += B.slice(0, -1) + "\n"; closed = true; break }
        raw += B + "\n"
      }
      if (!closed) err(`unterminated %AM ${nm[1]}`)
      const body: MacroBody = raw.split("*").map((s) => s.trim()).filter((s) => s !== "")
      macros.set(nm[1]!, body)
      bump("macroDef")
      continue
    }

    let m: RegExpExecArray | null

    if ((m = /^%FSLAX(\d)(\d)Y(\d)(\d)\*%$/.exec(L))) {
      if (m[1] !== m[3] || m[2] !== m[4]) err(`asymmetric coordinate format X${m[1]}${m[2]} Y${m[3]}${m[4]}`)
      intDigits = Number(m[1]); decDigits = Number(m[2]); fmtSeen = true
      continue
    }
    if (L === "%MOMM*%") { unitSeen = true; continue }
    if (L === "%LPD*%" || L === "%LPC*%") {
      const d = L === "%LPD*%"
      if (d !== dark) { dark = d; block++; blockDark.push(d) }
      continue
    }
    if (/^%T[FAOD][^%]*\*%$/.test(L)) continue // attributes: no geometry
    if (/^G0*4(\s|\*)/.test(L)) continue // comment
    if (L === "G01*" || L === "G1*" || L === "G75*" || L === "G74*") continue
    if (L === "G36*") {
      if (inRegion) err(`nested G36`)
      inRegion = true; regionPts = []; continue
    }
    if (L === "G37*") {
      if (!inRegion) err(`G37 without G36`)
      closeRegion(); inRegion = false; continue
    }

    if ((m = /^%ADD(\d+)([A-Za-z_.$][A-Za-z0-9_.$]*)(?:,([^*]*))?\*%$/.exec(L))) {
      const code = Number(m[1])
      const tmpl = m[2]!
      const args = (m[3] ?? "").split("X").filter((s) => s !== "").map((s) => {
        const v = Number(s)
        if (!Number.isFinite(v)) err(`aperture D${code}: non-numeric parameter ${JSON.stringify(s)}`)
        return v
      })
      if (apertures.has(code)) err(`aperture D${code} redefined`)
      if (tmpl === "C") {
        if (args.length !== 1) err(`aperture D${code}: circle takes 1 parameter, got ${args.length} (hole-in-aperture unsupported)`)
        apertures.set(code, { kind: "C", params: args })
      } else if (tmpl === "R" || tmpl === "O") {
        if (args.length !== 2) err(`aperture D${code}: ${tmpl} takes 2 parameters, got ${args.length} (hole-in-aperture unsupported)`)
        apertures.set(code, { kind: tmpl, params: args })
      } else if (tmpl === "P") {
        err(`aperture D${code}: regular-polygon template P is unsupported`)
      } else {
        if (!macros.has(tmpl)) err(`aperture D${code} references undefined macro ${tmpl}`)
        apertures.set(code, { kind: "macro", params: args, macro: tmpl })
      }
      bump("aperture")
      continue
    }

    if ((m = /^D(\d+)\*$/.exec(L))) {
      const code = Number(m[1])
      if (code < 10) err(`bare D${code} (D01/D02/D03 must carry coordinates)`)
      const ap = apertures.get(code)
      if (!ap) err(`select of undefined aperture D${code}`)
      cur = ap; curCode = code
      continue
    }

    if ((m = /^(?:X([+-]?\d+))?(?:Y([+-]?\d+))?D0?([123])\*$/.exec(L))) {
      if (!fmtSeen) err(`coordinate before %FS`)
      if (!unitSeen) err(`coordinate before %MOMM`)
      const x: number | null = m[1] !== undefined ? coord(m[1]) : px
      const y: number | null = m[2] !== undefined ? coord(m[2]) : py
      if (x === null || y === null) err(`modal coordinate with no prior value`)
      const op = Number(m[3])
      if (inRegion) {
        if (op === 3) err(`D03 flash inside a G36 region`)
        if (op === 2) closeRegion()
        regionPts.push(x, y)
      } else if (op === 1) {
        if (px === null || py === null) err(`D01 draw with no current point`)
        if (!cur) err(`D01 draw with no aperture selected`)
        if (cur.kind !== "C") err(`D01 draw with non-circular aperture D${curCode} (${cur.kind}) is unsupported`)
        pushShape({ k: "cap", ax: px, ay: py, bx: x, by: y, r: cur.params[0]! / 2 })
        bump("draw")
      } else if (op === 3) {
        if (!cur) err(`D03 flash with no aperture selected`)
        if (cur.kind === "C") pushShape({ k: "disc", x, y, r: cur.params[0]! / 2 })
        else if (cur.kind === "R") pushShape({ k: "rect", x, y, w: cur.params[0]!, h: cur.params[1]! })
        else if (cur.kind === "O") {
          const [w, h] = [cur.params[0]!, cur.params[1]!]
          const r = Math.min(w, h) / 2
          const dx = Math.max(0, (w - h) / 2), dy = Math.max(0, (h - w) / 2)
          pushShape({ k: "cap", ax: x - dx, ay: y - dy, bx: x + dx, by: y + dy, r })
        } else {
          for (const s of expandMacro(cur.macro!, macros.get(cur.macro!)!, cur.params, x, y, err)) pushShape(s)
        }
        bump("flash")
      }
      px = x; py = y
      continue
    }

    if (L === "M02*" || L === "M0*" || L === "M2*") { ended = true; continue }

    err(`unrecognised construct`)
  }

  if (inRegion) err(`file ends inside a G36 region`)
  if (!fmtSeen) err(`no %FS coordinate format`)
  if (!unitSeen) err(`no %MOMM unit declaration (inches are unsupported)`)
  if (!ended) err(`file has no M02`)

  return { prims, blockCount: block + 1, blockDark, counts }
}
