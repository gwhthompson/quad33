/**
 * Proof for the F-A guard. Three things are asserted:
 *
 *  1. THE DEFECT IS REAL, on the CURRENT unpatched normalizePours: a minimal
 *     board whose pad is bonded only by a same-net inner plane comes out of the
 *     CAM pass with that bond carved away and nothing else holding it.
 *  2. findSoleBondOrphans flags that pad on BOTH sides of the carve (the
 *     idempotency property — the guard cannot be defeated by re-running CAM).
 *  3. The clean twin — the same pad with an explicit same-net stitch via — is
 *     silent, and the carve is still applied to it (F0 stays closed).
 *
 *   bun test scripts/lib/pour-sole-bond.test.ts
 */
import { describe, expect, test } from "bun:test"
import { buildCopperModel } from "./copper-model"
import { pourBodyContact, pourContains } from "./geometry"
import { normalizePours } from "./normalize-pours"
import { findSoleBondOrphans } from "./pour-sole-bond"

/** Minimal 4-layer board: one HT plated hole + one HT pad, an inner2 HT plane
 *  flooding both, and (optionally) a same-net stitch via touching the hole. */
function board(opts: { withStitchVia: boolean }): any[] {
  const cj: any[] = [
    { type: "source_net", source_net_id: "net_ht", name: "HT" },
    { type: "source_component", source_component_id: "sc_c5", name: "C5" },
    { type: "source_port", source_port_id: "sp_c5_1", source_component_id: "sc_c5", name: "pin1", pin_number: 1 },
    { type: "source_component", source_component_id: "sc_r1", name: "R1" },
    { type: "source_port", source_port_id: "sp_r1_1", source_component_id: "sc_r1", name: "pin1", pin_number: 1 },
    {
      type: "source_trace", source_trace_id: "st_0",
      connected_source_port_ids: ["sp_c5_1", "sp_r1_1"], connected_source_net_ids: ["net_ht"],
    },
    { type: "pcb_board", pcb_board_id: "pcb_board_0", center: { x: 0, y: 0 }, width: 20, height: 20 },
    { type: "pcb_port", pcb_port_id: "pp_c5_1", source_port_id: "sp_c5_1" },
    { type: "pcb_port", pcb_port_id: "pp_r1_1", source_port_id: "sp_r1_1" },
    // The pad at risk: a plated hole with no trace, no via, no outer-pour contact.
    {
      type: "pcb_plated_hole", pcb_plated_hole_id: "ph_c5_1", pcb_port_id: "pp_c5_1",
      pcb_component_id: "pcb_component_0", shape: "circle", x: 0, y: 0,
      outer_diameter: 2.0, hole_diameter: 1.2, layers: ["top", "bottom"],
    },
    // A second same-net pad, so the net has >= 2 pads (a lone pad is not an open).
    // It sits on a small same-net TOP pour, which the carve never touches — so
    // this pad is legitimately bonded and also exercises the surviving-outer-pour
    // branch of the predicate.
    {
      type: "pcb_smtpad", pcb_smtpad_id: "pad_r1_1", pcb_port_id: "pp_r1_1",
      pcb_component_id: "pcb_component_1", shape: "rect", x: 8, y: 8,
      width: 1, height: 1, layer: "top",
    },
    {
      type: "pcb_copper_pour", pcb_copper_pour_id: "pour_ht_top", shape: "brep",
      layer: "top", source_net_id: "net_ht",
      brep_shape: {
        outer_ring: { vertices: [{ x: 6, y: 6 }, { x: 9, y: 6 }, { x: 9, y: 9 }, { x: 6, y: 9 }] },
        inner_rings: [],
      },
    },
    // Inner2 HT plane flooding the whole board — the hole's ONLY bond.
    {
      type: "pcb_copper_pour", pcb_copper_pour_id: "pour_ht_inner2", shape: "brep",
      layer: "inner2", source_net_id: "net_ht",
      brep_shape: {
        outer_ring: { vertices: [{ x: -9, y: -9 }, { x: 9, y: -9 }, { x: 9, y: 9 }, { x: -9, y: 9 }] },
        inner_rings: [],
      },
    },
  ]
  if (opts.withStitchVia)
    cj.push({
      type: "pcb_via", pcb_via_id: "via_stitch", source_net_id: "net_ht",
      x: 0.6, y: 0, outer_diameter: 0.55, hole_diameter: 0.2,
    })
  return cj
}

/** Same-net pour contacts the pad still has, by layer. */
function pourBonds(cj: any[], padId: string): string[] {
  const { elements, pours } = buildCopperModel(cj, "t", "")
  const el = elements.find((e) => e.id === padId)!
  return pours
    .filter(
      (pr) =>
        pr.netRoot === el.netRoot &&
        el.layers.has(pr.layer) &&
        (pourContains(pr.pour, el.centroid) || pourBodyContact(pr.pour, el.shapes[0], 0.01)),
    )
    .map((pr) => pr.layer)
}

describe("F-A: net-blind antipad carve orphans a sole-bonded pad", () => {
  test("DEFECT — current normalizePours carves away the pad's only bond", () => {
    const before = board({ withStitchVia: false })
    expect(pourBonds(before, "ph_c5_1")).toEqual(["inner2"])

    const { circuitJson: after, stats } = normalizePours(structuredClone(before))
    expect(stats.holesCarved).toBeGreaterThan(0) // the carve did run
    expect(pourBonds(after as any[], "ph_c5_1")).toEqual([]) // ...and took the bond with it
  })

  test("GUARD — findSoleBondOrphans flags it on BOTH sides of the carve", () => {
    const before = board({ withStitchVia: false })
    const after = normalizePours(structuredClone(before)).circuitJson as any[]

    for (const [tag, cj] of [["pre-carve", before], ["post-carve", after]] as const) {
      const orphans = findSoleBondOrphans(cj)
      expect(orphans.length, tag).toBe(1)
      expect(orphans[0]!.padId).toBe("ph_c5_1")
      expect(orphans[0]!.label).toBe("C5.pin1")
      expect(orphans[0]!.net).toBe("HT")
    }
    // pre-carve names the plane it is about to lose; post-carve it is already gone
    expect(findSoleBondOrphans(before)[0]!.planes).toEqual(["inner2"])
    expect(findSoleBondOrphans(after)[0]!.planes).toEqual([])
  })

  test("CLEAN — an explicit same-net stitch via makes the carve safe", () => {
    const cj = board({ withStitchVia: true })
    expect(findSoleBondOrphans(cj)).toEqual([])
    const { circuitJson: after, stats } = normalizePours(structuredClone(cj))
    expect(stats.holesCarved).toBeGreaterThan(0) // F0 carve still applied
    expect(findSoleBondOrphans(after as any[])).toEqual([])
  })

  test("a lone pad on its own net is not an orphan", () => {
    const cj = board({ withStitchVia: false }).filter(
      (e) => e.pcb_smtpad_id !== "pad_r1_1", // leaves HT with a single pad
    )
    expect(findSoleBondOrphans(cj)).toEqual([])
  })
})
