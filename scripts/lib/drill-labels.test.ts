import { describe, expect, test } from "bun:test"
import {
  checkDrillLabels,
  expectedDrillFunctions,
  parseDrillFile,
  traceRouteViaDiameters,
} from "./drill-labels.ts"

const CTX = { board: "fx", gate: "check:drill-labels" }

const header = (fileFunction: string) =>
  [
    "M48",
    "; DRILL file {tscircuit} date 2026-08-05T00:00:00.000Z",
    "; FORMAT={-:-/ absolute / metric / decimal}",
    "; #@! TF.CreationDate,2026-08-05T00:00:00.000Z",
    "; #@! TF.GenerationSoftware,tscircuit",
    `; #@! TF.FileFunction,${fileFunction}`,
    "FMAT,2",
    "METRIC",
  ].join("\n")

/** A drill file from [diameter, plating+function, coordinate] triples. */
const drl = (
  fileFunction: string,
  tools: { d: string; attr: string; hits?: string[] }[],
) => {
  const lines = [header(fileFunction)]
  tools.forEach((t, i) => {
    lines.push(`; #@! TA.AperFunction,${t.attr}`)
    lines.push(`T${10 + i}C${t.d}`)
  })
  lines.push("%", "G90", "G05")
  tools.forEach((t, i) => {
    lines.push(`T${10 + i}`)
    for (const h of t.hits ?? ["X0.0000Y0.0000"]) lines.push(h)
  })
  lines.push("M30")
  return [{ name: "fx-drill-L1-L4.drl", text: lines.join("\n") }]
}

const via = (d: number, id = "pcb_via_0") => ({
  type: "pcb_via",
  pcb_via_id: id,
  x: 0,
  y: 0,
  hole_diameter: d,
  outer_diameter: d + 0.35,
})
const plated = (d: number, id = "pcb_plated_hole_0") => ({
  type: "pcb_plated_hole",
  pcb_plated_hole_id: id,
  shape: "circle",
  x: 0,
  y: 0,
  hole_diameter: d,
  outer_diameter: d + 0.5,
})
const pill = (w: number, h: number) => ({
  type: "pcb_plated_hole",
  pcb_plated_hole_id: "pcb_plated_hole_pill",
  shape: "pill",
  x: 0,
  y: 0,
  hole_width: w,
  hole_height: h,
})
const routeViaTrace = (d: number, extra: Record<string, unknown> = {}) => ({
  type: "pcb_trace",
  pcb_trace_id: "pcb_trace_0",
  route: [
    { route_type: "wire", x: 0, y: 0, width: 0.15, layer: "top" },
    {
      route_type: "via",
      x: 1,
      y: 1,
      hole_diameter: d,
      outer_diameter: d + 0.35,
      from_layer: "top",
      to_layer: "bottom",
      ...extra,
    },
  ],
})

const rules = (fs: { rule: string }[]) => fs.map((f) => f.rule).sort()

describe("expectedDrillFunctions", () => {
  test("vias and plated holes claim their own function", () => {
    const m = expectedDrillFunctions([via(0.2), plated(1.1)])
    expect([...m.get("0.200000")!]).toEqual(["ViaDrill"])
    expect([...m.get("1.100000")!]).toEqual(["ComponentDrill"])
  })

  test("a shared diameter claims BOTH functions", () => {
    const m = expectedDrillFunctions([via(0.6), plated(0.6)])
    expect([...m.get("0.600000")!].sort()).toEqual(["ComponentDrill", "ViaDrill"])
  })

  test("pill holes key on min(width, height), matching upstream getHoleDiameter", () => {
    const m = expectedDrillFunctions([pill(1.2, 0.6096)])
    expect([...m.get("0.609600")!]).toEqual(["ComponentDrill"])
    expect(m.has("1.200000")).toBe(false)
  })

  test("diameters are keyed with upstream's toFixed(6)", () => {
    const m = expectedDrillFunctions([via(0.2), plated(1.1999976)])
    expect([...m.keys()].sort()).toEqual(["0.200000", "1.199998"])
  })
})

describe("traceRouteViaDiameters (package-adversary F3)", () => {
  test("a fully-specified route via is folded in", () => {
    expect(traceRouteViaDiameters([routeViaTrace(0.6)])).toEqual([0.6])
    const m = expectedDrillFunctions([routeViaTrace(0.6)])
    expect([...m.get("0.600000")!]).toEqual(["ViaDrill"])
  })

  test("upstream's four-field filter is reproduced exactly — a missing field drops the point", () => {
    for (const missing of ["hole_diameter", "outer_diameter", "from_layer", "to_layer"]) {
      const trace = routeViaTrace(0.6)
      delete (trace.route[1] as any)[missing]
      expect(traceRouteViaDiameters([trace])).toEqual([])
    }
  })

  test("non-via route points are ignored", () => {
    const trace = routeViaTrace(0.6)
    ;(trace.route[1] as any).route_type = "wire"
    expect(traceRouteViaDiameters([trace])).toEqual([])
  })
})

describe("parseDrillFile", () => {
  test("reads the file function, plating and the tool table", () => {
    const [f] = drl("Plated,1,4,PTH", [{ d: "0.200000", attr: "Plated,PTH,ViaDrill" }])
    const p = parseDrillFile(f.text)
    expect(p.fileFunction).toBe("Plated,1,4,PTH")
    expect(p.plated).toBe(true)
    expect(p.tools).toHaveLength(1)
    expect(p.tools[0]).toMatchObject({ number: "10", diameter: "0.200000", fn: "ViaDrill" })
  })

  test("a tool with no preceding attribute line parses as fn=null, not as clean", () => {
    const text = `${header("Plated,1,4,PTH")}\nT10C0.200000\n%\nG90\nG05\nT10\nX0.0000Y0.0000\nM30`
    expect(parseDrillFile(text).tools[0].fn).toBeNull()
  })
})

describe("checkDrillLabels", () => {
  test("correctly-labelled tools are silent", () => {
    const r = checkDrillLabels(
      [via(0.2), plated(1.1)],
      drl("Plated,1,4,PTH", [
        { d: "0.200000", attr: "Plated,PTH,ViaDrill" },
        { d: "1.100000", attr: "Plated,PTH,ComponentDrill" },
      ]),
      CTX,
    )
    expect(r.findings).toHaveLength(0)
    expect(r.scanned).toBe(2)
  })

  test("THE SHIPPED BUG: a via tool labelled ComponentDrill is a hard mismatch", () => {
    const r = checkDrillLabels(
      [via(0.2)],
      drl("Plated,1,4,PTH", [{ d: "0.200000", attr: "Plated,PTH,ComponentDrill" }]),
      CTX,
    )
    expect(rules(r.findings)).toEqual(["drill-label-mismatch"])
    expect(r.findings[0].severity).toBe("hard")
    expect(r.findings[0].message).toContain("labelled ComponentDrill")
  })

  test("a shared diameter emitted as ONE tool is drill-label-unsplit", () => {
    const r = checkDrillLabels(
      [via(0.6), plated(0.6)],
      drl("Plated,1,4,PTH", [{ d: "0.600000", attr: "Plated,PTH,ComponentDrill" }]),
      CTX,
    )
    expect(rules(r.findings)).toEqual(["drill-label-unsplit"])
  })

  test("a shared diameter emitted as TWO tools is legal — splitting is the fix, not a defect", () => {
    const r = checkDrillLabels(
      [via(0.6), plated(0.6)],
      drl("Plated,1,4,PTH", [
        { d: "0.600000", attr: "Plated,PTH,ComponentDrill" },
        { d: "0.600000", attr: "Plated,PTH,ViaDrill" },
      ]),
      CTX,
    )
    expect(r.findings).toHaveLength(0)
  })

  test("F3: a diameter shared with a route-SYNTHESIZED via is graded, not waved through", () => {
    const cj = [plated(0.6), routeViaTrace(0.6)]
    const collapsed = checkDrillLabels(
      cj,
      drl("Plated,1,4,PTH", [{ d: "0.600000", attr: "Plated,PTH,ComponentDrill" }]),
      CTX,
    )
    expect(rules(collapsed.findings)).toEqual(["drill-label-unsplit"])

    const split = checkDrillLabels(
      cj,
      drl("Plated,1,4,PTH", [
        { d: "0.600000", attr: "Plated,PTH,ComponentDrill" },
        { d: "0.600000", attr: "Plated,PTH,ViaDrill" },
      ]),
      CTX,
    )
    expect(split.findings).toHaveLength(0)
  })

  test("two tools with the same diameter AND function are over-split", () => {
    const r = checkDrillLabels(
      [via(0.2)],
      drl("Plated,1,4,PTH", [
        { d: "0.200000", attr: "Plated,PTH,ViaDrill" },
        { d: "0.200000", attr: "Plated,PTH,ViaDrill" },
      ]),
      CTX,
    )
    expect(rules(r.findings)).toEqual(["drill-label-duplicate"])
  })

  test("a tool with no attribute line hard-fails rather than passing silently", () => {
    const text = `${header("Plated,1,4,PTH")}\nT10C0.200000\n%\nG90\nG05\nT10\nX0.0000Y0.0000\nM30`
    const r = checkDrillLabels([via(0.2)], [{ name: "fx-drill-L1-L4.drl", text }], CTX)
    expect(rules(r.findings)).toEqual(["drill-label-missing"])
  })

  test("a tool diameter with no matching hole hard-fails — the gate never guesses", () => {
    const r = checkDrillLabels(
      [via(0.2)],
      drl("Plated,1,4,PTH", [{ d: "0.850000", attr: "Plated,PTH,ComponentDrill" }]),
      CTX,
    )
    expect(rules(r.findings)).toEqual(["drill-label-mismatch"])
    expect(r.findings[0].message).toContain("matches no pcb_via or pcb_plated_hole")
  })

  test("a file with no TF.FileFunction is refused, not graded blind", () => {
    const r = checkDrillLabels([via(0.2)], [{ name: "fx.drl", text: "M48\nT10C0.200000\nM30" }], CTX)
    expect(rules(r.findings)).toEqual(["drill-label-missing"])
    expect(r.findings[0].message).toContain("refusing to grade blind")
  })

  test("NPTH: ComponentDrill and CAM-injected MechanicalDrill tools pass, and are recorded as a visible skip", () => {
    const r = checkDrillLabels(
      [],
      [
        {
          name: "fx-drill_npth.drl",
          text: drl("NonPlated,1,4,NPTH", [
            { d: "3.200000", attr: "NonPlated,NPTH,ComponentDrill" },
            { d: "0.600000", attr: "NonPlated,NPTH,MechanicalDrill" },
          ])[0].text,
        },
      ],
      CTX,
    )
    expect(r.findings).toHaveLength(0)
    expect(r.skips).toHaveLength(1)
    expect(r.skips[0].reason).toContain("non-plated")
  })

  test("NPTH: a ViaDrill token is a hard fail — no via may leak into a non-plated file", () => {
    const r = checkDrillLabels(
      [],
      [
        {
          name: "fx-drill_npth.drl",
          text: drl("NonPlated,1,4,NPTH", [{ d: "0.200000", attr: "NonPlated,NPTH,ViaDrill" }])[0].text,
        },
      ],
      CTX,
    )
    expect(rules(r.findings)).toEqual(["drill-label-npth-via"])
  })

  test("assert-only: the input text is never modified", () => {
    const files = drl("Plated,1,4,PTH", [{ d: "0.200000", attr: "Plated,PTH,ComponentDrill" }])
    const before = files[0].text
    checkDrillLabels([via(0.2)], files, CTX)
    expect(files[0].text).toBe(before)
  })
})
