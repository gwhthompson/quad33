import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { FAB_GATES, SKIPPABLE_GATES, parseSkipRequests, skippedByRequest, summaryVerdict } from "./check-fab"

const asEntries = (args: string[]) => [...parseSkipRequests(args).entries()]

describe("parseSkipRequests", () => {
  test("no arguments skips nothing", () => {
    expect(asEntries([])).toEqual([])
  })

  test("--no-bom skips the stock gate under its own flag", () => {
    expect(asEntries(["--no-bom"])).toEqual([["check:bom", "--no-bom"]])
  })

  test("--skip takes a separate, an inline and a comma-separated value, and repeats", () => {
    expect(asEntries(["--skip", "check:citations", "--skip=check:spice-acceptance,check:amplifier-netlist"])).toEqual([
      ["check:citations", "--skip check:citations"],
      ["check:spice-acceptance", "--skip check:spice-acceptance"],
      ["check:amplifier-netlist", "--skip check:amplifier-netlist"],
    ])
  })

  test("--no-bom and --skip combine", () => {
    expect(asEntries(["--no-bom", "--skip", "check:citations"])).toEqual([
      ["check:bom", "--no-bom"],
      ["check:citations", "--skip check:citations"],
    ])
  })

  test("an unknown gate name fails and lists the valid names", () => {
    expect(() => parseSkipRequests(["--skip", "check:citation"])).toThrow(/cannot skip "check:citation".*check:citations/)
  })

  test.each(["staleness", "export:gerbers", "export:assembly"])("%s cannot be skipped", (gate) => {
    expect(() => parseSkipRequests(["--skip", gate])).toThrow(`cannot skip "${gate}"`)
  })

  test("--skip with no value fails", () => {
    expect(() => parseSkipRequests(["--skip"])).toThrow(/--skip needs a gate name/)
    expect(() => parseSkipRequests(["--skip=,"])).toThrow(/--skip needs a gate name/)
  })

  test("other arguments are left alone", () => {
    expect(asEntries(["--verbose"])).toEqual([])
  })
})

describe("skipped gates never read as a pass", () => {
  test("a skipped row is status skipped and names its flag", () => {
    const row = skippedByRequest("check:citations", "--skip check:citations")
    expect(row.status).toBe("skipped")
    expect(row.detail).toBe("not run by request (--skip check:citations)")
  })

  test("the verdict line names every skipped gate whatever the overall result", () => {
    expect(summaryVerdict("pass", [])).toBe("pass")
    expect(summaryVerdict("pass", ["check:bom", "check:citations"])).toBe("pass, 2 skipped (check:bom, check:citations, by request)")
    expect(summaryVerdict("fail", ["check:citations"])).toBe("fail, 1 skipped (check:citations, by request)")
  })
})

describe("the gate list", () => {
  test("names exactly the gates main runs, as the defect registry reads them", () => {
    const source = readFileSync(join(import.meta.dir, "check-fab.ts"), "utf8")
    const runGates = [...source.matchAll(/runCli\(\s*\n?\s*"([^"]+)"/g)].map((match) => match[1]!)
    expect(new Set([...runGates, "staleness"])).toEqual(new Set(FAB_GATES))
  })

  test("every gate but the preconditions later gates read can be skipped", () => {
    expect(SKIPPABLE_GATES.length).toBe(FAB_GATES.length - 3)
    expect(SKIPPABLE_GATES).toContain("check:bom")
    expect(SKIPPABLE_GATES).toContain("check:spice-acceptance")
  })
})
