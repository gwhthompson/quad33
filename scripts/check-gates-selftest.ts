#!/usr/bin/env bun
/**
 * check:gates-selftest — the trust layer under the structural DFM/ERC gates.
 *
 * Every gate is only as good as the proof that it still flags real defects. This
 * selftest asserts, in < 2 s and with zero board builds, that:
 *
 *   1. LIVE-SNAPSHOT CORPUS (fixtures/dfm/live-snapshots/) — the 2026-07-08
 *      pre-fix build of all 5 boards, carrying real manufactured defects:
 *        • checkCopper flags F0 (inner-plane pour floods every plated hole) on
 *          ALL FIVE boards, at the exact pre-fix counts;
 *        • checkCopper flags F1 (the GND×CART_L via overlap) and F2 (4× 0.005 mm
 *          slivers) on the preamplifier;
 *        • checkPlatedHoleAntipads FAILS on the pre-fix amplifier In1/In2_Cu and
 *          PASSES on the current (post-fix) gerbers;
 *        • silkScan finds EXACTLY ONE silk-to-hole across the whole pre-fix
 *          power-supply legend (psu-r4-silk-over-via/) — PSC5's "+" over
 *          pcb_via_0's drill, the JLCDFM round-4 catch. One, not zero (blind
 *          gate) and not many (annuli wrongly treated as obstacles).
 *      If a gate goes blind to any of these, it has regressed and the build fails.
 *
 *   2. PER-CLASS FIXTURES (fixtures/dfm/<class>/{defect,clean}.* + expect.json) —
 *      each gate's consumer must flag its `defect` fixture (≥1 matching finding)
 *      and pass its `clean` twin (0 findings). Classes with no importable checker
 *      yet are listed PENDING (visible, never a silent skip).
 *
 * Runs first in check:fab so a blind gate can never reach fab.
 *
 *   bun run check:gates-selftest
 */
import { readdirSync, readFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { unzipSync } from "fflate"
import { checkCopper } from "./check-copper.ts"
import { normalizeDrills } from "./lib/normalize-drills.ts"
import { fillLetteringSilk, normalizeSilkscreen } from "./lib/normalize-silkscreen.ts"
import { convertCircuitJsonToGerberCommands, stringifyGerberCommandLayers } from "circuit-json-to-gerber"
import { normalizeExcellon } from "./lib/normalize-excellon.ts"
import { analyzeBoardCrossings } from "./check-crossings.ts"
import { checkOuterPadAntipads, checkPlatedHoleAntipads } from "./lib/gerber-antipads.ts"
import { constraintSchema } from "./schemas/layout-requirement.ts"
// Read-only imports from check-fabdfm (its CLI is import.meta.main-guarded).
import { viaAnnular, pthAnnular, silkScan, drilledInPaste, artifactTextScans, maskExpansion } from "./check-fabdfm.ts"
import { checkPackageVsLand } from "./lib/package-land.ts"
import { getFullConnectivityMapFromCircuitJson } from "circuit-json-to-connectivity-map"
import { normalizePaste, pasteCoverageGaps, pasteAreaRatioFindings } from "./lib/normalize-paste.ts"
import { normalizeMaskDetailed } from "./lib/normalize-mask.ts"
import { checkDeckValues } from "./check-deck-values.ts"
import { innerCopperPresent } from "./lib/inner-copper.ts"
import { checkGerberErc } from "./lib/gerber-erc/erc.ts"
import { loadFabGerbers } from "./check-gerber-erc.ts"
import { checkDrillLabels } from "./lib/drill-labels.ts"
import { loadDrillFiles } from "./check-drill-labels.ts"
import { checkGerberFileFunctions } from "./lib/gerber-file-function.ts"
import { loadFabArtefactFiles } from "./check-gerber-erc.ts"
import { classifyComponentValue } from "./check-bom.ts"
// Panel gate (import.meta.main-guarded) + panelize CAM helpers for §3.
import { checkCplCentres, checkCplRotations, checkPanelEdgeCuts, checkPanelNpth, diffInstanceGeometry } from "./check-panel.ts"
import { computePanelGeometry, gcoord, panelizeEdgeCuts, panelizeNpthDrill } from "./lib/panelize.ts"
import { PANEL_HEIGHT, PANEL_INSTANCES, PANEL_WIDTH } from "../boards/tscircuit/panel-spec.ts"
import { measureDecouplingDistance } from "./lib/decoupling-distance.ts"

// Anchor to the repo (scripts/ → ../fixtures), robust to the caller's cwd.
const FX = join(import.meta.dir, "..", "fixtures", "dfm")
const load = (p: string): any[] => JSON.parse(readFileSync(join(FX, p), "utf8"))
const text = (p: string): string => readFileSync(join(FX, p), "utf8")
const hard = (fs: any[], rule?: string) => fs.filter((f) => f.severity === "hard" && (!rule || f.rule === rule)).length

type Status = "ok" | "FAIL" | "pending"
const rows: { name: string; consumer: string; status: Status; detail: string }[] = []
const record = (name: string, consumer: string, ok: boolean, detail: string) =>
  rows.push({ name, consumer, status: ok ? "ok" : "FAIL", detail })

// ─────────────────────────────────────────────────────────── 1. live snapshots
// Body-overlap pour test (not centroid-only) catches every different-net feature
// touching plane copper: preamp +2 (plated_hole_8/14 whose centroids landed in a
// carve channel) and tape +3 (the U_BUCK VIN_FILT/3V3D×2 pads whose centroids sit
// in misregistered antipad holes — the F16 top-GND-pour short; 115/PG was already
// caught centroid-on-copper).
const F0_EXPECT: Record<string, number> = {
  amplifier: 13, preamplifier: 20, "power-supply": 13, "tape-adapter": 29, "disc-adapter": 14,
}
const isF0 = (f: any) => f.rule === "short" && /floods into different-net pour/.test(f.message)
for (const [board, want] of Object.entries(F0_EXPECT)) {
  const r = checkCopper(load(`live-snapshots/${board}.circuit.json`), [], { board, includeOpen: false })
  const got = r.findings.filter(isF0).length
  record(`snapshot F0 · ${board}`, "checkCopper", got === want, `${got}/${want} pour-flood shorts`)
}
{
  const r = checkCopper(load("live-snapshots/preamplifier.circuit.json"), [], { board: "preamplifier", includeOpen: false })
  const f1 = r.findings.filter((f) => f.rule === "short" && /different-net copper overlap/.test(f.message) && /CART_L/.test(f.message)).length
  const f2 = r.findings.filter((f) => f.rule === "sliver" && Math.abs((f.gapMm ?? 0) - 0.005) < 1e-6).length
  record("snapshot F1 · preamp GND×CART_L overlap", "checkCopper", f1 === 1, `${f1}/1 direct-overlap short`)
  record("snapshot F2 · preamp 0.005 mm slivers", "checkCopper", f2 === 4, `${f2}/4 slivers`)
}
{
  const cj = load("live-snapshots/amplifier.circuit.json")
  const zip = unzipSync(new Uint8Array(readFileSync(join(FX, "live-snapshots/amplifier.zip"))))
  const dec = new TextDecoder()
  const preFix = {
    In1_Cu: dec.decode(zip["amplifier-In1_Cu.gbr"]),
    In2_Cu: dec.decode(zip["amplifier-In2_Cu.gbr"]),
  }
  const current = {
    In1_Cu: text("live-snapshots/current-amplifier-gerbers/amplifier-In1_Cu.gbr"),
    In2_Cu: text("live-snapshots/current-amplifier-gerbers/amplifier-In2_Cu.gbr"),
  }
  const def = checkPlatedHoleAntipads(cj, preFix)
  const cln = checkPlatedHoleAntipads(cj, current)
  record("snapshot antipads · amplifier", "checkPlatedHoleAntipads",
    def.ok === false && cln.ok === true, `pre-fix ok=${def.ok} (${def.failures.length} floods), current ok=${cln.ok}`)
}
{
  // JLCDFM round-4 finding 1, real bytes: PSC5's "+" 0.0255 mm from pcb_via_0's
  // drill. EXACTLY ONE silk-to-hole across 144 kB of real PSU legend — the count
  // is the anti-false-positive proof (strokes that sit on tented via ANNULI must
  // stay silent). See fixtures/dfm/live-snapshots/psu-r4-silk-over-via/PROVENANCE.md.
  const dir = "live-snapshots/psu-r4-silk-over-via"
  const cj = load(`${dir}/power-supply-geometry.circuit.json`)
  const r = silkScan(cj, join(FX, dir), "power-supply", "check:fabdfm")
  const holes = r.findings.filter((f) => f.rule === "silk-to-hole")
  const ok = holes.length === 1 && holes[0].elementIds?.[0] === "pcb_via_0(drill)" &&
    Math.abs((holes[0].gapMm ?? 0) - 0.0255) < 5e-4
  record("snapshot silk-to-hole · power-supply PSC5 +", "silkScan", ok,
    `${holes.length}/1 silk-to-hole (${holes.map((f) => `${f.elementIds?.[0]}@${f.gapMm}mm`).join(", ") || "none"})`)
}

// ─────────────────────────────────────────────────────── 2. per-class fixtures
/** A checkCopper-style class: defect → ≥minHard of rule; clean → ≤maxHard.
 * `e.board` overrides the folder name for board-keyed phases (e.g. the
 * mains-domain config keys on board "power-supply"); defaults to the dir. */
function copperClass(dir: string, e: any) {
  const inc = e.includeOpen ?? false
  const board = e.board ?? dir
  const d = checkCopper(load(`${dir}/defect.circuit.json`), [], { board, includeOpen: inc })
  const c = checkCopper(load(`${dir}/clean.circuit.json`), [], { board, includeOpen: inc })
  const dOk = hard(d.findings, e.defect.rule) >= (e.defect.minHard ?? 1)
  const cOk = hard(c.findings) <= (e.clean.maxHard ?? 0)
  return { ok: dOk && cOk, detail: `defect hard(${e.defect.rule})=${hard(d.findings, e.defect.rule)}, clean hard=${hard(c.findings)}` }
}

for (const dir of readdirSync(FX).filter((d) => d !== "live-snapshots" && existsSync(join(FX, d, "expect.json"))).sort()) {
  const e = JSON.parse(text(`${dir}/expect.json`))
  if (e.pending) {
    rows.push({ name: `class · ${dir}`, consumer: e.consumer, status: "pending", detail: e.reason ?? "no consumer yet" })
    continue
  }
  let ok = false, detail = ""
  switch (e.consumer) {
    case "checkCopper": {
      ({ ok, detail } = copperClass(dir, e)); break
    }
    case "nan-fail-closed": {
      const d = checkCopper(load(`${dir}/defect.circuit.json`), [], { board: dir })
      const c = checkCopper(load(`${dir}/clean.circuit.json`), [], { board: dir })
      const nf = (s: any[]) => s.filter((n: string) => /non-finite/.test(n)).length
      const dSilk = normalizeSilkscreen(load(`${dir}/defect.circuit.json`))
      const cSilk = normalizeSilkscreen(load(`${dir}/clean.circuit.json`))
      const dOk = d.skips.length >= (e.defect.minSkips ?? 1) && nf(dSilk.stats.notes) >= (e.defect.minSilkNotes ?? 1)
      const cOk = c.skips.length <= (e.clean.maxSkips ?? 0) && nf(cSilk.stats.notes) <= (e.clean.maxSilkNotes ?? 0)
      ok = dOk && cOk
      detail = `defect skips=${d.skips.length} silkNotes=${nf(dSilk.stats.notes)}, clean skips=${c.skips.length} silkNotes=${nf(cSilk.stats.notes)}`
      break
    }
    case "normalizeDrills": {
      const d = normalizeDrills(load(`${dir}/defect.circuit.json`)).stats
      const c = normalizeDrills(load(`${dir}/clean.circuit.json`)).stats
      const dOk = d.conflicts.length >= (e.defect.minConflicts ?? 1)
      const cOk = c.conflicts.length <= (e.clean.maxConflicts ?? 0) && c.notes.length >= (e.clean.minNotes ?? 0)
      ok = dOk && cOk
      detail = `defect conflicts=${d.conflicts.length}, clean conflicts=${c.conflicts.length} notes=${c.notes.length}`
      break
    }
    case "analyzeBoardCrossings": {
      const d = analyzeBoardCrossings(load(`${dir}/defect.circuit.json`), dir)
      const c = analyzeBoardCrossings(load(`${dir}/clean.circuit.json`), dir)
      ok = d.unresolved >= (e.defect.minUnresolved ?? 1) && c.unresolved <= (e.clean.maxUnresolved ?? 0)
      detail = `defect unresolved=${d.unresolved}, clean unresolved=${c.unresolved}`
      break
    }
    case "copperIdentity": {
      const outcome = (variant: "defect" | "clean") => {
        const cj = load(`${dir}/${variant}.circuit.json`)
        return {
          hard: hard(checkCopper(cj, [], { board: dir }).findings, variant === "defect" ? "copper-id-missing" : undefined),
          unresolved: analyzeBoardCrossings(cj, dir).unresolved,
          conflicts: normalizeDrills(cj).stats.conflicts.length,
          erc: hard(checkGerberErc(cj, { layers: {}, drills: [] }, { board: dir }).findings, "copper-id-missing"),
        }
      }
      const d = outcome("defect")
      const c = outcome("clean")
      ok = d.hard >= e.defect.minHard && d.unresolved >= e.defect.minUnresolved && d.conflicts >= e.defect.minConflicts &&
        d.erc >= e.defect.minErc && c.hard <= e.clean.maxHard && c.unresolved <= e.clean.maxUnresolved &&
        c.conflicts <= e.clean.maxConflicts && c.erc <= e.clean.maxErc
      detail = `defect copper-id-missing=${d.hard} crossings unresolved=${d.unresolved} drill conflicts=${d.conflicts} erc=${d.erc}, clean hard=${c.hard} unresolved=${c.unresolved} conflicts=${c.conflicts} erc=${c.erc}`
      break
    }
    case "checkPlatedHoleAntipads": {
      const cj = load(`${dir}/circuit.json`)
      const variants = (["defect", "clean", "shrunk"] as const).filter((variant) => e[variant])
      const outcomes = variants.map((variant) => {
        const gerbers = { In1_Cu: text(`${dir}/${variant}-In1_Cu.gbr`), F_Cu: text(`${dir}/${variant}-F_Cu.gbr`) }
        const antipadOk = checkPlatedHoleAntipads(cj, gerbers).ok
        const outerPadOk = checkOuterPadAntipads(cj, gerbers).ok
        return { variant, antipadOk, outerPadOk, expected: e[variant] }
      })
      ok = outcomes.every((o) => o.antipadOk === o.expected.antipadOk && o.outerPadOk === o.expected.outerPadOk)
      detail = outcomes.map((o) => `${o.variant} inner ok=${o.antipadOk} outer ok=${o.outerPadOk}`).join(", ")
      break
    }
    case "constraintSchema": {
      const d = constraintSchema.safeParse(JSON.parse(text(`${dir}/defect.json`)))
      const c = constraintSchema.safeParse(JSON.parse(text(`${dir}/clean.json`)))
      ok = d.success === (e.defect.schemaValid ?? false) && c.success === (e.clean.schemaValid ?? true)
      detail = `defect valid=${d.success}, clean valid=${c.success}`
      break
    }
    case "normalizeExcellon": {
      // Authoritative coverage: scripts/lib/normalize-excellon.test.ts. Exercised
      // here on a minimal split so the consumer is proven wired (not duplicated).
      const split = "M48\nMETRIC\nT13C0.609600\n%\nG90\nT13\nX-18.2500Y1.6501\nG85X-18.550Y1.650\nM30"
      const out = normalizeExcellon(split)
      ok = out !== split && /X-18\.2500Y1\.6501G85X-18\.5500Y1\.6500/.test(out)
      detail = `split G85 merged onto one line: ${ok}`
      break
    }
    case "viaAnnular":
    case "pthAnnular": {
      const scan = e.consumer === "pthAnnular" ? pthAnnular : viaAnnular
      const netBlind = () => undefined
      const d = scan(load(`${dir}/defect.circuit.json`), e.board ?? dir, "check:fabdfm", netBlind)
      const c = scan(load(`${dir}/clean.circuit.json`), e.board ?? dir, "check:fabdfm", netBlind)
      const dHard = d.findings.filter((f) => f.severity === "hard").length
      // `clean.maxHard` lets a clean twin carry a deliberate SOFT row (the Ø0.45
      // project-floor via) while still asserting it is never graded hard.
      const cHard = c.findings.filter((f) => f.severity === "hard").length
      ok = dHard >= (e.defect.minHard ?? 1) &&
        c.findings.length <= (e.clean.maxFindings ?? 0) &&
        cHard <= (e.clean.maxHard ?? 0)
      detail = `defect hard=${dHard}, clean findings=${c.findings.length} (hard=${cHard})`
      break
    }
    case "silkScan":
    case "maskExpansion": {
      const scan = e.consumer === "maskExpansion" ? maskExpansion : silkScan
      const cj = load(`${dir}/circuit.json`)
      const board = e.board ?? dir
      const d = scan(cj, join(FX, dir, "defect"), board, "check:fabdfm")
      const c = scan(cj, join(FX, dir, "clean"), board, "check:fabdfm")
      const dHard = d.findings.filter((f) => f.severity === "hard").length
      ok = dHard >= (e.defect.minHard ?? 1) && c.findings.length <= (e.clean.maxFindings ?? 0)
      detail = `defect hard=${dHard}, clean findings=${c.findings.length}`
      break
    }
    case "drilledInPaste": {
      // MUST use a real connectivity map — with a net-blind resolver sameNet is
      // false for both twins and the clean fixture wrongly emits a hard finding.
      const run = (file: string) => {
        const cj = load(`${dir}/${file}`)
        const conn = getFullConnectivityMapFromCircuitJson(cj as any)
        const netOf = (id: string) => conn.getNetConnectedToId(id) ?? undefined
        return drilledInPaste(cj, e.board ?? dir, "check:fabdfm", netOf)
      }
      const d = run("defect.circuit.json")
      const c = run("clean.circuit.json")
      const dHard = hard(d.findings, e.defect.rule)
      const cHard = hard(c.findings)
      ok = dHard >= (e.defect.minHard ?? 1) && cHard <= (e.clean.maxHard ?? 0) &&
           c.findings.length <= (e.clean.maxFindings ?? Number.POSITIVE_INFINITY)
      detail = `defect hard(${e.defect.rule})=${dHard}, clean hard=${cHard} findings=${c.findings.length}`
      break
    }
    case "letteringFill": {
      // Two halves of one contract: CAM must ACCOUNT for every preview outline
      // stroke it drops (defect = one contour drifted off the manifest), and
      // must then actually paint the letters as G36 regions (clean twin, whose
      // region count is asserted non-vacuously against the emitted gerber).
      const run = (file: string) => {
        const cj = load(`${dir}/${file}`)
        const norm = normalizeSilkscreen(cj)
        const gbr = stringifyGerberCommandLayers(convertCircuitJsonToGerberCommands(norm.circuitJson as any)).F_SilkScreen ?? ""
        const fill = fillLetteringSilk(gbr, norm.circuitJson, "top")
        return { norm: norm.stats, fill: fill.stats, g36: (fill.gbr.match(/^G36\*$/gm) ?? []).length }
      }
      const d = run("defect.circuit.json")
      const c = run("clean.circuit.json")
      const dOk = d.norm.letteringFailures.length >= (e.defect.minFailures ?? 1) &&
        (!e.defect.match || d.norm.letteringFailures.some((f: string) => f.includes(e.defect.match)))
      const cOk = c.norm.letteringFailures.length <= (e.clean.maxFailures ?? 0) &&
        c.fill.failures.length === 0 &&
        c.norm.letteringStrokesDropped >= (e.clean.minStrokesDropped ?? 1) &&
        c.g36 >= (e.clean.minRegions ?? 1)
      ok = dOk && cOk
      detail = `defect failures=${d.norm.letteringFailures.length}, clean dropped=${c.norm.letteringStrokesDropped} G36=${c.g36} failures=${c.norm.letteringFailures.length + c.fill.failures.length}`
      break
    }
    case "normalizePaste": {
      const d = normalizePaste(load(`${dir}/defect.circuit.json`)).stats
      const c = normalizePaste(load(`${dir}/clean.circuit.json`)).stats
      ok = d.snapped >= (e.defect.minSnapped ?? 1) && c.snapped <= (e.clean.maxSnapped ?? 0)
      detail = `defect snapped=${d.snapped}, clean snapped=${c.snapped}`
      break
    }
    case "pasteCoverage": {
      // reporter: the census must flag the defect...
      const dGaps = pasteCoverageGaps(load(`${dir}/defect.circuit.json`))
      // ...corrector: normalizePaste rule 5 must close exactly what it flags...
      const fixed = normalizePaste(load(`${dir}/defect.circuit.json`))
      const fixedGaps = pasteCoverageGaps(fixed.circuitJson)
      // ...clean twin (= corrector output on disk): gap-free AND idempotent.
      // Slabs/windows REGENERATE each pass (identical bytes), so idempotency
      // is asserted on the paste set itself, not on the synth counter.
      const cGaps = pasteCoverageGaps(load(`${dir}/clean.circuit.json`))
      const rerun = normalizePaste(load(`${dir}/clean.circuit.json`))
      const pasteOf = (cj: any[]) =>
        JSON.stringify(cj.filter((el) => el.type === "pcb_solder_paste").sort((a, b) => String(a.pcb_solder_paste_id).localeCompare(String(b.pcb_solder_paste_id))))
      const stable = pasteOf(rerun.circuitJson) === pasteOf(load(`${dir}/clean.circuit.json`))
      ok = dGaps.length >= (e.defect.minGaps ?? 1) &&
           fixed.stats.synthesizedPolygon >= 1 && fixedGaps.length === 0 &&
           cGaps.length <= (e.clean.maxGaps ?? 0) &&
           stable && rerun.stats.snapped === 0
      detail = `defect gaps=${dGaps.length}, synth=${fixed.stats.synthesizedPolygon} postFixGaps=${fixedGaps.length}, clean gaps=${cGaps.length} pasteStable=${stable}`
      break
    }
    case "pasteAreaRatio": {
      // defect = real pre-policy 0.70-shrunk apertures (below the IPC-7525
      // release floor); clean = the same pads after rule 6. The corrector must
      // close exactly what the census flags, at the pinned stencil thickness.
      const dAr = pasteAreaRatioFindings(load(`${dir}/defect.circuit.json`))
      const dHard = dAr.filter((f) => f.severity === "hard").length
      const fixed = normalizePaste(load(`${dir}/defect.circuit.json`))
      const fHard = pasteAreaRatioFindings(fixed.circuitJson).filter((f) => f.severity === "hard").length
      const cHard = pasteAreaRatioFindings(load(`${dir}/clean.circuit.json`)).filter((f) => f.severity === "hard").length
      ok = dHard >= (e.defect.minHard ?? 1) && fHard === 0 && cHard <= (e.clean.maxHard ?? 0)
      detail = `defect arHard=${dHard}, postFix arHard=${fHard}, clean arHard=${cHard}`
      break
    }
    case "normalizeMask": {
      const cj = load(`${dir}/circuit.json`)
      const gbrName = `${e.board ?? dir}-F_Mask.gbr`
      const dIn = text(`${dir}/defect/${gbrName}`)
      const cIn = text(`${dir}/clean/${gbrName}`)
      const d = normalizeMaskDetailed(dIn, cj, "top")
      const c = normalizeMaskDetailed(cIn, cj, "top")
      const noOp = c.gbr === cIn
      ok = d.stats.npthExpanded >= (e.defect.minNpthExpanded ?? 1) &&
           c.stats.npthExpanded <= (e.clean.maxNpthExpanded ?? 0) &&
           (!e.clean.expectByteNoOp || noOp)
      detail = `defect npthExpanded=${d.stats.npthExpanded}, clean npthExpanded=${c.stats.npthExpanded} byteNoOp=${noOp}`
      break
    }
    case "classifyComponentValue": {
      const run = (file: string) =>
        (JSON.parse(text(`${dir}/${file}`)) as any[]).map((c) =>
          classifyComponentValue({
            designedResistance: c.component.designedResistance ?? undefined,
            designedCapacitance: c.component.designedCapacitance ?? undefined,
            mpn: c.component.mpn,
            catalogue: c.catalogue,
            mpnValues: new Map(Object.entries(c.mpnValues ?? {})) as any,
          }))
      const d = run("defect.json")
      const c = run("clean.json")
      ok = d.every((v) => v.length >= (e.defect.minVerdictsPerCase ?? 1)) &&
           c.every((v) => v.length <= (e.clean.maxVerdictsPerCase ?? 0))
      detail = `defect verdicts=[${d.map((v) => v.length)}], clean verdicts=[${c.map((v) => v.length)}]`
      break
    }
    case "innerCopperPresent": {
      const run = (file: string) => {
        const o = JSON.parse(text(`${dir}/${file}`))
        return innerCopperPresent(o.gerberFiles, o.numLayers)
      }
      const d = run("defect.json")
      const c = run("clean.json")
      ok = d === (e.defect.innerOk ?? false) && c === (e.clean.innerOk ?? true)
      detail = `defect innerOk=${d}, clean innerOk=${c}`
      break
    }
    case "artifactTextScans": {
      const d = artifactTextScans(join(FX, dir, "defect"), "fx", "check:fabdfm")
      const c = artifactTextScans(join(FX, dir, "clean"), "fx", "check:fabdfm")
      const dHard = d.findings.filter((f) => f.severity === "hard" && f.rule === e.defect.rule).length
      const cHard = c.findings.filter((f) => f.severity === "hard").length
      ok = dHard >= (e.defect.minHard ?? 1) && cHard <= (e.clean.maxHard ?? 0)
      detail = `defect hard(${e.defect.rule})=${dHard}, clean hard=${cHard}`
      break
    }
    case "checkGerberErc": {
      // Fixture layout: a shared circuit.json + clean/ and defect/ dirs each
      // holding a full copper set + drill, named "<gerberPrefix>-<layer>.gbr"
      // so loadFabGerbers (the gate's own loader) reads them unchanged.
      const cj = load(`${dir}/circuit.json`)
      const px = e.gerberPrefix ?? "fx"
      const d = checkGerberErc(cj, loadFabGerbers(join(FX, dir, "defect"), px), { board: e.board ?? dir })
      const c = checkGerberErc(cj, loadFabGerbers(join(FX, dir, "clean"), px), { board: e.board ?? dir })
      const dHard = hard(d.findings, e.defect.rule)
      ok = dHard >= (e.defect.minHard ?? 1) && hard(c.findings) <= (e.clean.maxHard ?? 0)
      detail = `defect hard(${e.defect.rule})=${dHard}, clean hard=${hard(c.findings)}`
      break
    }
    case "checkDrillLabels": {
      // Fixture layout mirrors checkGerberErc's: a shared circuit.json + clean/
      // and defect/ dirs holding drill files named "<gerberPrefix>-drill-*.drl",
      // so loadDrillFiles (the gate's own loader) reads them unchanged.
      const cj = load(`${dir}/circuit.json`)
      const px = e.gerberPrefix ?? "fx"
      const ctx = { board: e.board ?? dir, gate: "check:drill-labels" }
      const d = checkDrillLabels(cj, loadDrillFiles(join(FX, dir, "defect"), px), ctx)
      const c = checkDrillLabels(cj, loadDrillFiles(join(FX, dir, "clean"), px), ctx)
      const dHard = hard(d.findings, e.defect.rule)
      // The second rule is not decoration: `drill-label-unsplit` is the only
      // assertion that pins the pcb_trace route-synthesized vias into the
      // expected-function map (package-adversary F3).
      const dAlso = e.defect.alsoRule ? hard(d.findings, e.defect.alsoRule) : Infinity
      ok =
        dHard >= (e.defect.minHard ?? 1) &&
        dAlso >= (e.defect.minAlsoHard ?? 0) &&
        hard(c.findings) <= (e.clean.maxHard ?? 0)
      detail =
        `defect hard(${e.defect.rule})=${dHard}` +
        (e.defect.alsoRule ? ` + hard(${e.defect.alsoRule})=${dAlso}` : "") +
        `, clean hard=${hard(c.findings)}`
      break
    }
    case "checkGerberFileFunctions": {
      // Fixture layout mirrors checkGerberErc's: clean/ and defect/ dirs holding a
      // full set of attribute-header stubs named "<gerberPrefix>-<layer>.gbr|.drl",
      // read by loadFabArtefactFiles — the gate's own loader, unchanged, so the
      // fixture also proves the loader still surfaces files nobody expected.
      const px = e.gerberPrefix ?? "fx"
      const lc = e.layerCount ?? 4
      const run = (v: string, layerCount: number) =>
        checkGerberFileFunctions(loadFabArtefactFiles(join(FX, dir, v), px), {
          board: e.board ?? dir, gate: "check:gerber-erc", prefix: px, layerCount,
        })
      const d = run("defect", lc)
      const c = run("clean", lc)
      // Every rule the defect arm carries is pinned: one that stops firing is a
      // gate that went half-blind, which a single-rule assertion would not see.
      const also: string[] = e.defect.alsoRules ?? []
      const alsoCounts = also.map((r) => hard(d.findings, r))
      // The L1..L4 table must refuse a stack it does not describe — re-run the
      // CLEAN arm as a 2-layer board and require the layercount rule to fire.
      const wrongStack = hard(run("clean", 2).findings, "file-function-layercount")
      ok =
        hard(d.findings, e.defect.rule) >= (e.defect.minHard ?? 1) &&
        alsoCounts.every((n) => n >= (e.defect.minAlsoHard ?? 1)) &&
        wrongStack >= 1 &&
        hard(c.findings) <= (e.clean.maxHard ?? 0)
      detail =
        `defect hard(${e.defect.rule})=${hard(d.findings, e.defect.rule)}` +
        also.map((r, i) => ` + hard(${r})=${alsoCounts[i]}`).join("") +
        `, clean hard=${hard(c.findings)} (${c.scanned} files), 2-layer stack hard(layercount)=${wrongStack}`
      break
    }
    case "checkDeckValues": {
      const base = join(FX, dir)
      const run = (v: "defect" | "clean") =>
        checkDeckValues({
          manifestPath: join(base, v, "deck-board-map.yaml"),
          acceptancePath: join(base, v, "acceptance.yaml"),
          deckDir: join(base, v, "decks"),
          boardsDir: join(base, v, "boards"),
          throwOnHarnessError: true,
        })
      const d = run("defect")
      const c = run("clean")
      const dHard = d.findings.filter((f) => f.severity === "hard" && (!e.defect.rule || f.rule === e.defect.rule)).length
      // Soft-class fixtures (2026-08-09: exempt-uncited, board-element-unmodelled) assert on a
      // SOFT rule instead — when `softRule` is set, the hard minimum defaults to 0, and the clean
      // twin must be free of that soft rule too (maxSoft, rule-filtered).
      const softRule: string | undefined = e.defect.softRule
      const dSoft = softRule ? d.findings.filter((f) => f.severity === "soft" && f.rule === softRule).length : 0
      const cSoft = softRule ? c.findings.filter((f) => f.severity === "soft" && f.rule === softRule).length : 0
      ok = dHard >= (e.defect.minHard ?? (softRule ? 0 : 1)) &&
           (!softRule || dSoft >= (e.defect.minSoft ?? 1)) &&
           c.hardFails <= (e.clean.maxHard ?? 0) &&
           (!softRule || cSoft <= (e.clean.maxSoft ?? 0))
      detail = softRule
        ? `defect soft(${softRule})=${dSoft} hard=${dHard}, clean soft(${softRule})=${cSoft} hard=${c.hardFails}`
        : `defect hard(${e.defect.rule})=${dHard}, clean hard=${c.hardFails}`
      break
    }
    case "checkPackageVsLand": {
      // packageOf is stubbed from the fixture's own `packages` map so the
      // selftest stays hermetic — it must never open the JLC SQLite cache.
      const pkgOf = (lcsc: string) => (e.packages ?? {})[lcsc]
      const ctx = { board: e.board ?? dir, gate: "check:bom" }
      const d = checkPackageVsLand(load(`${dir}/defect.circuit.json`), pkgOf, ctx)
      const c = checkPackageVsLand(load(`${dir}/clean.circuit.json`), pkgOf, ctx)
      ok = hard(d.findings, e.defect.rule) >= (e.defect.minHard ?? 1) &&
           hard(c.findings) <= (e.clean.maxHard ?? 0)
      detail = `defect hard(${e.defect.rule})=${hard(d.findings, e.defect.rule)}, clean hard=${hard(c.findings)}`
      break
    }
    case "measureDecouplingDistance": {
      const rule = constraintSchema.parse(e.rule)
      if (rule.kind !== "decoupling-distance") throw new Error(`${dir}: rule is not a decoupling-distance rule`)
      const over = (v: string) =>
        measureDecouplingDistance(rule, load(`${dir}/${v}.circuit.json`), e.mpn)
          .map((r) => (r.status === "measured" ? r.distanceMm - r.limitMm : Number.NaN))
      const d = over("defect")
      const c = over("clean")
      ok = d.some((excess) => excess > 0) && c.length > 0 && c.every((excess) => excess <= 0)
      detail = `defect excess=${d.map((x) => x.toFixed(3)).join(",")} mm, clean excess=${c.map((x) => x.toFixed(3)).join(",")} mm`
      break
    }
    default:
      ok = false
      detail = `unknown consumer "${e.consumer}"`
  }
  record(`class · ${dir}`, e.consumer, ok, detail)
}

// ─────────────────────────────────────────────── 3. panel gate (synthetic)
// Defect/clean pairs built in code from the LIVE panel-spec geometry — the
// spec is the fixture. Proves check:panel's three core checkers still flag
// tampering: instance-geometry drift, a routed-out Edge_Cuts segment, and a
// dropped mouse-bite drill.
{
  // 3a. equivalence: 0.5 mm drift flagged; exact + 2 µm float noise pass.
  const inst = { id: "T1", center: { x: 10, y: 20 }, width: 20, height: 20 } as any
  const solo = [
    { type: "pcb_smtpad", pcb_smtpad_id: "pcb_smtpad_0", pcb_component_id: "pcb_component_0", x: 1, y: 2, layer: "top", shape: "rect", width: 1, height: 1 },
  ]
  const mkPanel = (dx: number, dy: number) => [
    { ...solo[0], pcb_smtpad_id: "T1__pcb_smtpad_0", pcb_component_id: "T1__pcb_component_0", x: 1 + 10 + dx, y: 2 + 20 + dy },
  ]
  const eq = (dx: number, dy: number) => diffInstanceGeometry(mkPanel(dx, dy), solo, inst)
  const cleanEq = eq(0, 0)
  const fuzzEq = eq(0.002, 0)
  const defectEq = eq(0.5, 0)
  record(
    "panel · instance equivalence",
    "diffInstanceGeometry",
    cleanEq.missing + cleanEq.extra === 0 && fuzzEq.missing + fuzzEq.extra === 0 && defectEq.missing >= 1 && defectEq.extra >= 1,
    `clean ${cleanEq.missing}/${cleanEq.extra}, 2µm ${fuzzEq.missing}/${fuzzEq.extra}, 0.5mm-drift ${defectEq.missing}/${defectEq.extra}`,
  )

  // 3b/3c. Edge_Cuts + NPTH: build the real panel CAM output on a synthetic
  // base, then tamper.
  const geo = computePanelGeometry()
  const hw = PANEL_WIDTH / 2
  const hh = PANEL_HEIGHT / 2
  const base = [
    "%FSLAX46Y46*%",
    "%MOMM*%",
    "G01*",
    "%LPD*%",
    "%ADD10C,0.050000*%",
    "D10*",
    `X${gcoord(-hw)}Y${gcoord(-hh)}D02*`,
    `X${gcoord(hw)}Y${gcoord(-hh)}D01*`,
    `X${gcoord(hw)}Y${gcoord(hh)}D01*`,
    `X${gcoord(-hw)}Y${gcoord(hh)}D01*`,
    `X${gcoord(-hw)}Y${gcoord(-hh)}D01*`,
    "M02*",
  ].join("\n")
  const cleanEdge = panelizeEdgeCuts(base, geo)
  const cleanEdgeFindings = checkPanelEdgeCuts(cleanEdge, geo, PANEL_WIDTH, PANEL_HEIGHT)
  const lines = cleanEdge.split("\n")
  const lastD01 = lines.map((l, i) => (/D01\*$/.test(l) ? i : -1)).filter((i) => i >= 0).pop()!
  const tamperedEdge = lines.filter((_, i) => i !== lastD01).join("\n")
  const defectEdgeFindings = checkPanelEdgeCuts(tamperedEdge, geo, PANEL_WIDTH, PANEL_HEIGHT)
  record(
    "panel · edge-cuts boundary",
    "panelizeEdgeCuts→checkPanelEdgeCuts",
    cleanEdgeFindings.length === 0 && defectEdgeFindings.length >= 1,
    `clean ${cleanEdgeFindings.length} findings, tampered ${defectEdgeFindings.length}`,
  )

  const cleanDrl = panelizeNpthDrill(undefined, geo)
  const cleanDrlFindings = checkPanelNpth(cleanDrl, geo, [])
  const bite0 = geo.biteHoles[0]!
  const biteLine = `X${bite0.x.toFixed(4)}Y${bite0.y.toFixed(4)}`
  const tamperedDrl = cleanDrl.replace(`${biteLine}\n`, "")
  const defectDrlFindings = checkPanelNpth(tamperedDrl, geo, [])
  record(
    "panel · mouse-bite drills",
    "panelizeNpthDrill→checkPanelNpth",
    cleanDrlFindings.length === 0 && defectDrlFindings.length >= 1,
    `clean ${cleanDrlFindings.length} findings, bite-dropped ${defectDrlFindings.length}`,
  )

  // 3d. CPL rotation truth. One synthetic 0603-style passive whose pads are laid
  // out at world 90° (canonical pin 1 at −x, rotated CCW → −y). A CPL claiming
  // 90 must pass; the 180°-off twin — the shape of the 2026-07-26 exporter bug,
  // and the one a symmetric two-pad footprint could hide — must hard-fail.
  const home = PANEL_INSTANCES[0]!
  const [cx, cy] = [home.center.x, home.center.y]
  const pad = (id: string, port: string, x: number, y: number) => ({
    type: "pcb_smtpad", pcb_smtpad_id: id, pcb_component_id: "pc0", pcb_port_id: port,
    layer: "top", shape: "rect", width: 0.6, height: 0.6, x, y,
  })
  const rotCj = [
    { type: "source_component", source_component_id: "sc0", name: "RX", ftype: "simple_resistor" },
    { type: "source_port", source_port_id: "sp1", source_component_id: "sc0", pin_number: 1, name: "pin1" },
    { type: "source_port", source_port_id: "sp2", source_component_id: "sc0", pin_number: 2, name: "pin2" },
    { type: "pcb_port", pcb_port_id: "pp1", source_port_id: "sp1" },
    { type: "pcb_port", pcb_port_id: "pp2", source_port_id: "sp2" },
    { type: "pcb_component", pcb_component_id: "pc0", source_component_id: "sc0", center: { x: cx, y: cy }, layer: "top", rotation: 0 },
    pad("pcb_smtpad_0", "pp1", cx, cy - 0.8),
    pad("pcb_smtpad_1", "pp2", cx, cy + 0.8),
  ]
  const cplFor = (deg: number) => `Designator,Mid X,Mid Y,Layer,Rotation\n${home.id}RX,${cx},${cy},Top,${deg}\n`
  const cleanRot = checkCplRotations(cplFor(90), rotCj)
  const defectRot = checkCplRotations(cplFor(270), rotCj)
  record(
    "panel · CPL rotation truth",
    "checkCplRotations",
    cleanRot.findings.length === 0 && cleanRot.verified === 1 && defectRot.findings.some((f) => f.rule === "cpl-rotation-wrong"),
    `true-90 ${cleanRot.findings.length} findings (${cleanRot.verified} verified), 180°-off ${defectRot.findings.length}`,
  )

  // 3e. CPL placement centre. The same part placed at its pads' centre must pass; a row moved
  // 0.3 mm (the 2026-11-30 TAU1 shift between core versions) must hard-fail.
  const cplAt = (x: number) => `Designator,Mid X,Mid Y,Layer,Rotation\n${home.id}RX,${x.toFixed(3)},${cy.toFixed(3)},Top,90\n`
  const cleanCentre = checkCplCentres(cplAt(cx), rotCj)
  const movedCentre = checkCplCentres(cplAt(cx + 0.3), rotCj)
  record(
    "panel · CPL placement centre",
    "checkCplCentres",
    cleanCentre.findings.length === 0 && cleanCentre.verified === 1 && movedCentre.findings.some((f) => f.rule === "cpl-centre-wrong"),
    `at pad centre ${cleanCentre.findings.length} findings (${cleanCentre.verified} verified), moved 0.3 mm ${movedCentre.findings.length}`,
  )
}

// ───────────────────────────────────────────────────────────────── report
const glyph = (s: Status) => (s === "ok" ? "✓" : s === "pending" ? "•" : "✗")
console.log("")
console.log("| Result | Check | Consumer | Detail |")
console.log("|---|---|---|---|")
for (const r of rows) console.log(`| ${glyph(r.status)} ${r.status === "FAIL" ? "**FAIL**" : r.status} | ${r.name} | ${r.consumer} | ${r.detail} |`)

const failed = rows.filter((r) => r.status === "FAIL").length
const pending = rows.filter((r) => r.status === "pending").length
const passed = rows.filter((r) => r.status === "ok").length

// Sidecar — check:fab declares one for every gate and (fail-closed) treats an
// absent one as a harness-error even on exit 0. Uniform GateResult/sidecar shape
// (run-cli.ts), one board row per selftest check so the per-class results are
// carried, not just a stamp. Written at the cwd-relative dist path check-fab
// checks (it always runs gates with cwd = projectRoot).
const sidecarPath = join(process.cwd(), "dist", "check-gates-selftest-result.json")
const sidecar = {
  gate: "check:gates-selftest",
  generatedAt: new Date().toISOString(),
  overallStatus: failed > 0 ? "fail" : "pass",
  hardFails: failed,
  softFails: 0,
  waived: 0,
  pending,
  boards: rows.map((r) => ({
    board: r.name,
    path: "",
    preCam: false,
    scanned: 1,
    durationMs: 0,
    hardFails: r.status === "FAIL" ? 1 : 0,
    softFails: 0,
    waived: 0,
    findings: r.status === "FAIL"
      ? [{ gate: "check:gates-selftest", board: r.name, rule: "selftest-regression", severity: "hard", status: "fail", message: `${r.consumer}: ${r.detail}` }]
      : [],
    skips: r.status === "pending"
      ? [{ gate: "check:gates-selftest", board: r.name, reason: `pending (no consumer yet): ${r.detail}` }]
      : [],
  })),
}
mkdirSync(dirname(sidecarPath), { recursive: true })
writeFileSync(sidecarPath, JSON.stringify(sidecar, null, 2))

console.log("")
console.log(`gates-selftest: ${passed} passed, ${failed} failed, ${pending} pending (${rows.length} checks)`)
console.log(`Sidecar: dist/check-gates-selftest-result.json`)
if (pending) console.log(`pending (no consumer yet, visible not silent): ${rows.filter((r) => r.status === "pending").map((r) => r.name.replace("class · ", "")).join(", ")}`)
if (failed) {
  console.error(`\n✗ gates-selftest: ${failed} gate(s) no longer catch their defect fixture — a gate has regressed.`)
  process.exit(1)
}
console.log(`\n✓ gates-selftest: every gate flags its defect and passes its clean twin.`)
