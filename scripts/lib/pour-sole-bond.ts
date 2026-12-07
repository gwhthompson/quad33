/**
 * pour-sole-bond.ts — the guard that F-A demanded.
 *
 * WHAT HAPPENED (2026-07-27). normalize-pours.ts carves an antipad into every
 * inner plane at every plated hole, NET-BLIND, to close F0 (both inner planes
 * then flooded over every barrel and shorted GND↔HT; pour solver 0.0.74 clears
 * different-net holes itself). Its header justified carving unconditionally with an
 * explicit design assumption:
 *
 *     "no plated hole is relied on for inner-plane bonding anywhere in this
 *      project — the edge connector adds explicit parallel bonding vias"
 *
 * That assumption was FALSE for exactly one pad. PSU C5.pin1 (HT_RAW reservoir +,
 * `pcb_plated_hole_16`) carried no pcb_trace at all: its source_trace declares
 * HT_RAW and its ONLY copper bond was the inner2 HT_RAW flood. Measured on the
 * shipped artifact: pre-carve the barrel contacted pcb_copper_pour_0 (inner1,
 * GND — the F0 short) AND pcb_copper_pour_1 (inner2, HT_RAW — the real bond);
 * post-carve it contacted NOTHING. The remediation removed the short and the
 * bond in the same sweep and the part shipped floating.
 *
 * THE PREDICATE. A pad is a sole-bond orphan when, counting only the copper that
 * SURVIVES the carve, it has no same-net bond:
 *
 *     bonds = {same-net copper elements it touches} ∪ {same-net OUTER pour it contacts}
 *
 * Same-net INNER-plane pour contact is deliberately excluded from that set —
 * that is precisely the bond the carve is about to delete. Defining it as
 * "surviving bonds" rather than "bonds the carve will remove" makes the check
 * IDEMPOTENT: it returns the same verdict on pre-carve and post-carve input, so
 * it cannot be defeated by running the CAM pass twice.
 *
 * Pads whose net has fewer than two pads in the whole design are excluded —
 * a lone pad has nothing to be connected to, so it is not an open.
 *
 * SCOPE — this detector answers "would the INNER-PLANE ANTIPAD CARVE orphan
 * this?", not the broader "is any pad unbonded?". Two consequences, both
 * deliberate, and both following from what normalizePours actually mutates:
 *   • PLATED HOLES ONLY. normalizePours carves only plated holes, so an smtpad
 *     cannot be orphaned by it.
 *   • BOARDS WITH INNER PLANES ONLY. With no inner-layer pour there is nothing
 *     to carve, so the class cannot occur.
 * Widening either would turn this into a general open-detector and start
 * reporting synthetic minimal fixtures (measured: open-net, sliver-0p005 and
 * subfloor-clearance each hold two same-net smtpads with no modelled copper
 * between them, on purpose, to exercise other rules).
 *
 * The caller must HARD-FAIL. Skipping the carve instead would re-open F0's
 * plane-to-plane short, which is strictly worse than a floating pad.
 */

import { buildCopperModel } from "./copper-model"
import { minDist, pourContains, pourBodyContact, type Pt } from "./geometry"

/** gap at or below this counts as touching copper (same value as check:copper). */
const TOUCH_EPS = 1e-6
/** pour body-contact tolerance (same value as check:copper's POUR_BODY_TOL). */
const POUR_BODY_TOL = 0.01

export interface SoleBondOrphan {
  /** circuit-json id of the orphaned pad. */
  padId: string
  /** human label, e.g. "C5.pin1" — falls back to the id. */
  label: string
  net: string | null
  at: Pt
  /** same-net inner plane(s) whose antipad carve removes the last bond. */
  planes: string[]
}

/**
 * Every pad that the inner-plane antipad carve would leave (or has already left)
 * with no same-net copper bond. Safe to run on either side of the carve.
 */
export function findSoleBondOrphans(circuitJson: any[]): SoleBondOrphan[] {
  const { elements, pours } = buildCopperModel(circuitJson, "pour-sole-bond", "")

  // ---- human labels: pad id → "COMP.pin" ----
  const comp = new Map<string, any>()
  for (const e of circuitJson) if (e.type === "source_component") comp.set(e.source_component_id, e)
  const srcPort = new Map<string, any>()
  for (const e of circuitJson) if (e.type === "source_port") srcPort.set(e.source_port_id, e)
  const pcbPort = new Map<string, any>()
  for (const e of circuitJson) if (e.type === "pcb_port") pcbPort.set(e.pcb_port_id, e)
  const padPort = new Map<string, string>()
  for (const e of circuitJson)
    if (e.type === "pcb_smtpad" || e.type === "pcb_plated_hole")
      padPort.set(e.pcb_smtpad_id ?? e.pcb_plated_hole_id, e.pcb_port_id)
  const label = (padId: string): string => {
    const pp = pcbPort.get(padPort.get(padId) ?? "")
    const sp = pp ? srcPort.get(pp.source_port_id) : undefined
    const c = sp ? comp.get(sp.source_component_id) : undefined
    if (!c) return padId
    return `${c.name}.${sp.name ?? `pin${sp.pin_number}`}`
  }

  // ---- a net with a single pad has nothing to bond to ----
  const padsPerRoot = new Map<string, number>()
  for (const e of elements)
    if ((e.kind === "smtpad" || e.kind === "plated_hole") && e.netRoot)
      padsPerRoot.set(e.netRoot, (padsPerRoot.get(e.netRoot) ?? 0) + 1)

  const isInner = (layer: string) => layer !== "top" && layer !== "bottom"
  const out: SoleBondOrphan[] = []

  // No inner plane ⇒ nothing for the carve to remove ⇒ the class cannot occur.
  if (!pours.some((pr) => isInner(pr.layer))) return out

  for (const el of elements) {
    if (el.kind !== "plated_hole") continue // see SCOPE in the header
    if (!el.netRoot || (padsPerRoot.get(el.netRoot) ?? 0) < 2) continue

    // (a) same-net copper element in contact — trace, via, another pad.
    let bonded = false
    for (const o of elements) {
      if (o.id === el.id || o.netRoot !== el.netRoot) continue
      let shares = false
      for (const l of el.layers) if (o.layers.has(l)) { shares = true; break }
      if (!shares) continue
      for (const a of el.shapes) {
        for (const c of o.shapes) if (minDist(a, c) <= TOUCH_EPS) { bonded = true; break }
        if (bonded) break
      }
      if (bonded) break
    }

    // (b) same-net OUTER pour — survives the carve (only inner planes are cut).
    const innerPlanes: string[] = []
    for (const pr of pours) {
      if (pr.netRoot !== el.netRoot || !el.layers.has(pr.layer)) continue
      const contact =
        pourContains(pr.pour, el.centroid) || pourBodyContact(pr.pour, el.shapes[0], POUR_BODY_TOL)
      if (!contact) continue
      if (isInner(pr.layer)) innerPlanes.push(pr.layer)
      else bonded = true
    }
    if (bonded) continue

    out.push({ padId: el.id, label: label(el.id), net: el.net, at: el.centroid, planes: innerPlanes })
  }
  return out
}

/** One actionable line per orphan, for the export's hard-fail message. */
export function formatSoleBondOrphans(orphans: SoleBondOrphan[], board: string): string[] {
  return orphans.map(
    (o) =>
      `${board}: ${o.label} (${o.padId}, net ${o.net}) at (${o.at.x.toFixed(3)}, ${o.at.y.toFixed(3)}) ` +
      `would be left FLOATING by the inner-plane antipad carve` +
      (o.planes.length ? ` — its only bond is the same-net ${o.planes.join("/")} plane flood` : " — it has no surviving same-net copper") +
      `. Fix in the BOARD SOURCE (add a same-net stitch via at the pad, or route a trace to it); ` +
      `do NOT skip the carve, which would re-open the F0 plane-to-plane short.`,
  )
}
