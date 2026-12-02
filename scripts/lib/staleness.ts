#!/usr/bin/env bun
/**
 * Content-hash staleness manifests — the artifact-freshness chain.
 *
 *   boards/**.tsx + imports/**.tsx  --build-->  dist/boards/tscircuit/<board>/circuit.json
 *                                   --export-->  dist/fab/<board>/{*.gbr,*.drl,fab.circuit.json,zip}
 *
 * Each hop records the sha256 of everything it consumed, so freshness is proved by
 * CONTENT, never by mtime:
 *   · build  → dist/boards/tscircuit/<board>/build-manifest.json   (build-board.ts / build-panel.ts)
 *   · export → dist/fab/<board>/export-manifest.json               (export-gerbers.ts)
 *
 * Why content and not mtime (live incident, 2026-07-26): an `export:gerbers` run WITHOUT a
 * rebuild refreshed dist mtimes and defeated the mtime gate — one check:fab run verified stale
 * geometry before it was caught. mtime also only ever watched `boards/tscircuit/**`, so the 26
 * `imports/*.tsx` JLC part definitions were not inputs at all. Here the input set is the
 * board's transitive local import graph, so `imports/*.tsx` (and anything else ever imported)
 * is covered by construction rather than by a hand-maintained list.
 *
 * CLI:  bun run scripts/lib/staleness.ts [--strict] [--json]
 *       --strict also hard-fails the build→export edge (use before uploading dist/fab).
 */
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"
import { BOARD_NAMES } from "./boards.ts"

export const MANIFEST_SCHEMA = 1
export const BUILD_MANIFEST_NAME = "build-manifest.json"
export const EXPORT_MANIFEST_NAME = "export-manifest.json"

/** Inputs every board build consumes regardless of its import graph. */
export const GLOBAL_BUILD_INPUTS = ["tscircuit.config.json", "tscircuit.config.ts"] as const

export type HashMap = Record<string, string>

export type BuildManifest = {
  schema: number
  kind: "build"
  board: string
  generatedAt: string
  entry: string
  /** repo-relative path → sha256 of every source the build consumed */
  inputs: HashMap
  /** bare specifiers (node_modules) — recorded for the record, not hashed */
  unresolved: string[]
  /** relative specifiers that would not resolve to a file (should be empty) */
  unresolvable: string[]
  /** geometry-affecting package versions — compared softly */
  toolchain: HashMap
  output: { path: string; sha256: string }
  buildArgs: string[]
}

export type ExportManifest = {
  schema: number
  kind: "export"
  board: string
  generatedAt: string
  /** repo-relative path → sha256 of each circuit.json consumed */
  inputs: HashMap
  /** repo-relative path → sha256 of every file written (gerbers, drills, fab json, zip) */
  outputs: HashMap
}

export type Issue = {
  board: string
  edge: "build" | "export" | "toolchain"
  message: string
}

export type StalenessReport = {
  hard: Issue[]
  soft: Issue[]
  boardsChecked: string[]
}

// ------------------------------------------------------------------ hashing
export const sha256 = (data: string | Uint8Array): string =>
  createHash("sha256").update(data).digest("hex")

/** sha256 of a file, or null if it does not exist / is not a file. */
export function sha256File(abs: string): string | null {
  try {
    if (!statSync(abs).isFile()) return null
  } catch {
    return null
  }
  return sha256(readFileSync(abs))
}

export function hashRelPaths(projectRoot: string, rels: string[]): HashMap {
  const out: HashMap = {}
  for (const rel of [...new Set(rels)].sort()) {
    const h = sha256File(join(projectRoot, rel))
    if (h) out[rel] = h
  }
  return out
}

// ------------------------------------------------------------ import graph
/** `from "x"`, `import "x"`, `import("x")`, `require("x")` — enough for the board
 *  sources, which contain no dynamic/computed imports (verified by grep, 2026-07-27). */
const SPEC_RE = /(?:\bfrom\s*|\bimport\s*|\brequire\s*\(\s*|\bimport\s*\(\s*)["']([^"']+)["']/g

/**
 * Blank out `//` line and block comments, preserving offsets, string literals
 * and line count. SPEC_RE is a regex, not a parser, so without this it reads
 * USAGE EXAMPLES in doc comments as real imports: every board manifest recorded
 * "2 unresolvable import(s)" from the example block at silk/copper-mark.tsx:50-51,
 * whose `"./silk/copper-mark"` is written from a BOARD's directory and so cannot
 * resolve from the module's own. That false report cost two investigations by
 * looking exactly like a coverage hole over the fleet-identity modules (it was
 * not one — those files were tracked all along, via their real importers).
 *
 * Comments are replaced by spaces rather than removed so byte offsets and line
 * numbers still line up with the source, and it walks strings first so a "//"
 * inside a URL literal is never mistaken for a comment. Blanking cannot LOSE a
 * real import: only text a JS parser would also treat as a comment is dropped.
 */
function stripComments(src: string): string {
  let out = ""
  for (let i = 0; i < src.length; ) {
    const c = src[i]!
    if (c === '"' || c === "'" || c === "`") {
      out += c
      for (i++; i < src.length; ) {
        if (src[i] === "\\") { out += src[i]! + (src[i + 1] ?? ""); i += 2; continue }
        out += src[i]!
        if (src[i++] === c) break
      }
    } else if (c === "/" && src[i + 1] === "/") {
      for (; i < src.length && src[i] !== "\n"; i++) out += " "
    } else if (c === "/" && src[i + 1] === "*") {
      out += "  "
      for (i += 2; i < src.length && !(src[i] === "*" && src[i + 1] === "/"); i++) out += src[i] === "\n" ? "\n" : " "
      if (i < src.length) { out += "  "; i += 2 }
    } else { out += c; i++ }
  }
  return out
}

/** tsconfig has allowImportingTsExtensions, so "" (spec already carries its extension)
 *  is a legitimate candidate and must be probed first. */
const EXT_CANDIDATES = ["", ".tsx", ".ts", ".json", "/index.tsx", "/index.ts"]

function resolveRelative(spec: string, fromFile: string): string | null {
  const base = resolve(dirname(fromFile), spec)
  for (const ext of EXT_CANDIDATES) {
    const cand = base + ext
    try {
      if (statSync(cand).isFile()) return cand
    } catch {
      /* next candidate */
    }
  }
  return null
}

export type ImportGraph = {
  /** repo-relative, sorted — the entry plus every locally-resolvable import, transitively */
  files: string[]
  /** bare specifiers encountered (node_modules) */
  unresolved: string[]
  /** "<file> → <spec>" for relative specifiers that resolved to nothing */
  unresolvable: string[]
}

export function collectImportGraph(projectRoot: string, entryRel: string): ImportGraph {
  const files = new Set<string>()
  const unresolved = new Set<string>()
  const unresolvable = new Set<string>()
  const stack = [join(projectRoot, entryRel)]

  while (stack.length > 0) {
    const abs = stack.pop() as string
    if (files.has(abs)) continue
    if (sha256File(abs) === null) {
      unresolvable.add(`${relative(projectRoot, abs)} (missing)`)
      continue
    }
    files.add(abs)
    if (abs.endsWith(".json")) continue
    for (const m of stripComments(readFileSync(abs, "utf8")).matchAll(SPEC_RE)) {
      const spec = m[1]
      if (!spec.startsWith(".")) {
        unresolved.add(spec)
        continue
      }
      const target = resolveRelative(spec, abs)
      if (target) stack.push(target)
      else unresolvable.add(`${relative(projectRoot, abs)} → ${spec}`)
    }
  }

  return {
    files: [...files].map((f) => relative(projectRoot, f)).sort(),
    unresolved: [...unresolved].sort(),
    unresolvable: [...unresolvable].sort(),
  }
}

// ------------------------------------------------------------------- paths
export const boardEntryRel = (board: string) => join("boards", "tscircuit", `${board}.circuit.tsx`)
export const circuitJsonRel = (board: string) => join("dist", "boards", "tscircuit", board, "circuit.json")
export const buildManifestRel = (board: string) => join("dist", "boards", "tscircuit", board, BUILD_MANIFEST_NAME)
export const fabDirRel = (board: string) => join("dist", "fab", board)
export const exportManifestRel = (board: string) => join(fabDirRel(board), EXPORT_MANIFEST_NAME)
/** Post-CAM as-fabricated circuit json — what the gates grade, and what the panel merges. */
export const fabCircuitJsonRel = (board: string) => join(fabDirRel(board), "fab.circuit.json")

/** Geometry-affecting package versions (runtime deps + patched deps). devDependencies are
 *  deliberately excluded: a test/tooling bump must not mark five boards stale. */
export function toolchainOf(projectRoot: string): HashMap {
  const out: HashMap = {}
  try {
    const pkg = JSON.parse(readFileSync(join(projectRoot, "package.json"), "utf8"))
    for (const group of ["dependencies", "patchedDependencies"]) {
      for (const [name, version] of Object.entries(pkg[group] ?? {})) {
        out[`${group}:${name}`] = String(version)
      }
    }
  } catch {
    /* no package.json → empty toolchain, compared softly anyway */
  }
  return out
}

function writeJson(abs: string, value: unknown): void {
  mkdirSync(dirname(abs), { recursive: true })
  writeFileSync(abs, `${JSON.stringify(value, null, 2)}\n`)
}

export function readManifest<T>(abs: string): T | null {
  try {
    return JSON.parse(readFileSync(abs, "utf8")) as T
  } catch {
    return null
  }
}

// ----------------------------------------------------------------- writers
/**
 * Record what a build consumed. Call AFTER the build has written circuit.json —
 * the manifest hashes that output too, so a later raw `tscircuit-cli build`
 * (which writes no manifest) is detected rather than silently trusted.
 *
 * `entryRel` defaults to the board's .circuit.tsx; the panel passes panel-spec.ts
 * plus `extraInputRels` (the per-board circuit.jsons it merged).
 */
export function snapshotBuildInputs(opts: {
  projectRoot: string
  board: string
  entryRel?: string
  extraInputRels?: string[]
}): HashMap {
  const entry = opts.entryRel ?? boardEntryRel(opts.board)
  const graph = collectImportGraph(opts.projectRoot, entry)
  return hashRelPaths(opts.projectRoot, [...graph.files, ...GLOBAL_BUILD_INPUTS, ...(opts.extraInputRels ?? [])])
}

export function writeBuildManifest(opts: {
  projectRoot: string
  board: string
  entryRel?: string
  extraInputRels?: string[]
  buildArgs?: string[]
  /** hashes snapshotted BEFORE the build started (see snapshotBuildInputs). Recording the
   *  pre-build state means a source edited mid-build reads as stale — the safe direction —
   *  instead of being certified by a post-build re-read. */
  inputs?: HashMap
}): string {
  const { projectRoot, board } = opts
  const entry = opts.entryRel ?? boardEntryRel(board)
  const graph = collectImportGraph(projectRoot, entry)
  const inputRels = [...graph.files, ...GLOBAL_BUILD_INPUTS, ...(opts.extraInputRels ?? [])]
  const outRel = circuitJsonRel(board)
  const manifest: BuildManifest = {
    schema: MANIFEST_SCHEMA,
    kind: "build",
    board,
    generatedAt: new Date().toISOString(),
    entry,
    // pre-build snapshot when the caller has one; otherwise read now. Keys are pinned to the
    // input set as it stands after the build, so an import removed mid-build is not carried.
    inputs: opts.inputs
      ? Object.fromEntries(inputRels.filter((r) => opts.inputs?.[r] !== undefined).sort().map((r) => [r, opts.inputs![r]]))
      : hashRelPaths(projectRoot, inputRels),
    unresolved: graph.unresolved,
    unresolvable: graph.unresolvable,
    toolchain: toolchainOf(projectRoot),
    output: { path: outRel, sha256: sha256File(join(projectRoot, outRel)) ?? "" },
    buildArgs: opts.buildArgs ?? [],
  }
  const abs = join(projectRoot, buildManifestRel(board))
  writeJson(abs, manifest)
  return abs
}

/** Record what an export consumed and produced. Call after the fab directory is fully written. */
export function writeExportManifest(opts: {
  projectRoot: string
  board: string
  /** circuit.json consumed — defaults to this board's dist build */
  sourceRel?: string
  /** extra emitted files outside the fab dir (the zip) */
  extraOutputRels?: string[]
}): string {
  const { projectRoot, board } = opts
  const outDir = fabDirRel(board)
  let emitted: string[] = []
  try {
    emitted = readdirSync(join(projectRoot, outDir))
      .filter((f) => f !== EXPORT_MANIFEST_NAME)
      .map((f) => join(outDir, f))
  } catch {
    /* fab dir absent → empty outputs, the chain check will say so */
  }
  // CAM/exporter CODE is an input to the shipped bytes (verify-pipeline claim 2,
  // 2026-07-28, CONFIRMED — the paste rule-5 fix required a MANUAL re-export
  // because only the board circuit.json was tracked). Record the full import
  // graph of both export entry points; checkExportEdge re-hashes recorded keys,
  // so any edit to a CAM pass now marks every export stale. (A brand-new import
  // added to the graph is invisible until the next export writes a manifest —
  // same recorded-key limitation as every manifest here.)
  const camGraph = [
    ...collectImportGraph(projectRoot, "scripts/export-gerbers.ts").files,
    ...collectImportGraph(projectRoot, "scripts/export-assembly.ts").files,
  ]
  const manifest: ExportManifest = {
    schema: MANIFEST_SCHEMA,
    kind: "export",
    board,
    generatedAt: new Date().toISOString(),
    inputs: hashRelPaths(projectRoot, [...new Set([opts.sourceRel ?? circuitJsonRel(board), ...camGraph])]),
    outputs: hashRelPaths(projectRoot, [...emitted, ...(opts.extraOutputRels ?? [])]),
  }
  const abs = join(projectRoot, exportManifestRel(board))
  writeJson(abs, manifest)
  return abs
}

// ----------------------------------------------------------------- checking
function diffInputs(current: HashMap, recorded: HashMap): string[] {
  const msgs: string[] = []
  for (const [rel, hash] of Object.entries(current)) {
    if (recorded[rel] === undefined) msgs.push(`build input added since the build: ${rel}`)
    else if (recorded[rel] !== hash) msgs.push(`source changed since the build: ${rel}`)
  }
  for (const rel of Object.keys(recorded)) {
    if (current[rel] === undefined) msgs.push(`build input gone since the build: ${rel}`)
  }
  return msgs.sort()
}

/** design → build edge. The one hop check:fab never regenerates for itself, so it is hard. */
export function checkBuildEdge(projectRoot: string, board: string): { hard: string[]; soft: string[] } {
  const rebuild = `bun run build:board ${board}`
  const manifest = readManifest<BuildManifest>(join(projectRoot, buildManifestRel(board)))
  if (!manifest || manifest.kind !== "build") {
    return { hard: [`no ${buildManifestRel(board)} (or unreadable) — rebuild: ${rebuild}`], soft: [] }
  }
  if (manifest.schema !== MANIFEST_SCHEMA) {
    return { hard: [`${buildManifestRel(board)} schema ${manifest.schema} ≠ ${MANIFEST_SCHEMA} — rebuild: ${rebuild}`], soft: [] }
  }

  // Recompute the input set from the CURRENT sources: an import added since the build
  // shows up here and nowhere in the manifest, which is itself staleness.
  const graph = collectImportGraph(projectRoot, manifest.entry)
  const distExtras = Object.keys(manifest.inputs).filter((r) => r.startsWith("dist/"))
  const current = hashRelPaths(projectRoot, [...graph.files, ...GLOBAL_BUILD_INPUTS, ...distExtras])

  const hard = diffInputs(current, manifest.inputs).map((m) => `${m} — rebuild: ${rebuild}`)

  const outAbs = join(projectRoot, manifest.output.path)
  const outSha = sha256File(outAbs)
  if (outSha === null) hard.push(`${manifest.output.path} MISSING — rebuild: ${rebuild}`)
  else if (outSha !== manifest.output.sha256) {
    hard.push(
      `${manifest.output.path} does not match its build-manifest (rebuilt outside build:board, or edited) — rebuild: ${rebuild}`,
    )
  }

  const soft: string[] = []
  const toolNow = toolchainOf(projectRoot)
  for (const [k, v] of Object.entries(toolNow)) {
    if (manifest.toolchain[k] !== undefined && manifest.toolchain[k] !== v) {
      soft.push(`toolchain drift since build: ${k} ${manifest.toolchain[k]} → ${v}`)
    }
  }
  if (manifest.unresolvable.length > 0) {
    soft.push(`build recorded ${manifest.unresolvable.length} unresolvable import(s): ${manifest.unresolvable.join(", ")}`)
  }
  return { hard, soft }
}

/** build → export edge. Soft by default: check:fab stage 2 re-runs export:gerbers (and the
 *  panel merge) itself, so a stale dist/fab here is refreshed inside the same run. Hard under
 *  --strict, which is the pre-upload question ("is dist/fab what I am about to send to JLC"). */
export function checkExportEdge(projectRoot: string, board: string): string[] {
  const msgs: string[] = []
  const manifest = readManifest<ExportManifest>(join(projectRoot, exportManifestRel(board)))
  if (!manifest || manifest.kind !== "export") {
    return [`no ${exportManifestRel(board)} (or unreadable) — run: bun run export:gerbers ${board}`]
  }
  for (const [rel, sha] of Object.entries(manifest.inputs)) {
    const now = sha256File(join(projectRoot, rel))
    if (now === null) msgs.push(`exported from ${rel}, which is now missing`)
    else if (now !== sha) msgs.push(`dist/fab/${board} was exported from a different ${rel} (re-export)`)
  }
  for (const [rel, sha] of Object.entries(manifest.outputs)) {
    const now = sha256File(join(projectRoot, rel))
    if (now === null) msgs.push(`fab artifact missing since export: ${rel}`)
    else if (now !== sha) msgs.push(`fab artifact modified since export: ${rel}`)
  }
  return msgs
}

export function checkStaleness(opts: {
  projectRoot: string
  /** boards whose design→build edge is a hard requirement */
  boards: readonly string[]
  /** derived artifacts (the panel) — every edge soft, they are regenerated at export */
  derived?: readonly string[]
  /** promote the build→export edge (and derived edges) to hard */
  strict?: boolean
}): StalenessReport {
  const { projectRoot, boards, strict = false } = opts
  const derived = opts.derived ?? []
  const hard: Issue[] = []
  const soft: Issue[] = []
  const push = (bucket: Issue[], board: string, edge: Issue["edge"], msgs: string[]) => {
    for (const message of msgs) bucket.push({ board, edge, message })
  }

  for (const board of boards) {
    const build = checkBuildEdge(projectRoot, board)
    push(hard, board, "build", build.hard)
    push(soft, board, "toolchain", build.soft)
    push(strict ? hard : soft, board, "export", checkExportEdge(projectRoot, board))
  }
  for (const board of derived) {
    const build = checkBuildEdge(projectRoot, board)
    push(strict ? hard : soft, board, "build", build.hard)
    push(soft, board, "toolchain", build.soft)
    push(strict ? hard : soft, board, "export", checkExportEdge(projectRoot, board))
  }

  return { hard, soft, boardsChecked: [...boards, ...derived] }
}

export const DEFAULT_BOARDS = BOARD_NAMES
export const DEFAULT_DERIVED = ["panel"] as const

if (import.meta.main) {
  const argv = process.argv.slice(2)
  const report = checkStaleness({
    projectRoot: process.cwd(),
    boards: DEFAULT_BOARDS,
    derived: DEFAULT_DERIVED,
    strict: argv.includes("--strict"),
  })
  if (argv.includes("--json")) {
    console.log(JSON.stringify(report, null, 2))
  } else {
    for (const i of report.hard) console.error(`✗ ${i.board} [${i.edge}] ${i.message}`)
    for (const i of report.soft) console.log(`· ${i.board} [${i.edge}] ${i.message}`)
    console.log(
      report.hard.length === 0
        ? `✓ staleness: ${report.boardsChecked.length} artifact(s) content-fresh${report.soft.length ? ` (${report.soft.length} soft)` : ""}`
        : `✗ staleness: ${report.hard.length} hard, ${report.soft.length} soft`,
    )
  }
  process.exit(report.hard.length > 0 ? 1 : 0)
}
