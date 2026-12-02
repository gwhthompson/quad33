/**
 * Lazy single-flight refresh trigger.
 *
 * Architectural role: the MCP server owns its cache. On the first tool call
 * after a stale check, we kick off `refresh.ts --incremental` as a detached
 * child process and return immediately. Subsequent tool calls in the same
 * process are no-ops (in-process flag). Across N concurrent MCP server
 * processes (one per Claude Code session), an `O_EXCL` lockfile ensures only
 * one refresh runs at a time.
 *
 * Why a detached child rather than in-process refresh:
 *  - The 250 K-entry attributes-LUT and the SQLite write transaction together
 *    push memory + I/O onto the path of every tool call. Detached separates
 *    them into a fresh process tree.
 *  - The detached child outlives Claude Code itself (`proc.unref()` per Bun
 *    docs: "the parent bun process will not terminate until all child
 *    processes have exited. Use proc.unref() to detach"). A user closing
 *    Claude mid-refresh still gets a fresh cache for the next session.
 *  - WAL snapshot isolation makes the refresh invisible to in-flight read
 *    handles; readers see a consistent old view, then a consistent new view
 *    on the next autocommit query after COMMIT.
 *
 * Disable with `JLC_NO_AUTO_REFRESH=1` (CI / tests).
 */

import { closeSync, openSync, statSync, unlinkSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CACHE_PATH } from "./db.ts";
import {
  INCREMENTAL_FLAG,
  LOCK_ENV_VAR,
  NO_AUTO_REFRESH_ENV_VAR,
  STALE_AGE_MS,
  STALE_LOCK_MS,
} from "../../../scripts/lib/jlc/refresh-config.ts";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REFRESH_SCRIPT = join(SCRIPT_DIR, "refresh.ts");
const CACHE_DIR = dirname(CACHE_PATH);
const LOCK_PATH = join(CACHE_DIR, ".refresh.lock");
const LOG_PATH = join(CACHE_DIR, "refresh.log");

let alreadyTried = false;

function isStale(): boolean {
  try {
    return Date.now() - statSync(CACHE_PATH).mtimeMs > STALE_AGE_MS;
  } catch {
    // Cache missing → tools serve a stub error; not our job to bootstrap.
    return false;
  }
}

function tryOpenExclusive(path: string): number | null {
  try { return openSync(path, "wx"); } catch { return null; }
}

function isLockStale(): boolean {
  try { return Date.now() - statSync(LOCK_PATH).mtimeMs >= STALE_LOCK_MS; }
  catch { return false; }
}

/**
 * Try to atomically claim `LOCK_PATH`. Returns true on success. A stale lock
 * (mtime ≥ 1 h, holding refresh has crashed) is reclaimed; concurrent claim
 * attempts at the moment of reclaim are tolerated — at worst we lose the
 * race and skip this session's refresh.
 */
function claimLock(): boolean {
  let fd = tryOpenExclusive(LOCK_PATH);
  if (fd === null && isLockStale()) {
    try { unlinkSync(LOCK_PATH); } catch { return false; }
    fd = tryOpenExclusive(LOCK_PATH);
  }
  if (fd === null) return false;
  try {
    writeSync(fd, `${process.pid}\n${new Date().toISOString()}\n`);
  } finally {
    closeSync(fd);
  }
  return true;
}

/**
 * Idempotent within the process. Safe to call from every tool handler — the
 * first call does the work, subsequent calls return immediately.
 *
 * `alreadyTried` is set ONLY when there's no point retrying this session:
 *  - Cache fresh: no spawn needed.
 *  - Spawn launched: refresh is in flight; second spawn would race the first.
 *
 * Lost-race / failed-spawn paths leave `alreadyTried` false so a later tool
 * call (after the cache goes stale again or the holding refresh exits) can
 * retry. Stat is microseconds; the cost of the extra checks is negligible.
 */
export function maybeTriggerRefresh(): void {
  if (alreadyTried || process.env[NO_AUTO_REFRESH_ENV_VAR] === "1") return;
  if (!isStale()) {
    alreadyTried = true;
    return;
  }
  if (!claimLock()) return;

  let logFd: number;
  try {
    logFd = openSync(LOG_PATH, "a");
  } catch {
    try { unlinkSync(LOCK_PATH); } catch {}
    return;
  }

  try {
    // posix_spawn dups our fd into the child synchronously — closing the
    // parent-side fd after spawn is safe. JLC_REFRESH_LOCK lets refresh.ts
    // clear the lockfile in its main()'s finally block.
    Bun.spawn({
      cmd: ["bun", "run", REFRESH_SCRIPT, INCREMENTAL_FLAG],
      stdout: logFd,
      stderr: logFd,
      stdin: "ignore",
      env: { ...process.env, [LOCK_ENV_VAR]: LOCK_PATH },
    }).unref();
    alreadyTried = true;
  } catch {
    try { unlinkSync(LOCK_PATH); } catch {}
  } finally {
    closeSync(logFd);
  }
}
