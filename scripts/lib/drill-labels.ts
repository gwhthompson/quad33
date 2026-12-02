/**
 * drill-labels.ts — ASSERT-ONLY analyzer for the Excellon `.AperFunction` drill
 * attribute. It rewrites nothing; it grades the emitted bytes against
 * circuit-json element truth.
 *
 * WHY THIS EXISTS. circuit-json-to-gerber (through 0.0.100, verified 2026-09-02) derived the attribute
 * from a single `is_plated` boolean and hardcoded `ComponentDrill` in both
 * branches (src/excellon-drill/commands/aper_function_header.ts), so every VIA
 * shipped labelled as a component lead hole:
 *
 *     ; #@! TA.AperFunction,Plated,PTH,ComponentDrill      <- wrong for a via
 *     T11C0.200000                                         <- 50 preamp vias
 *
 * Upstream fixed it in circuit-json-to-gerber 0.0.113 (#195). This gate is the
 * regression guard: if a writer change brings the old labels back, check:fab
 * goes red instead of quietly shipping them.
 *
 * Gerber Layer Format Specification, Revision 2026.05, §5.6.10 (p.151),
 * verbatim: "The bare minimum is to identify via pads: the PCB fabricator must
 * know where the via pads are." And on the tool table specifically: "This also
 * applies to drill tools: suppose via and component holes have the same size;
 * vias and component holes need different tool compensations; when they are
 * separate tools the compensation can be done per tool; when they use the same
 * tool the CAM engineer must laboriously go over each drill to determine
 * whether it is a via or a component hole, and compensate accordingly."
 * Vocabulary (`ViaDrill` / `ComponentDrill`) is the p.153 table.
 *
 * NOTE ON THE CARRIAGE. The `; #@!` Excellon comment form is NOT specified by
 * Ucamco — p.172 §6.6 tells you to use Gerber for drill data (or XNC if you
 * must), and the string "Plated,PTH" appears nowhere in the spec. The
 * three-field form is KiCad's de-facto convention, which this writer already
 * imitates. This gate grades only the drill-function token.
 *
 * SCOPE — the middle (plating) field is deliberately NOT graded. Spec p.142
 * makes `(PTH|Blind|Buried)` mandatory in `.FileFunction`, and KiCad emits
 * `TA.AperFunction,Plated,Buried,ViaDrill` as well as `Plated,PTH,ViaDrill`, so
 * that field carries the span distinction. circuit-json-to-gerber hardcodes
 * `PTH` in both places — a separate defect, filed upstream separately, and inert
 * for us (every via on all six artifacts is a full top<->bottom span; the
 * blind/buried span class itself is caught by check:fabdfm's drill-span rule).
 *
 * TOOL SPLITTING IS LEGAL. The predecessor of this file was a relabeler that
 * keyed on diameter alone and hard-failed when a diameter carried both
 * functions, because a relabeler cannot express a tool SPLIT. The emitter now
 * splits tools by (diameter, function), so a shared diameter is no longer an
 * error — it is a REQUIREMENT, graded by the `drill-label-unsplit` rule.
 */

import type { Finding, GateResult, SkipRecord } from "./gates/types"

type Cj = Record<string, any>

export type DrillFunction = "ComponentDrill" | "ViaDrill"

export interface DrillTool {
  /** tool number as printed, e.g. "11" for T11 */
  number: string
  /** diameter exactly as printed by upstream's toFixed(6), e.g. "0.200000" */
  diameter: string
  /** the whole attribute value, e.g. "Plated,PTH,ViaDrill"; null = no line */
  attribute: string | null
  /** the trailing function token, e.g. "ViaDrill"; null = no attribute line */
  fn: string | null
  /** 0-based line index of the `T<n>C<d>` definition */
  line: number
}

export interface ParsedDrillFile {
  /** the `.FileFunction` value, e.g. "Plated,1,4,PTH" */
  fileFunction: string | null
  plated: boolean
  tools: DrillTool[]
}

const APER = /^; #@! TA\.AperFunction,(.+)$/
const DEFINE_TOOL = /^T(\d+)C([\d.]+)$/
const FILE_FUNCTION = /^; #@! TF\.FileFunction,(.+)$/

/** Upstream formats tool diameters with toFixed(6); match it exactly. */
const dia6 = (d: number) => d.toFixed(6)

/** Mirror of upstream getHoleDiameter for the element types that can be drilled. */
const holeDiameter = (e: Cj): number | undefined => {
  if (typeof e.hole_diameter === "number") return e.hole_diameter
  if (typeof e.hole_width === "number" && typeof e.hole_height === "number") {
    return Math.min(e.hole_width, e.hole_height)
  }
  return undefined
}

/**
 * Vias synthesized out of `pcb_trace` route points. Upstream's
 * `getTraceRouteViaElements` admits a route point only when all FOUR of
 * hole_diameter / outer_diameter / from_layer / to_layer are present with the
 * right types; anything looser would over-claim diameters that never become
 * tools. Reproduced exactly, because a synthesized via is a real `pcb_via` in
 * the emitter's element list and must be graded as one — the predecessor pass
 * scanned only the top-level array and was demonstrably blind to these.
 */
export function traceRouteViaDiameters(circuitJson: Cj[]): number[] {
  const out: number[] = []
  for (const element of circuitJson) {
    if (element.type !== "pcb_trace" || !Array.isArray(element.route)) continue
    for (const point of element.route) {
      if (
        point?.route_type !== "via" ||
        typeof point.hole_diameter !== "number" ||
        typeof point.outer_diameter !== "number" ||
        typeof point.from_layer !== "string" ||
        typeof point.to_layer !== "string"
      ) {
        continue
      }
      out.push(point.hole_diameter)
    }
  }
  return out
}

/**
 * Printed tool diameter -> the set of drill functions circuit-json claims for
 * it. A diameter carrying BOTH is legal and means the emitter must split it
 * into two tools.
 */
export function expectedDrillFunctions(
  circuitJson: Cj[],
): Map<string, Set<DrillFunction>> {
  const map = new Map<string, Set<DrillFunction>>()
  const claim = (d: number | undefined, fn: DrillFunction) => {
    if (d === undefined) return
    const key = dia6(d)
    const set = map.get(key) ?? new Set<DrillFunction>()
    set.add(fn)
    map.set(key, set)
  }

  for (const e of circuitJson) {
    if (e.type === "pcb_via") claim(holeDiameter(e), "ViaDrill")
    else if (e.type === "pcb_plated_hole") claim(holeDiameter(e), "ComponentDrill")
  }
  for (const d of traceRouteViaDiameters(circuitJson)) claim(d, "ViaDrill")

  return map
}

/** Parse a drill file's header + tool table. Attribute lines precede their tool. */
export function parseDrillFile(drlText: string): ParsedDrillFile {
  const lines = drlText.split("\n")
  let fileFunction: string | null = null
  const tools: DrillTool[] = []

  for (let i = 0; i < lines.length; i++) {
    const ff = lines[i].match(FILE_FUNCTION)
    if (ff && fileFunction === null) fileFunction = ff[1]

    const def = lines[i].match(DEFINE_TOOL)
    if (!def) continue
    const aper = i > 0 ? lines[i - 1].match(APER) : null
    const attribute = aper ? aper[1] : null
    tools.push({
      number: def[1],
      diameter: def[2],
      attribute,
      fn: attribute ? attribute.split(",").pop()! : null,
      line: i,
    })
  }

  return {
    fileFunction,
    plated: fileFunction?.startsWith("Plated,") ?? false,
    tools,
  }
}

export interface DrillFileInput {
  /** emitted filename, e.g. "preamplifier-drill-L1-L4.drl" */
  name: string
  text: string
}

/**
 * Grade every emitted drill tool against circuit-json element truth.
 *
 * Rules (all hard — a mislabelled or unlabelled tool is a CAM-truth defect):
 *   drill-label-missing   a tool with no TA.AperFunction line before it
 *   drill-label-mismatch  the tool's function token is not one circuit-json
 *                         claims for that diameter (THE stock-emitter bug:
 *                         a Ø0.2 mm via tool labelled ComponentDrill)
 *   drill-label-unsplit   a diameter circuit-json claims for BOTH functions is
 *                         emitted as fewer tools than functions — one tool
 *                         cannot carry two attributes (spec p.151)
 *   drill-label-duplicate two tools with the same (diameter, function) —
 *                         over-splitting, which breaks the tool table's meaning
 *   drill-label-npth-via  a ViaDrill token in a non-plated file
 */
export function checkDrillLabels(
  circuitJson: Cj[],
  files: DrillFileInput[],
  ctx: { board: string; gate: string },
): GateResult {
  const findings: Finding[] = []
  const skips: SkipRecord[] = []
  const expected = expectedDrillFunctions(circuitJson)
  const CITATION =
    "Gerber Layer Format Specification Rev 2026.05 §5.6.10 p.151 (one function, one aperture — explicitly incl. drill tools) + p.153 (ViaDrill / ComponentDrill)"
  let scanned = 0

  for (const file of files) {
    const parsed = parseDrillFile(file.text)

    if (parsed.fileFunction === null) {
      findings.push({
        gate: ctx.gate,
        board: ctx.board,
        rule: "drill-label-missing",
        severity: "hard",
        status: "fail",
        message: `${file.name}: no TF.FileFunction header — cannot tell plated from non-plated, refusing to grade blind`,
        elementIds: [file.name],
        citation: CITATION,
      })
      continue
    }

    // Non-plated files hold no vias. They are graded by the one assertion that
    // needs no circuit-json join (no ViaDrill may appear), which also leaves the
    // panel's CAM-injected MechanicalDrill bite/tooling tools — which have no
    // circuit-json element at all — correctly untouched.
    if (!parsed.plated) {
      for (const tool of parsed.tools) {
        scanned++
        if (tool.fn === "ViaDrill") {
          findings.push({
            gate: ctx.gate,
            board: ctx.board,
            rule: "drill-label-npth-via",
            severity: "hard",
            status: "fail",
            message: `${file.name}: tool T${tool.number} Ø${tool.diameter} mm is labelled ViaDrill in a non-plated file (${parsed.fileFunction})`,
            elementIds: [`${file.name}:T${tool.number}`],
            citation: CITATION,
          })
        }
      }
      skips.push({
        gate: ctx.gate,
        board: ctx.board,
        reason: `${file.name}: non-plated — drill functions not joined to circuit-json (CAM-injected MechanicalDrill tools have no element); ViaDrill-absence asserted instead`,
      })
      continue
    }

    const seen = new Map<string, string>() // diameter:fn -> tool number
    const emittedByDiameter = new Map<string, Set<string>>()

    for (const tool of parsed.tools) {
      scanned++

      if (tool.fn === null) {
        findings.push({
          gate: ctx.gate,
          board: ctx.board,
          rule: "drill-label-missing",
          severity: "hard",
          status: "fail",
          message: `${file.name}: tool T${tool.number} Ø${tool.diameter} mm has no TA.AperFunction line before its definition`,
          elementIds: [`${file.name}:T${tool.number}`],
          citation: CITATION,
        })
        continue
      }

      const want = expected.get(tool.diameter)
      if (!want) {
        findings.push({
          gate: ctx.gate,
          board: ctx.board,
          rule: "drill-label-mismatch",
          severity: "hard",
          status: "fail",
          message: `${file.name}: tool T${tool.number} Ø${tool.diameter} mm matches no pcb_via or pcb_plated_hole in the circuit json — its ${tool.fn} label cannot be verified`,
          elementIds: [`${file.name}:T${tool.number}`],
          citation: CITATION,
        })
        continue
      }

      if (!want.has(tool.fn as DrillFunction)) {
        findings.push({
          gate: ctx.gate,
          board: ctx.board,
          rule: "drill-label-mismatch",
          severity: "hard",
          status: "fail",
          message: `${file.name}: tool T${tool.number} Ø${tool.diameter} mm is labelled ${tool.fn}, but circuit-json holes of that diameter are ${[...want].join(" + ")}`,
          elementIds: [`${file.name}:T${tool.number}`],
          citation: CITATION,
        })
        continue
      }

      const key = `${tool.diameter}:${tool.fn}`
      const prior = seen.get(key)
      if (prior !== undefined) {
        findings.push({
          gate: ctx.gate,
          board: ctx.board,
          rule: "drill-label-duplicate",
          severity: "hard",
          status: "fail",
          message: `${file.name}: tools T${prior} and T${tool.number} are both Ø${tool.diameter} mm ${tool.fn} — one function, one tool`,
          elementIds: [`${file.name}:T${prior}`, `${file.name}:T${tool.number}`],
          citation: CITATION,
        })
      }
      seen.set(key, tool.number)

      const fns = emittedByDiameter.get(tool.diameter) ?? new Set<string>()
      fns.add(tool.fn)
      emittedByDiameter.set(tool.diameter, fns)
    }

    // Coverage: a diameter the file DOES drill must carry a tool for every
    // function circuit-json claims for it. Diameters absent from the file are
    // not graded — layer-span filtering legitimately drops them, and this gate
    // deliberately does not reimplement the emitter's span logic.
    for (const [diameter, fns] of emittedByDiameter) {
      const want = expected.get(diameter)!
      const missing = [...want].filter((f) => !fns.has(f))
      if (missing.length > 0) {
        findings.push({
          gate: ctx.gate,
          board: ctx.board,
          rule: "drill-label-unsplit",
          severity: "hard",
          status: "fail",
          message: `${file.name}: Ø${diameter} mm is drilled as both ${[...want].join(" + ")} but only ${[...fns].join(" + ")} tool(s) exist — the tool must be split so each carries its own attribute`,
          elementIds: [`${file.name}:C${diameter}`],
          citation: CITATION,
        })
      }
    }
  }

  return { findings, skips, scanned }
}
