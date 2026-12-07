/**
 * The boards carry no warning unless it is named here with its reason. check:drc, the session-start hook and the
 * Stop hook all read this list: a listed warning is accepted, any other warning fails, and an entry whose warning
 * the board no longer raises is reported as stale.
 */

export interface AcceptedWarning {
  readonly board: string
  readonly type: string
  readonly component: string
  readonly reason: string
}

export interface BoardWarning {
  readonly type: string
  readonly component?: string
}

const MISSING_PART_NUMBER = "source_missing_manufacturer_part_number_warning"
const REFDES_CONVENTION = "source_refdes_convention_warning"

const EDGE_FINGERS = "The edge fingers are copper on the card itself, so there is no part to buy or place."
const TEST_PAD = "The test pad is a bare copper pad on the card, so there is no part to buy or place."
const FERRITE_BEAD =
  "@tscircuit/props 0.0.746 has no ferrite bead element, and its inductor element needs an inductance where the maker gives only impedance at 100 MHz, so the bead is a chip."
const VARISTOR = "@tscircuit/props 0.0.746 has no varistor element, so the varistor is a chip."

export const ACCEPTED_WARNINGS: readonly AcceptedWarning[] = [
  { board: "amplifier", type: MISSING_PART_NUMBER, component: "J1", reason: EDGE_FINGERS },
  { board: "preamplifier", type: MISSING_PART_NUMBER, component: "J1", reason: EDGE_FINGERS },
  { board: "tape-adapter", type: MISSING_PART_NUMBER, component: "J1", reason: EDGE_FINGERS },
  { board: "disc-adapter", type: MISSING_PART_NUMBER, component: "J1", reason: EDGE_FINGERS },
  { board: "tape-adapter", type: MISSING_PART_NUMBER, component: "TP1", reason: TEST_PAD },
  { board: "tape-adapter", type: MISSING_PART_NUMBER, component: "TP2", reason: TEST_PAD },
  { board: "tape-adapter", type: MISSING_PART_NUMBER, component: "TP3", reason: TEST_PAD },
  { board: "tape-adapter", type: MISSING_PART_NUMBER, component: "TP4", reason: TEST_PAD },
  { board: "amplifier", type: REFDES_CONVENTION, component: "FB1", reason: FERRITE_BEAD },
  { board: "tape-adapter", type: REFDES_CONVENTION, component: "FB2", reason: FERRITE_BEAD },
  { board: "power-supply", type: REFDES_CONVENTION, component: "RV1", reason: VARISTOR },
]

const matches = (entry: AcceptedWarning, board: string, warning: BoardWarning): boolean =>
  entry.board === board && entry.type === warning.type && entry.component === warning.component

export const isAcceptedWarning = (board: string, warning: BoardWarning): boolean =>
  ACCEPTED_WARNINGS.some((entry) => matches(entry, board, warning))

export const staleAcceptedWarnings = (board: string, raised: readonly BoardWarning[]): AcceptedWarning[] =>
  ACCEPTED_WARNINGS.filter((entry) => entry.board === board && !raised.some((warning) => matches(entry, board, warning)))
