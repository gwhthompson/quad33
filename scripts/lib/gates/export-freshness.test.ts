/**
 * export-freshness.test.ts — proves the stale-fab refusal on synthetic trees.
 *
 * Deliberately NOT tested against the live repo: on 2026-07-27 every target in
 * `dist/fab` is knowingly stale (the closing re-export cures it), so a test
 * asserting "the repo is fresh" would be asserting today's accident. These
 * build their own manifests in a temp dir, exactly as writeExportManifest does.
 */
import { describe, expect, test, afterEach } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { EXPORT_MANIFEST_NAME, MANIFEST_SCHEMA, sha256 } from "../staleness"
import { checkExportFreshness, staleAllowed, ALLOW_STALE_FLAG } from "./export-freshness"

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

/** A minimal repo: one build input, one fab output, and a matching manifest. */
function makeTree(opts: { inputBody: string; outputBody: string; manifestInput?: string; manifestOutput?: string }) {
  const root = mkdtempSync(join(tmpdir(), "freshness-"))
  dirs.push(root)
  const inputRel = join("dist", "boards", "tscircuit", "b", "circuit.json")
  const outputRel = join("dist", "fab", "b", "b-F_Cu.gbr")
  mkdirSync(join(root, "dist", "boards", "tscircuit", "b"), { recursive: true })
  mkdirSync(join(root, "dist", "fab", "b"), { recursive: true })
  writeFileSync(join(root, inputRel), opts.inputBody)
  writeFileSync(join(root, outputRel), opts.outputBody)
  writeFileSync(
    join(root, "dist", "fab", "b", EXPORT_MANIFEST_NAME),
    JSON.stringify({
      schema: MANIFEST_SCHEMA,
      kind: "export",
      inputs: { [inputRel]: sha256(opts.manifestInput ?? opts.inputBody) },
      outputs: { [outputRel]: sha256(opts.manifestOutput ?? opts.outputBody) },
    }),
  )
  return root
}

describe("checkExportFreshness", () => {
  test("a matching manifest reads FRESH", () => {
    const root = makeTree({ inputBody: "design-v1", outputBody: "gerber-v1" })
    const [v] = checkExportFreshness(root, ["b"])
    expect(v!.fresh).toBe(true)
    expect(v!.messages).toEqual([])
  })

  test("the board was rebuilt after export → STALE (the F-A/panel case)", () => {
    // Manifest records the OLD design hash; the design on disk has moved on.
    const root = makeTree({ inputBody: "design-v2", outputBody: "gerber-v1", manifestInput: "design-v1" })
    const [v] = checkExportFreshness(root, ["b"])
    expect(v!.fresh).toBe(false)
    expect(v!.messages.join(" ")).toMatch(/exported from a different/)
  })

  test("a fab artifact edited after export → STALE", () => {
    const root = makeTree({ inputBody: "design-v1", outputBody: "gerber-TAMPERED", manifestOutput: "gerber-v1" })
    const [v] = checkExportFreshness(root, ["b"])
    expect(v!.fresh).toBe(false)
    expect(v!.messages.join(" ")).toMatch(/modified since export/)
  })

  test("no manifest at all → STALE, with the remedy in the message", () => {
    const root = mkdtempSync(join(tmpdir(), "freshness-"))
    dirs.push(root)
    const [v] = checkExportFreshness(root, ["b"])
    expect(v!.fresh).toBe(false)
    expect(v!.messages.join(" ")).toMatch(/export:gerbers/)
  })

  test("verdicts are per-board — one stale target does not condemn a fresh one", () => {
    const root = makeTree({ inputBody: "design-v1", outputBody: "gerber-v1" })
    const verdicts = checkExportFreshness(root, ["b", "absent"])
    expect(verdicts.map((v) => [v.board, v.fresh])).toEqual([["b", true], ["absent", false]])
  })
})

describe("staleAllowed", () => {
  test("off by default", () => {
    expect(staleAllowed([])).toBe(false)
    expect(staleAllowed(["--board", "amplifier"])).toBe(false)
  })
  test("on with the explicit flag", () => {
    expect(staleAllowed([ALLOW_STALE_FLAG])).toBe(true)
    expect(staleAllowed(["--board", "amplifier", ALLOW_STALE_FLAG])).toBe(true)
  })
  test("on with the env var, so a long-running shell can opt out once", () => {
    const prev = process.env.ALLOW_STALE_EXPORT
    try {
      process.env.ALLOW_STALE_EXPORT = "1"
      expect(staleAllowed([])).toBe(true)
      process.env.ALLOW_STALE_EXPORT = "0"
      expect(staleAllowed([])).toBe(false)
    } finally {
      if (prev === undefined) delete process.env.ALLOW_STALE_EXPORT
      else process.env.ALLOW_STALE_EXPORT = prev
    }
  })
})
