/**
 * No-tscircuit-deps helpers used on the warm-cache path of the Stop hooks.
 * Importing this module costs ~10ms vs ~300ms for `./drc`. Hooks dynamic-
 * import `./drc` only after a cache miss is confirmed.
 */
import { CryptoHasher, Glob } from "bun"
import { stat } from "node:fs/promises"
import { join, relative } from "node:path"
import { type ImportGraph, collectImportGraph } from "../../../scripts/lib/staleness"

export type Tier = "netlist" | "placement" | "routing"

export interface Issue {
  readonly file: string
  readonly tier: Tier
  readonly type: string
  readonly component?: string
  readonly message: string
}

/** Synthesised in checkBoard's catch handler when a render throws — distinguished from real DRC outputs so the routing hook can drop them (the sync hook already surfaced the underlying error). */
export const RENDER_ERROR_TYPE = "render_error"

export const STALE_ACCEPTED_WARNING_TYPE = "stale_accepted_warning"

/**
 * Issue-fingerprint state files: each distinct DRC issue set fires its block /
 * reminder at most once. The Stop input's `stop_hook_active` says a Stop hook
 * has already continued the turn, not which issues it reported, so the
 * reported set is kept here.
 */
export const STOP_STATE_FILE = stateFilePath("stop")
export const ROUTING_STATE_FILE = stateFilePath("routing")
/** Mtime-keyed render-result cache: skip re-renders when no render input has changed. */
export const STOP_MTIME_STATE_FILE = stateFilePath("mtime-stop")
export const ROUTING_MTIME_STATE_FILE = stateFilePath("mtime-routing")
export const SESSION_START_MTIME_STATE_FILE = stateFilePath("mtime-session-start")

function stateFilePath(label: string): string {
  const cwd = Bun.env.CLAUDE_PROJECT_DIR ?? process.cwd()
  const hash = new CryptoHasher("sha256").update(cwd).digest("hex").slice(0, 12)
  return `/tmp/tscircuit-drc-${label}-${hash}`
}

/**
 * Dedupe by `(tier, file, type, message[:80])` and prefix `[×N]` for repeats.
 *
 * tscircuit emits one diagnostic per failing element — six identical-shape
 * pcbtrace failures produce six near-identical lines. After `trimMessage`
 * stripped the per-element zod-tree noise, the headlines are now actually
 * identical, so deduping cuts the visible output proportionally without
 * losing information (the count tag preserves multiplicity).
 *
 * `max` caps the number of *distinct* groups shown (not raw issues), so
 * the cap is now genuinely a limit on output rows rather than on the
 * underlying issue count.
 */
export function formatIssues(issues: readonly Issue[], max = 20): string {
  type Group = { issue: Issue; count: number }
  const groups = new Map<string, Group>()
  for (const issue of issues) {
    const key = `${issue.tier}|${issue.file}|${issue.type}|${issue.component}|${issue.message.slice(0, 80)}`
    const prev = groups.get(key)
    if (prev) prev.count++
    else groups.set(key, { issue, count: 1 })
  }
  const ordered = [...groups.values()]
  const shown = ordered.slice(0, max)
  const extra = ordered.length - shown.length
  const lines = shown.map(({ issue, count }) => {
    const tag = count > 1 ? ` [×${count}]` : ""
    const part = issue.component === undefined ? "" : ` ${issue.component}`
    return `[${issue.tier}]${tag} ${issue.file}${part}: ${issue.type} — ${issue.message}`
  })
  if (extra > 0) lines.push(`… and ${extra} more distinct issue(s)`)
  return lines.join("\n")
}

export function countBoards(issues: readonly Issue[]): number {
  return new Set(issues.map(i => i.file)).size
}

export function issueFingerprint(issues: readonly Issue[]): string {
  const hasher = new CryptoHasher("sha256")
  const sorted = [...issues]
    .map(i => `${i.tier}|${i.file}|${i.type}|${i.message}`)
    .sort()
  for (const line of sorted) hasher.update(line + "\n")
  return hasher.digest("hex")
}

/** True when the hook should emit; false if this exact state was already surfaced. */
export async function shouldReblock(
  fingerprint: string,
  stateFile: string,
): Promise<boolean> {
  try {
    const prev = (await Bun.file(stateFile).text()).trim()
    if (prev === fingerprint) return false
  } catch {
    /* missing or unreadable — fall through to write */
  }
  await Bun.write(stateFile, fingerprint)
  return true
}

export async function clearStateFile(stateFile: string): Promise<void> {
  try {
    await Bun.file(stateFile).delete()
  } catch {
    /* missing — nothing to clear */
  }
}

async function fileMtime(absPath: string): Promise<number> {
  try {
    return (await stat(absPath)).mtimeMs
  } catch {
    return 0
  }
}

async function listGlob(pattern: string, cwd: string): Promise<string[]> {
  const out: string[] = []
  for await (const p of new Glob(pattern).scan({ cwd, absolute: true, onlyFiles: true })) {
    out.push(p)
  }
  return out
}

const RENDER_INPUT_GLOBS = ["boards/tscircuit/**/*.{ts,tsx}", "imports/**/*.{ts,tsx}"] as const
const RENDER_INPUT_FILES = ["bun.lock", ".claude/hooks/lib/drc.ts", "scripts/lib/gates/routing-tier.ts", "scripts/lib/gates/drc-gate.ts"] as const

/**
 * Hashes mtimes of every file that can affect a render output or its checks.
 * `boardFiles` is folded in so reverting a board (which shrinks the diff
 * scope) invalidates even when mtimes haven't moved.
 */
async function boardMtimeFingerprint(
  boardFiles: readonly string[],
  cwd: string,
): Promise<string> {
  const globbed = await Promise.all(RENDER_INPUT_GLOBS.map(pattern => listGlob(pattern, cwd)))
  const sourceFiles = [...globbed.flat(), ...RENDER_INPUT_FILES.map(f => join(cwd, f))].sort()
  const mtimes = await Promise.all(sourceFiles.map(fileMtime))

  const hasher = new CryptoHasher("sha256")
  for (let i = 0; i < sourceFiles.length; i++) {
    hasher.update(`${relative(cwd, sourceFiles[i])}|${mtimes[i]}\n`)
  }
  for (const f of [...boardFiles].sort()) {
    hasher.update(`changed:${relative(cwd, f)}\n`)
  }
  return hasher.digest("hex")
}

interface CachedRun {
  readonly fingerprint: string
  readonly issues: Issue[]
}

async function loadCachedRun(stateFile: string): Promise<CachedRun | null> {
  try {
    const parsed = (await Bun.file(stateFile).json()) as Partial<CachedRun>
    if (typeof parsed.fingerprint !== "string" || !Array.isArray(parsed.issues)) return null
    return parsed as CachedRun
  } catch {
    return null
  }
}

async function saveCachedRun(
  stateFile: string,
  fingerprint: string,
  issues: readonly Issue[],
): Promise<void> {
  await Bun.write(stateFile, JSON.stringify({ fingerprint, issues }))
}

/** Skip `render` and reuse the cached issue list when nothing rendered-relevant has changed since the previous run. */
export async function withMtimeCache(
  files: readonly string[],
  cwd: string,
  stateFile: string,
  render: () => Promise<Issue[]>,
): Promise<Issue[]> {
  const fingerprint = await boardMtimeFingerprint(files, cwd)
  const cached = await loadCachedRun(stateFile)
  if (cached?.fingerprint === fingerprint) return cached.issues
  const issues = await render()
  await saveCachedRun(stateFile, fingerprint, issues)
  return issues
}

async function gitList(cwd: string, args: readonly string[]): Promise<string[]> {
  // stderr: "ignore" so git errors don't leak into the async-rewake system
  // reminder. `new Response(stream).text()` is Web-standard and fully typed
  // (unlike the now-deprecated `Bun.readableStreamToText`).
  const proc = Bun.spawn(["git", ...args], { cwd, stdout: "pipe", stderr: "ignore" })
  const stdout = await new Response(proc.stdout).text()
  const code = await proc.exited
  return code === 0 ? stdout.split("\n").map(s => s.trim()).filter(Boolean) : []
}

const BOARD_SOURCE_PATHSPECS = ["boards/tscircuit", "imports"] as const

function hasChangedOrMissingImport(graph: ImportGraph, changedFiles: ReadonlySet<string>): boolean {
  return graph.unresolvable.length > 0 || graph.files.some(file => changedFiles.has(file))
}

export async function changedBoards(cwd: string): Promise<string[]> {
  const [modified, untracked] = await Promise.all([
    gitList(cwd, ["diff", "--name-only", "HEAD", "--", ...BOARD_SOURCE_PATHSPECS]),
    gitList(cwd, ["ls-files", "--others", "--exclude-standard", "--", ...BOARD_SOURCE_PATHSPECS]),
  ])
  const changedFiles = new Set([...modified, ...untracked])
  if (changedFiles.size === 0) return []
  const boards = await allBoards(cwd)
  return boards.filter(board => hasChangedOrMissingImport(collectImportGraph(cwd, relative(cwd, board)), changedFiles))
}

export async function allBoards(cwd: string): Promise<string[]> {
  const out: string[] = []
  for await (const absPath of new Glob("boards/tscircuit/*.circuit.tsx").scan({ cwd, absolute: true, onlyFiles: true })) {
    out.push(absPath)
  }
  return out
}
