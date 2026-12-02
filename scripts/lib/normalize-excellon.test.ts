import { describe, expect, test } from "bun:test"
import { normalizeExcellon } from "./normalize-excellon"

// The real J_USB shield-slot block from
// dist/fab/tape-adapter/tape-adapter-drill-L1-L4.drl (tool T13 C0.609600),
// preceded by a couple of plain point-drills to prove they're left untouched.
const SPLIT = `M48
; DRILL file {tscircuit} date 2026-07-07T19:32:21.757Z
; FORMAT={-:-/ absolute / metric / decimal}
FMAT,2
METRIC
; #@! TA.AperFunction,Plated,PTH,ComponentDrill
T12C1.199998
; #@! TA.AperFunction,Plated,PTH,ComponentDrill
T13C0.609600
%
G90
G05
T12
X21.3994Y11.5600
X36.4006Y11.5600
T13
X-18.2500Y1.6501
G85X-18.550Y1.650
X-13.4500Y1.6501
G85X-13.750Y1.650
X-18.2500Y-2.6501
G85X-18.550Y-2.650
X-13.4500Y-2.6501
G85X-13.750Y-2.650
M30`

// Canonical single-line slots, both ends unified to 4 decimals.
const MERGED = `M48
; DRILL file {tscircuit} date 2026-07-07T19:32:21.757Z
; FORMAT={-:-/ absolute / metric / decimal}
FMAT,2
METRIC
; #@! TA.AperFunction,Plated,PTH,ComponentDrill
T12C1.199998
; #@! TA.AperFunction,Plated,PTH,ComponentDrill
T13C0.609600
%
G90
G05
T12
X21.3994Y11.5600
X36.4006Y11.5600
T13
X-18.2500Y1.6501G85X-18.5500Y1.6500
X-13.4500Y1.6501G85X-13.7500Y1.6500
X-18.2500Y-2.6501G85X-18.5500Y-2.6500
X-13.4500Y-2.6501G85X-13.7500Y-2.6500
M30`

// A slotless plated-drill file (real tape-adapter drill_npth.drl shape).
const SLOTLESS = `M48
; DRILL file {tscircuit} date 2026-07-07T19:32:21.758Z
FMAT,2
METRIC
T10C1.100023
%
G90
G05
T10
X-18.0001Y-19.8000
X-21.0001Y-19.8000
M30`

describe("normalizeExcellon", () => {
  test("merges each split slot pair into a canonical single line at 4 decimals", () => {
    expect(normalizeExcellon(SPLIT)).toBe(MERGED)
  })

  test("point-drills (T12) above the slots are untouched", () => {
    const out = normalizeExcellon(SPLIT)
    expect(out).toContain("X21.3994Y11.5600\nX36.4006Y11.5600")
  })

  test("slotless file is a byte-level no-op", () => {
    expect(normalizeExcellon(SLOTLESS)).toBe(SLOTLESS)
  })

  test("idempotent on already-merged content", () => {
    const once = normalizeExcellon(SPLIT)
    expect(normalizeExcellon(once)).toBe(once)
  })

  test("preserves a trailing newline exactly", () => {
    expect(normalizeExcellon(SLOTLESS + "\n")).toBe(SLOTLESS + "\n")
  })
})
