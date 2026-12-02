#!/usr/bin/env bun
/**
 * fab-fingerprint: raw and stamp-insensitive fingerprints of fabrication zips.
 *
 *   bun run scripts/fab-fingerprint.ts [zip ...]                      print (default dist/fab/*.zip)
 *   bun run scripts/fab-fingerprint.ts [zip ...] --json <path> --set <name>     write one set
 *   bun run scripts/fab-fingerprint.ts [zip ...] --compare <path> --set <name>  exit 1 on any content difference
 *
 * The content fingerprint hashes every member, sorted by name, as its name, a NUL, and its
 * lines with the generation-stamp lines removed, so two builds of the same design compare equal
 * however far apart in time they were made.
 */
import { createHash } from "node:crypto"
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { basename, join } from "node:path"
import { parseArgs } from "node:util"
import { strFromU8, unzipSync } from "fflate"

const GENERATION_STAMP = /CreationDate|GenerationSoftware|Created by|^;\s*#@! TF\.CreationDate|^; DRILL file .* date/

export interface ArtefactFingerprint {
  sha256: string
  bytes: number
  content: string
  members: Record<string, string>
}

export type FingerprintSet = Record<string, ArtefactFingerprint>
export type FingerprintRecord = Record<string, FingerprintSet>

const sha256Hex = (data: string | Uint8Array): string => createHash("sha256").update(data).digest("hex")

const unstampedText = (member: Uint8Array): string =>
  strFromU8(member)
    .split("\n")
    .filter((line) => !GENERATION_STAMP.test(line))
    .join("\n")

export function fingerprintZip(zipBytes: Uint8Array): ArtefactFingerprint {
  const entries = unzipSync(zipBytes)
  const content = createHash("sha256")
  const members: Record<string, string> = {}
  for (const name of Object.keys(entries).sort()) {
    const text = unstampedText(entries[name]!)
    members[name] = sha256Hex(text)
    content.update(`${name}\0${text}\0`)
  }
  return { sha256: sha256Hex(zipBytes), bytes: zipBytes.byteLength, content: content.digest("hex"), members }
}

export function fingerprintZips(paths: readonly string[]): FingerprintSet {
  const set: FingerprintSet = {}
  for (const path of paths) set[basename(path)] = fingerprintZip(readFileSync(path))
  return set
}

export function contentDifferences(expected: FingerprintSet, actual: FingerprintSet): string[] {
  const differences: string[] = []
  for (const artefact of [...new Set([...Object.keys(expected), ...Object.keys(actual)])].sort()) {
    const want = expected[artefact]
    const got = actual[artefact]
    if (!want || !got) {
      differences.push(`${artefact}: present only in the ${want ? "recorded set" : "zips given"}`)
      continue
    }
    if (want.content === got.content) continue
    const changed = [...new Set([...Object.keys(want.members), ...Object.keys(got.members)])]
      .sort()
      .filter((member) => want.members[member] !== got.members[member])
      .map((member) =>
        !(member in want.members) ? `${member} (new)` : !(member in got.members) ? `${member} (missing)` : member,
      )
    differences.push(`${artefact}: content differs in ${changed.join(", ")}`)
  }
  return differences
}

const readRecord = (path: string): FingerprintRecord =>
  existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as FingerprintRecord) : {}

const defaultZips = (): string[] => {
  const fabDir = join(process.cwd(), "dist", "fab")
  return existsSync(fabDir)
    ? readdirSync(fabDir).filter((name) => name.endsWith(".zip")).sort().map((name) => join(fabDir, name))
    : []
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: { json: { type: "string" }, compare: { type: "string" }, set: { type: "string" } },
  })
  const zips = positionals.length > 0 ? positionals : defaultZips()
  if (zips.length === 0) {
    console.error("fab-fingerprint: no zips given and none in dist/fab/")
    process.exit(2)
  }
  if ((values.json || values.compare) && !values.set) {
    console.error("fab-fingerprint: --json and --compare need --set <name>")
    process.exit(2)
  }
  const set = fingerprintZips(zips)

  if (values.compare) {
    const recorded = readRecord(values.compare)[values.set!]
    if (!recorded) {
      console.error(`fab-fingerprint: no set "${values.set}" in ${values.compare}`)
      process.exit(2)
    }
    const differences = contentDifferences(recorded, set)
    for (const line of differences) console.log(line)
    console.log(
      differences.length === 0
        ? `fab-fingerprint: ${Object.keys(set).length} artefact(s) identical in content to set "${values.set}"`
        : `fab-fingerprint: ${differences.length} difference(s) against set "${values.set}"`,
    )
    process.exit(differences.length === 0 ? 0 : 1)
  }

  for (const [artefact, fingerprint] of Object.entries(set)) {
    console.log(JSON.stringify({ artefact, sha256: fingerprint.sha256, bytes: fingerprint.bytes, content: fingerprint.content }))
  }
  if (values.json) {
    const record = readRecord(values.json)
    record[values.set!] = set
    writeFileSync(values.json, `${JSON.stringify(record, null, 2)}\n`)
  }
}
