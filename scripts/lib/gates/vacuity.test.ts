/**
 * Vacuous-pass regression proofs (verify-pipeline claim 4, 2026-07-28 —
 * demonstrated live before the fix: `check-octilinear.ts nonexistent-board`
 * and `check-crossings.ts nonexistent-board` both exited 0 having graded
 * nothing; run-cli's "no-input" overall also exited 0).
 *
 * A gate invoked over zero gradable boards must exit 2 (harness-error), never
 * 0 — the aggregator derives pass/fail from the exit code.
 *
 * Each gate runs from an empty temporary project root, because gates write
 * their sidecar under `<cwd>/dist/`: run from the repository, the no-input run
 * replaced the real `dist/check-fabdfm-result.json` (29 Nov 2026).
 */
import { afterAll, describe, expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const repoRoot = join(import.meta.dir, "..", "..", "..")
const scratchRoot = mkdtempSync(join(tmpdir(), "vacuity-"))
afterAll(() => rmSync(scratchRoot, { recursive: true, force: true }))

const run = (script: string, ...args: string[]) =>
  spawnSync("bun", ["run", join(repoRoot, "scripts", script), ...args], {
    cwd: scratchRoot,
    encoding: "utf8",
    timeout: 60_000,
  })

describe("vacuous gate invocations exit 2, never green", () => {
  test("check-octilinear with a nonexistent board", () => {
    const r = run("check-octilinear.ts", "nonexistent-board-xyz")
    expect(r.status).toBe(2)
    expect(r.stderr).toContain("no gradable boards")
  })

  test("check-crossings with a nonexistent board", () => {
    const r = run("check-crossings.ts", "nonexistent-board-xyz")
    expect(r.status).toBe(2)
    expect(r.stderr).toContain("no gradable boards")
  })

  test("run-cli no-input (check-fabdfm --board nonexistent) ", () => {
    const r = run("check-fabdfm.ts", "--board", "nonexistent-board-xyz")
    expect(r.status).toBe(2)
    const sidecar = join(scratchRoot, "dist", "check-fabdfm-result.json")
    expect(existsSync(sidecar)).toBe(true)
    expect(JSON.parse(readFileSync(sidecar, "utf8")).overallStatus).toBe("no-input")
  })
})
