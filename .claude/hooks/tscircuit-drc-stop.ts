#!/usr/bin/env bun
import {
  STOP_MTIME_STATE_FILE,
  STOP_STATE_FILE,
  changedBoards,
  clearStateFile,
  countBoards,
  formatIssues,
  issueFingerprint,
  shouldReblock,
  withMtimeCache,
} from "./lib/cache"
import { areRootDependenciesInstalled, isHooksDisabled, writeStopBlock } from "./lib/output"

if (isHooksDisabled() || !areRootDependenciesInstalled()) process.exit(0)

const cwd = Bun.env.CLAUDE_PROJECT_DIR ?? process.cwd()

const files = await changedBoards(cwd)
if (files.length === 0) process.exit(0)

const issues = await withMtimeCache(files, cwd, STOP_MTIME_STATE_FILE, async () => {
  const { checkBoard } = await import("./lib/drc")
  return (await Promise.all(files.map(f => checkBoard(f, "placement", cwd)))).flat()
})

if (issues.length === 0) {
  await clearStateFile(STOP_STATE_FILE)
  process.exit(0)
}

// Block once per distinct issue set; subsequent stops with the same set let Claude exit cleanly.
if (!(await shouldReblock(issueFingerprint(issues), STOP_STATE_FILE))) process.exit(0)

await writeStopBlock(
  `tscircuit DRC: ${issues.length} issue(s) across ${countBoards(issues)} board(s). Zero warnings required, except those accepted by name in scripts/lib/gates/drc-gate.ts.`,
  `${formatIssues(issues, 25)}\n\nRe-check: \`bun run check:drc <file>\`. Full routing: \`/drc <file>\`.`,
)
