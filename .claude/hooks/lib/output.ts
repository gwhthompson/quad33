/**
 * Dependency-free hook output + env-var helpers. Importing from here costs
 * ~10ms; importing from `./drc` (tscircuit + checks + react) costs ~300ms.
 *
 * Channel choices follow https://code.claude.com/docs/en/hooks.md:
 *
 *   • Sync Stop hook - JSON on stdout (`{decision:"block", reason}`), exit 0.
 *     Claude reads `reason` as why it should continue.
 *
 *   • asyncRewake hook - stderr text + exit 2. Claude Code shows stderr
 *     (or stdout if stderr is empty) as a system reminder, and the wake
 *     fires only on exit 2. The documented 10,000-character cap names
 *     `additionalContext`, `systemMessage`, `initialUserMessage` and plain
 *     stdout, not stderr, so ASYNC_REWAKE_CAP truncates here.
 *
 *   • SessionStart / UserPromptSubmit - JSON on stdout with
 *     `hookSpecificOutput.additionalContext`, capped at 10,000 characters
 *     by Claude Code.
 */
import { existsSync } from "node:fs"
import { join } from "node:path"

/** Self-truncation budget for asyncRewake stderr output. Stays under the
 *  10,000-char threshold the JSON channels enjoy; the trailing notice is
 *  inside the budget so the message-as-a-whole never overflows. */
const ASYNC_REWAKE_CAP = 9500

export function isHooksDisabled(): boolean {
  return Bun.env.TSCIRCUIT_DRC_HOOKS === "0"
}

/** With no root `node_modules`, importing `./drc` falls through to Bun's auto-install, which fetches packages into Bun's global cache instead of using the repository's install. */
export function areRootDependenciesInstalled(): boolean {
  return existsSync(join(import.meta.dir, "..", "..", "..", "node_modules"))
}

export async function writeAdditionalContext(
  hookEventName: "SessionStart" | "UserPromptSubmit",
  additionalContext: string,
): Promise<void> {
  await Bun.write(
    Bun.stdout,
    JSON.stringify({ hookSpecificOutput: { hookEventName, additionalContext } }),
  )
}

/**
 * Sync Stop hook block. `summary` becomes a one-line headline and `details`
 * the body of the user-visible (and Claude-visible) reason. Caller is
 * expected to have already deduped/trimmed `details` — this helper is
 * channel transport, not content shaping.
 */
export async function writeStopBlock(summary: string, details: string): Promise<void> {
  await Bun.write(
    Bun.stdout,
    JSON.stringify({ decision: "block", reason: `${summary}\n\n${details}` }),
  )
}

/**
 * asyncRewake stderr block. Self-truncates to `ASYNC_REWAKE_CAP` chars
 * (Claude Code does not auto-cap stderr) and replaces the elided tail
 * with a fixed-format note so the reader knows trimming happened. The
 * caller still has to follow with `process.exit(2)` for the wake to
 * fire — this helper writes only.
 */
export async function writeAsyncBlock(text: string): Promise<void> {
  let payload = text
  if (payload.length > ASYNC_REWAKE_CAP) {
    const head = ASYNC_REWAKE_CAP - 80
    const elided = payload.length - head
    payload = `${payload.slice(0, head)}\n\n… [truncated; ${elided} chars elided to stay under hook output cap]\n`
  }
  await Bun.write(Bun.stderr, payload)
}
