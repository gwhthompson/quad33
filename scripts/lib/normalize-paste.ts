/**
 * CAM-style solder-paste normalization, applied to circuit.json IN MEMORY just
 * before gerber conversion in `export-gerbers.ts` (same pattern as
 * normalize-silkscreen.ts — the on-disk circuit.json stays as design intent).
 *
 * Closes the JLCDFM paste findings (reports 2026-07-07, all boards):
 *
 *   1. ORPHAN PASTE ON PLATED HOLES — @tscircuit/core emits pcb_solder_paste
 *      for plated holes (film-cap pins, J1's A/B stitch holes). Through-hole
 *      pads are never stenciled; every paste element without a pcb_smtpad_id
 *      is dropped.
 *
 *   3. NO PASTE ON GOLD FINGERS — edge fingers are wipe contacts, never
 *      stenciled. All paste belonging to the edge-connector component (J1) is
 *      dropped regardless of position.
 *
 *   4. PASTE↔PAD COINCIDENCE GUARD — any surviving paste must sit within
 *      SNAP_TOL of its parent pad's center. Displaced paste is snapped to the
 *      pad (and counted) so a future core transform regression cannot silently
 *      ship a stencil with apertures over soldermask.
 *
 *   5. POLYGON-PAD PASTE — core pastes a polygon smtpad (the TPSM82912's eight
 *      notched B0QFN corner lands, incl. its only VIN pad) with its outline
 *      inset at the 0.7 default, 45 % of the land. Core's aperture is dropped
 *      and replaced with rect apertures from a scanline slab decomposition of
 *      the (rectilinear) outline, each slab inset SYNTH_INSET per side.
 *      Synthesized elements are id-tagged (paste_synth_polygon_*) and exempt
 *      from the rule-4 snap — slab centers are off pad-center by design.
 *      EXEMPT: MARK* copper identity marks (MARK_NAME_PREFIX below) — their
 *      polygon pads are artwork, not lands.
 *
 *   5b. ROTATED-PILL PASTE: core pastes a `rotated_pill` smtpad (an obround land
 *      on a part turned 90°; no board carries one since the amp card's K52 left
 *      on 30 Oct 2026) with a pill at 0.7 linear. Core's aperture is dropped and each such pad at a quarter-turn
 *      gets one rect aperture inscribed in the pill at the R6.4 0.90 linear
 *      width, the length cut back so its corners stay inside the round ends
 *      (id-tagged paste_synth_pill_*, regenerated on every run like the rule-5
 *      slabs).
 *
 * Every outer-layer pad must leave with at least MIN_PASTE_COVERAGE of its land
 * pasted, bar the designed exemptions; `stats.failures` names any that do not.
 *
 * Idempotent. Returns mutated array + stats.
 */

type Cj = Record<string, any>

export interface PasteStats {
  droppedPlatedHole: number
  droppedFinger: number
  /** paste elements removed because they sat on a MARK* identity-mark pad */
  droppedMark: number
  /** MARK* pads deliberately left with no aperture (rule-5 synthesis skipped) */
  exemptMarkPads: number
  snapped: number
  kept: number
  synthesizedPolygon: number
  /** rotated_pill pads given a rule-5b aperture */
  synthesizedPill: number
  /** core apertures on polygon and rotated-pill lands, replaced by rules 5 and 5b */
  replacedCore: number
  r60TestPointDropped: number
  r61Windowpaned: number
  r62OneToOne: number
  r64Rescaled: number
  /** pads left unpasted or under MIN_PASTE_COVERAGE; the export fails on any */
  failures: string[]
  notes: string[]
}

const SNAP_TOL = 0.05 // mm — paste more displaced than this from its pad is snapped
// Rule-5 slabs at INSET 0 abut and re-form the land, so the release area-ratio
// is the LAND's (TPSM82913 B0QFN: 1.093 @ 0.12 mm) instead of the sliver's
// (0.365) — stencil-policy R6.3, 2026-07-28. Laser stencil cutters merge
// contiguous apertures.
const SYNTH_INSET = 0 // mm — per-side inset of synthesized slab apertures
const SYNTH_MIN_DIM = 0.15 // mm — disjoint slivers below this get no own aperture
const SYNTH_ID_MARK = "paste_synth_polygon" // survives panel-merge id-prefixing
const SYNTH_PILL_ID_MARK = "paste_synth_pill" // rule 5b; survives panel-merge id-prefixing

// ------------------------------------------------------- copper identity marks
// `<CopperMark>` (boards/tscircuit/silk/copper-mark.tsx) emits the board's drawing number and
// QUAD 33 knockout plate as POLYGON SMTPADS on a chip named MARK<n>: letters are
// copper, the plate is a slab with the letters cut out, all mask-opened so ENIG
// plates them gold. They are ARTWORK — no part is ever placed on them, so a
// stencil aperture there would print paste onto bare board and reflow it into
// beads across the mark. Same disposition as R6.0 test points (bare probe pads),
// reached by a different route: TPs are typed (ftype simple_test_point), marks
// are named (there is no ftype for "this is etch art"), so the key is the
// component-name prefix. Panel-safe: build-panel.ts prefixes only *_id fields,
// never source_component.name, so the plain prefix matches on the panel too.
export const MARK_NAME_PREFIX = "MARK"

/** pcb_component ids of every copper identity mark (name prefix MARK). */
export function markPcbComponentIds(circuitJson: Cj[]): Set<string> {
  const srcIds = new Set<string>()
  for (const e of circuitJson) {
    if (e.type === "source_component" && typeof e.name === "string" && e.name.startsWith(MARK_NAME_PREFIX)) {
      srcIds.add(e.source_component_id)
    }
  }
  const pcbIds = new Set<string>()
  for (const e of circuitJson) {
    if (e.type === "pcb_component" && srcIds.has(e.source_component_id)) pcbIds.add(e.pcb_component_id)
  }
  return pcbIds
}

// ---------------------------------------------------------------- rule 6 policy
// Stencil aperture policy (2026-07-28):
// @tscircuit/core hard-codes paste at 0.70 linear × pad = 49 % area, putting
// 124/465 panel apertures below the IPC-7525 release floor (AR ≥ 0.66) at the
// 0.12 mm stencil this order pins. Every TI part on the fleet publishes a 1:1
// EXAMPLE STENCIL DESIGN at 0.125 mm. Ordered rules, first match wins, every
// aperture ≤ 1:1 of its land:
//   R6.0 test points (ftype simple_test_point)      → NO paste (bare probe pads)
//   R6.1 datasheet exposed pads                      → vendor windowpane (table)
//   R6.2 leadless/fine-pitch ICs + connectors        → 1:1 of land
//   R6.3 polygon lands                               → rule-5 slabs at inset 0
//   R6.4 everything else                             → 0.90 linear (81 % area)
export const STENCIL_THICKNESS_MM = 0.12 // pinned on the order form; AR gate evaluates here

const FINE_PITCH_PNS = new Set([
  "C2866278", // OPA2210IDRGR WSON-8 (TI DRG0008B stencil p.43: 1:1 @ 0.125)
  "C42414591", // TAD5242IRGER VQFN-24 (TI RGE0024R p.44: 1:1)
  "C114839", // TPS7A4700RGWR VQFN-20 (TI RGW0020A p.31: 1:1)
  "C5987117", // TPSM82913RDUR B0QFN-28 (TI RDU0028A p.37: 1:1)
  "C22456640", // TPSM82912RDUR — same RDU B0QFN-28 land pattern (2026-08-23 PN swap; both C#s kept so either variant gets the TI rules)
  "C5187468", // USB-C 16P, 0.5 mm pitch — fine-pitch class by geometry
  "C22450636", // TLV1822DGKR VSSOP-8, amp U51 (TI SNOSDC8E DGK0008A EXAMPLE STENCIL DESIGN, PDF p.62: 1.4 × 0.45 apertures on 1.4 × 0.45 lands, 1:1)
])

/** R6.1 exposed-pad windowpanes, verbatim from the TI EXAMPLE STENCIL DESIGN
 *  drawings (land dims verified equal to ours to <1 µm). dx/dy are window
 *  centers relative to the land center. */
const EP_WINDOWS: Array<{
  pn: string
  land: [number, number] // [width, height] as it appears in OUR footprint
  windows: Array<{ dx: number; dy: number; w: number; h: number }>
}> = [
  // Window centers verified against the TI drawings (2026-07-28): all three
  // grid parts dimension a constant
  // 0.20 mm central web (web = 2·offset − size, reconciling independently in
  // each drawing; coverage reproduces TI's printed % labels). NOT flush-to-
  // ends — the land-edge margin absorbs the remainder.
  {
    // OPA2210 WSON-8 EP 1.5 × 2.4 → 2 windows 1.47 × 1.07 (DRG0008B p.43:
    // "(0.635)" + "(1.07)"). Our land is 1.5 wide vs TI's 1.45, so the 1.47
    // window sits 0.015/side INSIDE ours — expected, no action.
    pn: "C2866278",
    land: [1.5, 2.4],
    windows: [
      { dx: 0, dy: -0.635, w: 1.47, h: 1.07 },
      { dx: 0, dy: +0.635, w: 1.47, h: 1.07 },
    ],
  },
  {
    // TAD5242 VQFN-24 EP 2.1 SQ → 4 windows SQ 0.94, 2×2 grid (RGE0024R p.44:
    // "2X (0.57)" + "4X SQ (0.94)"; 80.1 % vs TI's printed "80 %")
    pn: "C42414591",
    land: [2.1, 2.1],
    windows: [
      { dx: -0.57, dy: -0.57, w: 0.94, h: 0.94 },
      { dx: +0.57, dy: -0.57, w: 0.94, h: 0.94 },
      { dx: -0.57, dy: +0.57, w: 0.94, h: 0.94 },
      { dx: +0.57, dy: +0.57, w: 0.94, h: 0.94 },
    ],
  },
  {
    // TPS7A4700 VQFN-20 EP 3.15 SQ → 4 windows SQ 1.37, 2×2 grid (RGW0020A
    // p.31: "2X (0.785)" + "4X SQ (1.37)"; 75.7 % vs TI's printed "75 %")
    pn: "C114839",
    land: [3.15, 3.15],
    windows: [
      { dx: -0.785, dy: -0.785, w: 1.37, h: 1.37 },
      { dx: +0.785, dy: -0.785, w: 1.37, h: 1.37 },
      { dx: -0.785, dy: +0.785, w: 1.37, h: 1.37 },
      { dx: +0.785, dy: +0.785, w: 1.37, h: 1.37 },
    ],
  },
  {
    // TPSM82913 inner power lands: 1.15 SQ → single 1.08 SQ window (89 %);
    // 1.15 × 1.65 → single 1.08 × 1.51 (86 %). Centered.
    pn: "C5987117",
    land: [1.15, 1.15],
    windows: [{ dx: 0, dy: 0, w: 1.08, h: 1.08 }],
  },
  {
    pn: "C5987117",
    land: [1.15, 1.65],
    windows: [{ dx: 0, dy: 0, w: 1.08, h: 1.51 }],
  },
  {
    // TPSM82912RDUR (C22456640) — identical RDU land pattern to the 82913
    // (EasyEDA pad tables byte-equal, 2026-08-23); same windows.
    pn: "C22456640",
    land: [1.15, 1.15],
    windows: [{ dx: 0, dy: 0, w: 1.08, h: 1.08 }],
  },
  {
    pn: "C22456640",
    land: [1.15, 1.65],
    windows: [{ dx: 0, dy: 0, w: 1.08, h: 1.51 }],
  },
]
const WIN_ID_MARK = "paste_win" // rule-6.1 output; survives panel-merge prefixing
const R64_SCALE = 0.9 // linear; 81 % area — industry norm for chip passives

/** Decompose a rectilinear polygon into maximal axis-aligned rects (scanline
 *  bands over unique Ys, even-odd x-intervals at each band midpoint, then
 *  vertical merge of bands with identical intervals). */
export function rectilinearSlabs(
  points: Array<{ x: number; y: number }>,
): Array<{ x0: number; y0: number; x1: number; y1: number }> {
  const ys = [...new Set(points.map((p) => p.y))].sort((a, b) => a - b)
  const n = points.length
  type Band = { y0: number; y1: number; ivals: Array<[number, number]> }
  const bands: Band[] = []
  for (let i = 0; i + 1 < ys.length; i++) {
    const y0 = ys[i]
    const y1 = ys[i + 1]
    const ym = (y0 + y1) / 2
    const xs: number[] = []
    for (let j = 0; j < n; j++) {
      const a = points[j]
      const b = points[(j + 1) % n]
      // vertical (or near-vertical) edges crossing the band midpoint
      if (Math.min(a.y, b.y) < ym && Math.max(a.y, b.y) > ym) {
        xs.push(a.x + ((b.x - a.x) * (ym - a.y)) / (b.y - a.y))
      }
    }
    xs.sort((a, b) => a - b)
    const ivals: Array<[number, number]> = []
    for (let j = 0; j + 1 < xs.length; j += 2) ivals.push([xs[j], xs[j + 1]])
    if (ivals.length) bands.push({ y0, y1, ivals })
  }
  // merge vertically adjacent bands with identical interval sets
  const rects: Array<{ x0: number; y0: number; x1: number; y1: number }> = []
  const sameIvals = (a: Band, b: Band) =>
    a.ivals.length === b.ivals.length &&
    a.ivals.every((iv, k) => Math.abs(iv[0] - b.ivals[k][0]) < 1e-6 && Math.abs(iv[1] - b.ivals[k][1]) < 1e-6)
  let run: Band | null = null
  const flush = () => {
    if (!run) return
    for (const [x0, x1] of run.ivals) rects.push({ x0, y0: run.y0, x1, y1: run.y1 })
    run = null
  }
  for (const b of bands) {
    if (run && sameIvals(run, b) && Math.abs(run.y1 - b.y0) < 1e-6) {
      run.y1 = b.y1
    } else {
      flush()
      run = { y0: b.y0, y1: b.y1, ivals: b.ivals.map((iv) => [...iv] as [number, number]) }
    }
  }
  flush()
  return rects
}

export function normalizePaste(
  circuitJson: Cj[],
  opts: { fingerComponentNames?: string[] } = {},
): { circuitJson: Cj[]; stats: PasteStats } {
  const fingerNames = new Set(opts.fingerComponentNames ?? ["J1"])
  const stats: PasteStats = {
    droppedPlatedHole: 0,
    droppedFinger: 0,
    droppedMark: 0,
    exemptMarkPads: 0,
    snapped: 0,
    kept: 0,
    synthesizedPolygon: 0,
    synthesizedPill: 0,
    replacedCore: 0,
    r60TestPointDropped: 0,
    r61Windowpaned: 0,
    r62OneToOne: 0,
    r64Rescaled: 0,
    failures: [],
    notes: [],
  }

  // source_component name → pcb_component_id (edge connectors to strip).
  // Collect ALL sources with a finger name (a merged panel json carries one
  // "J1" per instance — five edge connectors AND the PSU screw terminal; a
  // last-write-wins name map silently kept only the terminal, so no finger
  // paste was stripped on the panel). THT-only J1s have no paste, so matching
  // them too is harmless.
  const fingerPcbComponentIds = new Set<string>()
  const fingerSrcIds = new Set<string>()
  for (const e of circuitJson) {
    if (e.type === "source_component" && typeof e.name === "string" && fingerNames.has(e.name)) {
      fingerSrcIds.add(e.source_component_id)
    }
  }
  for (const e of circuitJson) {
    if (e.type === "pcb_component" && fingerSrcIds.has(e.source_component_id)) {
      fingerPcbComponentIds.add(e.pcb_component_id)
    }
  }

  // Copper identity marks: artwork, never pasted (see MARK_NAME_PREFIX).
  const markPcbIds = markPcbComponentIds(circuitJson)

  const padById = new Map<string, Cj>()
  for (const e of circuitJson) {
    if (e.type === "pcb_smtpad") padById.set(e.pcb_smtpad_id, e)
  }

  const out: Cj[] = []
  for (const e of circuitJson) {
    if (e.type !== "pcb_solder_paste") {
      out.push(e)
      continue
    }
    // rule 1: plated-hole / orphan paste
    if (!e.pcb_smtpad_id) {
      stats.droppedPlatedHole++
      continue
    }
    const pad = padById.get(e.pcb_smtpad_id)
    if (!pad) {
      stats.droppedPlatedHole++
      stats.notes.push(`paste ${e.pcb_solder_paste_id ?? "?"} references missing pad ${e.pcb_smtpad_id} — dropped`)
      continue
    }
    // rule 3: gold fingers
    if (fingerPcbComponentIds.has(pad.pcb_component_id)) {
      stats.droppedFinger++
      continue
    }
    // rule 3b: copper identity marks (core pastes their polygon pads)
    if (markPcbIds.has(pad.pcb_component_id)) {
      stats.droppedMark++
      continue
    }
    // Rule-5 slabs / rule-6.1 windows from an earlier pass: DROP — both are
    // regenerated deterministically below (identical bytes on a re-run), and
    // the rule-4 snap would otherwise drag the off-center apertures onto the
    // pad center. Regenerating (rather than keeping) also self-heals inputs
    // carrying pre-policy slab geometry (the inset-0.06 era), which the AR
    // census's slab-union assumption would mis-grade.
    const eid = String(e.pcb_solder_paste_id ?? "")
    if (eid.includes(SYNTH_ID_MARK) || eid.includes(SYNTH_PILL_ID_MARK) || eid.includes(WIN_ID_MARK)) {
      continue
    }
    if (pad.shape === "polygon" || pad.shape === "rotated_pill") {
      stats.replacedCore++
      continue
    }
    // rule 4: coincidence guard against core placing paste off its pad.
    // Polygon pads/paste carry world-coord `points` instead of x/y.
    const center = (el: Cj): { x: number; y: number } | null => {
      if (Number.isFinite(el.x) && Number.isFinite(el.y)) return { x: el.x, y: el.y }
      if (Array.isArray(el.points) && el.points.length >= 3) {
        const xs = el.points.map((q: Cj) => q.x)
        const ys = el.points.map((q: Cj) => q.y)
        return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 }
      }
      return null
    }
    const pc = center(pad)
    const ec = center(e)
    if (pc && ec) {
      const dx = ec.x - pc.x
      const dy = ec.y - pc.y
      if (Math.hypot(dx, dy) > SNAP_TOL) {
        if (Number.isFinite(e.x)) {
          e.x = (e.x ?? 0) - dx
          e.y = (e.y ?? 0) - dy
        } else if (Array.isArray(e.points)) {
          e.points = e.points.map((q: Cj) => ({ ...q, x: q.x - dx, y: q.y - dy }))
        }
        stats.snapped++
        stats.notes.push(
          `paste on ${e.pcb_smtpad_id} displaced ${Math.hypot(dx, dy).toFixed(2)}mm — snapped to pad`,
        )
      }
    }
    stats.kept++
    out.push(e)
  }

  // rule 5: slab apertures for every polygon land
  for (const pad of padById.values()) {
    if (pad.shape !== "polygon") continue
    if (!Array.isArray(pad.points) || pad.points.length < 3) continue
    if (fingerPcbComponentIds.has(pad.pcb_component_id)) continue
    // MARK* identity marks: letters/plate slabs are artwork — synthesizing
    // slabs here would print paste across the whole mark.
    if (markPcbIds.has(pad.pcb_component_id)) {
      stats.exemptMarkPads++
      continue
    }
    const pts = pad.points.map((q: Cj) => ({ x: Number(q.x), y: Number(q.y) }))
    let emitted = 0
    for (const r of rectilinearSlabs(pts)) {
      const w = r.x1 - r.x0
      const h = r.y1 - r.y0
      const ix = Math.min(SYNTH_INSET, Math.max(0, (w - SYNTH_MIN_DIM) / 2))
      const iy = Math.min(SYNTH_INSET, Math.max(0, (h - SYNTH_MIN_DIM) / 2))
      const iw = w - 2 * ix
      const ih = h - 2 * iy
      if (iw < SYNTH_MIN_DIM || ih < SYNTH_MIN_DIM) continue // sliver band
      out.push({
        type: "pcb_solder_paste",
        pcb_solder_paste_id: `${SYNTH_ID_MARK}_${pad.pcb_smtpad_id}_${emitted}`,
        shape: "rect",
        layer: pad.layer,
        x: (r.x0 + r.x1) / 2,
        y: (r.y0 + r.y1) / 2,
        width: iw,
        height: ih,
        pcb_component_id: pad.pcb_component_id,
        pcb_smtpad_id: pad.pcb_smtpad_id,
      })
      emitted++
    }
    if (emitted) {
      stats.synthesizedPolygon++
    } else {
      stats.notes.push(`polygon pad ${pad.pcb_smtpad_id} has no synthesizable slab: LEFT UNPASTED`)
    }
  }

  // rule 5b: an inscribed rect aperture for each rotated pill at a quarter-turn
  for (const pad of padById.values()) {
    if (pad.shape !== "rotated_pill") continue
    if (fingerPcbComponentIds.has(pad.pcb_component_id) || markPcbIds.has(pad.pcb_component_id)) continue
    const turns = (((pad.ccw_rotation ?? 0) % 360) + 360) % 360
    if (turns % 90 !== 0) {
      stats.notes.push(`rotated pill ${pad.pcb_smtpad_id} at ${turns}° is not at a quarter-turn: LEFT UNPASTED`)
      continue
    }
    const across = Math.min(pad.width, pad.height) // the pill's width; its ends are semicircles of this diameter
    const along = Math.max(pad.width, pad.height)
    const r = across / 2
    const h = across * R64_SCALE
    const len = along - across + 2 * Math.sqrt(r * r - (h / 2) * (h / 2)) // corners on the round ends
    const longInX = (pad.width >= pad.height) === (turns % 180 === 0)
    out.push({
      type: "pcb_solder_paste",
      pcb_solder_paste_id: `${SYNTH_PILL_ID_MARK}_${pad.pcb_smtpad_id}`,
      shape: "rect",
      layer: pad.layer,
      x: pad.x,
      y: pad.y,
      width: longInX ? len : h,
      height: longInX ? h : len,
      pcb_component_id: pad.pcb_component_id,
      pcb_smtpad_id: pad.pcb_smtpad_id,
    })
    stats.synthesizedPill++
  }
  if (stats.replacedCore) {
    stats.notes.push(
      `core paste on ${stats.replacedCore} polygon or rotated-pill land(s) replaced: ${stats.synthesizedPolygon} polygon(s) slabbed, ${stats.synthesizedPill} pill(s) given an inscribed rect`,
    )
  }

  // ---------------------------------------------------------------- rule 6
  // Aperture policy (header comment). Deterministic function of
  // pad geometry — idempotent by construction across the panel's second pass.
  const srcById = new Map<string, Cj>()
  const pcbToSrc = new Map<string, string>()
  for (const e of circuitJson) {
    if (e.type === "source_component") srcById.set(e.source_component_id, e)
    if (e.type === "pcb_component") pcbToSrc.set(e.pcb_component_id, e.source_component_id)
  }
  const scOf = (pad: Cj): Cj | undefined => srcById.get(pcbToSrc.get(pad.pcb_component_id) ?? "")
  const pnOf = (sc: Cj | undefined): string | undefined => sc?.supplier_part_numbers?.jlcpcb?.[0]

  const pasteByPad = new Map<string, Cj[]>()
  for (const e of out) {
    if (e.type === "pcb_solder_paste" && e.pcb_smtpad_id) {
      const l = pasteByPad.get(e.pcb_smtpad_id) ?? []
      l.push(e)
      pasteByPad.set(e.pcb_smtpad_id, l)
    }
  }

  const dimsMatch = (pad: Cj, land: [number, number]): "as-is" | "swapped" | null => {
    const tol = 0.02
    const w = pad.width ?? 0, h = pad.height ?? 0
    if (Math.abs(w - land[0]) < tol && Math.abs(h - land[1]) < tol) return "as-is"
    if (Math.abs(w - land[1]) < tol && Math.abs(h - land[0]) < tol) return "swapped"
    return null
  }

  const dropPaste = new Set<Cj>()
  for (const pad of padById.values()) {
    if (fingerPcbComponentIds.has(pad.pcb_component_id)) continue
    if (markPcbIds.has(pad.pcb_component_id)) continue // artwork, never pasted
    const sc = scOf(pad)
    const pn = pnOf(sc)
    const pastes = pasteByPad.get(pad.pcb_smtpad_id) ?? []

    // R6.0 — test points: bare probe pads, no paste. (Also removes the two
    // tightest different-net paste gaps on the panel: TPSM land↔TP1 0.170 mm.)
    if (sc?.ftype === "simple_test_point") {
      if (pastes.length) {
        for (const p of pastes) dropPaste.add(p)
        stats.r60TestPointDropped += pastes.length
      }
      continue
    }

    // R6.1 — datasheet exposed pads: vendor windowpane.
    if (pn) {
      const row = EP_WINDOWS.find((r) => r.pn === pn && dimsMatch(pad, r.land) !== null)
      if (row) {
        const orient = dimsMatch(pad, row.land)!
        for (const p of pastes) dropPaste.add(p)
        row.windows.forEach((wdw, i) => {
          const [dx, dy, w, h] = orient === "as-is" ? [wdw.dx, wdw.dy, wdw.w, wdw.h] : [wdw.dy, wdw.dx, wdw.h, wdw.w]
          out.push({
            type: "pcb_solder_paste",
            pcb_solder_paste_id: `${WIN_ID_MARK}_${pad.pcb_smtpad_id}_${i}`,
            shape: "rect",
            layer: pad.layer,
            x: pad.x + dx,
            y: pad.y + dy,
            width: w,
            height: h,
            pcb_component_id: pad.pcb_component_id,
            pcb_smtpad_id: pad.pcb_smtpad_id,
          })
        })
        stats.r61Windowpaned++
        continue
      }
    }

    // R6.3 — polygon lands: rule-5 inset-0 slabs already re-form the land.
    if (pad.shape === "polygon") continue
    // Rotated pills: rule 5b's aperture is already final, sized in the pill's own frame.
    if (pad.shape === "rotated_pill") continue

    // R6.2 / R6.4 — rescale existing apertures as an absolute function of the
    // pad (never of the current aperture, so re-runs cannot compound).
    const scale = pn && FINE_PITCH_PNS.has(pn) ? 1.0 : R64_SCALE
    for (const p of pastes) {
      if (dropPaste.has(p)) continue
      if (typeof p.radius === "number" && p.width == null) {
        p.radius = (pad.radius ?? p.radius / 0.7) * scale
      } else if (Number.isFinite(pad.width) && Number.isFinite(pad.height)) {
        p.width = pad.width * scale
        p.height = pad.height * scale
        p.x = pad.x
        p.y = pad.y
      }
      if (scale === 1.0) stats.r62OneToOne++
      else stats.r64Rescaled++
    }
  }
  const finalOut = out.filter((e) => !dropPaste.has(e))
  stats.failures = pasteCoverageGaps(finalOut, opts).map(
    (g) => `${g.componentName} pad ${g.padId} (${g.layer}) leaves the stencil policy with ${(g.coverage * 100).toFixed(1)} % of its land pasted, under ${MIN_PASTE_COVERAGE * 100} %`,
  )
  if (stats.exemptMarkPads || stats.droppedMark) {
    stats.notes.push(
      `copper identity marks (${MARK_NAME_PREFIX}*): ${stats.exemptMarkPads} pad(s) left unpasted by design, ${stats.droppedMark} stray aperture(s) removed`,
    )
  }
  if (stats.r60TestPointDropped || stats.r61Windowpaned || stats.r62OneToOne || stats.r64Rescaled) {
    stats.notes.push(
      `rule 6 aperture policy: ${stats.r60TestPointDropped} test-point aperture(s) removed, ${stats.r61Windowpaned} EP(s) windowpaned, ${stats.r62OneToOne} fine-pitch aperture(s) at 1:1, ${stats.r64Rescaled} rescaled to ${R64_SCALE}`,
    )
  }

  return { circuitJson: finalOut, stats }
}

/** IPC-7525 area-ratio census: every paste aperture must release from the
 *  pinned stencil (AR = area/(perimeter·t) ≥ 0.66 at STENCIL_THICKNESS_MM).
 *  This is the SUFFICIENCY gate the presence gate (pasteCoverageGaps) lacks —
 *  the exact one-level-up blind spot the 2026-07-28 completeness workflow
 *  confirmed (presence checked, releasability not). Polygon-pad slab groups
 *  are evaluated as their union (the land itself — slabs abut at inset 0).
 *  Known TI-sanctioned exception, reported SOFT: TAD5242 0.25 mm-square corner
 *  anchors (electrically unconnected; TI's own RGE0024R stencil ships AR 0.500
 *  at 0.125 mm — ours is 0.521 at 0.12). */
export function pasteAreaRatioFindings(
  circuitJson: Cj[],
  t: number = STENCIL_THICKNESS_MM,
): Array<{ padId: string; pasteId: string; ar: number; severity: "hard" | "soft"; note: string }> {
  const padById = new Map<string, Cj>()
  for (const e of circuitJson) if (e.type === "pcb_smtpad") padById.set(e.pcb_smtpad_id, e)
  const srcById = new Map<string, Cj>()
  const pcbToSrc = new Map<string, string>()
  for (const e of circuitJson) {
    if (e.type === "source_component") srcById.set(e.source_component_id, e)
    if (e.type === "pcb_component") pcbToSrc.set(e.pcb_component_id, e.source_component_id)
  }
  const pnOfPad = (pad: Cj | undefined): string | undefined =>
    srcById.get(pcbToSrc.get(pad?.pcb_component_id ?? "") ?? "")?.supplier_part_numbers?.jlcpcb?.[0]

  const out: Array<{ padId: string; pasteId: string; ar: number; severity: "hard" | "soft"; note: string }> = []
  const seenSlabPads = new Set<string>()
  for (const e of circuitJson) {
    if (e.type !== "pcb_solder_paste") continue
    const id = String(e.pcb_solder_paste_id ?? "")
    const pad = padById.get(e.pcb_smtpad_id ?? "")
    let ar: number | null = null
    let unionNote = ""
    if (id.includes(SYNTH_ID_MARK)) {
      // slab group → union = the polygon land; grade once per pad
      if (!pad || seenSlabPads.has(pad.pcb_smtpad_id)) continue
      seenSlabPads.add(pad.pcb_smtpad_id)
      if (Array.isArray(pad.points) && pad.points.length >= 3) {
        let area = 0
        let perim = 0
        const pts = pad.points
        for (let i = 0; i < pts.length; i++) {
          const a = pts[i], b = pts[(i + 1) % pts.length]
          area += a.x * b.y - b.x * a.y
          perim += Math.hypot(b.x - a.x, b.y - a.y)
        }
        ar = Math.abs(area) / 2 / (perim * t)
        unionNote = " (slab-union = land)"
      }
    } else if (typeof e.radius === "number" && e.width == null) {
      ar = (2 * e.radius) / (4 * t)
    } else if (Number.isFinite(e.width) && Number.isFinite(e.height)) {
      ar = (e.width * e.height) / (2 * (e.width + e.height) * t)
    }
    if (ar === null || ar >= 0.66) continue
    const pn = pnOfPad(pad)
    const isTadAnchor =
      pn === "C42414591" && pad && Math.abs((pad.width ?? 0) - 0.25) < 0.03 && Math.abs((pad.height ?? 0) - 0.25) < 0.03
    out.push({
      padId: pad?.pcb_smtpad_id ?? "?",
      pasteId: id || "?",
      ar: Number(ar.toFixed(4)),
      severity: isTadAnchor ? "soft" : "hard",
      note: isTadAnchor
        ? `TAD5242 corner anchor — unconnected, TI RGE0024R ships AR 0.500; ours ${ar.toFixed(3)} @ ${t} mm${unionNote}`
        : `AR ${ar.toFixed(4)} < 0.66 release floor @ ${t} mm stencil${unionNote}`,
    })
  }
  return out
}

// Lowest policy row is TI RGW0020A's windowpane, 75.7 % of the TPS7A4700 land; core's
// default 0.7 linear inset is 49 %, so this floor sits between the two.
export const MIN_PASTE_COVERAGE = 0.7

export type PasteCoverageGap = { padId: string; componentName: string; layer: string; coverage: number }

const stadiumArea = (w: number, h: number) => {
  const across = Math.min(w, h)
  return across * (Math.max(w, h) - across) + Math.PI * (across / 2) ** 2
}

/** Copper or aperture area in mm²; NaN for a shape it cannot size, which grades as a gap. */
function featureArea(e: Cj): number {
  if (Array.isArray(e.points) && e.points.length >= 3) {
    let twice = 0
    for (let i = 0; i < e.points.length; i++) {
      const a = e.points[i], b = e.points[(i + 1) % e.points.length]
      twice += a.x * b.y - b.x * a.y
    }
    return Math.abs(twice) / 2
  }
  if (e.shape === "circle") return Math.PI * e.radius ** 2
  if (e.shape === "pill" || e.shape === "rotated_pill") return stadiumArea(e.width, e.height)
  if (e.shape === "rect" || e.shape === "rotated_rect") return e.width * e.height
  return Number.NaN
}

/** Structural paste-coverage gate: every smtpad on an outer layer must leave the
 *  CAM with at least MIN_PASTE_COVERAGE of its land pasted (coverage 0 is a pad
 *  with no aperture at all). Three designed exemptions, each keyed to what the
 *  pad IS: finger components (wipe contacts), test points (bare probe pads,
 *  R6.0), and MARK* copper identity marks (etch artwork, spec §6).
 *  Run against post-CAM fab.circuit.json — this is the class that shipped the
 *  TPSM82913 VIN land with zero stencil aperture past JLCDFM and 21 gates. */
export function pasteCoverageGaps(
  circuitJson: Cj[],
  opts: { fingerComponentNames?: string[] } = {},
): PasteCoverageGap[] {
  const fingerNames = new Set(opts.fingerComponentNames ?? ["J1"])
  const fingerSrcIds = new Set<string>()
  for (const e of circuitJson) {
    if (e.type === "source_component" && typeof e.name === "string") {
      // panel-merged names are instance-prefixed (A1J1); match on suffix
      for (const fn of fingerNames) {
        if (e.name === fn || e.name.endsWith(fn)) fingerSrcIds.add(e.source_component_id)
      }
    }
  }
  const fingerPcbIds = new Set<string>()
  const pcbToSrc = new Map<string, string>()
  for (const e of circuitJson) {
    if (e.type === "pcb_component") {
      pcbToSrc.set(e.pcb_component_id, e.source_component_id)
      if (fingerSrcIds.has(e.source_component_id)) fingerPcbIds.add(e.pcb_component_id)
    }
  }
  const srcNames = new Map<string, string>()
  for (const e of circuitJson) {
    if (e.type === "source_component") srcNames.set(e.source_component_id, e.name ?? "?")
  }
  const pastedArea = new Map<string, number>()
  for (const e of circuitJson) {
    if (e.type === "pcb_solder_paste" && e.pcb_smtpad_id) {
      pastedArea.set(e.pcb_smtpad_id, (pastedArea.get(e.pcb_smtpad_id) ?? 0) + featureArea(e))
    }
  }
  // rule-6.0 designed exception: test points are bare probe pads, never pasted
  const testPointPcbIds = new Set<string>()
  const tpSrc = new Set<string>()
  for (const e of circuitJson) {
    if (e.type === "source_component" && e.ftype === "simple_test_point") tpSrc.add(e.source_component_id)
  }
  for (const e of circuitJson) {
    if (e.type === "pcb_component" && tpSrc.has(e.source_component_id)) testPointPcbIds.add(e.pcb_component_id)
  }
  // designed exception: MARK* copper identity marks are etch artwork, not lands
  // — nothing is placed on them, so "unpasted" is the specified state, not a
  // gap. Keeping this list explicit (rather than exempting all polygon pads)
  // preserves the census's whole reason for existing: the TPSM82913 VIN land
  // that shipped unpasted was itself a polygon pad.
  const markPcbIds = markPcbComponentIds(circuitJson)
  const gaps: PasteCoverageGap[] = []
  for (const e of circuitJson) {
    if (e.type !== "pcb_smtpad") continue
    if (e.layer !== "top" && e.layer !== "bottom") continue
    if (fingerPcbIds.has(e.pcb_component_id)) continue
    if (testPointPcbIds.has(e.pcb_component_id)) continue
    if (markPcbIds.has(e.pcb_component_id)) continue
    const coverage = (pastedArea.get(e.pcb_smtpad_id) ?? 0) / featureArea(e)
    if (coverage >= MIN_PASTE_COVERAGE) continue
    gaps.push({
      padId: e.pcb_smtpad_id,
      componentName: srcNames.get(pcbToSrc.get(e.pcb_component_id) ?? "") ?? e.pcb_component_id ?? "?",
      layer: e.layer,
      coverage,
    })
  }
  return gaps
}
