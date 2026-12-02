/**
 * inner-copper.ts — "did the export actually emit inner copper?"
 *
 * Extracted verbatim from the inline predicate in export-gerbers.ts so it can be
 * fixture-tested (registry class `inner-copper-layer-absent`). Testing a COPY of
 * the expression would only prove the copy, so export-gerbers.ts now imports
 * this and has no inline duplicate.
 *
 * The regression it guards: upstream `tscircuit-cli` bundled a pre-fix
 * circuit-json-to-gerber (^0.0.51, no inner layers) for months — verified as
 * late as cli 0.1.1405 — so a 4-layer board could ship a zip with no In1_Cu /
 * In2_Cu at all. The fab then builds it with no planes and every plane-bonded
 * net is open, silently.
 *
 * Present-but-EMPTY is the realistic failure mode, which is why the check is on
 * trimmed length and not `hasOwnProperty`: the key exists in the emitted map
 * even when nothing was drawn into it.
 */

/** True when the export carries usable inner copper (or the board has none). */
export function innerCopperPresent(
  gerberFiles: Record<string, string>,
  numLayers: number,
): boolean {
  return (
    numLayers < 4 ||
    ["In1_Cu", "In2_Cu"].every(
      (k) => typeof gerberFiles[k] === "string" && gerberFiles[k].trim().length > 0,
    )
  )
}
