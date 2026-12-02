/**
 * gerber-file-function.ts — ASSERT-ONLY analyzer for the Gerber X2 `%TF.FileFunction`
 * (and `%TF.FilePolarity`) attribute on every file we ship. It rewrites nothing.
 *
 * WHY THIS EXISTS. The project's recorded belief was that JLCPCB identifies layers
 * by FILENAME and ignores X2 attributes. That is backwards. JLC help-centre article
 * "Misidentified Layers — Why Not Follow Gerber X2 Standards" (last updated
 * 2024-08-09), verbatim:
 *
 *   "These files are in Gerber X2 format. According to Gerber X2 standards, the file
 *    includes built-in layer attributes, which take precedence over the filename.
 *    This is why the files are misidentified."
 *
 * and, on attributes carried as G04 comments rather than `%TF…*%` commands:
 *
 *   "In such cases, when analyzing layer attributes, we still follow Gerber X2
 *    standards."
 *
 * Their worked example is a board where correctly-named `.GBL` / `.GBS` / `.GKO`
 * files were ALL fabricated as copper because the attributes said so.
 *
 * Three consequences, and this gate exists for all three:
 *
 *  1. `%TF.FileFunction` — not the filename — is the control point for layer
 *     identity. It is what decides that In1_Cu becomes L2 and In2_Cu becomes L3,
 *     the mapping the pre-order risk register used to log as "unverifiable". It is
 *     declared in the bytes; this gate reads it back.
 *  2. If a FileFunction were ever wrong, RENAMING THE FILES WOULD NOT FIX IT. Any
 *     future exporter or CAM change must re-assert FileFunction. Until now nothing
 *     did.
 *  3. Our drill filenames (`*-drill-L1-L4.drl`, `*-drill_npth.drl`) and silkscreen
 *     name (`*-F_SilkScreen.gbr`) match NO row of JLC's published KiCad naming
 *     table (help article "Suggested Naming Patterns"). They are carried entirely
 *     by their X2 attributes. This gate is what protects that.
 *
 * FAIL-CLOSED ON UNKNOWN FILES. An emitted `.gbr`/`.drl` with no row in the table
 * below is a HARD finding, not a silent pass. That property is most of the gate's
 * value: a future exporter emitting a layer nobody dispositioned would otherwise
 * reach JLC's CAM with whatever attribute it happened to carry.
 *
 * POLARITY IS LOAD-BEARING, NOT DECORATION. JLC article "Suggested Naming Patterns"
 * warns of "GP1 or GP2 files … as those are typically generated as 'negative'
 * polarity gerbers which our system may not process correctly." Our inner planes
 * are drawn positively; asserting `FilePolarity,Positive` on In1/In2 is the guard
 * against an emitter change that inverts them. Masks are the mirror case and must
 * stay `Negative`.
 */

import type { Finding, GateResult, SkipRecord } from "./gates/types"

export interface FileSpec {
  /** exact `%TF.FileFunction` value, comma-separated fields, no trailing `*%`. */
  fileFunction: string
  /** required `%TF.FilePolarity`; null = the emitter declares none and we do not grade it. */
  polarity: "Positive" | "Negative" | null
  /** absence from a board's set is legal (NPTH only exists when the board drills NPTH). */
  optional?: boolean
}

/**
 * The shipped truth, verified byte-for-byte against dist/fab/<board>/ on all six
 * artifacts (amplifier, preamplifier, disc-adapter, power-supply, tape-adapter,
 * panel) — not copied from documentation. Keyed by the filename suffix after the
 * `<board>-` prefix.
 *
 * `Edge_Cuts` carries NO FilePolarity in our bytes and is modelled `null`: the
 * spec defines FilePolarity for image layers, and a Profile layer is a contour,
 * not an image. We assert what the emitter writes, not what it might write.
 *
 * Comparison is EXACT. The X2 spec allows an optional 4th Copper field
 * (`,Signal` / `,Plane`); KiCad emits it, our emitter omits it, and both are
 * legal. An exporter that starts emitting it therefore goes red here — which is
 * the correct direction for a fail-closed gate: a two-minute human disposition
 * beats a silently-changed layer declaration.
 *
 * NOT in this table, deliberately: `F_Fab.gbr` (`Other,Fab,Top`). It is dropped
 * from the shipped zips — a fabrication-drawing layer JLC has no use for — so an
 * F_Fab file appearing again is exactly the `file-unexpected` case above.
 */
export const EXPECTED_FILES: Record<string, FileSpec> = {
  "F_Cu.gbr": { fileFunction: "Copper,L1,Top", polarity: "Positive" },
  "In1_Cu.gbr": { fileFunction: "Copper,L2,Inr", polarity: "Positive" },
  "In2_Cu.gbr": { fileFunction: "Copper,L3,Inr", polarity: "Positive" },
  "B_Cu.gbr": { fileFunction: "Copper,L4,Bot", polarity: "Positive" },
  "F_Mask.gbr": { fileFunction: "Soldermask,Top", polarity: "Negative" },
  "B_Mask.gbr": { fileFunction: "Soldermask,Bot", polarity: "Negative" },
  "F_Paste.gbr": { fileFunction: "Paste,Top", polarity: "Positive" },
  "B_Paste.gbr": { fileFunction: "Paste,Bot", polarity: "Positive" },
  "F_SilkScreen.gbr": { fileFunction: "Legend,Top", polarity: "Positive" },
  "B_SilkScreen.gbr": { fileFunction: "Legend,Bot", polarity: "Positive" },
  "Edge_Cuts.gbr": { fileFunction: "Profile,NP", polarity: null },
  "drill-L1-L4.drl": { fileFunction: "Plated,1,4,PTH", polarity: null },
  "drill_npth.drl": { fileFunction: "NonPlated,1,4,NPTH", polarity: null, optional: true },
}

/** The table above encodes a 4-layer stack (L1/L2/L3/L4). Grading a board of any
 *  other layer count against it would certify a mapping that was never checked. */
export const TABLE_LAYER_COUNT = 4

export interface FileFunctionInput {
  /** emitted filename, e.g. "preamplifier-In1_Cu.gbr" */
  name: string
  text: string
}

/**
 * All three carriages an X2 file attribute can ride, because JLC reads all three:
 *   `%TF.FileFunction,Copper,L1,Top*%`        true X2 command (what we emit)
 *   `G04 #@! TF.FileFunction,Copper,L1,Top*`  X2-as-comment (art. 1: "we still
 *                                             follow Gerber X2 standards")
 *   `; #@! TF.FileFunction,Plated,1,4,PTH`    Excellon comment (KiCad de-facto)
 * Values are collected from every carriage and deduped; a file that declares the
 * same attribute twice with different values is graded as a conflict rather than
 * resolved by a first-wins rule we would only be guessing at.
 */
const CARRIAGES = [
  /%TF\.(FileFunction|FilePolarity),([^*%]*)\*%/g,
  /G04\s+#@!\s+TF\.(FileFunction|FilePolarity),([^*]*)\*/g,
  /^;\s*#@!\s*TF\.(FileFunction|FilePolarity),(.*)$/gm,
]

/** Distinct declared values per attribute, in first-seen order. */
export function parseFileAttributes(text: string): {
  fileFunction: string[]
  filePolarity: string[]
} {
  const out = { fileFunction: [] as string[], filePolarity: [] as string[] }
  for (const re of CARRIAGES) {
    re.lastIndex = 0
    for (const m of text.matchAll(re)) {
      const bucket = m[1] === "FileFunction" ? out.fileFunction : out.filePolarity
      const value = m[2]!.trim()
      if (!bucket.includes(value)) bucket.push(value)
    }
  }
  return out
}

const CITATION =
  'JLCPCB help "Misidentified Layers — Why Not Follow Gerber X2 Standards" (upd. 2024-08-09): ' +
  '"the file includes built-in layer attributes, which take precedence over the filename" — ' +
  "so FileFunction, not the filename, is what the fabricator acts on. Polarity: JLC help " +
  '"Suggested Naming Patterns" warns negative-polarity inner-plane gerbers "may not process correctly".'

/**
 * Grade every emitted artefact file against EXPECTED_FILES.
 *
 * Rules (all hard — every one of them changes what physically gets fabricated,
 * or hides a layer from the fabricator entirely):
 *   file-unexpected           an emitted .gbr/.drl with no row in the table
 *   file-absent               a required row with no emitted file
 *   file-function-missing     no TF.FileFunction on any carriage
 *   file-function-mismatch    declared value != the expected value
 *   file-function-conflict    two different FileFunction values in one file
 *   file-polarity-missing     an expected polarity is not declared
 *   file-polarity-mismatch    declared polarity != expected (or self-contradictory)
 *   file-function-layercount  the board is not the 4-layer stack this table encodes
 */
export function checkGerberFileFunctions(
  files: FileFunctionInput[],
  ctx: { board: string; gate: string; prefix?: string; layerCount?: number },
): GateResult {
  const findings: Finding[] = []
  const skips: SkipRecord[] = []
  const prefix = ctx.prefix ?? ctx.board
  const fail = (rule: string, message: string, elementIds: string[]) =>
    findings.push({ gate: ctx.gate, board: ctx.board, rule, severity: "hard", status: "fail", message, elementIds, citation: CITATION })

  if (ctx.layerCount === undefined) {
    skips.push({ gate: ctx.gate, board: ctx.board, reason: "no layer count supplied — the L1..L4 mapping in EXPECTED_FILES was not cross-checked against the board" })
  } else if (ctx.layerCount !== TABLE_LAYER_COUNT) {
    fail("file-function-layercount", `board declares ${ctx.layerCount} copper layers, but the FileFunction table encodes an L1..L${TABLE_LAYER_COUNT} stack — the layer mapping shipped to the fabricator is unverified`, [`pcb_board(${ctx.layerCount}L)`])
  }

  const seen = new Set<string>()
  for (const file of files) {
    const suffix = file.name.startsWith(`${prefix}-`) ? file.name.slice(prefix.length + 1) : null
    const spec = suffix ? EXPECTED_FILES[suffix] : undefined
    if (!spec) {
      // The core of the gate: nothing reaches JLC's CAM unless this table says
      // what it is for. An emitter that grows a new layer goes red here.
      fail("file-unexpected", `${file.name}: shipped file has no entry in the expected FileFunction table — its layer identity was never dispositioned (declares ${parseFileAttributes(file.text).fileFunction.join(" / ") || "no TF.FileFunction"})`, [file.name])
      continue
    }
    seen.add(suffix!)
    gradeOne(file, suffix!, spec, fail)
  }

  for (const [suffix, spec] of Object.entries(EXPECTED_FILES)) {
    if (spec.optional || seen.has(suffix)) continue
    fail("file-absent", `${prefix}-${suffix} was not emitted — the fabricator receives no ${spec.fileFunction} layer`, [`${prefix}-${suffix}`])
  }

  return { findings, skips, scanned: files.length }
}

/** Grade one known file's two attributes. Split out only to keep the dispatch above readable. */
function gradeOne(
  file: FileFunctionInput,
  suffix: string,
  spec: FileSpec,
  fail: (rule: string, message: string, elementIds: string[]) => void,
): void {
  const { fileFunction, filePolarity } = parseFileAttributes(file.text)

  if (fileFunction.length === 0) {
    fail("file-function-missing", `${file.name}: declares no TF.FileFunction — the fabricator falls back to guessing from the filename, and "${suffix}" matches no row of JLC's published naming table`, [file.name])
  } else if (fileFunction.length > 1) {
    fail("file-function-conflict", `${file.name}: declares ${fileFunction.length} different TF.FileFunction values (${fileFunction.join(" / ")}) — which one the fabricator honours is undefined`, [file.name])
  } else if (fileFunction[0] !== spec.fileFunction) {
    fail("file-function-mismatch", `${file.name}: declares TF.FileFunction "${fileFunction[0]}", expected "${spec.fileFunction}" — attributes outrank the filename, so this layer is fabricated as what it DECLARES`, [file.name])
  }

  if (spec.polarity === null) return
  if (filePolarity.length === 0) {
    fail("file-polarity-missing", `${file.name}: declares no TF.FilePolarity — expected ${spec.polarity}`, [file.name])
  } else if (filePolarity.length > 1) {
    fail("file-polarity-mismatch", `${file.name}: declares ${filePolarity.length} different TF.FilePolarity values (${filePolarity.join(" / ")})`, [file.name])
  } else if (filePolarity[0] !== spec.polarity) {
    fail("file-polarity-mismatch", `${file.name}: declares TF.FilePolarity "${filePolarity[0]}", expected "${spec.polarity}" — an inverted image ships every clearance as copper and every copper feature as clearance`, [file.name])
  }
}
