/**
 * package-land.ts — the F2 class: a part whose PACKAGE is not the package the
 * board's LAND was drawn for.
 *
 * The defect this exists for shipped and was caught by a human, not a gate:
 * preamp R12/R62 were declared `footprint="0603"` but sourced as C25768 =
 * 0402WGF2202TCE, a 0402 chip — ~0.075 mm of termination-over-pad per end, i.e.
 * tombstone / open / JLC engineering hold (2026-07-17 adversarial review §F2,
 * fixed 2026-07-18 by a PN swap). Every gate was green.
 *
 * TWO RULES, deliberately layered — the first is ground truth, the second is the
 * catch-all for everything the first cannot speak about:
 *
 *  1. `package-mismatch` (hard, no threshold). Classify the board's own copper
 *     — the measured bounding box of the component's pads — into an imperial
 *     chip land, and compare with the JLC catalogue part's `package` string.
 *     Two independent truths (our geometry, JLC's catalogue) that must agree;
 *     nothing is inferred from the other. This is the rule that catches F2.
 *  2. `footprint-iou` (hard unless waived). Consume the build's
 *     `supplier_footprint_mismatch_warning` for everything rule 1 is silent on
 *     (custom footprints, QFN/SOT/THT — no size token on either side). Its
 *     measure is upstream's BOUNDING-BOX copper IoU vs the supplier's own
 *     footprint, warned below 0.8 (@tscircuit/core 0.0.2491 SUPPLIER_FOOTPRINT_IOU_WARNING_THRESHOLD).
 *     Carried in `gapMm` so a waiver's `gapFloor` means "void if the IoU drops
 *     BELOW the reviewed value" — the same monotone envelope semantics the
 *     clearance waivers use.
 *
 * Why rule 1 does not simply trust the declared `footprint` prop: it is not in
 * circuit.json. Measuring the pads is better anyway — it is the copper that will
 * actually be fabricated.
 */

import type { Finding, SkipRecord } from "./gates/types"

/**
 * Imperial chip land table. Values are the tscircuit generic footprint's copper
 * BOUNDING BOX (pad-pair extent incl. both pads), measured from this repo's own
 * built circuit.json — so a board using the generic `footprint="0402"` matches
 * exactly, and an EasyEDA-extracted land of the same nominal size matches within
 * the tolerance. Adjacent entries differ by >50 % in area, so the ±18 % band can
 * never make two classes overlap.
 */
export const CHIP_LANDS: ReadonlyArray<{ code: string; long: number; short: number }> = [
  { code: "0402", long: 1.56, short: 0.64 },
  { code: "0603", long: 2.45, short: 0.95 },
  { code: "0805", long: 2.85, short: 1.4 },
  { code: "1206", long: 4.05, short: 1.75 },
]
const LAND_TOL = 0.18

/** Bounding box of a component's copper → chip-land code, or null. */
export function classifyLand(w: number, h: number): string | null {
  const long = Math.max(w, h)
  const short = Math.min(w, h)
  if (!(long > 0) || !(short > 0)) return null
  for (const l of CHIP_LANDS)
    if (
      Math.abs(long - l.long) / l.long <= LAND_TOL &&
      Math.abs(short - l.short) / l.short <= LAND_TOL
    )
      return l.code
  return null
}

/** JLC `package` string → imperial chip code, or null when it is not a chip. */
export function parsePackageToken(pkg: string | null | undefined): string | null {
  if (!pkg) return null
  const m = /(^|[^0-9])(0201|0402|0603|0805|1206|1210|2010|2512)([^0-9]|$)/.exec(pkg)
  return m ? m[2]! : null
}

export interface ComponentLand {
  name: string
  lcsc: string
  /** copper bounding-box extent of the component's pads (mm). */
  width: number
  height: number
}

/** Per-component copper bounding boxes, keyed by source component name. Only
 *  components carrying a jlcpcb supplier PN are returned. */
export function collectComponentLands(circuitJson: any[]): ComponentLand[] {
  const src = new Map<string, any>()
  for (const e of circuitJson) if (e.type === "source_component") src.set(e.source_component_id, e)
  const pcbToSrc = new Map<string, string>()
  for (const e of circuitJson) if (e.type === "pcb_component") pcbToSrc.set(e.pcb_component_id, e.source_component_id)
  const box = new Map<string, { x0: number; y0: number; x1: number; y1: number }>()
  const add = (id: string | undefined, x: number, y: number) => {
    if (!id || !Number.isFinite(x) || !Number.isFinite(y)) return
    const b = box.get(id) ?? { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }
    b.x0 = Math.min(b.x0, x); b.y0 = Math.min(b.y0, y)
    b.x1 = Math.max(b.x1, x); b.y1 = Math.max(b.y1, y)
    box.set(id, b)
  }
  for (const e of circuitJson) {
    if (e.type !== "pcb_smtpad" && e.type !== "pcb_plated_hole") continue
    const id = e.pcb_component_id
    if (e.shape === "polygon" && Array.isArray(e.points)) {
      for (const p of e.points) add(id, p.x, p.y)
      continue
    }
    const dia = Number(e.radius ?? 0) * 2 || Number(e.outer_diameter ?? 0)
    const w = Number(e.width ?? e.outer_width ?? dia) || 0
    const h = Number(e.height ?? e.outer_height ?? dia) || 0
    add(id, e.x - w / 2, e.y - h / 2)
    add(id, e.x + w / 2, e.y + h / 2)
  }
  const out: ComponentLand[] = []
  for (const [pcbId, b] of box) {
    const s = src.get(pcbToSrc.get(pcbId) ?? "")
    const lcsc: string | undefined = s?.supplier_part_numbers?.jlcpcb?.[0]
    if (!s || !lcsc) continue
    out.push({ name: s.name ?? pcbId, lcsc, width: b.x1 - b.x0, height: b.y1 - b.y0 })
  }
  return out
}

/**
 * Rule 1 — package identity. `packageOf` resolves an LCSC code to the catalogue
 * `package` string (JlcDb.getPartByLcsc().package); returning undefined means
 * "not in cache", which is check:bom's own not-in-cache failure, not ours.
 */
export function checkPackageVsLand(
  circuitJson: any[],
  packageOf: (lcsc: string) => string | null | undefined,
  ctx: { board: string; gate: string },
): { findings: Finding[]; skips: SkipRecord[]; scanned: number } {
  const findings: Finding[] = []
  const skips: SkipRecord[] = []
  const lands = collectComponentLands(circuitJson)
  for (const c of lands) {
    const landCode = classifyLand(c.width, c.height)
    const pkgCode = parsePackageToken(packageOf(c.lcsc))
    if (!landCode || !pkgCode) continue // one side is not a chip — rule 2's job
    if (landCode === pkgCode) continue
    findings.push({
      gate: ctx.gate, board: ctx.board, rule: "package-mismatch", severity: "hard", status: "fail",
      message:
        `${c.name} (${c.lcsc}) is a ${pkgCode} part on a ${landCode} land ` +
        `(copper bbox ${c.width.toFixed(2)} × ${c.height.toFixed(2)} mm) — termination/pad overlap is wrong`,
      netA: c.name, netB: c.lcsc,
      citation:
        "package-vs-land (F2): a chip part on a land drawn for a different size " +
        "tombstones, opens, or draws a JLC engineering hold — 2026-07-17 review §F2 (preamp R12/R62)",
    })
  }
  return { findings, skips, scanned: lands.length }
}

/** Rule 2 — consume the build's own supplier-footprint IoU warnings. */
export function checkFootprintIou(
  circuitJson: any[],
  ctx: { board: string; gate: string },
): { findings: Finding[]; skips: SkipRecord[]; scanned: number } {
  const findings: Finding[] = []
  const skips: SkipRecord[] = []
  const names = new Map<string, string>()
  for (const e of circuitJson) if (e.type === "source_component") names.set(e.source_component_id, e.name)
  let scanned = 0
  for (const w of circuitJson) {
    if (w.type === "source_part_not_found_warning") {
      // The comparison did not run at all — never let that read as "clean".
      skips.push({
        gate: ctx.gate, board: ctx.board,
        reason: `supplier footprint could not be fetched (${w.supplier_part_number ?? "?"}) — package-vs-land IoU unchecked for this component: ${w.message}`,
      })
      continue
    }
    if (w.type !== "supplier_footprint_mismatch_warning") continue
    scanned++
    const iou = Number(w.footprint_copper_intersection_over_union)
    findings.push({
      gate: ctx.gate, board: ctx.board, rule: "footprint-iou", severity: "hard", status: "fail",
      message:
        `${names.get(w.source_component_id) ?? w.source_component_id} land vs supplier ` +
        `${w.supplier_name}:${w.supplier_part_number} footprint — copper bbox IoU ${iou.toFixed(4)} < 0.8`,
      netA: names.get(w.source_component_id) ?? undefined, netB: w.supplier_part_number,
      gapMm: iou,
      citation:
        "@tscircuit/core SUPPLIER_FOOTPRINT_IOU_WARNING_THRESHOLD = 0.8; metric is a bounding-box copper IoU vs the supplier's own footprint",
    })
  }
  return { findings, skips, scanned }
}
