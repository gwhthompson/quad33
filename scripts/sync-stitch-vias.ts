#!/usr/bin/env bun
/**
 * Synchronise per-board StitchVias coordinates with the latest built circuit.json.
 *
 * Resolves every top-layer pad on a "plane net" to its x,y position and
 * writes a generated TS module. Boards import this file instead of
 * hardcoding stitch coords, so a pcbPack reshuffle no longer leaves vias
 * floating in the wrong spot.
 *
 * Plane nets and the component skip-list default to values DERIVED from the
 * board source (scripts/lib/stitch-plane-config.ts) — a bare invocation is
 * always canonical. `--nets` / `--skip-components` are explicit overrides.
 *
 *   bun run scripts/sync-stitch-vias.ts <board> [--nets GND,HT] [--skip-components J1]
 *
 * Workflow:
 *   1. bun run build              (initial build, possibly stale stitches)
 *   2. bun run sync:stitch-vias   (regenerates per-board stitch data)
 *   3. bun run build              (final build with current stitches)
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs"
import { dirname, join } from "node:path"
import { deriveStitchConfig } from "./lib/stitch-plane-config"
import { MARK_NAME_PREFIX } from "./lib/normalize-paste"
import { COINCIDENT_DRILL_TOL_MM } from "./lib/normalize-drills"

interface PcbSmtPad {
  type: "pcb_smtpad"
  pcb_smtpad_id: string
  pcb_port_id?: string
  pcb_component_id?: string
  x: number
  y: number
  layer: string
}

interface PcbPort {
  type: "pcb_port"
  pcb_port_id: string
  source_port_id: string
}

interface SourcePort {
  type: "source_port"
  source_port_id: string
  name?: string
  source_component_id?: string
}

interface SourceComponent {
  type: "source_component"
  source_component_id: string
  name?: string
}

interface SourceTrace {
  type: "source_trace"
  source_trace_id: string
  connected_source_port_ids: string[]
  connected_source_net_ids: string[]
  subcircuit_connectivity_map_key?: string
}

interface SourceNet {
  type: "source_net"
  source_net_id: string
  name: string
}

interface PcbTrace {
  type: "pcb_trace"
  pcb_trace_id: string
  source_trace_id?: string
}

interface TraceVia {
  type: "pcb_via"
  pcb_trace_id: string
  x: number
  y: number
}

const args = process.argv.slice(2)
const board = args[0]
if (!board) {
  console.error("Usage: bun run scripts/sync-stitch-vias.ts <board> [--nets GND,HT]")
  process.exit(2)
}

// Defaults are DERIVED from the board source (scripts/lib/stitch-plane-config.ts):
// plane nets from the board's PourStackUp4Layer powerNet prop, skip list from
// its edge-connector instances. The flags remain as explicit overrides only —
// a bare invocation is always the canonical one.
const derived = deriveStitchConfig(process.cwd(), board)

const netsArg = args.indexOf("--nets")
const planeNets = netsArg >= 0 && args[netsArg + 1]
  ? args[netsArg + 1].split(",").map((s) => s.trim())
  : derived.planeNets

const skipArg = args.indexOf("--skip-components")
const skipComponents = new Set(
  skipArg >= 0 && args[skipArg + 1]
    ? args[skipArg + 1].split(",").map((s) => s.trim())
    : derived.skipComponents,
)

// ── Per-board stitch-via overrides (JLCDFM pad-spacing remediation 2026-07-08) ──
// Keyed by the pad's generator LABEL — `<component>.<sourcePortName>`, e.g.
// "U3.A2" (the QFN corner anchor), NOT "<comp>.pinN". Cross-check the `near`
// field of the committed generated/<board>.stitch-vias.ts to confirm a label.
//
//  · dropPads — emit NO in-pad via for these pads. Used (a) where the
//    0.55/0.5 annulus would form a near-tangent "kissing" pair with a
//    neighbouring via (JLCDFM pad-spacing DANGER) or sit <0.127 mm from a
//    DIFFERENT-net pad at the 0.5 mm annular floor, and (b) where a copper
//    spoke bonds the pad to an exposed pad carrying its own via array
//    (TAD5242 central-ground-area, SLASF31A §7.4.1 — TI puts vias in the
//    EP only, never in pin pads). A dropped pad MUST have an explicit
//    top-copper route to same-net copper that reaches the plane: the top
//    GND pour is carved off EVERY pad (CAM antipad separation), so a pad
//    with no via and no trace is a FLOATING islet — the pour never bonds
//    it. Never drop an EP via (F9(c), ≤0.2 V VSSA↔EP).
//
//  · padSizes — force a specific outer diameter (mm), bypassing the automatic
//    fine-pitch shrink. Used to pull a via off the default 0.55 down to 0.5
//    (ring 0.150) or to the project floor 0.45 (ring 0.125) where that alone
//    clears a different-net neighbour to ≥0.127 mm without disturbing any
//    merged bond. Sizes follow ADR-038 (0.55 default / 0.45 floor, Ø0.2 drill).
//    0.45 is JLC's NO-SURCHARGE boundary on a 0.2 drill, not their capability
//    limit (0.05 ring): the 2026-08-09 PTH-vs-via annular ring review
//    split the component-PTH annular row (0.15 absolute / 0.20 recommended)
//    from the separate via row that actually governs here. Each 0.45 via emits
//    exactly ONE soft `via-annular` row — JLC's advisory point is 0.150, so a
//    via sitting on the project floor is visible BY DESIGN. Never pre-waive it.
//
//  · padPositions — emit the via at an explicit (x,y) instead of the pad
//    centre. Used when a datasheet MANDATES an in-pad bond (e.g. TPSM82913
//    §8.4.1 requires PSNS tied directly to PGND with a via) but the pad centre
//    puts the via <0.127 mm from a different-net neighbour: offset the via
//    within/overlapping its own same-net pad so it still bonds the pad to the
//    plane while opening the cross-net clearance. Keep the offset small enough
//    that the via still overlaps the pad copper.
//    Positions are BOARD-ABSOLUTE and coupled to the owning component's placement
//    — if the part moves, re-derive them. Vet a candidate against EVERY copper
//    layer, not just the top pad row: a stitch via is full-stack, and the
//    2026-08-03 preamp U2 case had a *bottom*-layer trace (SK_OUT_L) become the
//    binding neighbour at 0.129 mm once the via moved, which a top-only sweep
//    would have shipped as a fresh sub-0.15 pair.
//  · extraVias — additional plane-bond vias APPENDED to a net's list, at
//    explicit positions (not derived from any pad). Used to add a thermal/
//    current via array inside a large exposed pad whose datasheet wants ≥N vias
//    but the pad harvests only one (its centre). Positions are board-absolute,
//    so a board-source move of the owning part does NOT carry them — anchor them
//    to a named constant and assert that constant against the built pad (see
//    PSU_U1_EP and the `ep-ring-inside-ep` check).

/** power-supply U1 (TPS7A4700) exposed-pad centre, world mm — MUST track the
 *  built EP pad. Asserted against circuit.json below; sync fails if it drifts. */
const PSU_U1_EP = { x: 40.5, y: 7 }
/** EP thermal-via ring half-pitch (1.5 mm pitch, quincunx with the centre via). */
const PSU_U1_EP_RING = 0.75

const BOARD_VIA_OVERRIDES: Record<
  string,
  {
    dropPads?: string[]
    padSizes?: Record<string, number>
    padPositions?: Record<string, { x: number; y: number }>
    extraVias?: Record<string, Array<{ x: number; y: number; pad?: number; near?: string }>>
  }
> = {
  "amplifier": {
    // Amp card v2-lite (floorplan v4b, 6 Oct 2026): U1 at (−19.9, 13.7) rot 90, so its EP is
    // 2.4 mm wide in x and 1.5 mm tall in y.
    dropPads: [
      // OPA2210 central ground area (SBOS924H DRG0008B note 5 + LAND PATTERN EXAMPLE p.42): no
      // via in U1's V_NEG pin pad. It bonds by the top-copper spoke EPG_V_NEG into the EP, which
      // carries the 3-via array to inner1 (its harvested centre via + the 2 extraVias below).
      // TI draws vias in the EP only, never in pin pads. The V_POS (HT) in-pad via stays.
      "U1.V_NEG",
    ],
    padSizes: {
      // Centred in-pad at the Ø0.45 project floor (ring 0.125), as at every OPA2210 pin 8 in
      // the fleet (the 2026-08-09 PTH-vs-via annular ring review).
      "U1.V_POS": 0.45,
      // U51 (TLV1822, VSSOP-8, 0.65 mm pitch, 0.45 mm pads): Ø0.45 keeps 0.20 mm to the
      // neighbouring pin's pad (plan4b.py FINE).
      "U51.V_POS": 0.45,
      "U51.V_NEG": 0.45,
    },
    extraVias: {
      GND: [
        // U1's EP array: the centre via plus one each side along the EP's long axis,
        // 0.6 mm out (each annulus 0.325 mm inside the EP's x ends, 0.475 mm inside its y edges).
        // COUPLED to U1's placement: keep these at (pcbX ± 0.6, pcbY).
        { x: -20.5, y: 13.7, near: "U1.EP-W" },
        { x: -19.3, y: 13.7, near: "U1.EP-E" },
        // The fast tap's guard: the top pour round the tap node, stitched on its north
        // side, where the only legal via sites are. C51's own 0 V via completes it.
        { x: 15.7, y: 24.55, near: "tap-guard" },
        { x: 16.95, y: 24.6, near: "tap-guard" },
        { x: 18.6, y: 24.6, near: "tap-guard" },
        { x: 19.7, y: 24.6, near: "tap-guard" },
        { x: 19.95, y: 22.6, near: "tap-guard" },
      ],
    },
  },
  "preamplifier": {
    dropPads: [
      // OPA2210 central-ground-area rework (2026-07-13, SBOS924H DRG0008B
      // note 5 + LAND PATTERN EXAMPLE p.42): NO via lives in any OPA2210
      // V_NEG pin pad any more. Each bonds by top-copper spoke
      // (preamplifier.circuit.tsx EPG_V_NEG_R/_L/_U3) into its EP, which
      // carries a 3-via array to inner1 (harvested centre via + 2 extraVias
      // each, below). THE LIVE REASON IS THE LAND PATTERN: TI draws vias in
      // the EP only, never in pin pads. Solder wicking (note 5) is
      // HISTORICAL — requirements/OPA2210IDRGR.md records it as CLOSED at
      // order time by the JLC Epoxy Filled & Capped via covering. Each pad
      // was also a fine-pitch pad-spacing waiver member (0.11 mm annulus-to-
      // neighbour). The V_POS (HT) in-pad vias STAY (different net — no
      // top-layer GND structure; HT bonds at inner2). VGND pins untouched
      // (routed star, never a plane).
      "U1.V_NEG", "U2.V_NEG", "U3.V_NEG",
    ],
    padSizes: {
      // The three OPA2210 pin-8 (V_POS, HT) vias — CENTRED in-pad at the Ø0.45
      // project floor (ring 0.125), 2026-08-09. None carries a padPositions
      // entry any more; a pad without one harvests its own centre. The retired
      // offsets and the accepted trade are recorded where they lived, below.
      "U1.V_POS": 0.45, "U2.V_POS": 0.45, "U3.V_POS": 0.45,
    },
    // padPositions: NONE on this board any more.
    // HISTORICAL — the three OPA2210 pin-8 (V_POS, HT) vias were offset 0.12 mm
    // away from pin 7 at Ø0.6 (U1 8.8572, U2 −16.490/5.479 with a +0.074 X term,
    // U3 23.070), derived in the 2026-08-03 DFM audit.
    // RETIRED 2026-08-09: that derivation was scored under the conflated annular
    // model, which read JLC's *component-PTH* row (0.15 absolute / 0.20
    // recommended) as a via floor and so made Ø0.45 look illegal and Ø0.6 look
    // mandatory. The 2026-08-09 PTH-vs-via annular ring review split the two
    // rows, and centred in-pad consistency was chosen across all four OPA2210
    // pin-8 sites (amplifier U1 included). ACCEPTED TRADE, measured on the project
    // copper model: clearance to the pin-7 pad 0.1799/0.1801 → 0.1351 mm, ring
    // 0.200 → 0.125 (= the project floor). Both numbers are the same class as the
    // two shipped Ø0.45 CART vias (0.1349 / ring 0.125), and 0.1351 still clears
    // the 0.127 preferred floor.
    // Centring also retires a live hazard: the literals were COUPLED to each IC's
    // built world centre and did not track a group move — on 2026-08-04 the
    // leveled-variant prototype stranded U1.V_POS's via 4.928 mm from its pad,
    // with no HT plane bond at all. A harvested centre cannot go stale that way.
    // Sub-0.15 neighbours to re-check if any of the three ICs moves: U2's
    // *bottom*-layer `C12.pin1--R9.pin2` (SK_OUT_L) run, and for U3 the bottom
    // VGND runs of `U3.OUTA--C8.pin2` and `U3.IN2_POS--C53.pin2` — a top-only
    // sweep would miss all three.
    // STILL TRUE at Ø0.45: 0.085 mm of the annulus overhangs the 0.280010 mm-tall
    // pad in Y, so any in-pad guard must assert on the via CENTRE with an explicit
    // tolerance, NEVER on annulus containment.
    extraVias: {
      // OPA2210 EP GND arrays (2026-07-13 central-ground-area rework):
      // 2 per IC + the harvested centre via = 3 each. U1/U2 take an N/S
      // pair at local (0, ±0.85). U3 takes a NORTH pair at local
      // (±0.4, +0.85) — the south half is blocked by the U3.OUTA--
      // U3.IN2_POS bottom VGND bridge at y=21.35 (an annulus there needs
      // |y−21.35| ≥ ~0.48 while staying inside the EP — infeasible);
      // tightest gap for U3's NW via was the OUTA--C53 bottom feeder's 45°
      // chamfer at 0.166 mm; 2026-08-10 re-sourced that arm from pin5
      // (`U3.IN2_POS--C53.pin2`), so the chamfer is gone and the binding
      // neighbour is now the west arm's y=22.95 leg at 0.537 mm. All inside
      // the 1.5×2.4 EPs (≥0.075 mm margin). Default 0.55 OD / 0.2 hole,
      // full stack. COUPLED to the ICs' built world centres: U1
      // (2.897, 4.364), U2 (−15.157, 3.864, rot180), U3 (0, 22.2) — if an
      // IC moves, move its pair with it.
      GND: [
        // 2026-08-04 composed-vision: U1's pair rode audio_R's +3.6232 mm.
        { x: 2.897, y: 8.8372, near: "U1.EP-N" },
        { x: 2.897, y: 7.1372, near: "U1.EP-S" },
        // 2026-08-04 can-and-equalize: U2's pair rode audio_L's +2.4846 mm.
        { x: -15.157, y: 7.199, near: "U2.EP-N" },
        { x: -15.157, y: 5.499, near: "U2.EP-S" },
        { x: -0.4, y: 23.05, near: "U3.EP-NW" },
        { x: 0.4, y: 23.05, near: "U3.EP-NE" },
      ],
    },
  },
  "tape-adapter": {
    dropPads: [
      // TAD5242 central-ground-area rework (2026-07-13, SLASF31A §7.4.1 +
      // Fig 7-5 + RGE0024R note 5): NO via lives in any U3 pin pad any more.
      // Every U3 ground pad bonds by top-copper spoke (streamer.tsx EPG_*
      // traces) into the EP, and the EP carries a 6-via array to inner1
      // (harvested centre via + 5 extraVias below). THE LIVE REASON IS THE
      // LAND PATTERN: TI draws vias in the EP only, never in pin pads.
      // Solder wicking (note 5) is HISTORICAL — closed at order time by the
      // JLC Epoxy Filled & Capped via covering (see
      // requirements/TAD5242IRGER.md). Their annuli also drove the
      // fine-pitch pad-spacing waiver class. The corner anchors A1-A4 (dropped earlier for JLCDFM
      // kissing pairs) now bond via EPG_A2/A3/A4 spokes + VREF_RET (A1) —
      // the earlier claim that they "merge into the same-net pour" was wrong
      // (the top pour is carved off every pad; they were floating islets).
      "U3.A1", "U3.A2", "U3.A3", "U3.A4",
      "U3.VSSA1", "U3.VSSA2", "U3.VSSA3", "U3.VSSA4", "U3.VSSA5",
      "U3.MD0", "U3.MD1", "U3.MD2", "U3.MD3", "U3.MD4", "U3.MD6",
      // TPSM82913 perimeter PGND vias. PGND11/PGND10 (east, by SW),
      // PGND6/PGND5 (north/west, by VOUT) each sat <0.127 mm from a
      // DIFFERENT-net pad at the 0.5 mm annular floor — unrecoverable by
      // shrink. PGND4/PGND7 are their same-net neighbours: once PGND5/PGND6
      // lost their in-pad via, PGND4/PGND7's annulus sat 0.125 mm from the
      // now-bare same-net GND pad, so they go too. The input-side PGND
      // cluster (pins 1/2/25/26/28) + the top GND pour keep the module
      // bonded; the C51 hot-loop return via is untouched.
      // NOTE: PSNS is NOT dropped — restored below via padPositions/padSizes
      // (TPSM82913 §8.4.1 mandates PSNS→PGND with its own via).
      "U2.PGND11", "U2.PGND10", "U2.PGND7", "U2.PGND6",
      "U2.PGND5", "U2.PGND4",
    ],
    padSizes: {
      // (U3.MD6/U3.MD4 shrinks removed 2026-07-13 — those pads no longer
      // carry in-pad vias; see the central-ground-area dropPads above.)
      // 0.5 → 0.55 (2026-08-03): 0.5 put the annulus at 0.150 = tape's ONLY
      // annular-warning via (round-4 histogram {0.175: 88, 0.150: 1}); the
      // deeper west offset below pays for the bigger ring. See padPositions.
      "U2.PSNS": 0.55, // §8.4.1 datasheet via; west offset clears NR_SS + PG
    },
    padPositions: {
      // PSNS via offset 0.088 mm west of the pad centre (−33.464914 → −33.553)
      // — deepened from 0.035 on 2026-08-03 to fund the 0.5 → 0.55 ring above. This
      // pocket is bounded on BOTH sides, so the offset is a BALANCE POINT, not
      // a run: east is NR_SS (`_str_nrss` pad, west edge −33.090048), west is
      // U2.PG (`_str_pg_nc` polygon pad, east edge −34.015). At Ø0.55 the two
      // gaps land at 0.187952 (NR_SS) and 0.187027 (PG) — 0.0005 off the exact
      // midpoint, both well over the 0.155 target; NR_SS's trace next at 0.213.
      // Ø0.6 IS reachable here (0.1624 balanced) but is not taken: 0.55 already
      // retires the annular row (0.175 > JLC's 0.150 warn point), so 0.6 buys
      // nothing on that axis while cutting headroom over 0.155 from 0.032 to
      // 0.007 and dropping pad overlap to ~48.9 %. Via stays over the 0.25 mm
      // -wide PSNS pad (52.33 % of the annulus, exact circle∩rect — only the
      // pad's X extent clips, its ±0.35 Y bounds clear the 0.275 radius) →
      // bonds PSNS→PGND per TPSM82913 §8.4.1.
      // COUPLED to U2 + the PG/NR_SS pads. NOT to TP1 any more: TP1 was the
      // west bound at 0.167 until it moved to (−34.75, −20.70) on 2026-08-03
      // (mask-overlap fix), which handed 0.040 mm of pocket back to this via.
      "U2.PSNS": { x: -33.553, y: -19.6 },
    },
    extraVias: {
      // TAD5242 EP → 6-via GND array (2026-07-13 central-ground-area rework;
      // grew from the 2026-07-10 2×2). With the per-pin in-pad vias dropped,
      // the EP array is the DAC's only plane bond, so it carries every U3
      // ground via the EPG_* spokes (SLASF31A §7.4.1: "central ground area").
      // TI's RGE0024R land pattern shows a centred 5-via "+" at 0.8 mm pitch —
      // impossible here: the _str_3v3d bottom trace runs the exact 45° diagonal
      // x−y=−3.97 clipping the EP's NW quadrant (0.58 mm NW of centre), so the
      // N/W "+" arms would sit 0.086 mm from it. Instead the array hugs the SE
      // side of that diagonal at 0.7 mm pitch: harvested centre via + E/S/SE
      // (the old 2×2) + NE/SW appended 2026-07-13. NE and SW sit exactly 0.58 mm
      // from _str_3v3d — the corridor's own design minimum, identical to the
      // accepted centre via (0.155 mm copper gap at 0.3 mm width). All wholly
      // inside the 2.1 mm EP pad, ≥1.2 mm from any different-net pad. Default
      // 0.55 OD / 0.2 mm hole, full-stack — matches the harvested EP via.
      GND: [
        { x: -11.299, y: -8.85, near: "U3.EP-NE" },
        { x: -11.999, y: -9.55, near: "U3.EP-SW" },
        { x: -11.299, y: -9.55, near: "U3.EP-SE" },
        { x: -11.299, y: -8.15, near: "U3.EP-NNE" },
        { x: -12.699, y: -9.55, near: "U3.EP-SSW" },
      ],
    },
  },
  "power-supply": {
    dropPads: [
      // TPS7A4700 central-ground-area rework (2026-07-13, SBVS204F §10.1 +
      // RGW0020A note 5): NO via lives in any U1 GND pin pad any more. Pin 7
      // GND and the 6P4V1/6P4V2/0P8V ANY-OUT straps bond by top-copper spoke
      // (power-supply.circuit.tsx EPG_* traces) into the EP, which carries
      // the 5-via array to inner1 (harvested centre via + the 2×2 ring
      // below). THE LIVE REASONS ARE THE LAND PATTERN AND §10.1: RGW0020A
      // puts vias in the EP only, never in pin pads, and §10.1 discourages
      // vias for LDO circuit connections. Solder wicking (note 5) is
      // HISTORICAL — closed at order time by the JLC Epoxy Filled & Capped
      // via covering (see requirements/TPS7A4700RGWR.md). The IN1/IN2/EN HT_RAW
      // in-pad vias STAY (different net — no top-layer GND structure).
      "U1.GND", "U1.0P8V", "U1.6P4V1", "U1.6P4V2",
    ],
    extraVias: {
      // TPS7A4700 (U1) EP thermal/GND bond — 335 mW, the highest-dissipation IC
      // on any board. The 3.15×3.15 mm EP harvested only its centre via; the
      // datasheet requirements file wants ≥4 GND vias under it (§9.1/§10.1
      // θ_JA + Fig 27). Add a 2×2 ring at ±0.75 mm (1.5 mm pitch, quincunx with the
      // centre via = 5 total); each 0.55 OD clears every different-net perimeter pin
      // by ≥0.90 mm and sits wholly inside the EP (bonds top pour + inner1 GND,
      // antipads inner2 HT). East of the mains-SELV copper-free west strip.
      //
      // THESE ARE ABSOLUTE WORLD COORDINATES and therefore do NOT travel when the
      // board source moves U1 — same hazard class as V_HTC5A/B in the board file.
      // They are written as PSU_U1_EP ± PSU_U1_EP_RING so a future move is one
      // edit, and the `ep-ring-inside-ep` assertion below fails the sync outright
      // if PSU_U1_EP ever stops matching U1's built EP pad centre.
      // Broke once, 2026-08-25: the board-wide +1.5 mm east shift moved the EP to
      // x=40.5 and left the ring behind — the west column walked 0.400 mm clear of
      // the EP into the HT fan-out (check:crossings, 6 hits at 0.067 mm), losing
      // its EP bond and EPG_6P4V1's wire-point-at-via at the same time.
      GND: [
        { x: PSU_U1_EP.x - PSU_U1_EP_RING, y: PSU_U1_EP.y - PSU_U1_EP_RING, near: "U1.EP-thermal" },
        { x: PSU_U1_EP.x + PSU_U1_EP_RING, y: PSU_U1_EP.y - PSU_U1_EP_RING, near: "U1.EP-thermal" },
        { x: PSU_U1_EP.x - PSU_U1_EP_RING, y: PSU_U1_EP.y + PSU_U1_EP_RING, near: "U1.EP-thermal" },
        { x: PSU_U1_EP.x + PSU_U1_EP_RING, y: PSU_U1_EP.y + PSU_U1_EP_RING, near: "U1.EP-thermal" },
      ],
    },
  },
}
const boardOverride = BOARD_VIA_OVERRIDES[board] ?? {}
const dropPads = new Set(boardOverride.dropPads ?? [])
const padSizeOverrides = boardOverride.padSizes ?? {}
const padPositionOverrides = boardOverride.padPositions ?? {}

const circuitJsonPath = join(process.cwd(), "dist", "boards", "tscircuit", board, "circuit.json")
if (!existsSync(circuitJsonPath)) {
  console.error(`circuit.json not found at ${circuitJsonPath} — run \`bun run build\` first.`)
  process.exit(2)
}

const circuitJson = JSON.parse(readFileSync(circuitJsonPath, "utf8")) as Array<Record<string, any>>

const sourceNets = new Map<string, SourceNet>()
const sourcePorts = new Map<string, SourcePort>()
const sourceComponents = new Map<string, SourceComponent>()
const pcbPorts = new Map<string, PcbPort>()
const sourceTraces: SourceTrace[] = []
const smtPads: PcbSmtPad[] = []
const pcbTraces = new Map<string, PcbTrace>()
const traceVias: TraceVia[] = []

for (const elm of circuitJson) {
  if (elm.type === "source_net") sourceNets.set(elm.source_net_id, elm as SourceNet)
  else if (elm.type === "source_port") sourcePorts.set(elm.source_port_id, elm as SourcePort)
  else if (elm.type === "source_component") sourceComponents.set(elm.source_component_id, elm as SourceComponent)
  else if (elm.type === "pcb_port") pcbPorts.set(elm.pcb_port_id, elm as PcbPort)
  else if (elm.type === "source_trace") sourceTraces.push(elm as SourceTrace)
  else if (elm.type === "pcb_trace") pcbTraces.set(elm.pcb_trace_id, elm as PcbTrace)
  else if (elm.type === "pcb_via" && elm.pcb_trace_id) traceVias.push(elm as TraceVia)
  else if (elm.type === "pcb_smtpad" && elm.layer === "top") smtPads.push(elm as PcbSmtPad)
  // pcb_plated_hole: skipped on purpose — through-hole pads already span all
  // layers by construction, so they bond top→inner planes without a stitch via.
}

// ── ep-ring-inside-ep ────────────────────────────────────────────────────────
// extraVias are board-absolute, so a board-source move of the owning part leaves
// them behind (2026-08-25: the +1.5 mm east shift stranded U1's west ring column
// 0.400 mm outside the EP, in the HT fan-out). Fail the sync rather than emit a
// ring that no longer sits in the pad it is supposed to bond.
if (board === "power-supply") {
  const ep = smtPads.find(
    (p) => (p as any).port_hints?.includes("pin21") && ((p as any).width ?? 0) > 1.5,
  ) as any
  if (!ep) {
    console.error("ep-ring-inside-ep: U1 EP pad (pin21) not found in circuit.json")
    process.exit(2)
  }
  const drift = Math.max(Math.abs(ep.x - PSU_U1_EP.x), Math.abs(ep.y - PSU_U1_EP.y))
  if (drift > 0.01) {
    console.error(
      `ep-ring-inside-ep: U1 EP centre is (${ep.x.toFixed(3)}, ${ep.y.toFixed(3)}) but ` +
        `PSU_U1_EP says (${PSU_U1_EP.x}, ${PSU_U1_EP.y}) — drift ${drift.toFixed(3)} mm. ` +
        `U1 moved; update PSU_U1_EP in this file so the EP thermal ring travels with it.`,
    )
    process.exit(2)
  }
  // Ring + its 0.275 radius must sit wholly inside the 3.15 mm EP.
  const margin = ep.width / 2 - (PSU_U1_EP_RING + 0.275)
  if (margin < 0.1) {
    console.error(
      `ep-ring-inside-ep: ring at ±${PSU_U1_EP_RING} leaves only ${margin.toFixed(3)} mm ` +
        `to the EP edge (need ≥0.1) — shrink PSU_U1_EP_RING.`,
    )
    process.exit(2)
  }
}

// The amplifier's U1 EP vias are board-absolute in the same way: fail the sync if U1
// has moved out from under them.
if (board === "amplifier") {
  // U1 (OPA2210 WSON-8) is the board's only part with a pin 9, its EP.
  const ep = smtPads.find((p) => (p as any).port_hints?.includes("pin9") && ((p as any).width ?? 0) > 1.5) as any
  if (!ep) {
    console.error("ep-array-inside-ep: U1 EP pad (pin9) not found in circuit.json")
    process.exit(2)
  }
  for (const v of boardOverride.extraVias?.GND ?? []) {
    if (!v.near?.startsWith("U1.EP")) continue
    const margin = Math.min(ep.width / 2 - Math.abs(v.x - ep.x), ep.height / 2 - Math.abs(v.y - ep.y)) - 0.275
    if (margin < 0.1) {
      console.error(
        `ep-array-inside-ep: ${v.near} at (${v.x}, ${v.y}) leaves ${margin.toFixed(3)} mm to U1's EP edge ` +
          `(EP centre (${ep.x.toFixed(3)}, ${ep.y.toFixed(3)}); need ≥0.1). U1 moved; move the EP vias with it.`,
      )
      process.exit(2)
    }
  }
}

// Build connectivity map from connected_source_*_ids — union-find over
// (source_port | source_net) ids, then lookup by net id.
const parent = new Map<string, string>()
const find = (x: string): string => {
  const p = parent.get(x)
  if (!p || p === x) {
    parent.set(x, x)
    return x
  }
  const r = find(p)
  parent.set(x, r)
  return r
}
const union = (a: string, b: string) => {
  const ra = find(a)
  const rb = find(b)
  if (ra !== rb) parent.set(ra, rb)
}

for (const trace of sourceTraces) {
  const items = [...trace.connected_source_port_ids, ...trace.connected_source_net_ids]
  for (let i = 1; i < items.length; i++) union(items[0], items[i])
}

const planeNetIds = new Set(
  Array.from(sourceNets.values())
    .filter((n) => planeNets.includes(n.name))
    .map((n) => n.source_net_id),
)

const sourceTraceRoot = new Map<string, string>()
for (const trace of sourceTraces) {
  const first = trace.connected_source_port_ids[0] ?? trace.connected_source_net_ids[0]
  if (first) sourceTraceRoot.set(trace.source_trace_id, find(first))
}
const traceViaNetRoot = (via: TraceVia): string | undefined => {
  const sourceTraceId = pcbTraces.get(via.pcb_trace_id)?.source_trace_id
  return sourceTraceId ? sourceTraceRoot.get(sourceTraceId) : undefined
}
const traceDrillsSameNetAt = (x: number, y: number, netId: string): boolean =>
  traceVias.some(
    (via) =>
      Math.hypot(via.x - x, via.y - y) <= COINCIDENT_DRILL_TOL_MM && traceViaNetRoot(via) === find(netId),
  )

const netIdByPort = new Map<string, string>()
for (const sp of sourcePorts.values()) {
  const root = find(sp.source_port_id)
  for (const netId of planeNetIds) {
    if (find(netId) === root) {
      netIdByPort.set(sp.source_port_id, netId)
      break
    }
  }
}

interface StitchPoint {
  x: number
  y: number
  near: string
  /** per-via outer diameter override (mm) — set for vias in fine-pitch pad columns */
  pad?: number
}
const byNet = new Map<string, StitchPoint[]>()
for (const netName of planeNets) byNet.set(netName, [])

const labelFor = (sourcePortId: string | undefined): string => {
  if (!sourcePortId) return "?"
  const sp = sourcePorts.get(sourcePortId)
  if (!sp) return sourcePortId
  const compId = sp.source_component_id
  const compName = compId ? sourceComponents.get(compId)?.name : undefined
  if (compName && sp.name) return `${compName}.${sp.name}`
  return sp.name ?? sourcePortId
}

const seenPorts = new Set<string>()
const harvestPad = (
  padX: number,
  padY: number,
  pcbPortId: string | undefined,
) => {
  if (!pcbPortId) return
  const pcbPort = pcbPorts.get(pcbPortId)
  const sourcePortId = pcbPort?.source_port_id
  if (!sourcePortId) return
  if (seenPorts.has(sourcePortId)) return // dedupe e.g. dual-face edge connector pads
  const sp = sourcePorts.get(sourcePortId)
  const compName = sp?.source_component_id ? sourceComponents.get(sp.source_component_id)?.name : undefined
  if (compName && skipComponents.has(compName)) return // bonded by helper, skip
  // MARK* copper identity marks bring their OWN vias (spec 2026-08-11 §4): sited
  // by copper-mark-geometry's banded search, which guarantees annulus + 0.2 mm
  // clearance INSIDE the piece. This syncer drills at the pad centre, and a
  // mark pad is one arbitrary slice of a decomposed glyph — its centre can sit a
  // hair from a knocked-out letter edge, or (on an L-shaped slice) outside the
  // ring entirely. Measured 2026-08-11: it wanted 11 extra drills through the
  // QUAD 33 plate, which is gold artwork, not a plane pad. Same exclusion class
  // as paste / BOM / CPL (scripts/lib/normalize-paste.ts, export-assembly.ts).
  if (compName?.startsWith(MARK_NAME_PREFIX)) return
  const netId = netIdByPort.get(sourcePortId)
  if (!netId) return
  const netName = sourceNets.get(netId)?.name
  if (!netName) return
  const list = byNet.get(netName)
  if (!list) return
  const label = labelFor(sourcePortId)
  if (dropPads.has(label)) return // per-board override: no via for this pad
  seenPorts.add(sourcePortId)
  const pos = padPositionOverrides[label]
  const viaX = pos?.x ?? padX
  const viaY = pos?.y ?? padY
  if (traceDrillsSameNetAt(viaX, viaY, netId)) return
  const padOverride =
    label in padSizeOverrides ? padSizeOverrides[label] : viaOuterFor(viaX, viaY, pcbPortId)
  list.push({
    x: viaX,
    y: viaY,
    near: label,
    ...(padOverride != null ? { pad: padOverride } : {}),
  })
}

// Some shapes (e.g. polygon pads on TPSM82913 module strap pins) carry their
// outline in `points: [{x,y}, ...]` rather than centre x/y. Use the bounding-
// box centre (matches what tscircuit MCP reports as the canonical pad centre
// — vertex averaging is wrong for non-uniform polygons like L/T/H shapes).
const padCentre = (pad: any): { x: number; y: number } | null => {
  if (typeof pad.x === "number" && typeof pad.y === "number") return { x: pad.x, y: pad.y }
  if (Array.isArray(pad.points) && pad.points.length > 0) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
    for (const p of pad.points) {
      if (p.x < minX) minX = p.x
      if (p.x > maxX) maxX = p.x
      if (p.y < minY) minY = p.y
      if (p.y > maxY) maxY = p.y
    }
    return { x: (minX + maxX) / 2, y: (minY + maxY) / 2 }
  }
  return null
}
// ── Fine-pitch neighbor check (JLCDFM pad-spacing DANGER, 2026-07-07) ──
// A via-in-pad's annulus must keep ≥0.1mm copper to NEIGHBORING pads. At the
// default 0.55 outer, a 0.5mm-pitch column (WSON-8 / QFN) leaves
// 0.5 − 0.14 − 0.275 = 0.085mm → JLCDFM DANGER (43× tape, 7× preamp, 2× amp).
// When the default via violates the margin, emit pad: 0.5 (annular 0.15 =
// JLC's published floor → gap 0.11mm, rated Good). If even 0.5 can't make
// the margin, keep 0.5 and warn — that pad needs a layout change.
const DEFAULT_VIA_OUTER = 0.55
const SHRUNK_VIA_OUTER = 0.5
const MIN_COPPER_GAP = 0.1
const distToPadEdge = (x: number, y: number, pad: any): number => {
  const c = padCentre(pad)
  if (!c) return Infinity
  const w = pad.width ?? (pad.radius ? pad.radius * 2 : 0.5)
  const h = pad.height ?? (pad.radius ? pad.radius * 2 : 0.5)
  const dx = Math.max(Math.abs(x - c.x) - w / 2, 0)
  const dy = Math.max(Math.abs(y - c.y) - h / 2, 0)
  return Math.hypot(dx, dy)
}
const viaOuterFor = (x: number, y: number, ownPortId: string | undefined): number | undefined => {
  let minDist = Infinity
  for (const pad of smtPads) {
    if (ownPortId && pad.pcb_port_id === ownPortId) continue
    const d = distToPadEdge(x, y, pad)
    if (d > 0 && d < minDist) minDist = d
  }
  if (minDist - DEFAULT_VIA_OUTER / 2 >= MIN_COPPER_GAP) return undefined // default is fine
  if (minDist - SHRUNK_VIA_OUTER / 2 < MIN_COPPER_GAP) {
    console.warn(
      `  ⚠ stitch via at (${x.toFixed(2)}, ${y.toFixed(2)}): even a 0.5mm via leaves only ` +
        `${(minDist - SHRUNK_VIA_OUTER / 2).toFixed(3)}mm to the nearest pad — needs a layout change`,
    )
  }
  return SHRUNK_VIA_OUTER
}

for (const pad of smtPads) {
  const c = padCentre(pad)
  if (c) harvestPad(c.x, c.y, pad.pcb_port_id)
}

// Per-board explicit extra vias (e.g. exposed-pad thermal via arrays) — appended
// to their net's list, then sorted alongside the harvested vias below.
for (const [netName, extras] of Object.entries(boardOverride.extraVias ?? {})) {
  const list = byNet.get(netName)
  if (!list) continue
  for (const e of extras) {
    list.push({ x: e.x, y: e.y, near: e.near ?? "extra-via", ...(e.pad != null ? { pad: e.pad } : {}) })
  }
}

for (const list of byNet.values()) {
  list.sort((a, b) => (a.y - b.y) || (a.x - b.x))
}

const generatedDir = join(process.cwd(), "boards", "tscircuit", "generated")
mkdirSync(generatedDir, { recursive: true })

const outFile = join(generatedDir, `${board}.stitch-vias.ts`)
const summary: string[] = []
const lines: string[] = [
  `// AUTO-GENERATED by scripts/sync-stitch-vias.ts — do not edit by hand.`,
  `// Source: dist/boards/tscircuit/${board}/circuit.json`,
  ``,
  `export interface AutoStitchPoint {`,
  `  x: number`,
  `  y: number`,
  `  near: string`,
  `  /** per-via outer diameter (mm) — 0.5 for vias in fine-pitch pad columns */`,
  `  pad?: number`,
  `}`,
  ``,
  `export const STITCH_VIAS: Record<string, AutoStitchPoint[]> = {`,
]
for (const netName of planeNets) {
  const points = byNet.get(netName) ?? []
  summary.push(`${netName}: ${points.length}`)
  lines.push(`  ${JSON.stringify(netName)}: [`)
  for (const p of points) {
    lines.push(
      `    { x: ${p.x.toFixed(3)}, y: ${p.y.toFixed(3)}, near: ${JSON.stringify(p.near)}${p.pad != null ? `, pad: ${p.pad}` : ""} },`,
    )
  }
  lines.push(`  ],`)
}
lines.push(`}`)
lines.push(``)

writeFileSync(outFile, lines.join("\n"), "utf8")

console.log(`Wrote ${outFile}`)
console.log(`  ${summary.join(", ")}`)
