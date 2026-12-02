import { describe, expect, test } from "bun:test"
import { openPours, isSubFloorIsland, pointInRing, POUR_OPEN_FLOOR_MM } from "./pour-open"
import Module from "manifold-3d"

const CrossSection = await Module().then((m: any) => {
  m.setup()
  return m.CrossSection
})

const rect = (x0: number, y0: number, x1: number, y1: number) => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
]

/** A via that bonds a pour, so the fixture represents FUNCTIONAL fill rather than
 *  residue. Required since the zero-occupancy rule landed: a pour with nothing on
 *  it is residue by definition and is dropped at any width. */
const bondVia = (id: string, x: number, y: number) => ({
  type: "pcb_via", pcb_via_id: id, x, y, outer_diameter: 0.55,
})

const pour = (id: string, outer: { x: number; y: number }[], layer = "top", holes: { x: number; y: number }[][] = []) => ({
  type: "pcb_copper_pour",
  pcb_copper_pour_id: id,
  shape: "brep",
  layer,
  brep_shape: { outer_ring: { vertices: outer }, inner_rings: holes.map((h) => ({ vertices: h })) },
})

describe("isSubFloorIsland", () => {
  test("the real preamplifier sliver (0.013 × 0.150 mm) is sub-floor", () => {
    expect(isSubFloorIsland(CrossSection, rect(4.904, 3.914, 4.917, 4.064), POUR_OPEN_FLOOR_MM)).toBe(true)
  })

  test("a strip exactly AT the floor is not sub-floor", () => {
    // 0.127 wide — erosion by 0.0635 leaves a zero-area line, but the gate's
    // contract is "< floor", so at-floor copper must survive.
    expect(isSubFloorIsland(CrossSection, rect(0, 0, 5, 0.127 + 1e-4), POUR_OPEN_FLOOR_MM)).toBe(false)
  })

  test("a comfortably wide plane is not sub-floor", () => {
    expect(isSubFloorIsland(CrossSection, rect(-40, -25, 40, 25), POUR_OPEN_FLOOR_MM)).toBe(false)
  })

  test("thinness is about WIDTH, not area — a long 0.05 mm hair is sub-floor", () => {
    // 0.05 × 10 mm has 0.5 mm² of copper, far above any area threshold; this is
    // exactly the case upstream's area-based removeTinyIslands lets through.
    expect(isSubFloorIsland(CrossSection, rect(0, 0, 10, 0.05), POUR_OPEN_FLOOR_MM)).toBe(true)
  })

  test("degenerate rings are reported not-sub-floor (never dropped)", () => {
    expect(isSubFloorIsland(CrossSection, rect(0, 0, 0, 0), POUR_OPEN_FLOOR_MM)).toBe(false)
    expect(isSubFloorIsland(CrossSection, [{ x: 0, y: 0 }, { x: 1, y: 1 }], POUR_OPEN_FLOOR_MM)).toBe(false)
  })
})

describe("openPours", () => {
  test("drops the thin island and keeps the plane", async () => {
    const cj: any[] = [
      pour("plane", rect(-40, -25, 40, 25)),
      pour("hair", rect(4.904, 3.914, 4.917, 4.064)),
      bondVia("v_plane", 0, 0),
    ]
    const { circuitJson, stats } = await openPours(cj)
    expect(stats.islandsDropped).toBe(1)
    expect(stats.dropped[0]!.id).toBe("hair")
    expect(circuitJson.filter((e: any) => e.type === "pcb_copper_pour").map((e: any) => e.pcb_copper_pour_id)).toEqual(["plane"])
  })

  test("a plane's HOLES never make it look thin (outer ring only)", async () => {
    // A plane riddled with antipads still has a wide outer ring. Reading the
    // multi-ring brep with an EvenOdd fill rule measured the preamplifier's main
    // top pour as EMPTY during development — this is the regression guard.
    const holes = Array.from({ length: 20 }, (_, i) => rect(-30 + i * 3, -1, -29 + i * 3, 1))
    const cj: any[] = [pour("plane", rect(-40, -25, 40, 25), "inner1", holes), bondVia("v_plane", 20, 10)]
    const { circuitJson, stats } = await openPours(cj)
    expect(stats.islandsDropped).toBe(0)
    expect(circuitJson.filter((e: any) => e.type === "pcb_copper_pour")).toHaveLength(1)
  })

  test("an occupied sub-floor island is RETAINED", async () => {
    const cj: any[] = [
      pour("hair", rect(4.904, 3.914, 4.917, 4.064)),
      { type: "pcb_via", pcb_via_id: "v1", x: 4.91, y: 3.99 },
    ]
    const { circuitJson, stats } = await openPours(cj)
    expect(stats.islandsDropped).toBe(0)
    expect(stats.retainedOccupied).toEqual(["hair"])
    expect(circuitJson.some((e: any) => e.pcb_copper_pour_id === "hair")).toBe(true)
  })

  test("is idempotent and leaves non-pour elements untouched", async () => {
    const cj: any[] = [
      pour("plane", rect(-40, -25, 40, 25)),
      pour("hair", rect(0, 0, 10, 0.05)),
      bondVia("v_plane", -20, -10),
      { type: "pcb_smtpad", pcb_smtpad_id: "p1", x: 100, y: 100 },
    ]
    const once = await openPours(cj)
    expect(once.stats.islandsDropped).toBe(1)
    const twice = await openPours(once.circuitJson)
    expect(twice.stats.islandsDropped).toBe(0)
    expect(twice.circuitJson).toEqual(once.circuitJson)
    expect(twice.circuitJson.some((e: any) => e.type === "pcb_smtpad")).toBe(true)
  })

  test("non-brep and degenerate pours are skipped, not dropped", async () => {
    const cj: any[] = [
      { type: "pcb_copper_pour", pcb_copper_pour_id: "poly", shape: "polygon", layer: "top", points: [] },
      pour("degenerate", [{ x: 0, y: 0 }, { x: 1, y: 0 }]),
    ]
    const { circuitJson, stats } = await openPours(cj)
    expect(stats.islandsDropped).toBe(0)
    expect(circuitJson).toHaveLength(2)
    expect(stats.notes.join(" ")).toContain("degenerate")
  })
})

describe("zero-occupancy rule (width-independent)", () => {
  // The real disc-adapter residue: 0.140 × 5.500 mm strips on both top faces,
  // between the 2.54 mm-pitch fingers. They CLEAR the 0.127 width floor, so only
  // occupancy can catch them.
  const discStrip = () => rect(1.25, -39.5, 1.39, -34.0)

  test("a wide strip nothing lands on is dropped", async () => {
    const cj: any[] = [pour("plane", rect(-40, -25, 40, 25)), pour("residue", discStrip()), bondVia("v_plane", 0, 0)]
    const { circuitJson, stats } = await openPours(cj)
    expect(stats.islandsDropped).toBe(1)
    expect(stats.dropped[0]!.id).toBe("residue")
    expect(stats.dropped[0]!.reason).toBe("unoccupied")
    // and it is NOT sub-floor — width alone would never have caught it
    expect(isSubFloorIsland(CrossSection, discStrip(), POUR_OPEN_FLOOR_MM)).toBe(false)
    expect(circuitJson.filter((e: any) => e.type === "pcb_copper_pour").map((e: any) => e.pcb_copper_pour_id)).toEqual(["plane"])
  })

  test("a via ON the fragment retains it (tape pour_5/_6 class)", async () => {
    const cj: any[] = [
      pour("bonded", discStrip()),
      { type: "pcb_via", pcb_via_id: "v1", x: 1.32, y: -36.0, outer_diameter: 0.55 },
    ]
    const { circuitJson, stats } = await openPours(cj)
    expect(stats.islandsDropped).toBe(0)
    expect(circuitJson.some((e: any) => e.pcb_copper_pour_id === "bonded")).toBe(true)
  })

  test("a TRACE crossing the fragment retains it", async () => {
    // A same-net trace bonds the fragment, so it is not floating even though no
    // pad or via centre is inside it.
    const cj: any[] = [
      pour("trace_bonded", discStrip()),
      { type: "pcb_trace", pcb_trace_id: "t1", route: [
        { x: 0.5, y: -36.0, width: 0.2 }, { x: 3.0, y: -36.0, width: 0.2 },
      ] },
    ]
    const { circuitJson, stats } = await openPours(cj)
    expect(stats.islandsDropped).toBe(0)
    expect(circuitJson.some((e: any) => e.pcb_copper_pour_id === "trace_bonded")).toBe(true)
  })

  test("occupancy is geometric, not a proximity radius", async () => {
    // A 2 × 10 mm edge finger 1 mm away has a 5.1 mm HALF-DIAGONAL. A radius test
    // would call the strip occupied and never drop it; overlap says otherwise.
    const cj: any[] = [
      pour("residue", discStrip()),
      { type: "pcb_smtpad", pcb_smtpad_id: "finger", x: 3.54, y: -34.5, width: 2, height: 10 },
    ]
    const { stats } = await openPours(cj)
    expect(stats.islandsDropped).toBe(1)
    expect(stats.dropped[0]!.id).toBe("residue")
  })
})

describe("local neck trim", () => {
  test("a whisker off a plane edge is cut away, the plane is kept", async () => {
    // The tape-adapter pour_13 shape: big fill plus a 0.08 × 0.7 mm cantilever.
    const outer = [
      { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 },
      { x: 0, y: 5.04 }, { x: -0.7, y: 5.04 }, { x: -0.7, y: 4.96 }, { x: 0, y: 4.96 },
    ]
    const cj: any[] = [pour("plane_with_whisker", outer), bondVia("v_plane", 5, 5)]
    const { circuitJson, stats } = await openPours(cj)
    expect(stats.islandsDropped).toBe(0)
    expect(stats.necksTrimmed).toBeGreaterThan(0)
    expect(stats.necksSkippedWouldSplit).toBe(0)
    // plane survives as one pour, and the whisker's x < 0 excursion is gone
    expect(circuitJson.filter((e: any) => e.type === "pcb_copper_pour")).toHaveLength(1)
    const xs = circuitJson[0]!.brep_shape.outer_ring.vertices.map((v: any) => v.x)
    expect(Math.min(...xs)).toBeGreaterThan(-0.05)
    expect(circuitJson[0]!.brep_shape.inner_rings).toHaveLength(0)
  })

  test("SPLIT GUARD: a neck whose removal would sever REAL copper is left alone", async () => {
    // Dumbbell: two 4×4 pads joined by a 0.05 mm-wide isthmus. Trimming the
    // isthmus would split it, so the pass must revert and report nothing changed.
    const outer = [
      { x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 1.975 }, { x: 6, y: 1.975 },
      { x: 6, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 4 }, { x: 6, y: 4 },
      { x: 6, y: 2.025 }, { x: 4, y: 2.025 }, { x: 4, y: 4 }, { x: 0, y: 4 },
    ]
    const before = JSON.stringify(outer)
    const cj: any[] = [pour("dumbbell", outer), bondVia("v_a", 2, 2), bondVia("v_b", 8, 2)]
    const { circuitJson, stats } = await openPours(cj)
    expect(stats.necksSkippedWouldSplit).toBeGreaterThan(0)
    expect(stats.necksTrimmed).toBe(0)
    expect(circuitJson.filter((e: any) => e.type === "pcb_copper_pour")).toHaveLength(1)
    // geometry byte-identical — a reverted pour must not be touched at all
    expect(JSON.stringify(circuitJson[0]!.brep_shape.outer_ring.vertices)).toBe(before)
    expect(stats.notes.join(" ")).toContain("would sever")
  })

  test("overlapping inner rings stay clear, so a window over a letter clearance does not block the trim", async () => {
    const outer = [
      { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 },
      { x: 0, y: 5.04 }, { x: -0.7, y: 5.04 }, { x: -0.7, y: 4.96 }, { x: 0, y: 4.96 },
    ]
    const window = rect(5, 5, 9, 9)
    const letterClearance = rect(6, 6, 8, 8)
    const cj: any[] = [pour("plane", outer, "top", [letterClearance, window]), bondVia("v_plane", 2, 2)]
    const { circuitJson, stats } = await openPours(cj)
    expect(stats.necksSkippedWouldSplit).toBe(0)
    expect(stats.necksTrimmed).toBeGreaterThan(0)
    const holes: any[] = circuitJson[0]!.brep_shape.inner_rings
    expect(holes.some((h) => pointInRing(7, 7, h.vertices))).toBe(true)
  })

  test("a clean plane is left completely untouched", async () => {
    const outer = rect(-20, -20, 20, 20)
    const before = JSON.stringify(outer)
    const cj: any[] = [pour("clean", outer), bondVia("v_plane", 0, 0)]
    const { circuitJson, stats } = await openPours(cj)
    expect(stats.necksTrimmed).toBe(0)
    expect(stats.islandsDropped).toBe(0)
    expect(JSON.stringify(circuitJson[0]!.brep_shape.outer_ring.vertices)).toBe(before)
  })
})

describe("pointInRing", () => {
  test("inside / outside", () => {
    const r = rect(0, 0, 2, 2)
    expect(pointInRing(1, 1, r)).toBe(true)
    expect(pointInRing(3, 1, r)).toBe(false)
  })
})
