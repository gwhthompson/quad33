#!/usr/bin/env bun
import {
  RENDER_ERROR_TYPE,
  ROUTING_MTIME_STATE_FILE,
  ROUTING_STATE_FILE,
  changedBoards,
  clearStateFile,
  formatIssues,
  issueFingerprint,
  shouldReblock,
  withMtimeCache,
} from "./lib/cache"
import { areRootDependenciesInstalled, isHooksDisabled, writeAsyncBlock } from "./lib/output"

if (isHooksDisabled() || !areRootDependenciesInstalled()) process.exit(0)

const cwd = Bun.env.CLAUDE_PROJECT_DIR ?? process.cwd()

const files = await changedBoards(cwd)
if (files.length === 0) process.exit(0)

const issues = await withMtimeCache(files, cwd, ROUTING_MTIME_STATE_FILE, async () => {
  // Sequential — routing renders are memory-heavy on dense boards.
  // render_error is dropped: the sync hook already surfaced it.
  const { checkBoard } = await import("./lib/drc")
  const out = []
  for (const file of files) {
    const result = await checkBoard(file, "routing", cwd)
    out.push(...result.filter(i => i.type !== RENDER_ERROR_TYPE))
  }
  return out
})

if (issues.length === 0) {
  await clearStateFile(ROUTING_STATE_FILE)
  process.exit(0)
}

// Without the fingerprint guard, asyncRewake's exit-2-stderr-then-Claude-wakes
// loop would re-fire every turn on unchanged board state.
if (!(await shouldReblock(issueFingerprint(issues), ROUTING_STATE_FILE))) process.exit(0)

// Must await before exit — process.exit truncates unflushed writes and would
// swallow the system-reminder payload that asyncRewake reads from stderr.
// writeAsyncBlock self-truncates at ~9.5 KB; Claude Code does not auto-cap
// stderr the way it caps JSON-channel output, so the cap has to live here.
await writeAsyncBlock(
  `tscircuit routing DRC on modified boards: ${issues.length} issue(s).\n\n` +
    `${formatIssues(issues, 20)}\n\n` +
    `Full routing + build: \`/drc <file>\`. High routing density usually means placement needs rework.\n`,
)
process.exit(2)
