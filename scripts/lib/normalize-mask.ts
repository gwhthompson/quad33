/**
 * Soldermask openings for through-holes, in two halves around the gerber writer
 * in `export-gerbers.ts`. Both close JLCDFM soldermask findings (reports 2026-07-07).
 *
 *  Pills, before the writer: `expandPillMaskMargins` sets `soldermask_margin` on every
 *  pill plated hole, so the writer flashes an `O` opening 0.06 mm a side larger than the
 *  copper (the J_USB shield pills: 1.50 x 1.20 mm copper, 1.62 x 1.32 mm opening).
 *
 *  NPTH, after the writer (`normalizeMaskDetailed`, a text pass over F_Mask / B_Mask):
 *  the writer opens a round NPTH at exactly the drill diameter, so the mask edge sits
 *  on the hole edge. Each such flash is repointed at an aperture of drill + 0.296 mm
 *  (0.148 mm a side, JLC's published NPTH mask expansion,
 *  help/article/How-to-add-tooling-holes; raised from 0.1 on 2026-08-03).
 *
 * `maskOpeningShortfalls` checks both rules against emitted mask text: the export
 * fails on any shortfall and check:fabdfm grades the shipped files with it.
 *
 * Coordinate frame: gerber is FSLAX46 (value_mm = raw / 1e6); Y is not flipped and
 * the bottom layer is not mirrored, so gerber coords equal circuit_json coords on
 * both sides.
 */

const UM = 1e6

export const NPTH_MASK_CLEARANCE_PER_SIDE = 0.148
export const PILL_MASK_EXPANSION_PER_SIDE = 0.06

export interface MaskStats {
  npthExpanded: number
  /** aperture defs this pass left with zero uses and then removed. */
  droppedOrphanApertures: number
  failures: string[]
  notes: string[]
}

const COORD_TOL = 3 // gerber integer units (1e-6 mm)
const DIA_TOL = 0.003 // mm: aperture-diameter match to a drill diameter
const SIZE_TOL = 1e-4 // mm: writer prints apertures to 6 dp

const SELECT = /^D(\d+)\*$/
const FLASH = /^X(-?\d+)Y(-?\d+)D03\*$/
const ADD_ANY = /^%ADD(\d+)/
const ADD_CIRCLE = /^%ADD(\d+)C,([\d.]+)\*%$/
const ADD_SIZED = /^%ADD(\d+)(C|O|R|HORZPILL|VERTPILL),([\d.]+)(?:X([\d.]+))?/

type Cj = Record<string, any>

interface NpthHole {
  x: number
  y: number
  d: number
}

const near = (gi: number, mm: number) => Math.abs(gi - Math.round(mm * UM)) <= COORD_TOL

const isPillPlatedHole = (e: Cj): boolean =>
  e.type === "pcb_plated_hole" && e.shape === "pill" && Number.isFinite(e.outer_width) && Number.isFinite(e.outer_height)

const npthHoles = (circuitJson: Cj[]): NpthHole[] =>
  circuitJson
    .filter((e) => e.type === "pcb_hole" && (e.hole_shape ?? "circle") === "circle" && Number.isFinite(e.hole_diameter))
    .map((e) => ({ x: e.x, y: e.y, d: e.hole_diameter }))

export function expandPillMaskMargins(circuitJson: Cj[]): { circuitJson: Cj[]; pillsExpanded: number } {
  let pillsExpanded = 0
  const out = circuitJson.map((e) => {
    if (!isPillPlatedHole(e)) return e
    pillsExpanded++
    return { ...e, soldermask_margin: PILL_MASK_EXPANSION_PER_SIDE }
  })
  return { circuitJson: out, pillsExpanded }
}

/** Every through-hole a mask rule covers must have a flash at its centre at least as
 *  large as its feature plus the rule's expansion; one message per hole that has not. */
export function maskOpeningShortfalls(maskGbrText: string, circuitJson: Cj[]): string[] {
  const required: Array<{ label: string; x: number; y: number; dims: [number, number] }> = []
  for (const h of npthHoles(circuitJson)) {
    const d = h.d + 2 * NPTH_MASK_CLEARANCE_PER_SIDE
    required.push({ label: `NPTH Ø${h.d.toFixed(3)}`, x: h.x, y: h.y, dims: [d, d] })
  }
  for (const h of circuitJson.filter(isPillPlatedHole)) {
    const grow = 2 * PILL_MASK_EXPANSION_PER_SIDE
    required.push({ label: `pill ${h.outer_width.toFixed(3)}x${h.outer_height.toFixed(3)}`, x: h.x, y: h.y, dims: [h.outer_width + grow, h.outer_height + grow] })
  }
  if (required.length === 0) return []

  const apertureDims = new Map<number, [number, number]>()
  const flashes: Array<{ x: number; y: number; dims: [number, number] | undefined }> = []
  let selected = -1
  for (const line of maskGbrText.split("\n")) {
    const add = line.match(ADD_SIZED)
    if (add) {
      const a = Number(add[3])
      apertureDims.set(Number(add[1]), [a, add[2] === "C" ? a : Number(add[4])])
      continue
    }
    const sel = line.match(SELECT)
    if (sel) selected = Number(sel[1])
    const f = line.match(FLASH)
    if (f) flashes.push({ x: Number(f[1]), y: Number(f[2]), dims: apertureDims.get(selected) })
  }

  const sorted = ([a, b]: [number, number]): [number, number] => (a <= b ? [a, b] : [b, a])
  const shortfalls: string[] = []
  for (const r of required) {
    const [needMin, needMax] = sorted(r.dims)
    const atCentre = flashes.filter((f) => near(f.x, r.x) && near(f.y, r.y))
    const covered = atCentre.some((f) => {
      if (!f.dims) return false
      const [min, max] = sorted(f.dims)
      return min >= needMin - SIZE_TOL && max >= needMax - SIZE_TOL
    })
    if (covered) continue
    const found = atCentre.map((f) => (f.dims ? `${f.dims[0].toFixed(3)}x${f.dims[1].toFixed(3)}` : "unsized")).join(", ") || "no opening"
    shortfalls.push(`${r.label} at (${r.x.toFixed(3)}, ${r.y.toFixed(3)}) needs a ${needMax.toFixed(3)}x${needMin.toFixed(3)} mm mask opening, has ${found}`)
  }
  return shortfalls
}

/** Through-holes open on both masks alike, so the side does not change the result. */
export function normalizeMaskDetailed(
  maskGbrText: string,
  circuitJson: Cj[],
  _side: "top" | "bottom",
): { gbr: string; stats: MaskStats } {
  const stats: MaskStats = { npthExpanded: 0, droppedOrphanApertures: 0, failures: [], notes: [] }
  const finish = (gbr: string) => {
    stats.failures = maskOpeningShortfalls(gbr, circuitJson)
    return { gbr, stats }
  }

  const npth = npthHoles(circuitJson)
  if (npth.length === 0) return finish(maskGbrText)

  const lines = maskGbrText.split("\n")

  const circleDia = new Map<number, number>()
  const selectedBefore = new Set<number>()
  let maxCode = 9
  for (const ln of lines) {
    const a = ln.match(ADD_ANY)
    if (a) maxCode = Math.max(maxCode, Number(a[1]))
    const c = ln.match(ADD_CIRCLE)
    if (c) circleDia.set(Number(c[1]), Number(c[2]))
    const s = ln.match(SELECT)
    if (s) selectedBefore.add(Number(s[1]))
  }

  // new aperture defs, deduped by body so identical holes share one D-code
  const newApertures = new Map<string, { code: number; def: string }>()
  const allocAperture = (key: string): number => {
    const hit = newApertures.get(key)
    if (hit) return hit.code
    const code = ++maxCode
    newApertures.set(key, { code, def: `%ADD${code}${key}*%` })
    return code
  }

  const out: string[] = []
  let selected = -1
  for (const line of lines) {
    const sel = line.match(SELECT)
    if (sel) {
      selected = Number(sel[1])
      out.push(line)
      continue
    }
    const f = line.match(FLASH)
    const dia = circleDia.get(selected)
    const hole = f && dia !== undefined
      ? npth.find((h) => near(Number(f[1]), h.x) && near(Number(f[2]), h.y) && Math.abs(dia - h.d) <= DIA_TOL)
      : undefined
    if (!hole) {
      out.push(line)
      continue
    }
    const target = hole.d + 2 * NPTH_MASK_CLEARANCE_PER_SIDE
    const code = allocAperture(`C,${target.toFixed(6)}`)
    if (out.length > 0 && out[out.length - 1] === `D${selected}*`) {
      out[out.length - 1] = `D${code}*`
      out.push(line)
    } else {
      out.push(`D${code}*`, line, `D${selected}*`)
    }
    stats.npthExpanded++
    stats.notes.push(`NPTH @ (${hole.x.toFixed(3)}, ${hole.y.toFixed(3)}) Ø${hole.d.toFixed(3)} to Ø${target.toFixed(3)}`)
  }

  if (newApertures.size === 0) return finish(maskGbrText)

  let insertAt = out.findIndex((l) => l.startsWith("G04 aperture END LIST"))
  if (insertAt < 0) insertAt = out.findIndex((l) => SELECT.test(l)) - 1
  if (insertAt < 0) insertAt = out.length - 1
  out.splice(insertAt + 1, 0, ...[...newApertures.values()].map((v) => v.def))

  // Drop only the defs this pass orphaned; the writer's own unused defs stay byte-untouched.
  const selectedAfter = new Set<number>()
  for (const l of out) {
    const s = l.match(SELECT)
    if (s) selectedAfter.add(Number(s[1]))
  }
  const orphaned = new Set([...selectedBefore].filter((c) => !selectedAfter.has(c)))
  const pruned = out.filter((l) => {
    const a = l.match(ADD_ANY)
    if (!a || !orphaned.has(Number(a[1]))) return true
    stats.droppedOrphanApertures++
    stats.notes.push(`dropped orphaned aperture def ${l.trim()}`)
    return false
  })
  return finish(pruned.join("\n"))
}

export function normalizeMask(maskGbrText: string, circuitJson: Cj[], side: "top" | "bottom"): string {
  return normalizeMaskDetailed(maskGbrText, circuitJson, side).gbr
}
