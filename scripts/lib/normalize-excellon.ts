/**
 * CAM-style Excellon-drill text normalization, applied to the stringified .drl
 * content in `export-gerbers.ts` AFTER `stringifyExcellonDrill`, before the file
 * is written / zipped (a per-file text pass, like normalize-mask). The on-disk
 * circuit.json and the drill *commands* stay as-is — this only reshapes the
 * emitted text.
 *
 * Closes the JLCDFM "PTH spacing 0 mm DANGER ×4" finding on the tape-adapter
 * (the 4 J_USB shield slots, tool T13 C0.609600).
 *
 * Root cause: circuit-json-to-gerber (0.0.79 through 0.0.126) stringifies a routed SLOT as TWO
 * physical lines (node_modules/circuit-json-to-gerber/dist/chunk-2NLRQ7OT.js at 0.0.126:
 * drill_at @ line 152 uses .toFixed(4); G85 @ line 68 uses .toFixed(3)):
 *
 *     X-18.2500Y1.6501          <- drill_at (slot START), 4 decimals
 *     G85X-18.550Y1.650         <- G85    (slot END),   3 decimals
 *
 * Canonical Excellon is ONE line: `X<start>Y<start>G85X<end>Y<end>`. Split
 * across two lines, a parser (JLC's included) reads the bare `X..Y..` as a
 * standalone point-drill hit AND the `G85..` as a slot — i.e. a redundant
 * coincident drill at the slot start → duplicate-drill Danger.
 *
 * This pass:
 *   1. Merges each `X..Y..` + following `G85X..Y..` pair onto one line.
 *   2. Unifies coordinate precision across both slot ends to 4 decimals (matching
 *      drill_at and every other hit in the file — the G85 end was 3-decimal).
 *
 * Idempotent: a merged line contains "G85" inline so it never re-matches the
 * bare-coordinate pattern, and a slotless file has no G85 lines → byte-level
 * no-op. Byte-exact for the converter's "\n"-terminated output.
 */

/** Reformat a decimal-coordinate token to a fixed 4 decimals (drill_at precision). */
function to4(token: string): string {
  return Number.parseFloat(token).toFixed(4)
}

const HIT = /^X(-?[\d.]+)Y(-?[\d.]+)$/
const G85 = /^G85X(-?[\d.]+)Y(-?[\d.]+)$/

export function normalizeExcellon(drlText: string): string {
  // Fast path: no canned-slot cycles at all → nothing to merge, return verbatim.
  if (!drlText.includes("G85")) return drlText

  const lines = drlText.split("\n")
  const out: string[] = []

  for (let i = 0; i < lines.length; i++) {
    const hit = lines[i].match(HIT)
    const next = i + 1 < lines.length ? lines[i + 1].match(G85) : null
    if (hit && next) {
      // split slot pair → single canonical line, both ends at 4 decimals
      out.push(`X${to4(hit[1])}Y${to4(hit[2])}G85X${to4(next[1])}Y${to4(next[2])}`)
      i++ // consume the G85 line
    } else {
      out.push(lines[i])
    }
  }

  return out.join("\n")
}
