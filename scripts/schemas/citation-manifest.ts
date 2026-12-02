/**
 * Zod v4 schema for the `## Citations Manifest` block embedded in each ADR.
 *
 * Format: a markdown ADR ends with a section like:
 *   ## Citations Manifest
 *   ```yaml
 *   - claim: "Continuous GND fill on outer layers is canonical for 4-layer audio"
 *     sources:
 *       - file: resources/reference/audio-pcb/ADI_MT031.md
 *         keywords: ["ground plane", "continuous"]
 *       - file: resources/originals/reference/Self_SSAD_4ed_2024.pdf
 *         keywords: ["p. 788"]
 *     ok_if: any   # any keyword in any source matches (default); "all" requires all
 *   ```
 *
 * The check tool greps each source for the keywords; if no source contains
 * any keyword for a given claim, the citation is fabricated/drift. Mirrors
 * the manual procedure ADR-021 used to disprove ADR-015 (grep MT-031 +
 * SLOA089 for "VGND" / "mid-rail" — zero hits).
 *
 * Loaded by `scripts/check-citations.ts`.
 */
import { z } from "zod/v4"

export const citationSourceSchema = z.strictObject({
  file: z.string().describe("Relative-from-projectRoot path to the source markdown OR PDF (PDFs grep'd via converted .md if present)"),
  keywords: z.array(z.string().min(1)).min(1).describe("Strings to grep for; matched case-insensitively"),
})

export const citationClaimSchema = z.strictObject({
  claim: z.string().min(1).describe("One-line statement of what this ADR is asserting from the source(s)"),
  sources: z.array(citationSourceSchema).min(1),
  ok_if: z.enum(["any", "all"]).default("any").describe("'any' = at least one source must contain at least one keyword; 'all' = every source must contain at least one keyword"),
})

/** Whole manifest = an array of claims. */
export const citationManifestSchema = z.array(citationClaimSchema).min(1)
export type CitationManifest = z.infer<typeof citationManifestSchema>

/** Failure row written to dist/check-citations-result.json */
export const citationFailureSchema = z.strictObject({
  adr: z.string().describe("ADR filename"),
  claim: z.string(),
  status: z.enum(["fail", "missing-source-file", "warn-no-manifest"]),
  detail: z.string(),
  sources_checked: z.array(z.strictObject({
    file: z.string(),
    keywords_hit: z.array(z.string()),
    keywords_missed: z.array(z.string()),
  })).optional(),
})
export type CitationFailure = z.infer<typeof citationFailureSchema>
