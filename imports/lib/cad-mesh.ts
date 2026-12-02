/**
 * Coloured 3D bodies for the hand-built through-hole imports, returned as OBJ data URLs for
 * `cadModel={{ objUrl }}`.
 *
 * Why a mesh and not jscad or an EasyEDA model (node_modules/@tscircuit/3d-viewer/dist/index.js,
 * 0.0.575; the runframe bundle the board viewer serves behaves the same):
 *   - a jscad model is coloured from its root geometry's `color` alone, white otherwise
 *     (convertCSGToThreeGeom from line 30575, colour pick at lines 30585-30589), and
 *     @jscad/modeling 2.13's union drops `colorize` (tested), so a coloured union renders white;
 *   - the OBJ loader rewrites every embedded material colour to its green channel,
 *     "Kd $2 $2 $2" (useGlobalObjLoader from line 31361, rewrite at lines 31390-31393), so
 *     EasyEDA models render grey;
 *   - per-vertex OBJ colours ("v x y z r g b") pass through three's OBJLoader untouched.
 *
 * Frame: mm, z up, origin = centre of the component on the board surface, pin1 at -x and
 * pin2 at +x as every footprint here places them. Colours are sRGB hex, linearised here
 * because the viewer takes vertex colours as linear.
 */

type Vec3 = [number, number, number]

/** Tinned leads: hex read from the leads in Panasonic's FR p.1 product photo. */
export const TINNED = 0xc4c4c4
/** Leads stop 1 mm below the underside of a 1.4 mm board (tscircuit's default thickness). */
const LEAD_TIP = -2.4

class Mesh {
  private v: string[] = []
  private f: string[] = []

  private put(p: number[], n: number[], hex: number): number {
    const c = [16, 8, 0].map((s) => (((hex >> s) & 255) / 255) ** 2.2)
    const fmt = (xs: number[], dp: number) => xs.map((x) => +x.toFixed(dp)).join(" ")
    return this.v.push(`v ${fmt(p, 3)} ${fmt(c, 3)}\nvn ${fmt(n, 2)}`)
  }

  private face(ix: number[]) {
    this.f.push(`f ${ix.map((i) => `${i}//${i}`).join(" ")}`)
  }

  /** Solid of revolution: profile [[r, h], ...] about z (or x) through `at`, swept from..to rad.
   *  Walk the profile with the outside on its right (up the wall, inward across a top). */
  lathe(hex: number, profile: number[][], o: { at?: Vec3; alongX?: boolean; n?: number; from?: number; to?: number } = {}) {
    const { at = [0, 0, 0], alongX = false, n = 32, from = 0, to = 2 * Math.PI } = o
    const axis = (q: number[]) => (alongX ? [q[2], q[0], q[1]] : q)
    for (let i = 1; i < profile.length; i++) {
      const [r0, h0] = profile[i - 1], [r1, h1] = profile[i], d = Math.hypot(r1 - r0, h1 - h0)
      const ring = (k: number) => {
        const a = from + ((to - from) * k) / n, ca = Math.cos(a), sa = Math.sin(a)
        const nrm = axis([((h1 - h0) / d) * ca, ((h1 - h0) / d) * sa, (r0 - r1) / d])
        const pt = (r: number, h: number) => axis([r * ca, r * sa, h]).map((x, t) => x + at[t])
        return [this.put(pt(r0, h0), nrm, hex), this.put(pt(r1, h1), nrm, hex)]
      }
      for (let k = 0, p = ring(0); k < n; k++) {
        const q = ring(k + 1)
        this.face([p[0], q[0], q[1], p[1]])
        p = q
      }
    }
    return this
  }

  /** Axis-aligned box from corner lo to corner hi. */
  box(hex: number, lo: Vec3, hi: Vec3) {
    const corner = (i: number) => [i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]]
    const sides: [number[], number[]][] = [
      [[0, 2, 3, 1], [0, 0, -1]], [[4, 5, 7, 6], [0, 0, 1]], [[0, 1, 5, 4], [0, -1, 0]],
      [[2, 6, 7, 3], [0, 1, 0]], [[0, 4, 6, 2], [-1, 0, 0]], [[1, 3, 7, 5], [1, 0, 0]],
    ]
    for (const [q, n] of sides) this.face(q.map((i) => this.put(corner(i), n, hex)))
    return this
  }

  /** Straight round lead of diameter d at (x, y), from `top` down through the board. */
  lead(x: number, d: number, top: number, hex = TINNED, y = 0) {
    return this.lathe(hex, [[0, LEAD_TIP], [d / 2, LEAD_TIP], [d / 2, top], [0, top]], { at: [x, y, 0], n: 8 })
  }

  /** The OBJ as a data URL: the URL parser strips raw newlines, so they travel as %0A. */
  get url() {
    return `data:text/plain,${[...this.v, ...this.f].join("%0A").replace(/\n/g, "%0A")}`
  }
}

/** Radial can of diameter d and height l, seated on the board, leads at ±pitch/2. The sleeve
 *  rolls over both ends with a seal groove near the leads. `stripe` draws the minus band, with
 *  marks in the sleeve colour, on the pin2 (+x) side; `top` is the bare aluminium disc (omit it
 *  for an insulated top in the sleeve colour); `vent` scores a three-arm vent; `topMinus` prints
 *  a minus sign on the top over pin2. */
export function radialCan(p: { d: number; l: number; pitch: number; lead: number; sleeve: number; stripe?: number; top?: number; vent?: boolean; topMinus?: number }) {
  const m = new Mesh(), R = p.d / 2, L = p.l, rim = 0.15 * R + 0.1
  const wall = [[R - 0.6, 0], [R - 0.2, 0.1], [R, 0.5], [R, 1.2], [R - 0.35, 1.5], [R - 0.35, 1.9], [R, 2.2], [R, L - 0.5], [R - 0.2, L - 0.1], [R - 0.6, L]]
  if (p.top === undefined) m.lathe(p.sleeve, [...wall, [0, L]])
  else m.lathe(p.sleeve, [...wall, [R - rim, L], [R - rim, L - 0.2]]).lathe(p.top, [[R - rim, L - 0.2], [0, L - 0.2]])
  if (p.vent) for (const a of [0.5, 2.6, 4.7]) m.lathe(0x505050, [[0.6 * R, L - 0.18], [0, L - 0.18]], { n: 1, from: a, to: a + 0.25 / (0.6 * R) })
  if (p.stripe !== undefined) {
    m.lathe(p.stripe, [[R + 0.02, 2.2], [R + 0.02, L - 0.5]], { n: 8, from: -0.6, to: 0.6 })
    for (let z = 3.2; z < L - 1.2; z += 3.5) m.lathe(p.sleeve, [[R + 0.04, z], [R + 0.04, z + 0.5]], { n: 4, from: -0.25, to: 0.25 })
  }
  if (p.topMinus !== undefined) m.box(p.topMinus, [0.3 * R, -0.3, L], [0.75 * R, 0.3, L + 0.04])
  return m.lead(-p.pitch / 2, p.lead, 0.5).lead(p.pitch / 2, p.lead, 0.5).url
}

/** Film box l (along the pads) × w × h, leads at ±pitch/2 on the centreline. `feet` raises the
 *  case on four corner feet of that height, h being measured to the seating plane under them. */
export function filmBox(p: { l: number; w: number; h: number; pitch: number; lead: number; colour: number; feet?: number }) {
  const m = new Mesh(), x = p.l / 2, y = p.w / 2, z0 = p.feet ?? 0
  m.box(p.colour, [-x, -y, z0], [x, y, p.h])
  if (z0) for (const sx of [-1, 1]) for (const sy of [-1, 1])
    m.box(p.colour, [sx > 0 ? x - 1 : -x, sy > 0 ? y - 0.8 : -y, 0], [sx > 0 ? x : -x + 1, sy > 0 ? y : -y + 0.8, z0])
  return m.lead(-p.pitch / 2, p.lead, z0 + 0.5).lead(p.pitch / 2, p.lead, z0 + 0.5).url
}

/** Axial resistor of diameter d and length l lying on the board along x, a dog-bone body
 *  (end caps at d, a narrower lacquered middle), colour `bands` from pin1's end with the
 *  last (tolerance) band on the far cap, leads bent down into holes ±pitch/2. */
export function axialResistor(p: { d: number; l: number; pitch: number; lead: number; body: number; bands: number[] }) {
  const m = new Mesh(), R = p.d / 2, H = p.l / 2, rl = p.lead / 2, mid = 0.88 * R
  const o = { at: [0, 0, R] as Vec3, alongX: true, n: 20 }
  m.lathe(p.body, [[0, -H], [R - 0.2, -H], [R, -H + 0.2], [R, -H + 1.35], [mid, -H + 1.7], [mid, H - 1.7], [R, H - 1.35], [R, H - 0.2], [R - 0.2, H], [0, H]], o)
  const band = (hex: number, c: number, r: number) => m.lathe(hex, [[r + 0.02, c - 0.25], [r + 0.02, c + 0.25]], o)
  p.bands.slice(0, -1).forEach((hex, i) => band(hex, i === 0 ? -H + 0.75 : -1.0 + 0.8 * (i - 1), i === 0 ? R : mid))
  band(p.bands[p.bands.length - 1], H - 0.75, R)
  for (const s of [-1, 1]) {
    const x = (s * p.pitch) / 2
    m.lathe(TINNED, s < 0 ? [[0, x], [rl, x], [rl, -H], [0, -H]] : [[0, H], [rl, H], [rl, x], [0, x]], { ...o, n: 8 })
    const elbow = [0, 1, 2, 3, 4].map((k) => [rl * Math.sin((k * Math.PI) / 4), -rl * Math.cos((k * Math.PI) / 4)])
    m.lathe(TINNED, elbow, { at: [x, 0, R], n: 8 }).lead(x, p.lead, R)
  }
  return m.url
}

/** SMD aluminium V-chip: a bare can of diameter d and seated height l on a square resin base
 *  plate a wide, flat terminals w wide out to ±tip/2 (pin1 at -x, pin2 at +x), and the maker's
 *  minus half-disc printed on the top over pin2. */
export function vChip(p: { d: number; l: number; a: number; tip: number; w: number; can: number; base: number; minus: number }) {
  const m = new Mesh(), R = p.d / 2, A = p.a / 2, plate = 0.6, rim = 0.15 * R + 0.1
  m.box(p.base, [-A, -A, 0], [A, A, plate])
  m.lathe(p.can, [[R - 0.3, plate], [R, plate + 0.3], [R, p.l - 0.5], [R - 0.2, p.l - 0.1], [R - rim, p.l], [0, p.l]])
  m.lathe(p.minus, [[R - rim - 0.1, p.l + 0.02], [0, p.l + 0.02]], { n: 16, from: -Math.PI / 2, to: Math.PI / 2 })
  m.box(TINNED, [-p.tip / 2, -p.w / 2, 0], [-A + 0.5, p.w / 2, 0.2]).box(TINNED, [A - 0.5, -p.w / 2, 0], [p.tip / 2, p.w / 2, 0.2])
  return m.url
}
