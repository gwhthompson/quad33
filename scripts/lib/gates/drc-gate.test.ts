import { describe, expect, test } from "bun:test"
import { ACCEPTED_WARNINGS, isAcceptedWarning, staleAcceptedWarnings } from "./drc-gate"

const MISSING_PART_NUMBER = "source_missing_manufacturer_part_number_warning"
const REFDES_CONVENTION = "source_refdes_convention_warning"

const warningsRaisedToday = (board: string) =>
  ACCEPTED_WARNINGS.filter((entry) => entry.board === board).map(({ type, component }) => ({ type, component }))
const BOARDS = ["amplifier", "preamplifier", "power-supply", "tape-adapter", "disc-adapter"]

describe("accepted DRC warnings", () => {
  test("the eleven warnings the boards raise today are accepted, and no entry is stale", () => {
    expect(ACCEPTED_WARNINGS).toHaveLength(11)
    for (const board of BOARDS) {
      const raised = warningsRaisedToday(board)
      expect(raised.every((warning) => isAcceptedWarning(board, warning))).toBe(true)
      expect(staleAcceptedWarnings(board, raised)).toEqual([])
    }
  })

  test("a twelfth warning of an accepted type on another component is not accepted", () => {
    expect(isAcceptedWarning("tape-adapter", { type: MISSING_PART_NUMBER, component: "TP5" })).toBe(false)
    expect(isAcceptedWarning("amplifier", { type: REFDES_CONVENTION, component: "FB2" })).toBe(false)
    expect(isAcceptedWarning("power-supply", { type: MISSING_PART_NUMBER, component: "J1" })).toBe(false)
    expect(isAcceptedWarning("tape-adapter", { type: MISSING_PART_NUMBER, component: undefined })).toBe(false)
  })

  test("an accepted component raising a different warning is not accepted", () => {
    expect(isAcceptedWarning("power-supply", { type: MISSING_PART_NUMBER, component: "RV1" })).toBe(false)
  })

  test("an entry whose warning the board no longer raises is reported as stale", () => {
    const raised = warningsRaisedToday("tape-adapter").filter((warning) => warning.component !== "TP4")
    expect(staleAcceptedWarnings("tape-adapter", raised).map((entry) => entry.component)).toEqual(["TP4"])
  })
})
