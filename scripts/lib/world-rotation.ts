/**
 * World rotation of a placed component, derived from PAD GEOMETRY.
 *
 * Why not read `pcb_component.rotation`: that field is the component's OWN
 * `pcbRotation` prop — the LOCAL rotation inside whatever `<group>` holds it.
 * A rotated group (e.g. power-supply's `<group name="regulation"
 * pcbRotation="270deg">`) contributes a rotation that never lands in the field,
 * so U1 (`pcbRotation="180deg"` inside that group) reads 180 while its copper
 * sits at 90. Feeding that to a JLC CPL mis-orients the part on the reel-to-
 * board transform.
 *
 * Why not `cad_component.rotation.z` either — it looks like the composed world
 * rotation and mostly is, but it also absorbs `cadModel.pcbRotationOffset` (a
 * correction for how the vendor's 3D mesh is authored, not a placement fact).
 * On this fleet that offset is 90° or 180° for six part types, including the
 * POLARIZED electrolytics — precisely where a 180° error is destructive.
 *
 * So: fit the rotation that maps the footprint's canonical local pad positions
 * onto the pads actually emitted in the circuit json. That measures the copper
 * the board will be built from, which is the only thing an assembler's optical
 * alignment sees.
 *
 * Canonical pad positions come from (in order):
 *   1. `imports/<name>.tsx` / `imports/<name>/<name>.tsx` — the JLC import that
 *      declares the `<footprint>`, indexed by MPN, LCSC and file basename;
 *   2. the tscircuit two-terminal convention (pin 1 at −x, pin 2 at +x) for
 *      generic `<resistor>`/`<capacitor>` footprints that have no import file.
 *
 * Anything else is reported UNRESOLVED rather than guessed — a caller that
 * needs a number for it must fail, not emit a plausible one.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"

export type Cj = Record<string, any>
export interface Pt {
  x: number
  y: number
}

/** Max per-pad deviation (mm) tolerated between the fitted placement and the
 *  emitted pads. Real fits land at ~1e-6; anything above this means the
 *  canonical footprint no longer describes the part. */
export const FIT_RESIDUAL_TOLERANCE_MM = 0.02

export interface WorldRotation {
  /** degrees, counter-clockwise-positive, normalised to [0, 360) */
  rotation: number
  /** max per-pad residual of the fit, mm */
  residual: number
  /** how the canonical footprint was resolved */
  via: "import" | "two-pad-convention"
  /** pads used in the fit */
  pads: number
}
export interface Unresolved {
  pcb_component_id: string
  name: string
  reason: string
}
export interface WorldRotationTable {
  byComponent: Map<string, WorldRotation>
  unresolved: Unresolved[]
}

// ── canonical footprint index ────────────────────────────────

export type Canonical = Map<number, Pt>

function centroid(pts: Pt[]): Pt {
  return {
    x: pts.reduce((a, p) => a + p.x, 0) / pts.length,
    y: pts.reduce((a, p) => a + p.y, 0) / pts.length,
  }
}

/** Parse the `<smtpad>` / `<platedhole>` elements of an import's `<footprint>`
 *  into pin-number → local centre. Rect/pill pads carry pcbX/pcbY; polygon pads
 *  carry absolute `points`, whose centroid is the centre (same reduction as the
 *  circuit-json side, so the two are directly comparable). */
export function parseImportFootprint(src: string): Canonical {
  const out: Canonical = new Map()
  for (const m of src.matchAll(/<(?:smtpad|platedhole)\b([\s\S]*?)\/>/g)) {
    const attrs = m[1]!
    const ph = /portHints=\{\["pin(\d+)"\]\}/.exec(attrs)
    if (!ph) continue
    const pin = Number(ph[1])
    const px = /\bpcbX="(-?[\d.eE+-]+)mm"/.exec(attrs)
    const py = /\bpcbY="(-?[\d.eE+-]+)mm"/.exec(attrs)
    if (px && py) {
      out.set(pin, { x: Number(px[1]), y: Number(py[1]) })
      continue
    }
    const pts: Pt[] = []
    for (const q of attrs.matchAll(/x:\s*"(-?[\d.eE+-]+)mm",\s*y:\s*"(-?[\d.eE+-]+)mm"/g))
      pts.push({ x: Number(q[1]), y: Number(q[2]) })
    if (pts.length) out.set(pin, centroid(pts))
  }
  return out
}

let importIndex: Map<string, Canonical> | null = null

/** Index every `imports/**.tsx` footprint under its MPN, its LCSC C-number and
 *  its file basename — the three keys a circuit-json component can be matched
 *  by (file basename and MPN diverge for e.g. Talema70013K → "70013K"). */
export function buildImportIndex(
  // Anchored to the repo (scripts/lib → ../../imports), not the caller's cwd:
  // an empty index would silently turn every multi-pad part unverifiable.
  importsDir = join(import.meta.dir, "..", "..", "imports"),
): Map<string, Canonical> {
  const idx = new Map<string, Canonical>()
  if (!existsSync(importsDir)) return idx
  const files: string[] = []
  for (const e of readdirSync(importsDir, { withFileTypes: true })) {
    if (e.isFile() && e.name.endsWith(".tsx")) files.push(join(importsDir, e.name))
    else if (e.isDirectory()) {
      const inner = join(importsDir, e.name, `${e.name}.tsx`)
      if (existsSync(inner)) files.push(inner)
    }
  }
  for (const f of files) {
    const src = readFileSync(f, "utf8")
    const canon = parseImportFootprint(src)
    if (!canon.size) continue
    const base = f.split("/").pop()!.replace(/\.tsx$/, "")
    const keys = new Set<string>([base])
    const mpn = /manufacturerPartNumber="([^"]+)"/.exec(src)
    if (mpn) keys.add(mpn[1]!)
    for (const m of src.matchAll(/"(C\d{3,})"/g)) keys.add(m[1]!)
    for (const k of keys) if (!idx.has(k)) idx.set(k, canon)
  }
  return idx
}

function getImportIndex(): Map<string, Canonical> {
  if (!importIndex) importIndex = buildImportIndex()
  return importIndex
}

/** tscircuit's generic two-terminal footprints (0402/0603/1206/…) all put pin 1
 *  at −x and pin 2 at +x. The convention fixes the DIRECTION only, so the
 *  canonical is built at the component's own observed pad separation — that
 *  keeps the fit residual a real distance rather than an artefact of an
 *  arbitrary unit length. Verified against all 49 top-level generic passives on
 *  the five boards, whose world rotation is unambiguously their own
 *  pcbRotation. */
export function genericTwoPadCanonical(observed: Map<number, Pt>): Canonical | null {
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

// ── the fit ──────────────────────────────────────────────────

/** Best-fit rotation (2-D Kabsch) taking canonical points p onto observed
 *  points q. Both sets are centroid-aligned first, so the component's own
 *  centre never enters — a footprint whose pads are not symmetric about the
 *  body origin fits exactly as well. Returns null if p is degenerate (all pads
 *  coincident), which no real footprint is. */
export function fitRotationDeg(pairs: { p: Pt; q: Pt }[]): number | null {
  if (pairs.length < 2) return null
  const pc = centroid(pairs.map((r) => r.p))
  const qc = centroid(pairs.map((r) => r.q))
  let dot = 0
  let cross = 0
  let spread = 0
  for (const { p, q } of pairs) {
    const px = p.x - pc.x
    const py = p.y - pc.y
    const qx = q.x - qc.x
    const qy = q.y - qc.y
    dot += px * qx + py * qy
    cross += px * qy - py * qx
    spread += px * px + py * py
  }
  if (spread < 1e-9) return null
  return normaliseDeg((Math.atan2(cross, dot) * 180) / Math.PI)
}

/** Max per-pad distance between the canonical set rotated by `deg` (centroid-
 *  aligned onto the observed set) and the observed pads. */
export function fitResidualMm(pairs: { p: Pt; q: Pt }[], deg: number): number {
  const pc = centroid(pairs.map((r) => r.p))
  const qc = centroid(pairs.map((r) => r.q))
  const th = (deg * Math.PI) / 180
  const c = Math.cos(th)
  const s = Math.sin(th)
  let max = 0
  for (const { p, q } of pairs) {
    const px = p.x - pc.x
    const py = p.y - pc.y
    max = Math.max(max, Math.hypot(px * c - py * s + qc.x - q.x, px * s + py * c + qc.y - q.y))
  }
  return max
}

/** [0,360) with the float noise of atan2 snapped off: a fit that lands within
 *  1e-3° of a right angle IS that right angle. */
export function normaliseDeg(deg: number): number {
  let d = ((deg % 360) + 360) % 360
  const snapped = Math.round(d / 90) * 90
  if (Math.abs(d - snapped) < 1e-3) d = snapped % 360
  return Math.abs(d) < 1e-9 ? 0 : Math.round(d * 1e6) / 1e6
}

// ── circuit-json walk ────────────────────────────────────────

/** Centre of an emitted pad: scalar x/y for rect/pill/circle, points centroid
 *  for polygon (matching parseImportFootprint's reduction). */
export function padCentre(pad: Cj): Pt | null {
  if (typeof pad.x === "number" && typeof pad.y === "number") return { x: pad.x, y: pad.y }
  if (Array.isArray(pad.points) && pad.points.length) return centroid(pad.points as Pt[])
  return null
}

/** Centre of the box spanning a part's pad centres. JLC's footprint library puts a part's origin
 *  there, so it is the Mid X/Y its pick-and-place file expects. */
export function padSpanCentre(pads: readonly Cj[]): Pt | null {
  const centres = pads.map(padCentre).filter((centre): centre is Pt => centre !== null)
  if (centres.length === 0) return null
  const xs = centres.map((centre) => centre.x)
  const ys = centres.map((centre) => centre.y)
  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 }
}

/** World rotation for every `pcb_component` in a circuit json (per-board or
 *  panel — the panel merge translates coordinates but never rotates, so a
 *  rotation fitted in panel space is the same number as in board space). */
export function worldRotationsForCircuit(cj: Cj[]): WorldRotationTable {
  const sources = new Map<string, Cj>(
    cj.filter((e) => e.type === "source_component").map((s) => [s.source_component_id, s]),
  )
  const pcbPorts = new Map<string, Cj>(cj.filter((e) => e.type === "pcb_port").map((p) => [p.pcb_port_id, p]))
  const srcPorts = new Map<string, Cj>(cj.filter((e) => e.type === "source_port").map((p) => [p.source_port_id, p]))
  const padsBy = new Map<string, Cj[]>()
  for (const p of cj) {
    if (p.type !== "pcb_smtpad" && p.type !== "pcb_plated_hole") continue
    if (!p.pcb_component_id) continue
    const a = padsBy.get(p.pcb_component_id) ?? []
    a.push(p)
    padsBy.set(p.pcb_component_id, a)
  }
  const idx = getImportIndex()

  const byComponent = new Map<string, WorldRotation>()
  const unresolved: Unresolved[] = []
  for (const c of cj) {
    if (c.type !== "pcb_component") continue
    const s = sources.get(c.source_component_id) ?? {}
    const name: string = s.name ?? c.pcb_component_id
    const fail = (reason: string) => unresolved.push({ pcb_component_id: c.pcb_component_id, name, reason })

    const pads = padsBy.get(c.pcb_component_id) ?? []
    if (!pads.length) continue // nothing placed (no footprint) — not a CPL candidate

    // Every fitted pad must live on the component's own side. A footprint that
    // straddles both sides (edge fingers) has no single rotation to fit, and a
    // bottom-side placement would need the mirror convention worked out — this
    // fleet has neither, so both are refused rather than approximated.
    const layers = new Set(pads.map((p) => p.layer).filter(Boolean))
    if (c.layer && c.layer !== "top") {
      fail(`placed on ${c.layer} — bottom-side CPL rotation convention not derived`)
      continue
    }
    if (layers.size > 1) {
      fail(`pads on ${[...layers].join("+")} — no single-sided footprint to fit`)
      continue
    }

    const observed = new Map<number, Pt>()
    for (const p of pads) {
      const port = pcbPorts.get(p.pcb_port_id)
      const sp = port ? srcPorts.get(port.source_port_id) : undefined
      const pin = Number(sp?.pin_number)
      const pt = padCentre(p)
      if (Number.isFinite(pin) && pt) observed.set(pin, pt)
    }

    const lcsc: string | undefined = s.supplier_part_numbers?.jlcpcb?.[0] ?? s.supplier_part_numbers?.lcsc?.[0]
    const mpn: string | undefined = s.manufacturer_part_number
    const canon = (mpn ? idx.get(mpn) : undefined) ?? (lcsc ? idx.get(lcsc) : undefined)
    const via: WorldRotation["via"] = canon ? "import" : "two-pad-convention"
    const use = canon ?? genericTwoPadCanonical(observed)
    if (!use) {
      fail(`no canonical footprint (mpn=${mpn ?? "-"}, lcsc=${lcsc ?? "-"}, ${observed.size} pads)`)
      continue
    }

    const pairs: { p: Pt; q: Pt }[] = []
    for (const [pin, p] of use) {
      const q = observed.get(pin)
      if (q) pairs.push({ p, q })
    }
    if (pairs.length < 2) {
      fail(`only ${pairs.length} pad(s) matched the canonical footprint by pin number`)
      continue
    }
    const fit = fitRotationDeg(pairs)
    if (fit === null) {
      fail("canonical footprint is geometrically degenerate")
      continue
    }
    const residual = fitResidualMm(pairs, fit)
    if (residual > FIT_RESIDUAL_TOLERANCE_MM) {
      fail(`pad fit residual ${residual.toFixed(4)} mm > ${FIT_RESIDUAL_TOLERANCE_MM} mm — canonical footprint mismatch`)
      continue
    }
    byComponent.set(c.pcb_component_id, { rotation: fit, residual, via, pads: pairs.length })
  }
  return { byComponent, unresolved }
}
