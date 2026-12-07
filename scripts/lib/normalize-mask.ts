/**
 * Soldermask openings for through-holes, set in the board sources and checked here.
 * Both close JLCDFM soldermask findings (reports 2026-07-07).
 *
 *  NPTH: every `<hole>` sets solderMaskMargin 0.148 mm, JLC's published NPTH mask
 *  expansion (help/article/How-to-add-tooling-holes), so the writer opens it at drill
 *  + 0.296 mm instead of at the drill edge.
 *
 *  Pills: the J_USB shield pills set solderMaskMargin 0.06 mm (1.50 x 1.20 mm copper,
 *  1.62 x 1.32 mm opening).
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

const COORD_TOL = 3 // gerber integer units (1e-6 mm)
const SIZE_TOL = 1e-4 // mm: writer prints apertures to 6 dp

const SELECT = /^D(\d+)\*$/
const FLASH = /^X(-?\d+)Y(-?\d+)D03\*$/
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
