#!/usr/bin/env bun
import { SESSION_START_MTIME_STATE_FILE, allBoards, countBoards, formatIssues, withMtimeCache } from "./lib/cache"
import { areRootDependenciesInstalled, isHooksDisabled, writeAdditionalContext } from "./lib/output"

if (isHooksDisabled() || !areRootDependenciesInstalled()) process.exit(0)

const cwd = Bun.env.CLAUDE_PROJECT_DIR ?? process.cwd()

const files = await allBoards(cwd)
if (files.length === 0) process.exit(0)

const issues = await withMtimeCache(files, cwd, SESSION_START_MTIME_STATE_FILE, async () => {
  const { checkBoard } = await import("./lib/drc")
  return (await Promise.all(files.map(f => checkBoard(f, "netlist", cwd)))).flat()
})
if (issues.length === 0) process.exit(0)

await writeAdditionalContext(
  "SessionStart",
  `check:drc fails on ${issues.length} netlist issue(s) across ${countBoards(issues)} board(s).\n\n` +
    `${formatIssues(issues, 25)}\n\n` +
    `Re-check one board: \`bun run check:drc <file>\`. Full routing: \`/drc <file>\`.`,
)
