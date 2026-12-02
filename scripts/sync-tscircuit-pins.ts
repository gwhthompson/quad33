#!/usr/bin/env bun
/**
 * sync-tscircuit-pins: set tscircuit and every tscircuit-family package to the versions a tscircuit
 * release names in its own package.json, the rule in the root CLAUDE.md, "tscircuit version".
 *
 *   bun scripts/sync-tscircuit-pins.ts [version]    the newest release, or the one given; the caller installs
 *   bun scripts/sync-tscircuit-pins.ts --check      change nothing; exit 1 if a pin differs from the installed release's
 *
 * A family package is one a manifest here declares and the release names at an exact version or at a version below 1.0;
 * it is set to exactly the version named.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { parseArgs } from "node:util"
import { z } from "zod"

export const MANIFESTS_FOLLOWING_THE_UMBRELLA = ["package.json", "tools/board-query/package.json"] as const

const UMBRELLA = "tscircuit"
const REGISTRY = "https://registry.npmjs.org"

const dependencyMap = z.record(z.string(), z.string())
const releaseManifest = z.object({ version: z.string(), dependencies: dependencyMap })
const projectManifest = z.object({
  dependencies: dependencyMap.optional(),
  devDependencies: dependencyMap.optional(),
})

export type ReleaseManifest = z.infer<typeof releaseManifest>
export type ProjectManifest = z.infer<typeof projectManifest>
export type ReleasePins = ReadonlyMap<string, string>

export interface PinMove {
  name: string
  from: string
  to: string
}

export function familyVersionOf(spec: string): string | undefined {
  return /^=?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/.exec(spec)?.[1] ?? /^[\^~](0\.\d+\.\d+)$/.exec(spec)?.[1]
}

export function releasePins(release: ReleaseManifest): ReleasePins {
  const pins = new Map<string, string>([[UMBRELLA, release.version]])
  for (const [name, spec] of Object.entries(release.dependencies)) {
    const version = familyVersionOf(spec)
    if (version !== undefined) pins.set(name, version)
  }
  return pins
}

export function declaredButNotPinned(manifest: ProjectManifest, release: ReleaseManifest): string[] {
  return Object.keys({ ...manifest.devDependencies, ...manifest.dependencies }).filter(
    (name) => name in release.dependencies && familyVersionOf(release.dependencies[name]!) === undefined,
  )
}

export function planMoves(manifest: ProjectManifest, pins: ReleasePins): PinMove[] {
  const declared = { ...manifest.devDependencies, ...manifest.dependencies }
  return Object.entries(declared).flatMap(([name, current]): PinMove[] => {
    const target = pins.get(name)
    return target !== undefined && target !== current ? [{ name, from: current, to: target }] : []
  })
}

const escapedForRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

const declaredVersions = (text: string): Record<string, string> => {
  const manifest = projectManifest.parse(JSON.parse(text))
  return { ...manifest.devDependencies, ...manifest.dependencies }
}

export function applyMoves(text: string, moves: readonly PinMove[]): string {
  let result = text
  for (const move of moves) {
    const entry = new RegExp(`("${escapedForRegExp(move.name)}"\\s*:\\s*)"${escapedForRegExp(move.from)}"`, "g")
    if (result.search(entry) === -1) throw new Error(`${move.name} is not declared at "${move.from}"`)
    result = result.replace(entry, `$1"${move.to}"`)
  }
  const expected = { ...declaredVersions(text), ...Object.fromEntries(moves.map((move) => [move.name, move.to])) }
  const written = declaredVersions(result)
  const mismatched = Object.keys(expected).filter((name) => expected[name] !== written[name])
  if (mismatched.length > 0) throw new Error(`the rewritten manifest disagrees with the plan for ${mismatched.join(", ")}`)
  return result
}

async function fetchRelease(version: string): Promise<ReleaseManifest> {
  const url = `${REGISTRY}/${UMBRELLA}/${version}`
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${url} answered ${response.status}`)
  return releaseManifest.parse(await response.json())
}

function installedRelease(root: string): ReleaseManifest {
  const path = join(root, "node_modules", UMBRELLA, "package.json")
  if (!existsSync(path)) throw new Error(`${path} is missing: run bun install first`)
  return releaseManifest.parse(JSON.parse(readFileSync(path, "utf8")))
}

function describeMoves(path: string, moves: readonly PinMove[]): string[] {
  if (moves.length === 0) return [`${path}: every family pin already matches`]
  return [`${path}:`, ...moves.map((move) => `  ${move.name} from ${move.from} to ${move.to}`)]
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: { check: { type: "boolean", default: false } },
  })
  if (values.check && positionals.length > 0) {
    console.error("sync-tscircuit-pins: --check takes no version")
    return 2
  }
  const root = process.cwd()
  const release = values.check ? installedRelease(root) : await fetchRelease(positionals[0] ?? "latest")
  const pins = releasePins(release)
  console.log(`${UMBRELLA} ${release.version} (${values.check ? "installed" : positionals[0] ? "as given" : "newest release"})`)

  let disagreements = 0
  for (const path of MANIFESTS_FOLLOWING_THE_UMBRELLA) {
    const absolute = join(root, path)
    if (!existsSync(absolute)) {
      console.log(`${path}: not in this checkout`)
      continue
    }
    const text = readFileSync(absolute, "utf8")
    const manifest = projectManifest.parse(JSON.parse(text))
    const moves = planMoves(manifest, pins)
    for (const line of describeMoves(path, moves)) console.log(line)
    const leftAlone = declaredButNotPinned(manifest, release)
    if (leftAlone.length > 0) console.log(`  named by the release as a range at 1.0 or above, so left as declared: ${leftAlone.join(", ")}`)
    disagreements += moves.length
    if (values.check || moves.length === 0) continue
    writeFileSync(absolute, applyMoves(text, moves))
  }

  if (values.check) {
    console.log(disagreements === 0 ? "every family pin matches the installed release" : `${disagreements} pin(s) disagree`)
    return disagreements === 0 ? 0 : 1
  }
  if (disagreements > 0) console.log("run bun install in each folder whose manifest moved")
  return 0
}

if (import.meta.main) {
  main().then(
    (code) => process.exit(code),
    (error: unknown) => {
      console.error(`sync-tscircuit-pins: ${error instanceof Error ? error.message : String(error)}`)
      process.exit(2)
    },
  )
}
