import { describe, expect, test } from "bun:test"
import { mkdtempSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { JLC } from "./lib/jlc-capabilities"
import { parseSilkGerber, silkScan, viaAnnular, pthAnnular, drilledInPaste, artifactTextScans } from "./check-fabdfm"

const GATE = "check:fabdfm"

// ---------------------------------------------------------------- constants
describe("jlc-capabilities constants match the assignment's cited values", () => {
  test("thresholds", () => {
    expect(JLC.traceSpacingHardMm).toBe(0.09)
    expect(JLC.traceSpacingPreferredMm).toBe(0.127)
    // Two DISTINCT JLC capability rows — never one shared "annular" number.
    expect(JLC.pthAnnularFloorMm).toBe(0.15)
    expect(JLC.pthAnnularPreferredMm).toBe(0.2)
    expect(JLC.viaAnnularCapabilityFloorMm).toBe(0.05)
    expect(JLC.viaAnnularFloorMm).toBe(0.125)
    expect(JLC.viaAnnularPreferredMm).toBe(0.15)
    expect(JLC.minDrillMm).toBe(0.2)
    expect(JLC.padToEdgeMm).toBe(0.3)
    expect(JLC.fingerSetbackMm).toBe(0.5)
    expect(JLC.silkToPadDangerMm).toBe(0.13)
    expect(JLC.silkToPadGoodMm).toBe(0.21)
    expect(JLC.silkToHoleFloorMm).toBe(0.15)
    expect(JLC.silkStrokeFloorMm).toBe(0.15)
    expect(JLC.maskDamMm).toBe(0.2)
    expect(JLC.slotLenToWidthRatio).toBe(2)
    expect([...JLC.drillSpanWhitelist]).toEqual(["L1-L4", "npth"])
  })
})

// ---------------------------------------------------------------- parseSilkGerber
describe("parseSilkGerber", () => {
  const g = `%FSLAX46Y46*%
%MOMM*%
%ADD10C,0.150000*%
%ADD11C,0.137500*%
%ADD13R,9.000000X2.000000*%
D10*
X0Y0D02*
X1000000Y0D01*
D11*
X2000000Y0D01*
M02*`
  test("circle apertures + used codes + modal draws", () => {
    const p = parseSilkGerber(g)
    expect(p.circleApertures.map((a) => a.width).sort()).toEqual([0.1375, 0.15])
    // D10 drew from (0,0)->(1,0); D11 drew modally from (1,0)->(2,0)
    expect(p.strokes.length).toBe(2)
    expect(p.strokes[0]).toMatchObject({ x1: 0, y1: 0, x2: 1, y2: 0, half: 0.075 })
    expect(p.strokes[1]).toMatchObject({ x1: 1, y1: 0, x2: 2, y2: 0, half: 0.1375 / 2 })
    expect(p.usedCodes.has("D10")).toBe(true)
    expect(p.usedCodes.has("D11")).toBe(true)
    expect(p.usedCodes.has("D13")).toBe(false) // rect aperture defined, never drawn
  })
  test("D03 flash recorded", () => {
    const p = parseSilkGerber(`%FSLAX46Y46*%\n%ADD10C,0.200000*%\nD10*\nX5000000Y5000000D03*\nM02*`)
    expect(p.flashes.length).toBe(1)
    expect(p.flashes[0]).toMatchObject({ x: 5, y: 5, r: 0.1 })
  })
})

// ---------------------------------------------------------------- via-annular
// Graded against JLC's VIA capability row. Before the 2026-08-09 capability
// split this used the component-PTH row (0.15/0.20), which made the legal,
// no-surcharge Ø0.45 via a hard failure and put the whole 0.150 stitch fleet in
// the soft band. Tiers are now: hard < 0.125 (Ø0.45/Ø0.2), soft < 0.150.
describe("viaAnnular — strict boundary so 0.125 (Ø0.45/Ø0.2) passes hard with zero waivers", () => {
  const via = (id: string, outer: number, hole: number) => ({ type: "pcb_via", pcb_via_id: id, x: 0, y: 0, outer_diameter: outer, hole_diameter: hole })
  const run = (cj: any[]) => viaAnnular(cj, "b", GATE, () => undefined).findings
  test("0.125 annulus (Ø0.45/Ø0.2, the no-surcharge boundary) is SOFT, never hard", () => {
    const f = run([via("v", 0.45, 0.2)])
    expect(f.length).toBe(1)
    expect(f[0].severity).toBe("soft")
    expect(f[0].gapMm).toBe(0.125)
  })
  test("0.120 annulus (Ø0.44/Ø0.2) is HARD (below project floor − tol)", () => {
    expect(run([via("v", 0.44, 0.2)])[0].severity).toBe("hard")
  })
  test("0.150 annulus (Ø0.5/Ø0.2, the shrunk stitch fleet) produces NO finding", () => {
    expect(run([via("v", 0.5, 0.2)]).length).toBe(0)
  })
  test("0.175 annulus (Ø0.55/Ø0.2, the default) produces NO finding", () => {
    expect(run([via("v", 0.55, 0.2)]).length).toBe(0)
  })
  test("zero annulus (pad == drill) is HARD", () => {
    expect(run([via("v", 0.3, 0.3)])[0].severity).toBe("hard")
  })
})

// The OTHER JLC row: component plated through-holes, unchanged by the split.
describe("pthAnnular — JLC PTH row (0.15 absolute / 0.20 recommended)", () => {
  const run = (cj: any[]) => pthAnnular(cj, "b", GATE, () => undefined).findings
  const circle = (id: string, outer: number, hole: number) => ({ type: "pcb_plated_hole", pcb_plated_hole_id: id, shape: "circle", x: 0, y: 0, outer_diameter: outer, hole_diameter: hole })
  test("0.200 annulus produces NO finding (≥ recommended)", () => {
    expect(run([circle("h", 0.8, 0.4)]).length).toBe(0)
  })
  test("0.150 annulus is SOFT (at the absolute minimum, below recommended)", () => {
    const f = run([circle("h", 1.0, 0.7)])
    expect(f[0].severity).toBe("soft")
    expect(f[0].gapMm).toBe(0.15)
  })
  test("0.100 annulus is HARD (below the absolute minimum)", () => {
    expect(run([circle("h", 1.2, 1.0)])[0].severity).toBe("hard")
  })
  test("a pill is graded on its TIGHTER axis", () => {
    const pill = { type: "pcb_plated_hole", pcb_plated_hole_id: "p", shape: "pill", x: 0, y: 0, outer_width: 1.5, outer_height: 0.8, hole_width: 0.9, hole_height: 0.62 }
    const f = run([pill]) // width axis 0.300, height axis 0.090
    expect(f.length).toBe(1)
    expect(f[0].gapMm).toBe(0.09)
    expect(f[0].severity).toBe("hard")
  })
})

// ---------------------------------------------------------------- drilledInPaste
describe("drilledInPaste — same-net soft (designed), cross-net hard (wicking)", () => {
  const cj = [
    { type: "pcb_via", pcb_via_id: "v_same", x: 0, y: 0, hole_diameter: 0.3, outer_diameter: 0.55 },
    { type: "pcb_via", pcb_via_id: "v_cross", x: 10, y: 0, hole_diameter: 0.3, outer_diameter: 0.55 },
    { type: "pcb_plated_hole", pcb_plated_hole_id: "h_same", x: 20, y: 0, hole_diameter: 0.4, outer_diameter: 0.8 },
    { type: "pcb_solder_paste", pcb_solder_paste_id: "ps0", pcb_smtpad_id: "pad0", x: 0, y: 0, width: 1, height: 1, shape: "rect" },
    { type: "pcb_solder_paste", pcb_solder_paste_id: "ps1", pcb_smtpad_id: "pad1", x: 10, y: 0, width: 1, height: 1, shape: "rect" },
    { type: "pcb_solder_paste", pcb_solder_paste_id: "ps2", pcb_smtpad_id: "pad2", x: 20, y: 0, width: 1, height: 1, shape: "rect" },
  ]
  const nets: Record<string, string> = { v_same: "NETA", pad0: "NETA", v_cross: "NETA", pad1: "NETB", h_same: "GND", pad2: "GND" }
  const f = drilledInPaste(cj as any, "b", GATE, (id) => nets[id]).findings
  test("same-net via → soft via-in-pad", () => {
    const x = f.find((z) => z.elementIds?.includes("v_same"))!
    expect(x.rule).toBe("via-in-pad")
    expect(x.severity).toBe("soft")
  })
  test("cross-net via → hard via-in-pad-wicking", () => {
    const x = f.find((z) => z.elementIds?.includes("v_cross"))!
    expect(x.rule).toBe("via-in-pad-wicking")
    expect(x.severity).toBe("hard")
  })
  test("same-net plated hole → soft tht-in-pad", () => {
    const x = f.find((z) => z.elementIds?.includes("h_same"))!
    expect(x.rule).toBe("tht-in-pad")
    expect(x.severity).toBe("soft")
  })
})

// ---------------------------------------------------------------- fixture-driven file checks
function withFab(files: Record<string, string>, fn: (dir: string, board: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), "fabdfm-"))
  try {
    for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content)
    fn(dir, "fx")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

describe("silkScan — measures emitted gerber strokes vs fab.circuit.json copper", () => {
  // one top pad, 1×1 mm centred at origin (top edge y=+0.5)
  const cj = [
    { type: "pcb_board", num_layers: 4 },
    { type: "pcb_smtpad", pcb_smtpad_id: "PAD", layer: "top", shape: "rect", x: 0, y: 0, width: 1, height: 1 },
  ]
  const silkAt = (y: number) =>
    `%FSLAX46Y46*%\n%MOMM*%\n%ADD10C,0.150000*%\nD10*\nX-300000Y${Math.round(y * 1e6)}D02*\nX300000Y${Math.round(y * 1e6)}D01*\nM02*`
  test("stroke 0.1 mm above pad edge → HARD (<0.13)", () => {
    withFab({ "fx-F_SilkScreen.gbr": silkAt(0.6) }, (dir, board) => {
      const r = silkScan(cj as any, dir, board, GATE)
      const hard = r.findings.filter((f) => f.severity === "hard")
      expect(hard.length).toBe(1)
      expect(hard[0].gapMm!).toBeLessThan(JLC.silkToPadDangerMm)
    })
  })
  test("stroke ~0.175 mm above pad edge → SOFT (0.13–0.21)", () => {
    withFab({ "fx-F_SilkScreen.gbr": silkAt(0.75) }, (dir, board) => {
      const f = silkScan(cj as any, dir, board, GATE).findings
      expect(f.length).toBe(1)
      expect(f[0].severity).toBe("soft")
      expect(f[0].gapMm!).toBeGreaterThanOrEqual(JLC.silkToPadDangerMm)
      expect(f[0].gapMm!).toBeLessThan(JLC.silkToPadGoodMm)
    })
  })
  test("stroke well clear (≥0.21) → no finding", () => {
    withFab({ "fx-F_SilkScreen.gbr": silkAt(1.0) }, (dir, board) => {
      expect(silkScan(cj as any, dir, board, GATE).findings.length).toBe(0)
    })
  })
})

// JLCDFM r4 finding 1: ink over a tented via's ANNULUS is legal, ink over its
// HOLE is not. Via Ø0.55 pad / Ø0.2 drill at the origin; stroke aperture 0.15.
describe("silkScan — silk-to-hole measures the DRILL edge, never the annulus", () => {
  const cj = [
    { type: "pcb_board", num_layers: 4 },
    { type: "pcb_via", pcb_via_id: "V1", x: 0, y: 0, hole_diameter: 0.2, outer_diameter: 0.55 },
    { type: "pcb_hole", pcb_hole_id: "H1", hole_shape: "circle", hole_diameter: 3.2, x: 20, y: 0 },
  ]
  const silkAt = (y: number, x1 = -0.3, x2 = 0.3) =>
    `%FSLAX46Y46*%\n%MOMM*%\n%ADD10C,0.150000*%\nD10*\nX${Math.round(x1 * 1e6)}Y${Math.round(y * 1e6)}D02*\nX${Math.round(x2 * 1e6)}Y${Math.round(y * 1e6)}D01*\nM02*`
  const run = (gbr: string) => {
    let out: any[] = []
    withFab({ "fx-F_SilkScreen.gbr": gbr }, (dir, board) => { out = silkScan(cj as any, dir, board, GATE).findings })
    return out
  }
  test("stroke edge 0.025 mm INSIDE the drill edge → hard silk-to-hole", () => {
    const f = run(silkAt(0.15)) // 0.15 − 0.075 − 0.1 = −0.025
    expect(f.length).toBe(1)
    expect(f[0].rule).toBe("silk-to-hole")
    expect(f[0].severity).toBe("hard")
    expect(f[0].elementIds![0]).toBe("V1(drill)")
  })
  test("ink ON the tented annulus but 0.155 mm clear of the drill → SILENT", () => {
    // ink spans y 0.255…0.405, annulus radius 0.275 ⇒ genuinely over the annulus.
    expect(run(silkAt(0.33)).length).toBe(0)
  })
  test("NPTH drill is an obstacle too (0.06 mm → hard, 0.17 mm → silent)", () => {
    const near = run(silkAt(1.735, 19.5, 20.5)) // 1.735 − 0.075 − 1.6 = 0.060
    expect(near.length).toBe(1)
    expect(near[0].elementIds![0]).toBe("H1(npth)")
    expect(run(silkAt(1.845, 19.5, 20.5)).length).toBe(0) // 0.170 mm clear
  })
})

describe("artifactTextScans — drill span, G85, silk stroke floor (used apertures only)", () => {
  test("drill span not in whitelist → hard; whitelisted → clean", () => {
    withFab({ "fx-drill-L1-L2.drl": "M48\nMETRIC\n%\nT1\nX0Y0\nM30\n" }, (dir, board) => {
      const f = artifactTextScans(dir, board, GATE).findings.filter((f) => f.rule === "drill-span")
      expect(f.length).toBe(1)
      expect(f[0].severity).toBe("hard")
    })
    withFab({ "fx-drill-L1-L4.drl": "M48\nMETRIC\n%\nT1\nX0Y0\nM30\n" }, (dir, board) => {
      expect(artifactTextScans(dir, board, GATE).findings.filter((f) => f.rule === "drill-span").length).toBe(0)
    })
  })
  test("embedded G85 slot cycle → soft", () => {
    withFab({ "fx-drill-L1-L4.drl": "M48\nMETRIC\n%\nT13\nX-18.2500Y1.6501G85X-18.5500Y1.6500\nM30\n" }, (dir, board) => {
      const f = artifactTextScans(dir, board, GATE).findings.filter((f) => f.rule === "g85-slot")
      expect(f.length).toBe(1)
      expect(f[0].severity).toBe("soft")
    })
  })
  test("sub-floor silk aperture flagged ONLY when actually drawn", () => {
    // D11 (0.1375) is defined but NEVER selected → must NOT flag (false-positive guard)
    const definedUnused = `%FSLAX46Y46*%\n%ADD10C,0.150000*%\n%ADD11C,0.137500*%\nD10*\nX0Y0D02*\nX1000000Y0D01*\nM02*`
    withFab({ "fx-F_SilkScreen.gbr": definedUnused }, (dir, board) => {
      expect(artifactTextScans(dir, board, GATE).findings.filter((f) => f.rule === "silk-stroke").length).toBe(0)
    })
    // now D11 IS drawn → hard
    const drawn = `%FSLAX46Y46*%\n%ADD10C,0.150000*%\n%ADD11C,0.137500*%\nD11*\nX0Y0D02*\nX1000000Y0D01*\nM02*`
    withFab({ "fx-F_SilkScreen.gbr": drawn }, (dir, board) => {
      const f = artifactTextScans(dir, board, GATE).findings.filter((f) => f.rule === "silk-stroke")
      expect(f.length).toBe(1)
      expect(f[0].severity).toBe("hard")
      expect(f[0].gapMm).toBe(0.1375)
    })
  })
})
