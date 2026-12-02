import { describe, expect, test } from "bun:test"
import type { AnyCircuitElement } from "circuit-json"
import { STALE_ACCEPTED_WARNING_TYPE } from "./cache"
import { screenDiagnostics } from "./drc"

const MISSING_PART_NUMBER = "source_missing_manufacturer_part_number_warning"
const REFDES_CONVENTION = "source_refdes_convention_warning"
const TAPE_CARD = "/project/boards/tscircuit/tape-adapter.circuit.tsx"

const component = (name: string) =>
  ({ type: "source_component", source_component_id: `source_component_${name}`, name }) as unknown as AnyCircuitElement
const warning = (type: string, name: string) => ({ type, warning_type: type, source_component_id: `source_component_${name}`, message: `${name}: ${type}` })

const tapeCardToday = ["J1", "TP1", "TP2", "TP3", "TP4"].map((name) => warning(MISSING_PART_NUMBER, name)).concat(warning(REFDES_CONVENTION, "FB2"))
const circuitJson = ["J1", "TP1", "TP2", "TP3", "TP4", "TP5", "FB2"].map(component)
const screen = (diagnostics: ReturnType<typeof warning>[]) => screenDiagnostics(diagnostics, circuitJson, TAPE_CARD, "placement", "/project")

describe("screenDiagnostics", () => {
  test("the tape card's six accepted warnings report nothing", () => {
    expect(screen(tapeCardToday)).toEqual([])
  })

  test("a further missing part number on another component is reported", () => {
    const issues = screen([...tapeCardToday, warning(MISSING_PART_NUMBER, "TP5")])
    expect(issues.map((issue) => [issue.type, issue.component])).toEqual([[MISSING_PART_NUMBER, "TP5"]])
  })

  test("an accepted warning the board no longer raises is reported as stale", () => {
    const issues = screen(tapeCardToday.filter((diagnostic) => !diagnostic.message.startsWith("TP4")))
    expect(issues.map((issue) => [issue.type, issue.component])).toEqual([[STALE_ACCEPTED_WARNING_TYPE, "TP4"]])
  })
})
