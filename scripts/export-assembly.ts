#!/usr/bin/env bun
/**
 * JLCPCB assembly-data export — BOM + CPL (pick-and-place) + hand-solder sidecar.
 * Closes risk-register R5 "BOM/CPL exporter unbuilt".
 *
 *   bun run export:assembly                 # panel (default production target)
 *   bun run export:assembly --board amplifier   # single-board files, no prefixes
 *
 * Reads dist/fab/<target>/fab.circuit.json (the as-fabricated post-CAM truth,
 * same source the structural gates consume) and writes, next to the gerber zip:
 *   <target>-bom.csv          Comment, Designator, Footprint, JLCPCB Part #
 *   <target>-cpl.csv          Designator, Mid X, Mid Y, Layer, Rotation
 *   <target>-hand-solder.csv  everything deliberately excluded from SMT assembly
 *
 * JLC format facts (docs researched 2026-07-08):
 *   - CPL units mm, rotation degrees CCW-positive (tscircuit's convention),
 *     Top/Bottom in one file. Rotation is the component's WORLD orientation,
 *     fitted from the emitted pad geometry — NOT `pcb_component.rotation`,
 *     which is the local `pcbRotation` prop and omits every ancestor group's
 *     rotation (see scripts/lib/world-rotation.ts; check:panel re-derives it
 *     independently and hard-fails on drift).
 *     Coordinates here are PANEL coordinates — the
 *     same frame as the gerbers (origin = panel centre), which is what JLC's
 *     placement preview aligns against.
 *   - Designators must be UNIQUE across the whole panel and match BOM↔CPL
 *     case-sensitively. With 6 board instances sharing R1/C1/… namespaces,
 *     every designator gets its instance prefix (A1/A2/PR/TA/DA/PS → "A1R5").
 *     Silkscreen keeps the plain per-board refdes — expected for multi-design
 *     panels; the order-time placement preview is the check.
 *
 * Component classification (from pad geometry + part data, per component):
 *   - MARK* copper identity   → excluded outright (not a part at all: the
 *                               drawing-number lettering + QUAD 33 knockout
 *                               plate are board etch carried on polygon smtpads).
 *                               Never in BOM/CPL, and not in the hand-solder
 *                               sidecar either — that list is things to be
 *                               soldered, and nobody solders artwork.
 *   - do_not_place            → excluded (dnp)
 *   - no LCSC part number     → excluded (no-lcsc: J1 edge fingers = board
 *                               copper, TPs = bare pads, T1 Talema = external
 *                               purchase; unnamed structural elements skipped)
 *   - plated holes only       → THT → hand-solder sidecar (a bench step
 *                               per the waived tht-to-smd DFM class)
 *   - SMD + plated holes      → MIXED → included in SMT files, flagged (USB-C
 *                               shell legs; review hand-solder option at order)
 *   - SMD only                → included
 *
 * Footprint column: JLC parts cache `package` when available (same SQLite the
 * check:bom gate uses), else the circuit-json ftype.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import {
  PANEL_INSTANCES,
  instanceEdges,
  type PanelInstance,
} from "../boards/tscircuit/panel-spec"
import { JlcDb, cacheExists, parseLcsc } from "./lib/jlc/db.ts"
import { MARK_NAME_PREFIX } from "./lib/normalize-paste"
import { padSpanCentre, worldRotationsForCircuit } from "./lib/world-rotation"
import { writeExportManifest } from "./lib/staleness"

process.env.JLC_NO_AUTO_REFRESH = "1"

const argv = process.argv.slice(2)
const boardIdx = argv.indexOf("--board")
const target = boardIdx >= 0 ? argv[boardIdx + 1] : "panel"
if (!target) {
  console.error("usage: bun run export:assembly [--board <name>]")
  process.exit(2)
}
const isPanel = target === "panel"

const projectRoot = process.cwd()
const fabDir = join(projectRoot, "dist", "fab", target)
const cjPath = join(fabDir, "fab.circuit.json")
if (!existsSync(cjPath)) {
  console.error(`✗ ${cjPath} not found — run \`bun run export:gerbers${isPanel ? "" : ` ${target}`}\` first.`)
  process.exit(2)
}

type Cj = Record<string, any>
const cj = JSON.parse(readFileSync(cjPath, "utf8")) as Cj[]

// ── joins ────────────────────────────────────────────────────

const sources = new Map<string, Cj>(
  cj.filter((e) => e.type === "source_component").map((s) => [s.source_component_id, s]),
)
const padsByComponent = new Map<string, Cj[]>()
for (const p of cj) {
  if ((p.type !== "pcb_smtpad" && p.type !== "pcb_plated_hole") || !p.pcb_component_id) continue
  padsByComponent.set(p.pcb_component_id, [...(padsByComponent.get(p.pcb_component_id) ?? []), p])
}
const smtCount = new Map<string, number>()
for (const p of cj) {
  if (p.type !== "pcb_smtpad" || !p.pcb_component_id) continue
  smtCount.set(p.pcb_component_id, (smtCount.get(p.pcb_component_id) ?? 0) + 1)
}
const pthCount = new Map<string, number>()
for (const p of cj) {
  if (p.type !== "pcb_plated_hole" || !p.pcb_component_id) continue
  pthCount.set(p.pcb_component_id, (pthCount.get(p.pcb_component_id) ?? 0) + 1)
}

// ── instance resolution (panel only) ─────────────────────────

if (isPanel) {
  // Guard against spec ↔ build drift: every pcb_board centre must match a spec
  // instance exactly, 1:1.
  const boards = cj.filter((e) => e.type === "pcb_board")
  if (boards.length !== PANEL_INSTANCES.length)
    throw new Error(`panel has ${boards.length} pcb_boards, spec has ${PANEL_INSTANCES.length}`)
  for (const inst of PANEL_INSTANCES) {
    const hit = boards.find(
      (b) => Math.abs(b.center.x - inst.center.x) < 1e-6 && Math.abs(b.center.y - inst.center.y) < 1e-6,
    )
    if (!hit) throw new Error(`no pcb_board at spec centre for instance ${inst.id} (${inst.center.x},${inst.center.y})`)
  }
}

function instanceFor(c: Cj): PanelInstance | null {
  if (!isPanel) return null
  for (const inst of PANEL_INSTANCES) {
    const e = instanceEdges(inst)
    if (c.center.x >= e.left && c.center.x <= e.right && c.center.y >= e.bottom && c.center.y <= e.top)
      return inst
  }
  return null
}

// ── classification ───────────────────────────────────────────

const db = cacheExists() ? new JlcDb() : null
const pkgCache = new Map<string, string | null>()
function footprintFor(lcsc: string, ftype: string | undefined): string {
  if (db) {
    if (!pkgCache.has(lcsc)) {
      const n = parseLcsc(lcsc)
      pkgCache.set(lcsc, n ? (db.getPartByLcsc(n)?.package ?? null) : null)
    }
    const pkg = pkgCache.get(lcsc)
    if (pkg) return pkg
  }
  return ftype?.replace(/^simple_/, "") ?? ""
}

interface Row {
  designator: string
  pcbComponentId: string
  plainName: string
  instance: string
  comment: string
  footprint: string
  lcsc: string
  x: number
  y: number
  layer: string
  rotation: number
  mixed: boolean
}
interface Excluded {
  designator: string
  instance: string
  reason: string
  mpn: string
  lcsc: string
  note: string
}

// DNP hand-solder notes, keyed by plain (un-prefixed) refdes. A do_not_place part
// carries no note field in circuit-json, so the rationale lives here, for the
// hand-solder CSV.
const DNP_NOTES: Record<string, string> = {
  C2: "DNP — cartridge load reserve; total load budget: fixed wiring ~100 pF + RCA lead; AT-VM95E window 100–200 pF (ADR-035)",
  C52: "DNP — cartridge load reserve; total load budget: fixed wiring ~100 pF + RCA lead; AT-VM95E window 100–200 pF (ADR-035)",
}

const rows: Row[] = []
const excluded: Excluded[] = []
const problems: string[] = []
/** MARK* copper identity marks, skipped before classification (spec §6). */
const markComponents: string[] = []

// World orientation per component, fitted from the pads actually emitted.
// `pcb_component.rotation` is the LOCAL pcbRotation prop and silently drops
// every ancestor group's rotation — on this fleet that mis-stated 26 of 134
// placements (8 by ±90°, 18 by 180°, including PSU U1 and polarised
// electrolytics). Anything the fitter cannot resolve is a hard stop below,
// never a fallback to the local field.
const worldRotations = worldRotationsForCircuit(cj)
const unresolvedRotation = new Map(worldRotations.unresolved.map((u) => [u.pcb_component_id, u.reason]))

for (const c of cj) {
  if (c.type !== "pcb_component") continue
  const s = sources.get(c.source_component_id) ?? {}
  const name: string = s.name ?? ""
  if (!name) continue // unnamed structural element (stitch-via holders etc.)
  // Copper identity marks: board etch on polygon smtpads, no part behind them.
  // Skipped here — before classification — so they cannot reach BOM, CPL, or
  // the hand-solder sidecar. Same key as the paste exemption (one prefix, one
  // definition, imported rather than re-spelled). Asserted below.
  if (name.startsWith(MARK_NAME_PREFIX)) {
    markComponents.push(name)
    continue
  }

  const inst = instanceFor(c)
  if (isPanel && !inst) {
    problems.push(`component ${name} at (${c.center.x},${c.center.y}) is inside no instance bbox`)
    continue
  }
  const prefix = inst?.id ?? ""
  const designator = `${prefix}${name}`

  const lcsc: string | undefined = s.supplier_part_numbers?.jlcpcb?.[0] ?? s.supplier_part_numbers?.lcsc?.[0]
  const mpn: string = s.manufacturer_part_number ?? ""
  const comment: string =
    s.display_capacitance ?? s.display_resistance ?? s.display_inductance ?? (mpn || name)

  if (c.do_not_place) {
    excluded.push({ designator, instance: prefix, reason: "dnp", mpn, lcsc: lcsc ?? "", note: DNP_NOTES[name] ?? "do_not_place" })
    continue
  }
  if (!lcsc) {
    const note =
      name === "J1"
        ? "edge fingers — board copper, not a part"
        : name.startsWith("TP")
          ? "bare test pad"
          : name === "T1"
            ? "Talema 70013K — purchase separately, hand-solder"
            : "no JLC part number"
    excluded.push({ designator, instance: prefix, reason: "no-lcsc", mpn, lcsc: "", note })
    continue
  }
  const ns = smtCount.get(c.pcb_component_id) ?? 0
  const np = pthCount.get(c.pcb_component_id) ?? 0
  if (np > 0 && ns === 0) {
    excluded.push({
      designator,
      instance: prefix,
      reason: "tht-hand-solder",
      mpn,
      lcsc,
      note: "THT — hand-soldered after SMT assembly (waived tht-to-smd DFM class)",
    })
    continue
  }

  const wr = worldRotations.byComponent.get(c.pcb_component_id)
  if (!wr) {
    problems.push(
      `${designator}: cannot derive world rotation from pad geometry — ${unresolvedRotation.get(c.pcb_component_id) ?? "component not fitted"}`,
    )
    continue
  }

  const placement = padSpanCentre(padsByComponent.get(c.pcb_component_id) ?? [])
  if (!placement) {
    problems.push(`${designator}: no pad centres to place it by`)
    continue
  }

  rows.push({
    designator,
    pcbComponentId: c.pcb_component_id,
    plainName: name,
    instance: prefix,
    comment,
    footprint: footprintFor(lcsc, s.ftype),
    lcsc,
    x: placement.x,
    y: placement.y,
    layer: c.layer === "bottom" ? "Bottom" : "Top",
    rotation: wr.rotation,
    mixed: np > 0 && ns > 0,
  })
}

// ── validations ──────────────────────────────────────────────

const seen = new Map<string, number>()
for (const r of rows) seen.set(r.designator, (seen.get(r.designator) ?? 0) + 1)
for (const [d, n] of seen) if (n > 1) problems.push(`duplicate designator in CPL: ${d} ×${n}`)

// Assertion, not an assumption: no copper identity mark may survive into the
// assembly data. A MARK line in the BOM would order a phantom part and a MARK
// line in the CPL would send the placement head at bare etch. Checked on the
// emitted rows (both files derive from `rows`) and on the hand-solder sidecar,
// against BOTH the plain refdes and the instance-prefixed designator — no real
// designator in this fleet's vocabulary contains "MARK".
const markLeak = (d: string, n: string) => n.startsWith(MARK_NAME_PREFIX) || d.includes(MARK_NAME_PREFIX)
for (const r of rows)
  if (markLeak(r.designator, r.plainName)) problems.push(`copper identity mark ${r.designator} leaked into BOM/CPL`)
for (const e of excluded)
  if (markLeak(e.designator, e.designator)) problems.push(`copper identity mark ${e.designator} leaked into hand-solder sidecar`)

const bottomCount = rows.filter((r) => r.layer === "Bottom").length
if (bottomCount > 0)
  console.log(`  note: ${bottomCount} bottom-layer component(s) — double-sided assembly pricing applies`)

if (problems.length) {
  for (const p of problems) console.error(`✗ ${p}`)
  process.exit(1)
}

// ── CSV writers ──────────────────────────────────────────────

const csvEsc = (v: string) => (/[",\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v)
const csv = (rows: string[][]) => rows.map((r) => r.map(csvEsc).join(",")).join("\n") + "\n"

// BOM: group by (lcsc, comment, footprint)
const bomGroups = new Map<string, { comment: string; footprint: string; lcsc: string; designators: string[] }>()
for (const r of rows) {
  const key = `${r.lcsc}\u0000${r.comment}\u0000${r.footprint}`
  const g = bomGroups.get(key) ?? { comment: r.comment, footprint: r.footprint, lcsc: r.lcsc, designators: [] }
  g.designators.push(r.designator)
  bomGroups.set(key, g)
}
const bomRows: string[][] = [["Comment", "Designator", "Footprint", "JLCPCB Part #"]]
for (const g of [...bomGroups.values()].sort((a, b) => a.lcsc.localeCompare(b.lcsc))) {
  bomRows.push([g.comment, g.designators.join(","), g.footprint, g.lcsc])
}

const cplRows: string[][] = [["Designator", "Mid X", "Mid Y", "Layer", "Rotation"]]
for (const r of [...rows].sort((a, b) => a.designator.localeCompare(b.designator))) {
  // Integral degrees stay integral (JLC's own examples are "0"/"90"/"270");
  // a non-right-angle placement keeps 2 dp rather than silently rounding.
  const rot = Number.isInteger(r.rotation) ? String(r.rotation) : r.rotation.toFixed(2)
  cplRows.push([r.designator, r.x.toFixed(3), r.y.toFixed(3), r.layer, rot])
}

const handRows: string[][] = [["Designator", "Instance", "Reason", "MPN", "LCSC", "Note"]]
for (const e of [...excluded].sort((a, b) => a.reason.localeCompare(b.reason) || a.designator.localeCompare(b.designator))) {
  handRows.push([e.designator, e.instance, e.reason, e.mpn, e.lcsc, e.note])
}

const bomPath = join(fabDir, `${target}-bom.csv`)
const cplPath = join(fabDir, `${target}-cpl.csv`)
const handPath = join(fabDir, `${target}-hand-solder.csv`)
writeFileSync(bomPath, csv(bomRows))
writeFileSync(cplPath, csv(cplRows))
writeFileSync(handPath, csv(handRows))

// Re-pin the export manifest so the assembly CSVs are hash-tracked outputs
// (verify-pipeline claim 1, 2026-07-28: the gerber-time manifest predates the
// CSVs, so a bare export:gerbers deleted them while staleness stayed green;
// writeExportManifest re-reads the fab dir, which now contains the CSVs).
// extraOutputRels keeps the zip pinned — it lives outside the fab dir and
// would silently drop from outputs otherwise (mirrors export-gerbers.ts:299).
writeExportManifest({
  projectRoot,
  board: target,
  extraOutputRels: [join("dist", "fab", `${target}.zip`)],
})

// ── summary ──────────────────────────────────────────────────

const mixed = rows.filter((r) => r.mixed)
const byInstance = new Map<string, number>()
for (const r of rows) byInstance.set(r.instance || target, (byInstance.get(r.instance || target) ?? 0) + 1)

console.log(`✓ ${target}: ${rows.length} SMT placements (${bomGroups.size} BOM lines), all ${bottomCount === 0 ? "Top" : "Top+Bottom"}`)
console.log(`  per instance: ${[...byInstance.entries()].map(([k, v]) => `${k}=${v}`).join(", ")}`)
if (markComponents.length)
  console.log(
    `  copper identity marks excluded (etch artwork, no part): ${markComponents.sort().join(", ")} — asserted absent from BOM, CPL and hand-solder`,
  )

// Visibility on the world-vs-local correction: silence here would mean the
// pad-fit and the local field agree everywhere, which is NOT true of this
// fleet — a sudden 0 is itself a signal worth looking at.
const localRot = new Map<string, number>()
for (const c of cj) if (c.type === "pcb_component") localRot.set(c.pcb_component_id, ((Number(c.rotation ?? 0) % 360) + 360) % 360)
let corrected = 0
for (const r of rows)
  if (Math.abs((((r.rotation - (localRot.get(r.pcbComponentId) ?? 0)) % 360) + 540) % 360 - 180) > 0.001) corrected++
console.log(`  rotation: fitted from pad geometry; ${corrected} placement(s) differ from the local pcbRotation field (group-rotation composition)`)
console.log(
  `  excluded: ${excluded.filter((e) => e.reason === "tht-hand-solder").length} THT hand-solder, ${excluded.filter((e) => e.reason === "no-lcsc").length} no-LCSC, ${excluded.filter((e) => e.reason === "dnp").length} dnp → ${handPath.replace(projectRoot + "/", "")}`,
)
if (mixed.length)
  console.log(
    `  ⚠ MIXED (SMD + plated shell legs, review hand-solder option at order): ${mixed.map((m) => m.designator).join(", ")}`,
  )
console.log(`  → ${bomPath.replace(projectRoot + "/", "")}`)
console.log(`  → ${cplPath.replace(projectRoot + "/", "")}`)

db?.close()
