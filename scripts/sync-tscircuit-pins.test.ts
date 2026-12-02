import { describe, expect, test } from "bun:test"
import {
  applyMoves,
  declaredButNotPinned,
  familyVersionOf,
  planMoves,
  releasePins,
  type ReleaseManifest,
} from "./sync-tscircuit-pins.ts"

const release: ReleaseManifest = {
  version: "0.0.3308",
  dependencies: {
    "@tscircuit/core": "^0.0.2499",
    "@tscircuit/cli": "^0.1.2499",
    "@tscircuit/alphabet": "0.0.25",
    "circuit-json": "0.0.570",
    "circuit-to-svg": "^0.0.480",
    "@tscircuit/math-utils": "~0.0.39",
    react: "^19.1.0",
    zod: "^3.25.67",
  },
}

const manifestText = `{
  "name": "board",
  "keywords": ["tscircuit", "pcb"],
  "dependencies": {
    "@tscircuit/alphabet": "0.0.25",
    "@tscircuit/cli": "0.1.2490",
    "@tscircuit/core": "0.0.2491",
    "circuit-json": "0.0.564",
    "tscircuit": "0.0.3303"
  },
  "devDependencies": {
    "circuit-to-svg": "0.0.473",
    "@tscircuit/math-utils": "0.0.39",
    "react": "^19.2.5",
    "zod": "3.25.76"
  }
}
`

describe("familyVersionOf", () => {
  test("reads an exact version, with or without =", () => {
    expect(familyVersionOf("0.0.564")).toBe("0.0.564")
    expect(familyVersionOf("=1.2.3")).toBe("1.2.3")
    expect(familyVersionOf("1.0.0-beta.2")).toBe("1.0.0-beta.2")
  })

  test("reads the version under a caret or tilde below 1.0", () => {
    expect(familyVersionOf("^0.0.2491")).toBe("0.0.2491")
    expect(familyVersionOf("^0.1.2490")).toBe("0.1.2490")
    expect(familyVersionOf("~0.0.53")).toBe("0.0.53")
  })

  test("rejects a range at 1.0 or above and every other range", () => {
    for (const spec of ["^2.6.2", "~19.1.0", ">=1.0.0", "*", "latest", "^0.0.3-beta"]) {
      expect(familyVersionOf(spec)).toBeUndefined()
    }
  })
})

describe("releasePins", () => {
  test("holds the umbrella's own version and only the packages it pins to one version", () => {
    expect(Object.fromEntries(releasePins(release))).toEqual({
      tscircuit: "0.0.3308",
      "@tscircuit/core": "0.0.2499",
      "@tscircuit/cli": "0.1.2499",
      "@tscircuit/alphabet": "0.0.25",
      "circuit-json": "0.0.570",
      "circuit-to-svg": "0.0.480",
      "@tscircuit/math-utils": "0.0.39",
    })
  })
})

describe("declaredButNotPinned", () => {
  test("names the declared packages the release names only as a range at 1.0 or above", () => {
    expect(declaredButNotPinned(JSON.parse(manifestText), release)).toEqual(["react", "zod"])
  })
})

describe("planMoves", () => {
  const moves = planMoves(JSON.parse(manifestText), releasePins(release))

  test("moves every declared package the release pins, across both dependency groups", () => {
    expect(moves).toEqual([
      { name: "circuit-to-svg", from: "0.0.473", to: "0.0.480" },
      { name: "@tscircuit/cli", from: "0.1.2490", to: "0.1.2499" },
      { name: "@tscircuit/core", from: "0.0.2491", to: "0.0.2499" },
      { name: "circuit-json", from: "0.0.564", to: "0.0.570" },
      { name: "tscircuit", from: "0.0.3303", to: "0.0.3308" },
    ])
  })

  test("leaves packages the release names as a range at 1.0 or above, and packages already at the pin", () => {
    const moved = new Set(moves.map((move) => move.name))
    for (const name of ["@tscircuit/math-utils", "react", "zod", "@tscircuit/alphabet"]) expect(moved.has(name)).toBe(false)
  })

  test("reports no move when the pins already match", () => {
    expect(planMoves({ dependencies: { tscircuit: "0.0.3308" } }, releasePins(release))).toEqual([])
  })
})

describe("applyMoves", () => {
  const moves = planMoves(JSON.parse(manifestText), releasePins(release))

  test("rewrites only the moved versions and keeps the rest of the text as it was", () => {
    const written = applyMoves(manifestText, moves)
    expect(written).toBe(
      manifestText
        .replace('"circuit-to-svg": "0.0.473"', '"circuit-to-svg": "0.0.480"')
        .replace('"@tscircuit/cli": "0.1.2490"', '"@tscircuit/cli": "0.1.2499"')
        .replace('"@tscircuit/core": "0.0.2491"', '"@tscircuit/core": "0.0.2499"')
        .replace('"circuit-json": "0.0.564"', '"circuit-json": "0.0.570"')
        .replace('"tscircuit": "0.0.3303"', '"tscircuit": "0.0.3308"'),
    )
  })

  test("refuses a move whose current version the text does not declare", () => {
    expect(() => applyMoves(manifestText, [{ name: "circuit-json", from: "0.0.1", to: "0.0.2" }])).toThrow()
  })
})
