/**
 * Plain-text fabrication-notes README, emitted into `dist/fab/<board>/` and into
 * the shipped `dist/fab/<board>.zip` by export-gerbers.ts. Pure function: it reads
 * only the bytes that are about to be zipped, so it cannot describe a board other
 * than the one shipping.
 *
 * WHY a README at all — JLC ask for one. Their file-prep guidance ("How to Prepare
 * Perfect Gerber Files", FAQ) lists, beside the Gerbers and drills, "a README with
 * board thickness, copper weight, surface finish, and any impedance requirements".
 * We shipped none through five DFM rounds.
 *
 * WHY it matters more than tidiness — it is a SECOND CARRIER for the one blocking
 * instruction on this order. Via covering ("Via Covering: Tented, Untented, Plugged,
 * Epoxy-Filled…") is documented as applying to ALL plated through-holes unless a
 * diameter is named in the order remarks: "All through-hole solder pads are covered
 * and filled with Epoxy/Copper … Specify diameter of plugging hole in order remarks."
 * An order remark is one field on one form — it can be missed, truncated, or lost in
 * a re-quote. The file sitting beside the Gerbers is what the CAM operator opens.
 * Getting it wrong is unrecoverable in both directions: fill too much and the
 * hand-solder THT holes arrive capped and unsolderable; fill too little and the
 * mask-open Ø0.20 vias under paste apertures wick solder off their pads. JLC's own
 * article says complaints on these are not accepted.
 *
 * WHY the hole census is computed, never written down — a hardcoded count is a
 * lie waiting to happen. Every number in the census is parsed out of the Excellon
 * strings this same export is about to write, and the owning refdes come from the
 * post-CAM circuit.json. Change a via, and the README changes with it or the
 * staleness chain fails.
 *
 * Output is ASCII-only, hard-wrapped at 78 columns, no markdown — a CAM operator
 * reads it in whatever the shop's text viewer is.
 */
import {
  BITE_DIAMETER,
  PANEL_HEIGHT,
  PANEL_INSTANCES,
  PANEL_WIDTH,
  RAIL_WIDTH,
  TOOLING_DIAMETER,
} from "../../boards/tscircuit/panel-spec"
import { LETTERING_MANIFEST_PREFIX } from "./normalize-silkscreen"

type Cj = Record<string, any>

export interface FabNotesInput {
  board: string
  /** post-CAM circuit.json — the same array written as fab.circuit.json */
  circuitJson: Cj[]
  /** emitted gerber layer name -> file content (AFTER the F_Fab drop) */
  gerberFiles: Record<string, string>
  /** emitted drill layer name -> Excellon content */
  drillFiles: Record<string, string>
  numLayers: number
}

const NL = "\n"
const RULE = "-".repeat(78)
const BAR = "=".repeat(78)

// ------------------------------------------------------------------ excellon
interface Tool {
  dia: number
  hits: number
  slots: number
  aperFunction: string
  plated: boolean
}

/** Parse the tool table + hit counts out of an emitted Excellon string. The file
 *  is ours (normalize-excellon.ts canonicalizes it), so the grammar is fixed:
 *  `; #@! TA.AperFunction,<fn>` immediately precedes each `T<n>C<dia>`, and every
 *  coordinate line after a bare `T<n>` is one hit (a G85 line is one routed slot). */
export function parseExcellonTools(src: string): Tool[] {
  const plated = /TF\.FileFunction,Plated/.test(src)
  const byTool = new Map<string, Tool>()
  let pendingFn = ""
  let cur = ""
  for (const raw of src.split(NL)) {
    const line = raw.trim()
    const fn = line.match(/^;\s*#@!\s*TA\.AperFunction,(.+)$/)
    if (fn) {
      pendingFn = fn[1]
      continue
    }
    const def = line.match(/^T(\d+)C([\d.]+)$/)
    if (def) {
      byTool.set(def[1], { dia: Number(def[2]), hits: 0, slots: 0, aperFunction: pendingFn, plated })
      pendingFn = ""
      continue
    }
    const sel = line.match(/^T(\d+)$/)
    if (sel) {
      cur = sel[1]
      continue
    }
    if (/^X-?[\d.]/.test(line)) {
      const t = byTool.get(cur)
      if (t) {
        t.hits++
        if (line.includes("G85")) t.slots++
      }
    }
  }
  return [...byTool.values()]
}

// ------------------------------------------------------------------ census
interface CensusRow {
  nominalDia: number
  exactDias: number[]
  count: number
  slots: number
  plated: boolean
  aperFunction: string
  owners: string[]
}

/** Nominal hole size, 0.01 mm. The tool diameters carry mil to mm conversion residue
 *  (1.199896 / 1.199998 / 1.300023 are three "the same hole" tools), and JLC's CAM
 *  merges them anyway. Rows carry the exact tool diameters as a footnote. */
const nominal = (d: number) => Math.round(d * 100) / 100

/** Drilled diameter of a circuit-json hole element, mirroring what the Excellon
 *  emitter does: a pill/oval plated hole is routed with a cutter the width of its
 *  short axis, everything else is drilled at its stated diameter. */
function drilledDia(e: Cj): number | null {
  if (e.type === "pcb_via") return e.hole_diameter ?? null
  const w = e.hole_width
  const h = e.hole_height
  if (e.shape === "pill" || e.shape === "oval") {
    if (typeof w === "number" && typeof h === "number") return Math.min(w, h)
  }
  return e.hole_diameter ?? w ?? null
}

/** refdes of the component owning each hole, bucketed by nominal drilled diameter,
 *  so the census can say WHICH parts a "leave open" row protects. */
function ownersByDia(circuitJson: Cj[]): Map<string, Set<string>> {
  const srcName = new Map<string, string>()
  for (const e of circuitJson) {
    if (e.type === "source_component" && typeof e.name === "string") srcName.set(e.source_component_id, e.name)
  }
  const pcbName = new Map<string, string>()
  for (const e of circuitJson) {
    if (e.type === "pcb_component") {
      const n = srcName.get(e.source_component_id)
      if (n) pcbName.set(e.pcb_component_id, n)
    }
  }
  const out = new Map<string, Set<string>>()
  for (const e of circuitJson) {
    if (e.type !== "pcb_plated_hole" && e.type !== "pcb_hole") continue
    const d = drilledDia(e)
    if (d === null) continue
    const key = `${e.type === "pcb_hole" ? "npth" : "pth"}:${nominal(d).toFixed(2)}`
    const n = pcbName.get(e.pcb_component_id)
    if (!n) continue
    let set = out.get(key)
    if (!set) out.set(key, (set = new Set()))
    set.add(n)
  }
  return out
}

/** Merge the per-file tool tables into one census. Key is (plated, AperFunction,
 *  nominal Ø) — keeping AperFunction in the key is what stops the panel's 140
 *  Ø0.60 mouse-bite drills being fused with the tape instance's one Ø0.60 NPTH. */
export function buildHoleCensus(input: FabNotesInput): CensusRow[] {
  const owners = ownersByDia(input.circuitJson)
  const rows = new Map<string, CensusRow>()
  for (const src of Object.values(input.drillFiles)) {
    for (const t of parseExcellonTools(src)) {
      const nd = nominal(t.dia)
      const key = `${t.plated}|${t.aperFunction}|${nd.toFixed(2)}`
      let row = rows.get(key)
      if (!row) {
        row = {
          nominalDia: nd,
          exactDias: [],
          count: 0,
          slots: 0,
          plated: t.plated,
          aperFunction: t.aperFunction,
          owners: [...(owners.get(`${t.plated ? "pth" : "npth"}:${nd.toFixed(2)}`) ?? [])].sort(),
        }
        rows.set(key, row)
      }
      row.count += t.hits
      row.slots += t.slots
      if (!row.exactDias.includes(t.dia)) row.exactDias.push(t.dia)
    }
  }
  // plated first (the fill/leave-open decision lives there), then by size.
  return [...rows.values()].sort((a, b) => Number(b.plated) - Number(a.plated) || a.nominalDia - b.nominalDia)
}

// ------------------------------------------------------------------ rendering
const pad = (s: string, n: number) => (s.length >= n ? s : s + " ".repeat(n - s.length))
const padL = (s: string, n: number) => (s.length >= n ? s : " ".repeat(n - s.length) + s)

const isVia = (r: CensusRow) => r.plated && /ViaDrill/.test(r.aperFunction)

function rowType(r: CensusRow): string {
  if (isVia(r)) return "plated via"
  if (r.plated) return r.slots === r.count && r.count > 0 ? "plated slot" : "plated hole"
  return "non-plated"
}

/** The ON column. Refdes where the circuit.json has them; for the panel's CAM-drawn
 *  NPTH (mouse bites + tooling holes exist only in the panelize pass output, never
 *  as circuit-json elements) the label comes from panel-spec's own diameters. */
function rowOwners(r: CensusRow, board: string): string {
  if (isVia(r)) return ""
  // Panel furniture has NO circuit-json element, so it must be identified before
  // the refdes lookup — which would otherwise hand the 140 mouse-bite drills the
  // refdes of a same-nominal board hole (tape USB-C locating hole 0.599999 mm vs
  // mouse bite 0.600000 mm: two tools, two census rows, one nominal 0.60).
  if (board === "panel" && !r.plated && /MechanicalDrill/.test(r.aperFunction)) {
    const d = r.nominalDia.toFixed(2)
    if (d === nominal(BITE_DIAMETER).toFixed(2)) return "mouse bites (panel rails)"
    if (d === nominal(TOOLING_DIAMETER).toFixed(2)) return "panel tooling holes"
    return "panel furniture"
  }
  if (r.owners.length) {
    let s = r.owners.join(",")
    if (s.length > 24) {
      const keep: string[] = []
      let len = 0
      for (const o of r.owners) {
        if (len + o.length + 1 > 18) break
        keep.push(o)
        len += o.length + 1
      }
      s = `${keep.join(",")} +${r.owners.length - keep.length}`
    }
    return s
  }
  if (board === "panel" && !r.plated) {
    if (r.nominalDia === nominal(BITE_DIAMETER)) return "mouse bites (rails)"
    if (r.nominalDia === nominal(TOOLING_DIAMETER)) return "tooling holes"
  }
  return ""
}

function renderCensus(rows: CensusRow[], board: string): string[] {
  const cols = (a: string, b: string, c: string, d: string, e: string) =>
    `  ${pad(a, 9)}${padL(b, 5)}  ${pad(c, 12)}  ${pad(d, 19)}${e}`.trimEnd()
  const out = [cols("DRILL DIA", "QTY", "TYPE", "ACTION", "ON"), `  ${"-".repeat(74)}`]
  const footnotes: string[] = []
  for (const r of rows) {
    const spread = r.exactDias.length > 1 || Math.abs(r.exactDias[0] - r.nominalDia) > 1e-9
    const dia = `${r.nominalDia.toFixed(2)} mm${spread ? " *" : ""}`
    const action = isVia(r) ? "EPOXY FILL AND CAP" : "LEAVE OPEN"
    out.push(cols(dia, String(r.count), rowType(r), action, rowOwners(r, board)))
    if (spread) {
      footnotes.push(
        `  * ${r.nominalDia.toFixed(2)} mm is nominal; drill file tools: ${r.exactDias
          .map((d) => d.toFixed(6))
          .sort()
          .join(", ")} mm`,
      )
    }
  }
  const fill = rows.filter(isVia).reduce((n, r) => n + r.count, 0)
  const openPth = rows.filter((r) => r.plated && !isVia(r)).reduce((n, r) => n + r.count, 0)
  const openNpth = rows.filter((r) => !r.plated).reduce((n, r) => n + r.count, 0)
  const viaDias = [...new Set(rows.filter(isVia).map((r) => r.nominalDia.toFixed(2)))]
  out.push("")
  out.push(
    `  TOTAL TO FILL AND CAP : ${viaDias.length ? `${fill} plated ${viaDias.join("/")} mm vias` : "0 - this board has no vias"}`,
  )
  out.push(`  TOTAL TO LEAVE OPEN   : ${openPth} plated + ${openNpth} non-plated holes`)
  // Insurance against the instruction above going stale: it names 0.20 mm, so if a
  // via at any other diameter ever ships, say so here rather than silently disagree.
  if (viaDias.some((d) => d !== "0.20")) {
    out.push("")
    out.push(`  ATTENTION: this board carries vias at ${viaDias.join(", ")} mm. The scope`)
    out.push("  statement above names 0.20 mm only - please query before drilling.")
  }
  if (footnotes.length) {
    out.push("")
    out.push(...[...new Set(footnotes)])
  }
  return out
}

// ------------------------------------------------------------------ sections

/** Verbatim, and deliberately so. This paragraph is the blocking instruction; the
 *  identical wording goes in the order remark, so a reviewer comparing the two sees
 *  one instruction, not two that have to be reconciled. Both failure directions are
 *  stated because the operator needs to know that "fill everything" is as wrong as
 *  "fill nothing" — the mixed via tenting in these files (some Ø0.20 vias mask-open
 *  on top, some fully tented) is intentional and is exactly the kind of thing a CAM
 *  operator would otherwise "helpfully" resolve one way or the other. */
const VIA_FILL_INSTRUCTION = [
  "EPOXY FILL AND CAP: ALL vias of drill diameter 0.20 mm, on both sides,",
  "REGARDLESS of solder-mask state. The mixed via tenting in these files is",
  "intentional (some vias are mask-open on top, some fully tented) - fill and",
  "cap all of them.",
  "",
  "DO NOT FILL OR CAP ANY HOLE LARGER THAN 0.20 mm. All plated holes of",
  "0.40 mm and above are either hand-soldered component through-holes or",
  "edge-finger stitching holes and MUST remain open.",
  "",
  "Reasons: unfilled 0.20 mm vias sit under solder-paste apertures (via-in-pad)",
  "and will wick solder away from the landing pad; filled component holes",
  "cannot be hand soldered.",
]

/** JLC's published stencil opening-process standard is pitch-indexed and covers IC
 *  pitch classes, BGA, 0805-and-larger passives and SOT223/252. It is SILENT on
 *  QFN/DFN exposed pads and on polygon lands — which is precisely the geometry we
 *  engineered by hand (TI EXAMPLE STENCIL DESIGN windowpanes, and the full-land
 *  apertures on the TPSM82913's notched B0QFN lands). Their standard clears the
 *  IPC-7525 release floor on every fine-pitch group we ship, so a blanket "keep our
 *  apertures exactly as supplied" would throw away their rounded corners, length
 *  extension and anti-solder-bead handling for no gain. Scope the ask to the gap. */
const PASTE_NOTE = [
  "Exposed-pad / thermal-pad stencil apertures are per the component vendor's",
  "published stencil drawings - please keep these as supplied. Fine-pitch and",
  "passive apertures may follow your standard stencil opening process.",
]

/** Layer identity is carried by the Gerber X2 %TF.FileFunction attribute, and JLC's
 *  own article on misidentified layers says the attribute takes precedence over the
 *  filename. Print what the shipped files actually declare rather than asserting a
 *  mapping — if a future exporter change breaks it, this section shows it. */
const LAYER_ORDER = [
  "F_Cu", "In1_Cu", "In2_Cu", "B_Cu", "F_Mask", "B_Mask",
  "F_Paste", "B_Paste", "F_SilkScreen", "B_SilkScreen", "Edge_Cuts",
]
function fileFunctionTable(board: string, gerberFiles: Record<string, string>, drillFiles: Record<string, string>): string[] {
  const rows: [string, string][] = []
  const read = (content: string) => content.match(/TF\.FileFunction,([^*\n;]+)/)?.[1]?.trim() ?? "(none)"
  const rank = (l: string) => (LAYER_ORDER.indexOf(l) < 0 ? LAYER_ORDER.length : LAYER_ORDER.indexOf(l))
  const layers = Object.keys(gerberFiles).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
  for (const layer of layers) rows.push([`${board}-${layer}.gbr`, read(gerberFiles[layer])])
  for (const [layer, content] of Object.entries(drillFiles).sort()) {
    rows.push([`${board}-${layer.endsWith(".drl") ? layer : `${layer}.drl`}`, read(content)])
  }
  const w = Math.max(...rows.map((r) => r[0].length))
  return rows.map(([f, fn]) => `  ${pad(f, w + 2)}${fn}`)
}

/** Physical size. The panel's merged circuit.json inherits ONE instance's pcb_board
 *  element (a build-panel merge artifact — it reads 96x54, the tape-adapter), so the
 *  panel outline must come from panel-spec, which is the geometry the CAM pass drew. */
function boardSize(board: string, circuitJson: Cj[]): string {
  if (board === "panel") return `${PANEL_WIDTH.toFixed(1)} x ${PANEL_HEIGHT.toFixed(1)} mm (incl. ${RAIL_WIDTH} mm rails)`
  const pb = circuitJson.find((e) => e.type === "pcb_board")
  if (typeof pb?.width !== "number" || typeof pb?.height !== "number") return "see Edge_Cuts"
  return `${pb.width} x ${pb.height} mm (bounding box; outline is in Edge_Cuts)`
}

/** The F_Fab documentation layer carried exactly one note and nothing else. Rather
 *  than ship an extra layer JLC's file-prep article says "may be ignored" unless it
 *  is remarked at order time, the note is reproduced here as text. Read back out of
 *  the circuit.json so the two can never diverge. */
function fabricationNotes(circuitJson: Cj[]): string[] {
  return circuitJson
    .filter(
      (e) =>
        e.type === "pcb_fabrication_note_text" &&
        typeof e.text === "string" &&
        // Lettering fill manifests ride the same element type but are machine
        // payloads for the silk CAM pass, not instructions to a CAM operator.
        !e.text.startsWith(LETTERING_MANIFEST_PREFIX),
    )
    .map((e) => `  "${e.text}"  at (${round2(e.anchor_position?.x)}, ${round2(e.anchor_position?.y)}) mm, top`)
}

const round2 = (v: unknown) => (typeof v === "number" ? (Math.round(v * 100) / 100).toString() : "?")

/** Does this board carry gold edge fingers? Same convention normalize-paste.ts uses
 *  (source_component named J1, panel instances prefixed), tightened by requiring the
 *  component to own BOTH smtpads and plated holes — the fingers and their A/B stitch
 *  holes. That extra condition is what keeps the PSU's J1 mains terminal block, which
 *  owns plated holes and no pads, out of the answer. */
function hasEdgeFingers(circuitJson: Cj[]): boolean {
  const srcIds = new Set(
    circuitJson.filter((e) => e.type === "source_component" && typeof e.name === "string" && (e.name === "J1" || e.name.endsWith("J1"))).map((e) => e.source_component_id),
  )
  const pcbIds = new Set(
    circuitJson.filter((e) => e.type === "pcb_component" && srcIds.has(e.source_component_id)).map((e) => e.pcb_component_id),
  )
  const hasPad = circuitJson.some((e) => e.type === "pcb_smtpad" && pcbIds.has(e.pcb_component_id))
  const hasHole = circuitJson.some((e) => e.type === "pcb_plated_hole" && pcbIds.has(e.pcb_component_id))
  return hasPad && hasHole
}

/** Panel-only block. Their "How JLCPCB Defines Different PCB Designs" article counts
 *  distinct sections, and separately says identical-but-separable boards also count -
 *  which leaves our 6-instance / 5-design panel genuinely ambiguous. State both
 *  numbers here so a reviewer can reconcile the order form without contacting us. */
function panelSection(): string[] {
  const designs = new Set(PANEL_INSTANCES.map((i) => i.board)).size
  return [
    `This is a customer-supplied panel: ${PANEL_INSTANCES.length} boards, ${designs} unique designs (the`,
    "amplifier appears twice). Different Design = 5.",
    "",
    `Rails ${RAIL_WIDTH} mm top and bottom, added by the customer; boards are tab-routed`,
    `with ${BITE_DIAMETER} mm mouse bites. Rails carry 3 fiducials, 4 x ${TOOLING_DIAMETER} mm NPTH tooling`,
    "holes, and a JLCJLCJLCJLC order-number marker - please use that location.",
    "Card insertion edges (gold fingers) carry no tabs and no mouse bites.",
  ]
}

// ------------------------------------------------------------------ entry point
/** Render `<board>-FAB-NOTES.txt`. Pure — same inputs, same bytes. */
export function buildFabNotes(input: FabNotesInput): string {
  const { board, circuitJson, gerberFiles, drillFiles, numLayers } = input
  const sections: { title: string; body: string[] }[] = []

  sections.push({
    title: "VIA COVERING - SCOPE OF EPOXY FILL AND CAP  (BLOCKING INSTRUCTION)",
    body: [
      ...VIA_FILL_INSTRUCTION,
      "",
      "Hole census, computed from the drill files in this archive:",
      "",
      ...renderCensus(buildHoleCensus(input), board),
    ],
  })

  sections.push({ title: "SOLDER PASTE / STENCIL APERTURES", body: PASTE_NOTE })

  sections.push({
    title: "LAYER IDENTITY AND STACK-UP",
    body: [
      "In1_Cu = inner layer 1 (L2) = GND plane.",
      "In2_Cu = inner layer 2 (L3) = HT plane.",
      "",
      "Layer identity is declared inside each file, in its Gerber X2",
      "%TF.FileFunction attribute - NOT by the filename. The attribute is",
      "authoritative; please do not re-map layers from the file names. As shipped:",
      "",
      ...fileFunctionTable(board, gerberFiles, drillFiles),
    ],
  })

  if (board === "panel") sections.push({ title: "PANEL", body: panelSection() })

  const notes = fabricationNotes(circuitJson)
  sections.push({
    title: "DOCUMENTATION LAYERS",
    body: [
      "No F_Fab / fabrication / documentation layer is included in this archive.",
      ...(notes.length
        ? [
            "It carried no manufacturing geometry - only the note below - and an",
            "un-remarked extra layer may be ignored, so it was dropped rather than",
            "shipped ambiguously. The note is reproduced here instead. It is",
            "informational, describes the assembled unit, and is NOT to be imaged:",
            "",
            ...notes,
            "",
          ]
        : []),
      "Every file in this archive is a manufacturing layer; there are no extra or",
      "informational layers to disposition.",
    ],
  })

  sections.push({
    title: "BOARD SUMMARY",
    body: [
      "The lines below restate the order form. If the order form and this file",
      "ever disagree, THE ORDER FORM GOVERNS - do not treat this as an amendment.",
      "",
      `  Board                 ${board}`,
      `  Size                  ${boardSize(board, circuitJson)}`,
      `  Layers                ${numLayers} (${numLayers >= 4 ? "L1 / L2 GND / L3 HT / L4" : "L1 / L2"})`,
      "  Board thickness       as ordered: 1.6 mm",
      "  Copper weight         as ordered: 1 oz outer, 0.5 oz inner",
      `  Surface finish        as ordered: ENIG${hasEdgeFingers(circuitJson) ? " (edge fingers ENIG, no chamfer)" : ""}`,
      "  Solder mask           as ordered: green",
      "  Silkscreen            as ordered: white",
      "  Impedance control     none - no controlled-impedance nets in this design",
      "  Electrical test       as ordered: 100% flying-probe / e-test",
      "  Via covering          as ordered: epoxy filled and capped - SEE SECTION 1",
      "",
      "Units are millimetres throughout. Gerbers are X2, RS-274X, format 4.6,",
      "absolute. Drills are Excellon 2, metric, absolute, explicit decimal point,",
      Object.keys(drillFiles).length > 1
        ? "with plated and non-plated holes in separate files."
        : "all plated (this board has no non-plated holes).",
    ],
  })

  const out: string[] = [
    BAR,
    "QUAD 33 REPLACEMENT BOARDS - FABRICATION NOTES",
    `Board: ${board}`,
    "Generated by scripts/lib/fab-notes.ts from the bytes in this archive.",
    "",
    "PLEASE READ SECTION 1 BEFORE CAM - the via-fill scope is not recoverable",
    "from the Gerber and drill files alone.",
    BAR,
  ]
  sections.forEach((s, i) => {
    out.push("", `${i + 1}. ${s.title}`, RULE, "", ...s.body)
  })
  out.push("", BAR, "END OF FABRICATION NOTES", BAR, "")
  return out.join(NL)
}
