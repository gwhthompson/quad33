/**
 * export-freshness.ts — refuse to grade a stale fab artifact.
 *
 * THE HOLE THIS CLOSES. The stage-3 gates — check:copper, check:fabdfm, check:panel,
 * check:gerber-erc — all read `dist/fab/<board>/…` with no assertion that those
 * bytes were produced from the current build. Run one after editing a board but
 * before re-exporting and it grades the PREVIOUS board, in full confidence, and
 * prints a green table.
 *
 * That is not hypothetical. On 2026-07-27 the F-A fix was exported for
 * power-supply alone; `dist/fab/panel/` still held the pre-fix merge, and
 * check:gerber-erc correctly reported the OLD C5.pin1 open on the panel. The
 * finding was real for the bytes on disk and meaningless for the design — and
 * the only way to tell was to remember which export had just been run. A gate
 * whose verdict depends on the operator's memory is not a gate.
 *
 * SEVERITY. A stale read is a HARNESS ERROR (exit 2), not a finding (exit 1).
 * The distinction is load-bearing: a finding says "the board is wrong", a
 * harness error says "I cannot answer that question right now". Reporting a
 * stale board as clean, or as broken, are both lies; refusing is the truth.
 *
 * ESCAPE HATCH. `--allow-stale-export` (or ALLOW_STALE_EXPORT=1) downgrades the
 * refusal to a loud warning plus a SkipRecord in the sidecar, for the normal
 * mid-iteration case where dist/fab is knowingly behind. It is deliberately
 * verbose, always recorded in the sidecar, and never set by check:fab — so the
 * pipeline stays strict while a human iterating locally is not stranded.
 */

import { checkExportEdge } from "../staleness"
import type { SkipRecord } from "./types"

export interface FreshnessVerdict {
  board: string
  fresh: boolean
  messages: string[]
}

export const ALLOW_STALE_FLAG = "--allow-stale-export"

/** True when the caller explicitly opted out of the freshness assertion. */
export function staleAllowed(argv: string[] = process.argv.slice(2)): boolean {
  return argv.includes(ALLOW_STALE_FLAG) || process.env.ALLOW_STALE_EXPORT === "1"
}

export function checkExportFreshness(projectRoot: string, boards: readonly string[]): FreshnessVerdict[] {
  return boards.map((board) => {
    const messages = checkExportEdge(projectRoot, board)
    return { board, fresh: messages.length === 0, messages }
  })
}

/**
 * Gate entry point. Call once, at input-resolution time, before reading any
 * fab artifact.
 *
 * Returns SkipRecords to fold into the sidecar when staleness was explicitly
 * allowed; EXITS THE PROCESS with code 2 when it was not. Exiting here rather
 * than returning an error is deliberate — a gate that continues after learning
 * its inputs are untrustworthy will produce a verdict, and that verdict will be
 * believed.
 */
export function assertFreshExports(
  gate: string,
  projectRoot: string,
  boards: readonly string[],
  argv: string[] = process.argv.slice(2),
): SkipRecord[] {
  const verdicts = checkExportFreshness(projectRoot, boards)
  const stale = verdicts.filter((v) => !v.fresh)
  if (stale.length === 0) return []

  const detail = stale
    .map((v) => `    ${v.board}: ${v.messages.join("; ")}`)
    .join("\n")

  if (staleAllowed(argv)) {
    console.warn(
      `\n⚠ ${gate}: reading STALE fab artifacts for ${stale.length} target(s) — ${ALLOW_STALE_FLAG} was given.\n` +
        `${detail}\n` +
        `  Findings below describe the bytes currently on disk, NOT the current design.\n`,
    )
    return stale.map((v) => ({
      gate,
      board: v.board,
      reason: `STALE EXPORT accepted via ${ALLOW_STALE_FLAG}: ${v.messages.join("; ")}`,
    }))
  }

  console.error(
    `\n✗ ${gate} HARNESS ERROR — refusing to grade stale fab artifacts (${stale.length} target(s)):\n` +
      `${detail}\n\n` +
      `  These gates read dist/fab/<board>/, which was produced by a DIFFERENT build than the one\n` +
      `  currently on disk. Grading it would report findings about a board that no longer exists —\n` +
      `  green or red, the answer would be about the wrong artifact.\n\n` +
      `  Fix:   bun run export:gerbers          (all targets)\n` +
      `         bun run export:gerbers <board>  (one target)\n` +
      `  Or, if you are mid-iteration and know dist/fab is behind:\n` +
      `         ${ALLOW_STALE_FLAG}             (downgrades this to a warning + a recorded skip)\n`,
  )
  process.exit(2)
}
