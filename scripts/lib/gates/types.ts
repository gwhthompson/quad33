/**
 * types.ts — shared vocabulary for the structural ERC gates
 * (check:copper today; check:routing and others adopt these shapes next).
 *
 * A `Finding` is one machine-checkable defect at one place on one board. A
 * `SkipRecord` is a thing the gate deliberately did NOT model (e.g. a NaN-coord
 * element) — surfaced so a silent skip can never masquerade as "clean". A
 * `GateResult` is the pure-function output for one board: everything found,
 * everything skipped, and how much copper was actually scanned.
 */

export type Severity = "hard" | "soft"

/** `fail` = live defect; `waived` = matched a reviewed geometry-envelope waiver. */
export type FindingStatus = "fail" | "waived"

export interface Location {
  x: number
  y: number
  layer?: string
}

export interface Finding {
  gate: string
  board: string
  /** short-kebab rule id, e.g. "short" | "clearance" | "sliver" | "open". */
  rule: string
  severity: Severity
  status: FindingStatus
  message: string
  /** circuit-json ids of the copper elements involved (for exact-match waivers). */
  elementIds?: string[]
  netA?: string
  netB?: string
  /** measured edge-to-edge gap in mm (clearance / sliver rules). */
  gapMm?: number
  location?: Location
  /** source citation for the threshold this rule enforces. */
  citation?: string
}

export interface SkipRecord {
  gate: string
  board: string
  reason: string
  elementIds?: string[]
}

export interface GateResult {
  findings: Finding[]
  skips: SkipRecord[]
  /** count of copper elements the gate actually modelled + compared. */
  scanned: number
}
