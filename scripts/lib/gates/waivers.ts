/**
 * waivers.ts — geometry-envelope waiver matching for the structural gates.
 *
 * A waiver is a REVIEWED exception recorded in resources/dfm/waivers.yaml. It
 * matches a finding by geometry envelope, not by identity, so it survives small
 * re-routes: same board + rule + unordered net pair + location within ±0.25 mm,
 * and the finding's gap is no TIGHTER than the reviewed floor (gapMm ≥ gapFloor).
 * When the waiver records exact elementIds, those must match too — the tightest,
 * preferred form. A matched finding is marked `waived` and never counts as a
 * hard fail (but stays in the sidecar as a visible, audited exception).
 *
 * Copper rules seed with an EMPTY set: at the physics floor nothing legitimate
 * needs a waiver, so any copper finding is a real defect until a human reviews
 * it and records a waiver here.
 */

import { existsSync, readFileSync } from "node:fs"
import { parse as parseYaml } from "yaml"
import { z } from "zod"
import type { Finding } from "./types"

const LOC_TOL_MM = 0.25

export const waiverSchema = z.strictObject({
  gate: z.string(),
  board: z.string(),
  rule: z.string(),
  netA: z.string().optional(),
  netB: z.string().optional(),
  location: z
    .strictObject({ x: z.number(), y: z.number(), layer: z.string().optional() })
    .optional(),
  /** waiver applies only while the measured gap is ≥ this reviewed floor (mm). */
  gapFloor: z.number().optional(),
  /** exact circuit-json ids — when present, the finding must match them all. */
  elementIds: z.array(z.string()).optional(),
  rationale: z.string(),
  citation: z.string().optional(),
  added: z.string(),
  added_by: z.string(),
  /** soft reminder only — never enforced, never fails the gate. */
  review_by: z.string().optional(),
})
export type Waiver = z.infer<typeof waiverSchema>

const fileSchema = z.strictObject({ waivers: z.array(waiverSchema).default([]) })

export function loadWaivers(path: string): Waiver[] {
  if (!existsSync(path)) return []
  const raw = parseYaml(readFileSync(path, "utf8")) ?? {}
  return fileSchema.parse(raw).waivers
}

const sameNetPair = (f: Finding, w: Waiver): boolean => {
  // Only constrain nets the waiver actually names; compare as an unordered pair.
  if (w.netA === undefined && w.netB === undefined) return true
  const fp = [f.netA, f.netB].filter((n): n is string => n != null).sort()
  const wp = [w.netA, w.netB].filter((n): n is string => n != null).sort()
  if (wp.length !== fp.length) return false
  return wp.every((n, i) => n === fp[i])
}

const sameLocation = (f: Finding, w: Waiver): boolean => {
  if (!w.location) return true
  if (!f.location) return false
  if (Math.abs(f.location.x - w.location.x) > LOC_TOL_MM) return false
  if (Math.abs(f.location.y - w.location.y) > LOC_TOL_MM) return false
  if (w.location.layer && f.location.layer && w.location.layer !== f.location.layer)
    return false
  return true
}

const sameElements = (f: Finding, w: Waiver): boolean => {
  if (!w.elementIds || w.elementIds.length === 0) return true
  const fs = new Set(f.elementIds ?? [])
  return w.elementIds.length === fs.size && w.elementIds.every((id) => fs.has(id))
}

export function matchWaiver(f: Finding, w: Waiver): boolean {
  if (w.gate !== f.gate || w.board !== f.board || w.rule !== f.rule) return false
  if (!sameNetPair(f, w)) return false
  if (!sameLocation(f, w)) return false
  if (w.gapFloor !== undefined && (f.gapMm === undefined || f.gapMm < w.gapFloor))
    return false
  if (!sameElements(f, w)) return false
  return true
}

/** Return findings with `status` flipped to `waived` where a waiver matches. */
export function applyWaivers(findings: Finding[], waivers: Waiver[]): Finding[] {
  return findings.map((f) =>
    waivers.some((w) => matchWaiver(f, w)) ? { ...f, status: "waived" as const } : f,
  )
}
