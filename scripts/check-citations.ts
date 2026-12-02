#!/usr/bin/env bun
/**
 * Gap V — Citation drift detection.
 *
 * Walks resources/design-rationale/adrs/*.md, extracts `## Citations Manifest`
 * embedded YAML block from each, and greps each cited source file for the
 * declared keywords. Fails on any claim whose declared source(s) don't
 * contain its declared keywords — exactly the failure mode that hid in
 * ADR-015 for ~9 days (citing MT-031/SLOA089 for "VGND copper fill" with
 * zero supporting hits, caught manually 2026-05-03 → ADR-021).
 *
 *   bun run check:citations               # all ADRs
 *   bun run check:citations ADR-021       # one ADR (matches by filename prefix)
 *
 * ADRs without a `## Citations Manifest` section emit a soft warning only;
 * the check doesn't require all 30 existing ADRs to have manifests on day 1.
 * The high-leverage cases are V5-era ADRs (016+) where decisions are
 * load-bearing for the current fab; rollout to those first.
 *
 * Side effect: dist/check-citations-result.json sidecar.
 *
 * Empirical anchor: Vibe Physics (Schwartz 2026-03) "fabricated to match
 * expected outputs" + this project's local incident I-11 (ADR-015). Cross-
 * modality fix per the plan's modality-cascade principle: ADR is authored
 * in prose; verification via mechanical grep against source documents (a
 * different modality from prose authoring).
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs"
import { dirname, join, relative } from "node:path"
import { parse as parseYaml } from "yaml"
import { z } from "zod/v4"
import { citationManifestSchema, citationFailureSchema, type CitationFailure } from "./schemas/citation-manifest.ts"

const projectRoot = process.cwd()
const adrsDir = join(projectRoot, "resources/design-rationale/adrs")
const distDir = join(projectRoot, "dist")
const sidecarPath = join(distDir, "check-citations-result.json")

// Matches `## Citations Manifest` heading followed by a fenced ```yaml block.
// Tolerates ATX heading (## or ###), case-insensitive, optional trailing whitespace.
const MANIFEST_REGEX = /^#{2,3}\s+Citations\s+Manifest\s*\n+```ya?ml\n([\s\S]*?)\n```/im

// --------------------------------------------------------------------- helpers
function tryReadConvertedMd(sourceFile: string): string | null {
  // If sourceFile is a .pdf, prefer the converted .md sibling.
  // Falls back to reading the file directly if no converted .md exists.
  if (sourceFile.endsWith(".pdf")) {
    const candidate = sourceFile.replace(/\.pdf$/, ".md")
    const fullCandidate = join(projectRoot, candidate)
    if (existsSync(fullCandidate)) return readFileSync(fullCandidate, "utf8")
  }
  const full = join(projectRoot, sourceFile)
  if (!existsSync(full)) return null
  // Refuse to read PDFs directly (binary; grep would be lossy)
  if (full.endsWith(".pdf")) return null
  return readFileSync(full, "utf8")
}

const argFilter = process.argv[2]   // optional ADR name filter (e.g. "ADR-021" or "ADR-021-supersession")

const adrFiles = readdirSync(adrsDir)
  .filter(n => /^ADR-\d+/.test(n) && n.endsWith(".md"))
  .filter(n => argFilter ? n.startsWith(argFilter) : true)
  .sort()

if (adrFiles.length === 0) {
  console.error(argFilter ? `no ADR matching '${argFilter}'` : "no ADRs found")
  process.exit(2)
}

const allFailures: CitationFailure[] = []
let adrsWithManifest = 0
let adrsWithoutManifest = 0
let claimsChecked = 0

for (const adrFile of adrFiles) {
  const path = join(adrsDir, adrFile)
  const text = readFileSync(path, "utf8")
  const m = text.match(MANIFEST_REGEX)
  if (!m) {
    adrsWithoutManifest++
    allFailures.push({
      adr: adrFile,
      claim: "(no manifest)",
      status: "warn-no-manifest",
      detail: "ADR has no `## Citations Manifest` section; citations cannot be verified mechanically.",
    })
    continue
  }

  const yamlBlock = m[1]
  let raw: unknown
  try { raw = parseYaml(yamlBlock) } catch (e: any) {
    allFailures.push({
      adr: adrFile,
      claim: "(parse error)",
      status: "fail",
      detail: `YAML parse error in Citations Manifest: ${e?.message ?? e}`,
    })
    continue
  }
  const parsed = citationManifestSchema.safeParse(raw)
  if (!parsed.success) {
    allFailures.push({
      adr: adrFile,
      claim: "(schema error)",
      status: "fail",
      detail: `Manifest schema error:\n${z.prettifyError(parsed.error)}`,
    })
    continue
  }

  adrsWithManifest++
  for (const claim of parsed.data) {
    claimsChecked++
    const perSource = claim.sources.map(s => {
      const text = tryReadConvertedMd(s.file)
      if (text === null) {
        return { file: s.file, missing: true, keywords_hit: [] as string[], keywords_missed: s.keywords }
      }
      const lower = text.toLowerCase()
      const hit: string[] = []
      const miss: string[] = []
      for (const kw of s.keywords) {
        if (lower.includes(kw.toLowerCase())) hit.push(kw); else miss.push(kw)
      }
      return { file: s.file, missing: false, keywords_hit: hit, keywords_missed: miss }
    })

    const missingFiles = perSource.filter(p => p.missing)
    if (missingFiles.length > 0) {
      allFailures.push({
        adr: adrFile,
        claim: claim.claim,
        status: "missing-source-file",
        detail: `${missingFiles.length} cited source file(s) not found: ${missingFiles.map(p => p.file).join(", ")}`,
        sources_checked: perSource.map(p => ({ file: p.file, keywords_hit: p.keywords_hit, keywords_missed: p.keywords_missed })),
      })
      continue
    }

    const presentSources = perSource.filter(p => !p.missing)
    let pass = false
    if (claim.ok_if === "all") {
      pass = presentSources.every(p => p.keywords_hit.length > 0)
    } else {
      pass = presentSources.some(p => p.keywords_hit.length > 0)
    }

    if (!pass) {
      allFailures.push({
        adr: adrFile,
        claim: claim.claim,
        status: "fail",
        detail: `ok_if=${claim.ok_if}: no source contains any keyword. Citation may be drift / fabrication. Re-verify manually.`,
        sources_checked: presentSources.map(p => ({ file: p.file, keywords_hit: p.keywords_hit, keywords_missed: p.keywords_missed })),
      })
    }
  }
}

// ----- markdown table -----
const hardCount = allFailures.filter(f => f.status === "fail" || f.status === "missing-source-file").length

console.log("")
console.log(`| Stat | Value |`)
console.log(`|---|---:|`)
console.log(`| ADRs scanned | ${adrFiles.length} |`)
console.log(`| ADRs with manifest | ${adrsWithManifest} |`)
console.log(`| ADRs without manifest (warn) | ${adrsWithoutManifest} |`)
console.log(`| Claims checked | ${claimsChecked} |`)
console.log(`| Hard failures (drift / missing source / parse error) | ${hardCount === 0 ? "0" : `**${hardCount}**`} |`)
console.log("")

const hardFails = allFailures.filter(f => f.status === "fail" || f.status === "missing-source-file")
if (hardFails.length > 0) {
  console.log("Hard failures:")
  for (const f of hardFails) {
    console.log(`  ✗ ${f.adr}: ${f.claim.slice(0, 80)}${f.claim.length > 80 ? "…" : ""}`)
    console.log(`     → ${f.detail}`)
  }
  console.log("")
}

// ----- sidecar -----
const sidecarSchema = z.strictObject({
  generatedAt: z.string(),
  adrFiles: z.array(z.string()),
  adrsWithManifest: z.number().int(),
  adrsWithoutManifest: z.number().int(),
  claimsChecked: z.number().int(),
  failures: z.array(citationFailureSchema),
})
const result = sidecarSchema.parse({
  generatedAt: new Date().toISOString(),
  adrFiles,
  adrsWithManifest,
  adrsWithoutManifest,
  claimsChecked,
  failures: allFailures,
})
mkdirSync(dirname(sidecarPath), { recursive: true })
writeFileSync(sidecarPath, JSON.stringify(result, null, 2))
console.log(`Sidecar: ${relative(projectRoot, sidecarPath)}`)

if (hardCount === 0) {
  console.log(`OK: all ${claimsChecked} citation claim(s) verified across ${adrsWithManifest}/${adrFiles.length} ADR(s) with manifests.`)
  if (adrsWithoutManifest > 0) console.log(`Note: ${adrsWithoutManifest} ADR(s) have no manifest yet (rollout in progress).`)
  process.exit(0)
}
console.error(`FAIL: ${hardCount} hard citation failure(s) across ${adrFiles.length} ADR(s).`)
process.exit(1)
