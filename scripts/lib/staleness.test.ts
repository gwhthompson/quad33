import { afterEach, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, unlinkSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import {
  buildManifestRel,
  checkBuildEdge,
  checkExportEdge,
  checkStaleness,
  circuitJsonRel,
  collectImportGraph,
  snapshotBuildInputs,
  writeBuildManifest,
  writeExportManifest,
  type BuildManifest,
} from "./staleness"

// A miniature of the real tree: a board entry that imports a shared boards/ module AND a
// JLC part from imports/ (the blind spot the mtime gate never watched), plus a bare
// specifier that must be recorded-not-hashed.
const BOARD = "disc-adapter"
const dirs: string[] = []

function w(root: string, rel: string, body: string) {
  mkdirSync(dirname(join(root, rel)), { recursive: true })
  writeFileSync(join(root, rel), body)
}

function makeProject(): string {
  const root = mkdtempSync(join(tmpdir(), "staleness-"))
  dirs.push(root)
  w(root, "package.json", JSON.stringify({
    dependencies: { tscircuit: "^0.0.2003" },
    devDependencies: { typescript: "^5.0.0" },
    patchedDependencies: { "some-package@1.0.0": "patches/x.patch" },
  }))
  w(root, "tscircuit.config.json", `{ "mainEntrypoint": "boards/tscircuit/${BOARD}.circuit.tsx" }`)
  w(root, `boards/tscircuit/${BOARD}.circuit.tsx`,
    `import { OUTLINE } from "./outlines"\nimport { Part } from "../../imports/PART"\nimport { sel } from "tscircuit"\nexport const Board = () => [OUTLINE, Part, sel]\n`)
  w(root, "boards/tscircuit/outlines.ts", `export const OUTLINE = [[0, 0]]\n`)
  w(root, "boards/tscircuit/unused.ts", `export const NOT_AN_INPUT = 1\n`)
  w(root, "imports/PART.tsx", `export const Part = () => null\n`)
  return root
}

/** Stand-in for `bun run build:board <board>`: write circuit.json, then record the manifest. */
function build(root: string, content = "CIRCUIT-V1") {
  w(root, circuitJsonRel(BOARD), content)
  writeBuildManifest({ projectRoot: root, board: BOARD })
}

/** Stand-in for `bun run export:gerbers <board>`: write fab artifacts, then record the manifest. */
function exportFab(root: string) {
  w(root, `dist/fab/${BOARD}/fab.circuit.json`, readFileSync(join(root, circuitJsonRel(BOARD)), "utf8"))
  w(root, `dist/fab/${BOARD}/${BOARD}-F_Cu.gbr`, "G04 copper*\nM02*")
  w(root, `dist/fab/${BOARD}.zip`, "PK-fake-zip")
  writeExportManifest({ projectRoot: root, board: BOARD, extraOutputRels: [`dist/fab/${BOARD}.zip`] })
}

const hardMessages = (root: string) => checkBuildEdge(root, BOARD).hard.join(" | ")

afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe("collectImportGraph", () => {
  test("walks relative imports transitively and keeps bare specifiers out of the hash set", () => {
    const root = makeProject()
    const g = collectImportGraph(root, `boards/tscircuit/${BOARD}.circuit.tsx`)
    expect(g.files).toEqual([
      `boards/tscircuit/${BOARD}.circuit.tsx`,
      "boards/tscircuit/outlines.ts",
      "imports/PART.tsx",
    ])
    expect(g.unresolved).toEqual(["tscircuit"])
    expect(g.unresolvable).toEqual([])
    // a file that exists but nothing imports is not an input
    expect(g.files).not.toContain("boards/tscircuit/unused.ts")
  })

  test("a specifier inside a doc comment is NOT an import", () => {
    const root = makeProject()
    // The live shape: a module documenting how a BOARD imports it. Written from
    // the board's directory, so it cannot resolve from the module's own — and
    // before the comment strip it was reported as an unresolvable import.
    w(root, "boards/tscircuit/helper.ts", [
      "/**", " * Use it from a board like this:", " *",
      ' *   import { X } from "./helper"', " */",
      'import { outline } from "./outlines"',
      "export const X = outline",
      '// import { Dead } from "./never-existed"',
    ].join("\n"))
    w(root, `boards/tscircuit/${BOARD}.circuit.tsx`, `import { X } from "./helper"\nexport const Board = () => X\n`)
    const g = collectImportGraph(root, `boards/tscircuit/${BOARD}.circuit.tsx`)
    expect(g.unresolvable).toEqual([])
    expect(g.files).toContain("boards/tscircuit/helper.ts")
    expect(g.files).toContain("boards/tscircuit/outlines.ts") // real imports still walked
  })

  test("a // inside a string literal is not treated as a comment", () => {
    const root = makeProject()
    w(root, `boards/tscircuit/${BOARD}.circuit.tsx`, [
      'const DOCS = "https://example.com/a"',
      'import { outline } from "./outlines"',
      "export const Board = () => [DOCS, outline]",
    ].join("\n"))
    const g = collectImportGraph(root, `boards/tscircuit/${BOARD}.circuit.tsx`)
    expect(g.files).toContain("boards/tscircuit/outlines.ts")
    expect(g.unresolvable).toEqual([])
  })

  test("records relative specifiers that resolve to nothing", () => {
    const root = makeProject()
    w(root, `boards/tscircuit/${BOARD}.circuit.tsx`, `import { X } from "./gone"\nexport const Board = () => X\n`)
    const g = collectImportGraph(root, `boards/tscircuit/${BOARD}.circuit.tsx`)
    expect(g.unresolvable).toEqual([`boards/tscircuit/${BOARD}.circuit.tsx → ./gone`])
  })
})

describe("build edge (hard)", () => {
  test("fresh build is clean, and the manifest covers imports/*.tsx", () => {
    const root = makeProject()
    build(root)
    expect(checkBuildEdge(root, BOARD).hard).toEqual([])
    const m = JSON.parse(readFileSync(join(root, buildManifestRel(BOARD)), "utf8")) as BuildManifest
    expect(Object.keys(m.inputs).sort()).toEqual([
      `boards/tscircuit/${BOARD}.circuit.tsx`,
      "boards/tscircuit/outlines.ts",
      "imports/PART.tsx",
      "tscircuit.config.json",
    ])
    expect(m.toolchain).toMatchObject({ "dependencies:tscircuit": "^0.0.2003" })
    expect(m.toolchain["devDependencies:typescript"]).toBeUndefined()
  })

  test("a board source edited after the build is stale", () => {
    const root = makeProject()
    build(root)
    w(root, `boards/tscircuit/${BOARD}.circuit.tsx`,
      `import { OUTLINE } from "./outlines"\nimport { Part } from "../../imports/PART"\nimport { sel } from "tscircuit"\nexport const Board = () => [OUTLINE, Part, sel, 1]\n`)
    expect(hardMessages(root)).toContain(`source changed since the build: boards/tscircuit/${BOARD}.circuit.tsx`)
  })

  test("an imports/*.tsx edit is stale (the mtime gate's blind spot)", () => {
    const root = makeProject()
    build(root)
    w(root, "imports/PART.tsx", `export const Part = () => "swapped part"\n`)
    expect(hardMessages(root)).toContain("source changed since the build: imports/PART.tsx")
  })

  test("a shared boards/ module edit is stale", () => {
    const root = makeProject()
    build(root)
    w(root, "boards/tscircuit/outlines.ts", `export const OUTLINE = [[0, 1]]\n`)
    expect(hardMessages(root)).toContain("source changed since the build: boards/tscircuit/outlines.ts")
  })

  test("tscircuit.config.json is a build input", () => {
    const root = makeProject()
    build(root)
    w(root, "tscircuit.config.json", `{ "mainEntrypoint": "boards/tscircuit/amplifier.circuit.tsx" }`)
    expect(hardMessages(root)).toContain("source changed since the build: tscircuit.config.json")
  })

  test("an import added since the build is stale even though every recorded hash matches", () => {
    const root = makeProject()
    build(root)
    w(root, "boards/tscircuit/late.ts", `export const LATE = 2\n`)
    const src = readFileSync(join(root, `boards/tscircuit/${BOARD}.circuit.tsx`), "utf8")
    w(root, `boards/tscircuit/${BOARD}.circuit.tsx`, `import { LATE } from "./late"\n${src}`)
    const hard = hardMessages(root)
    expect(hard).toContain("build input added since the build: boards/tscircuit/late.ts")
  })

  test("a deleted input is stale", () => {
    const root = makeProject()
    build(root)
    unlinkSync(join(root, "imports/PART.tsx"))
    expect(hardMessages(root)).toContain("build input gone since the build: imports/PART.tsx")
  })

  test("missing manifest fails with the rebuild command", () => {
    const root = makeProject()
    w(root, circuitJsonRel(BOARD), "CIRCUIT-V1") // built by a raw `tscircuit-cli build`
    expect(hardMessages(root)).toContain(`rebuild: bun run build:board ${BOARD}`)
  })

  test("circuit.json rewritten without a manifest update is stale", () => {
    const root = makeProject()
    build(root)
    w(root, circuitJsonRel(BOARD), "CIRCUIT-V2-from-a-raw-cli-build")
    expect(hardMessages(root)).toContain("does not match its build-manifest")
  })

  test("missing circuit.json is stale", () => {
    const root = makeProject()
    build(root)
    unlinkSync(join(root, circuitJsonRel(BOARD)))
    expect(hardMessages(root)).toContain("MISSING")
  })

  test("a source edited WHILE the build runs reads as stale, not as fresh", () => {
    const root = makeProject()
    // build:board snapshots input hashes before spawning tsci; the edit lands mid-build.
    const preInputs = snapshotBuildInputs({ projectRoot: root, board: BOARD })
    w(root, "boards/tscircuit/outlines.ts", `export const OUTLINE = [[9, 9]] // landed mid-build\n`)
    w(root, circuitJsonRel(BOARD), "CIRCUIT-V1")
    writeBuildManifest({ projectRoot: root, board: BOARD, inputs: preInputs })
    expect(hardMessages(root)).toContain("source changed since the build: boards/tscircuit/outlines.ts")
  })

  test("a dependency bump is soft, not hard", () => {
    const root = makeProject()
    build(root)
    w(root, "package.json", JSON.stringify({ dependencies: { tscircuit: "^0.0.2004" } }))
    const r = checkBuildEdge(root, BOARD)
    expect(r.hard).toEqual([])
    expect(r.soft.join(" ")).toContain("toolchain drift since build: dependencies:tscircuit ^0.0.2003 → ^0.0.2004")
  })
})

describe("export edge", () => {
  test("fresh export is clean and records the zip digest", () => {
    const root = makeProject()
    build(root)
    exportFab(root)
    expect(checkExportEdge(root, BOARD)).toEqual([])
    const m = JSON.parse(readFileSync(join(root, `dist/fab/${BOARD}/export-manifest.json`), "utf8"))
    expect(Object.keys(m.outputs)).toContain(`dist/fab/${BOARD}.zip`)
    expect(Object.keys(m.inputs)).toEqual([circuitJsonRel(BOARD)])
  })

  test("a rebuild after the export makes dist/fab stale", () => {
    const root = makeProject()
    build(root)
    exportFab(root)
    build(root, "CIRCUIT-V2")
    expect(checkExportEdge(root, BOARD).join(" ")).toContain("was exported from a different")
  })

  test("a fab artifact edited or deleted after the export is reported", () => {
    const root = makeProject()
    build(root)
    exportFab(root)
    w(root, `dist/fab/${BOARD}/${BOARD}-F_Cu.gbr`, "G04 tampered*\nM02*")
    unlinkSync(join(root, `dist/fab/${BOARD}.zip`))
    const msgs = checkExportEdge(root, BOARD).join(" ")
    expect(msgs).toContain(`fab artifact modified since export: dist/fab/${BOARD}/${BOARD}-F_Cu.gbr`)
    expect(msgs).toContain(`fab artifact missing since export: dist/fab/${BOARD}.zip`)
  })
})

describe("checkStaleness policy", () => {
  test("export staleness is soft by default and hard under --strict", () => {
    const root = makeProject()
    build(root)
    exportFab(root)
    build(root, "CIRCUIT-V2")
    const loose = checkStaleness({ projectRoot: root, boards: [BOARD] })
    expect(loose.hard).toEqual([])
    expect(loose.soft.some((i) => i.edge === "export")).toBe(true)
    const strict = checkStaleness({ projectRoot: root, boards: [BOARD], strict: true })
    expect(strict.hard.some((i) => i.edge === "export")).toBe(true)
  })

  test("REGRESSION 2026-07-26: export-without-rebuild cannot mask an edited source", () => {
    const root = makeProject()
    build(root)
    exportFab(root)
    // Edit a source, then re-run ONLY the export. Every dist mtime is now newer than
    // every source mtime — the exact state that defeated the mtime gate.
    w(root, "imports/PART.tsx", `export const Part = () => "edited after the build"\n`)
    exportFab(root)
    const r = checkStaleness({ projectRoot: root, boards: [BOARD] })
    expect(r.hard.map((i) => i.message).join(" ")).toContain("source changed since the build: imports/PART.tsx")
    expect(r.hard[0].edge).toBe("build")
  })

  test("derived artifacts (panel) never hard-fail unless strict", () => {
    const root = makeProject()
    build(root)
    exportFab(root)
    const r = checkStaleness({ projectRoot: root, boards: [BOARD], derived: ["panel"] })
    expect(r.hard).toEqual([])
    expect(r.soft.some((i) => i.board === "panel")).toBe(true)
    const strict = checkStaleness({ projectRoot: root, boards: [BOARD], derived: ["panel"], strict: true })
    expect(strict.hard.some((i) => i.board === "panel")).toBe(true)
  })
})

// ───── real-repo coverage pin: the silk/copper-mark modules ARE tracked ──────
// Why this exists: every board manifest records "2 unresolvable import(s):
// boards/tscircuit/silk/copper-mark.tsx → ./silk/copper-mark, → …-windows",
// which reads like the fleet-identity modules are outside the staleness gate.
// They are not. Those two specifiers are lines 52-53 of a USAGE-EXAMPLE DOC
// COMMENT in copper-mark.tsx, written from a BOARD's point of view; SPEC_RE
// scans comments, and from the module's own directory "./silk/copper-mark"
// would be silk/silk/copper-mark, which does not exist. The identical
// specifier text resolves fine from its real importer (amplifier.circuit.tsx
// :119), which is why editing copper-mark-windows.ts correctly tripped the
// gate on 2026-08-12 while the note kept appearing.
// If the doc comment is ever rewritten to be resolvable (post-r6: it is an
// export-manifest input, so touching it forces a fleet re-export), this test
// tightens to `toEqual([])` — it should not simply be deleted.
describe("real repo: fleet-identity modules are inside the import graph", () => {
  const REPO = join(import.meta.dir, "..", "..")
  const g = collectImportGraph(REPO, "boards/tscircuit/amplifier.circuit.tsx")

  test("every silk and lettering module the marks depend on is a tracked input", () => {
    for (const m of [
      "silk/copper-mark.tsx", "silk/copper-mark-windows.ts", "silk/copper-mark-geometry.ts",
      "silk/lettering-geometry.ts", "silk/lettering-text.tsx", "silk/lettering-glyphs.gen.ts",
      "silk/sizes.ts",
    ]) expect(g.files).toContain(`boards/tscircuit/${m}`)
  })

  test("nothing is unresolvable — the doc-comment examples are no longer read as imports", () => {
    expect(g.unresolvable).toEqual([])
  })
})
