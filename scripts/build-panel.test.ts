import { describe, expect, test } from "bun:test"
import { prefixIds } from "./build-panel"

// Regression cover for the panel merge's id-prefixing. The merge is what makes
// six instances coexist in one circuit.json, and anything it leaves un-prefixed
// silently resolves to nothing on the panel — the failure is never a crash, it
// is a gate quietly grading a relationship that no longer exists.
describe("prefixIds", () => {
  test("prefixes a scalar *_id and a flat *_ids array", () => {
    const out = prefixIds(
      { type: "source_trace", source_trace_id: "st_1", connected_source_port_ids: ["sp_1", "sp_2"] },
      "TA__",
    )
    expect(out.source_trace_id).toBe("TA__st_1")
    expect(out.connected_source_port_ids).toEqual(["TA__sp_1", "TA__sp_2"])
  })

  test("prefixes NESTED id arrays — internally_connected_source_port_ids is string[][]", () => {
    // The 2026-08-12 bug: only top-level strings were prefixed, so every group
    // member stayed bare. copper-model's ICP union then unioned ids that do not
    // exist on the panel, the abutting slices of one etched glyph kept separate
    // net roots, and check:copper reported 26 hard `short` findings that are
    // absent from every standalone board.
    const out = prefixIds(
      {
        type: "source_component",
        name: "MARK1",
        source_component_id: "sc_50",
        internally_connected_source_port_ids: [
          ["source_port_269", "source_port_270"],
          ["source_port_276", "source_port_277"],
        ],
      },
      "TA__",
    )
    expect(out.source_component_id).toBe("TA__sc_50")
    expect(out.internally_connected_source_port_ids).toEqual([
      ["TA__source_port_269", "TA__source_port_270"],
      ["TA__source_port_276", "TA__source_port_277"],
    ])
    // the NAME must stay un-prefixed: the MARK exclusions in normalize-paste and
    // export-assembly match on it, and pin-requirements binds by the same prefix.
    expect(out.name).toBe("MARK1")
  })

  test("leaves non-id fields, empty strings and non-strings alone", () => {
    const out = prefixIds(
      { type: "pcb_smtpad", pcb_smtpad_id: "p_1", pcb_port_id: "", layer: "top", width: 1.5, points: [{ x: 1, y: 2 }] },
      "A1__",
    )
    expect(out.pcb_smtpad_id).toBe("A1__p_1")
    expect(out.pcb_port_id).toBe("") // an empty id stays empty, never "A1__"
    expect(out.layer).toBe("top")
    expect(out.width).toBe(1.5)
    expect(out.points).toEqual([{ x: 1, y: 2 }])
  })

  test("recurses into nested objects and arrays of elements", () => {
    const out = prefixIds([{ a: { source_net_id: "n1" } }, { b: [{ source_net_id: "n2" }] }], "PR__")
    expect(out[0].a.source_net_id).toBe("PR__n1")
    expect(out[1].b[0].source_net_id).toBe("PR__n2")
  })
})
