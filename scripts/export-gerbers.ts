#!/usr/bin/env bun
/**
 * Standalone Gerber + Excellon-drill export for fab.
 *
 * Calls the standalone circuit-json-to-gerber (the version pinned in package.json)
 * on each built dist/boards/tscircuit/<board>/circuit.json, so the inner layers
 * are always emitted; `tscircuit-cli export -f gerbers` is not used.
 *
 *   bun run export:gerbers                 # all boards → dist/fab/<board>.zip
 *   bun run export:gerbers amplifier       # one board
 *   bun run export:gerbers --check         # validate inner copper only, write nothing (check:fab gate)
 *
 * Output: dist/fab/<board>/<board>-<layer>.gbr + <board>-drill-*.drl, zipped to
 * dist/fab/<board>.zip (JLCPCB uploads the zip directly).
 *
 * Exit non-zero if any board's circuit.json is missing, or any >=4-layer board is
 * missing/empty In1_Cu or In2_Cu (the exact regression the old cli patch guarded).
 */
import {
  convertCircuitJsonToExcellonDrillCommandLayers,
  convertCircuitJsonToGerberCommands,
  stringifyExcellonDrill,
  stringifyGerberCommandLayers,
} from "circuit-json-to-gerber"
import type { AnyCircuitElement } from "circuit-json"
import { strToU8, zipSync } from "fflate"
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join, relative } from "node:path"
import { boardEntryRel, writeExportManifest } from "./lib/staleness"
import { boardSilkFontSize, boardSilkOutside, fillLetteringSilk, normalizeSilkscreen } from "./lib/normalize-silkscreen"
import { normalizePaste } from "./lib/normalize-paste"
import { normalizeDrills } from "./lib/normalize-drills"
import { normalizePours } from "./lib/normalize-pours"
import { formatSoleBondOrphans } from "./lib/pour-sole-bond"
import { innerCopperPresent } from "./lib/inner-copper"
import { openPours } from "./lib/pour-open"
import {
  checkCopperMarkWindows,
  checkOuterPadAntipads,
  checkPlatedHoleAntipads,
  INNER_PLANE_PAD_GAP_FLOOR_MM,
  OUTER_PAD_GAP_FLOOR_MM,
} from "./lib/gerber-antipads"
import { normalizeExcellon } from "./lib/normalize-excellon"
import { expandPillMaskMargins, normalizeMaskDetailed } from "./lib/normalize-mask"
import { applyBadgeRelief } from "./lib/badge-relief"
import { applyPanelCam } from "./lib/panelize"
import { buildFabNotes } from "./lib/fab-notes"
import { buildPanelCircuitJson } from "./build-panel"
import { PANEL_INSTANCES } from "../boards/tscircuit/panel-spec"
import { FAB_ARTEFACTS } from "./lib/boards.ts"

// "panel" is the JLCPCB production panel (2×amp + preamp + tape + disc + psu in
// one tab-routed frame). It goes through the same build + CAM pipeline as the
// boards, plus the panelize CAM pass (channels/mouse-bites/fiducials/rail silk).
const projectRoot = process.cwd()
const distBoards = join(projectRoot, "dist", "boards", "tscircuit")
const fabDir = join(projectRoot, "dist", "fab")

const argv = process.argv.slice(2)
const checkOnly = argv.includes("--check")
const named = argv.filter((a) => !a.startsWith("--"))
// The panel MERGES the boards' post-CAM fab.circuit.json (build-panel.ts), so it must be
// exported after every board named in the same run — otherwise it would pick up the previous
// export of a board this very run is about to rewrite.
const targets = (named.length > 0 ? named : [...FAB_ARTEFACTS]).sort(
  (a, b) => Number(a === "panel") - Number(b === "panel"),
)

type Row = { board: string; layers: number; gerbers: number; drills: number; innerOk: boolean }
const rows: Row[] = []
let failed = false

for (const board of targets) {
  const cjPath = join(distBoards, board, "circuit.json")
  if (board === "panel") {
    // The panel circuit.json is a pure function of the five boards' POST-CAM
    // fab.circuit.json — re-merge on every export so it can never go stale
    // relative to them. (`--check` writes no fab.circuit.json, so there it
    // merges whatever the last write run left; the export edge catches that.)
    if (failed) {
      console.error("✗ panel: skipped — an earlier board in this run failed, so its fab.circuit.json is stale.")
      continue
    }
    try {
      buildPanelCircuitJson()
    } catch (err) {
      console.error(`✗ panel: ${(err as Error).message}`)
      failed = true
      continue
    }
  }
  if (!existsSync(cjPath)) {
    console.error(`✗ ${board}: ${cjPath} not found — run \`bun run build\` first.`)
    failed = true
    continue
  }

  const rawCircuitJson = JSON.parse(readFileSync(cjPath, "utf8")) as any[]
  const pcbBoard = rawCircuitJson.find((e) => e.type === "pcb_board")
  const numLayers: number = pcbBoard?.num_layers ?? 2

  // CAM-style normalization (in-memory only; the on-disk circuit.json stays as
  // design intent). Silk: stroke clamp + pad/hole clip + component-anchored
  // refdes placement. Paste: strip plated-hole + gold-finger paste, snap any
  // displaced aperture onto its pad (core transform-bug guard). Closes the
  // JLCDFM silk + paste findings (reports 2026-07-07). See lib/normalize-*.ts.
  // Refdes size and the v3 rules: the board's own pcbStyle; the panel keeps each board's finished
  // size and applies the rules to the instances whose board asks for them.
  const source = (b: string) => readFileSync(join(projectRoot, boardEntryRel(b)), "utf8")
  const v3 = board === "panel" ? PANEL_INSTANCES.filter((i) => boardSilkOutside(source(i.board))).map((i) => `${i.id}__`) : []
  const { circuitJson: silkNormalized, stats: silk } = normalizeSilkscreen(rawCircuitJson, board === "panel"
    ? { keepRefdesSize: true, outside: (id) => v3.some((p) => id.startsWith(p)) }
    : { refdesFontSize: boardSilkFontSize(source(board)), outside: boardSilkOutside(source(board)) })
  if (silk.strokesClamped || silk.pathsClipped || silk.pathsDropped || silk.textMoved || silk.textStrokesClamped || silk.textDropped) {
    console.log(
      `  ${board} silk: ${silk.strokesClamped} stroke-clamped, ${silk.pathsClipped} clipped, ${silk.pathsDropped} dropped, ${silk.textMoved} refdes-placed${silk.textStrokesClamped ? `, ${silk.textStrokesClamped} label-stroke-clamped` : ""}${silk.textDropped ? `, ⚠ ${silk.textDropped} refdes-dropped` : ""}`,
    )
    for (const n of silk.notes) console.log(`    · ${n}`)
  }
  if (silk.letteringTexts) {
    console.log(
      `  ${board} lettering: ${silk.letteringTexts} manifested text(s), ${silk.letteringStrokesDropped} preview stroke(s) dropped for G36 fill`,
    )
  }
  if (silk.letteringFailures.length) {
    for (const f of silk.letteringFailures) console.error(`  ✗ ${board}: ${f}`)
    failed = true
  }
  for (const w of silk.fixedLabelWarnings) console.log(`  ⚠ ${board} silk: ${w}`)
  if (silk.fixedLabelConflicts.length) {
    // Fixed labels are the one silk class CAM may neither clip nor move (see
    // NormalizeStats.fixedLabelConflicts). Fail the export so a human resolves
    // it in the board source rather than shipping ink over a pad or barrel.
    for (const c of silk.fixedLabelConflicts) console.error(`  ✗ ${board}: ${c}`)
    failed = true
  }
  const { circuitJson: pasteNormalized, stats: paste } = normalizePaste(silkNormalized)
  if (paste.droppedPlatedHole || paste.droppedFinger || paste.snapped || paste.replacedCore) {
    console.log(
      `  ${board} paste: kept ${paste.kept}, dropped ${paste.droppedPlatedHole} plated-hole + ${paste.droppedFinger} finger${paste.snapped ? `, ⚠ ${paste.snapped} snapped-to-pad` : ""}`,
    )
    for (const n of paste.notes) console.log(`    · ${n}`)
  }
  if (paste.failures.length) {
    for (const f of paste.failures) console.error(`  ✗ ${board} paste: ${f}`)
    failed = true
  }
  const { circuitJson: drillNormalized, stats: drills } = normalizeDrills(pasteNormalized)
  if (drills.droppedDuplicateVias || drills.droppedViasInPlatedHoles || drills.conflicts.length) {
    console.log(
      `  ${board} drills: dropped ${drills.droppedDuplicateVias} duplicate via(s) + ${drills.droppedViasInPlatedHoles} via(s) inside plated holes`,
    )
    for (const n of drills.notes) console.log(`    · ${n}`)
  }
  if (drills.conflicts.length) {
    for (const c of drills.conflicts) console.error(`  ✗ ${board}: ${c}`)
    failed = true
  }

  // Pours: keep every plated hole clear of both inner planes (the solver bonds
  // same-net holes solid). After normalizeDrills, so the hole and via set is deduped.
  const { circuitJson: poursNormalized, stats: pours } = normalizePours(drillNormalized, board)

  // F-A: the carve is net-blind, so it can delete the ONLY bond a plated hole
  // has (PSU C5.pin1 shipped floating, 2026-07-27). Hard-fail rather than emit
  // an artifact with a floating pad; the fix belongs in the board source, and
  // skipping the carve instead would re-open F0's plane-to-plane short.
  if (pours.orphans.length) {
    for (const line of formatSoleBondOrphans(pours.orphans, board)) console.error(`  ✗ ${line}`)
    failed = true
  }

  // Then drop floating sub-floor islands and trim sub-floor free-edge necks
  // (lib/pour-open.ts). After normalizePours, so an island a carve isolates is caught too.
  const { circuitJson, stats: pourOpen } = await openPours(poursNormalized)
  if (pourOpen.islandsDropped || pourOpen.retainedOccupied.length || pourOpen.necksTrimmed || pourOpen.necksSkippedWouldSplit) {
    console.log(
      `  ${board} pour-open: dropped ${pourOpen.islandsDropped} sub-floor island(s) [${pourOpen.dropped
        .map((d) => `${d.id} ${d.layer} ${d.widthMm.toFixed(3)}×${d.heightMm.toFixed(3)}mm`)
        .join(", ")}]${pourOpen.retainedOccupied.length ? `; retained ${pourOpen.retainedOccupied.length} occupied` : ""}; trimmed ${pourOpen.necksTrimmed} neck(s)${pourOpen.necksSkippedWouldSplit ? `, ${pourOpen.necksSkippedWouldSplit} left untrimmed` : ""}`,
    )
    for (const n of pourOpen.notes) console.log(`    · ${n}`)
  }
  // §5 copper identity marks: the TOP-pour window is what makes the artwork
  // visible at all (a same-net pad MERGES with a pour, it is never carved out
  // of one), so a missing window is a silent cosmetic write-off — hard-fail it
  // in CAM rather than discover it on the fab render.
  if (pours.perMarkWindow.length) {
    console.log(`  ${board} copper-mark windows: carved ${pours.markWindowsCarved}${pours.markWindowsAlreadyClear ? `, ${pours.markWindowsAlreadyClear} already clear` : ""}`)
    for (const n of pours.perMarkWindow) console.log(`    · ${n}`)
  }
  if (pours.markWindowFailures.length) {
    for (const f of pours.markWindowFailures) console.error(`  ✗ ${f}`)
    failed = true
  }
  if (pours.holesCarved || pours.skippedAlreadyCarved) {
    const per = Object.entries(pours.perPlane).map(([l, n]) => `${l} ${n}`).join(", ")
    console.log(
      `  ${board} pours: carved ${pours.holesCarved} plated-hole antipad(s)${per ? ` (${per})` : ""}${pours.skippedAlreadyCarved ? `, ${pours.skippedAlreadyCarved} already-cleared` : ""}`,
    )
    for (const n of pours.notes) console.log(`    · ${n}`)
  }

  // normalizeSilkscreen works on a loose local element type; the gerber lib
  // types its input strictly. The data is a parsed circuit.json either way.
  const pillMasks = expandPillMaskMargins(circuitJson)
  const cj = pillMasks.circuitJson as AnyCircuitElement[]
  const gerberLayers = convertCircuitJsonToGerberCommands(cj)
  const gerberFiles = stringifyGerberCommandLayers(gerberLayers)
  const drillLayers = convertCircuitJsonToExcellonDrillCommandLayers({ circuitJson: cj })

  // The regression the old cli patch existed to prevent: 4-layer boards silently
  // exporting without In1_Cu/In2_Cu. Require both keys present AND non-empty.
  let innerOk = innerCopperPresent(gerberFiles, numLayers)
  if (!innerOk) {
    console.error(`✗ ${board}: ${numLayers}-layer board missing/empty inner copper (In1_Cu/In2_Cu).`)
    failed = true
  }

  // F0 guard: assert every plated hole inside an inner plane is antipadded in the
  // EMITTED gerber (parses the In*_Cu the normalizePours output produced). Catches
  // the flood-over-barrel short that no circuit-json gate can see. Runs on every
  // export + in --check mode.
  if (numLayers >= 4) {
    const anti = checkPlatedHoleAntipads(cj, gerberFiles)
    const per = Object.entries(anti.perPlane)
      .map(([l, s]) => `${l} ${s.cleared}/${s.inside}`)
      .join(", ")
    if (!anti.ok) {
      innerOk = false
      failed = true
      console.error(`✗ ${board}: plated holes flood or crowd inner plane copper (${anti.failures.length} hole(s), F0):`)
      for (const f of anti.failures) console.error(`    ${f}`)
    } else if (per) {
      console.log(
        `  ${board} inner-plane antipads: ${per} plated holes cleared ✓ (closest ${anti.minGapMm.toFixed(3)} mm, floor ${INNER_PLANE_PAD_GAP_FLOOR_MM.toFixed(3)} mm)`,
      )
    }
  }

  // F16 guard: assert no DIFFERENT-net pad remains inside outer (top/bottom) pour
  // copper (the polygon-pad flood short, tape GND pour over U_BUCK VIN_FILT/3V3D/PG).
  // The solver clears these pads itself now; this proves it on every board.
  {
    const outer = checkOuterPadAntipads(cj, gerberFiles)
    const per = Object.entries(outer.perLayer)
      .map(([l, s]) => `${l} ${s.cleared}/${s.over}`)
      .join(", ")
    if (!outer.ok) {
      failed = true
      console.error(`✗ ${board}: different-net pads flood or crowd outer pour copper (${outer.failures.length} pad(s), F16):`)
      for (const f of outer.failures) console.error(`    ${f}`)
    } else if (per) {
      console.log(
        `  ${board} outer-pour pad antipads: ${per} diff-net pads cleared ✓ (closest ${outer.minGapMm.toFixed(3)} mm, floor ${OUTER_PAD_GAP_FLOOR_MM.toFixed(3)} mm)`,
      )
    }
  }

  // §5 guard, in the EMITTED bytes: every copper-mark window is a real hole in
  // F_Cu. Non-vacuous by construction — a window that probes nothing fails.
  {
    const mw = checkCopperMarkWindows(cj, gerberFiles, board)
    const per = Object.entries(mw.perWindow)
      .map(([l, s]) => `${l} ${s.clear}/${s.probed}`)
      .join(", ")
    if (!mw.ok) {
      failed = true
      console.error(`✗ ${board}: copper-mark window not cleared in top copper:`)
      for (const f of mw.failures) console.error(`    ${f}`)
    } else if (per) {
      console.log(`  ${board} copper-mark windows: ${per} probes clear ✓`)
    }
  }

  // Materialize final layer/drill strings (mask + excellon normalization),
  // then — panel only — run the panelize CAM pass over the final strings so
  // the tab-routing channels, mouse-bite/tooling drills, fiducials, and rail
  // silk exist in the exact bytes that get zipped.
  const gerberOut: Record<string, string> = {}
  for (const [layer, rawContent] of Object.entries(gerberFiles)) {
    // F_Fab is a documentation layer, not a manufacturing one. Its ENTIRE content
    // is one pcb_fabrication_note_text ("ISOLATION BOUNDARY - 230V PRIMARY WEST OF
    // LINE", from the power-supply — so it ships in exactly 2 of 6 zips, psu +
    // panel). JLC's file-prep article says any layer beyond the standard set
    // "should be remarked the usage of it when placing orders. Otherwise, it/they
    // may be ignored" — and an unremarked layer that is ignored is the GOOD case;
    // the bad case is it being bound to something. Nothing in this repo reads it.
    // The note now travels in <board>-FAB-NOTES.txt (lib/fab-notes.ts), as text a
    // CAM operator can read, instead of as unclassified copper-less geometry.
    // Named layer, never a pattern — this must not be able to eat a real layer.
    if (layer === "F_Fab") continue
    let content = rawContent
    if (layer === "F_SilkScreen" || layer === "B_SilkScreen") {
      // Lettering letterforms ship as G36 filled regions, not as strokes;
      // normalizeSilkscreen already dropped the preview outlines they replace.
      const side = layer === "F_SilkScreen" ? ("top" as const) : ("bottom" as const)
      const fill = fillLetteringSilk(content, cj, side)
      content = fill.gbr
      if (fill.stats.failures.length) {
        failed = true
        for (const f of fill.stats.failures) console.error(`  ✗ ${board} ${layer} lettering-fill: ${f}`)
      } else if (fill.stats.texts) {
        console.log(
          `  ${board} ${layer}: ${fill.stats.texts} lettering text(s) → ${fill.stats.regions} filled region(s), ${fill.stats.vertices} vertices`,
        )
      }
    }
    if (layer === "F_Mask" || layer === "B_Mask") {
      const side = layer === "F_Mask" ? ("top" as const) : ("bottom" as const)
      const { gbr, stats } = normalizeMaskDetailed(content, cj, side)
      content = gbr
      if (stats.npthExpanded || pillMasks.pillsExpanded) {
        console.log(`  ${board} ${layer}: NPTH-expanded ${stats.npthExpanded}, pill margin set on ${pillMasks.pillsExpanded}`)
        for (const n of stats.notes) console.log(`    · ${n}`)
      }
      if (stats.failures.length) {
        failed = true
        for (const f of stats.failures) console.error(`  ✗ ${board} ${layer} mask: ${f}`)
      }
      // Mask-relief QUAD badges (front face only) — gold panel, green letters.
      const badge = applyBadgeRelief(content, cj, board, side)
      content = badge.gbr
      if (badge.stats.failures.length) {
        failed = true
        for (const f of badge.stats.failures) console.error(`  ✗ ${board} ${layer} badge-relief: ${f}`)
      } else if (badge.stats.badges) {
        console.log(`  ${board} ${layer}: ${badge.stats.badges} mask-relief badge(s)`)
        for (const n of badge.stats.notes) console.log(`    · ${n}`)
      }
    }
    gerberOut[layer] = content
  }
  const drillOut: Record<string, string> = {}
  for (const [layer, cmds] of Object.entries(drillLayers)) {
    drillOut[layer] = normalizeExcellon(stringifyExcellonDrill(cmds))
  }

  let boardFailed = false
  if (board === "panel") {
    try {
      const pan = applyPanelCam(gerberOut, drillOut)
      console.log(
        `  panel CAM: ${pan.edgeSegments} boundary segs, ${pan.biteHoles} mouse-bite + ${pan.toolingHoles} tooling holes, ${pan.fiducials} fiducials, ${pan.silkStrokes} silk strokes`,
      )
      for (const n of pan.notes) console.log(`    · ${n}`)
    } catch (err) {
      console.error(`✗ panel: ${(err as Error).message}`)
      failed = true
      boardFailed = true
    }
  }

  if (!checkOnly && !boardFailed) {
    const outDir = join(fabDir, board)
    rmSync(outDir, { recursive: true, force: true })
    mkdirSync(outDir, { recursive: true })
    const zipEntries: Record<string, Uint8Array> = {}

    // Layer 0: persist the post-CAM circuit.json (silk/paste/drills/pours all
    // applied) as the as-fabricated truth downstream gates consume. The on-disk
    // dist/boards/<board>/circuit.json stays design intent; this is what shipped.
    writeFileSync(join(outDir, "fab.circuit.json"), JSON.stringify(cj))

    // Plain-text fabrication notes, into the directory AND the zip. This is the
    // second carrier for the blocking via-fill scope (Ø0.20 only) — an order remark
    // is one field that can be missed or truncated; the README beside the gerbers is
    // what the CAM operator opens. Built from gerberOut/drillOut (post-CAM, post
    // F_Fab drop) so it describes the exact bytes shipping alongside it.
    const notesName = `${board}-FAB-NOTES.txt`
    const notes = buildFabNotes({ board, circuitJson: cj, gerberFiles: gerberOut, drillFiles: drillOut, numLayers })
    writeFileSync(join(outDir, notesName), notes)
    zipEntries[notesName] = strToU8(notes)

    for (const [layer, content] of Object.entries(gerberOut)) {
      const fname = `${board}-${layer}.gbr`
      writeFileSync(join(outDir, fname), content)
      zipEntries[fname] = strToU8(content)
    }
    for (const [layer, drillStr] of Object.entries(drillOut)) {
      const fname = `${board}-${layer.endsWith(".drl") ? layer : `${layer}.drl`}`
      writeFileSync(join(outDir, fname), drillStr)
      zipEntries[fname] = strToU8(drillStr)
    }
    writeFileSync(join(fabDir, `${board}.zip`), zipSync(zipEntries, { level: 6 }))

    // Freshness chain (C4): record the sha256 of the circuit.json consumed and of every
    // byte emitted, so staleness is proved by content and the shipped zip carries its own
    // recorded digest (pre-order item O5).
    writeExportManifest({
      projectRoot,
      board,
      sourceRel: relative(projectRoot, cjPath),
      extraOutputRels: [join("dist", "fab", `${board}.zip`)],
    })
  }

  rows.push({
    board,
    layers: numLayers,
    gerbers: Object.keys(gerberOut).length, // post-F_Fab-drop = what actually ships
    drills: Object.keys(drillLayers).length,
    innerOk,
  })
}

console.log("")
for (const r of rows) {
  const inner = r.layers >= 4 ? ` | In1/In2 ${r.innerOk ? "✓" : "✗"}` : ""
  const out = checkOnly ? "" : ` → dist/fab/${r.board}.zip`
  console.log(`${r.innerOk ? "✓" : "✗"} ${r.board} (${r.layers}L): ${r.gerbers} gerbers, ${r.drills} drills${inner}${out}`)
}
console.log("")

process.exit(failed ? 1 : 0)
