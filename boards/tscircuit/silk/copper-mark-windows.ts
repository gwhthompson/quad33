/**
 * Where the copper identity marks sit, and the TOP-pour window each one needs.
 *
 * ONE source of truth for two consumers that must agree exactly:
 *   • the board source, which should spread these placements into `<CopperMark>`
 *     rather than re-typing the strings and coordinates, and
 *   • `scripts/lib/normalize-pours.ts`, whose CAM pass clears the top pour over
 *     each window so the mark reads as gold artwork on a dark field instead of
 *     dissolving into the fill.
 *
 * WHY A CAM PASS AND NOT A KEEPOUT: the pour solver's obstacle set is smtpad,
 * plated_hole, via, trace, hole, cutout, not `pcb_keepout` (in
 * @tscircuit/copper-pour-solver/dist), and same-net pads are never
 * carved at all, so a GND lettering pad inside a GND pour simply MERGES with it
 * and the mark disappears. The window must therefore be cut after the solver, in
 * the same place the plane antipads are cut, with the result written
 * back to `dist/fab/<board>/fab.circuit.json` so every downstream gate reasons
 * about post-CAM truth (this is exactly why the mask-relief badge was dropped:
 * it edited gerber text only and no render or gate could see it).
 *
 * Adding a mark to a board means adding it HERE. `normalize-pours` hard-fails an
 * export whose mark copper sits outside every configured window — an unwindowed
 * mark ships invisible, and silent invisibility is the failure mode this file
 * exists to prevent.
 */
import { copperMarkWindow, type Box, type CopperMarkSpec } from "./copper-mark-geometry"

/** Clear field kept around the mark's ink, mm (spec §5). */
export const COPPER_MARK_WINDOW_MARGIN_MM = 1.2

export interface CopperMarkPlacement extends CopperMarkSpec {
  /** Reference designator — must start with "MARK". */
  name: string
}

export interface CopperMarkWindowRect extends Box {
  /** `${board}:${name}` — used in CAM logs and gate failures. */
  label: string
}

/**
 * Per board, in board mm. The disc adaptor prototyped the mark; the other four
 * followed the next day, at the approved sites (amp east (28,3), preamp east (~33,19.5), tape
 * top-centre (0,21) ≤18 mm wide, PSU top (−10.5,29) ~5 mm tall) — three of them
 * nudged by 1–3 mm for reasons each entry records. Every figure below was
 * MEASURED: extents from `buildCopperMark`, clearances from the built
 * `dist/boards/tscircuit/<board>/circuit.json` with the mark's own copper
 * excluded. None is hand-derived, and re-deriving beats trusting these when a
 * board moves — the oracle is one import away.
 *
 * WHICH BOARDS CARRY THE QUAD 33 PLATE, AND WHY THE BADGE IS TWO SIZES.
 * The knockout slab is `7.5052 × plateCap` wide, so a plated mark's ink width
 * has a floor no amount of shrinking the LETTERING can get under: 22.516 mm at
 * the disc's plateCap 3.0. The disc's 80 mm middle and the amplifier's empty
 * east field take that; nothing else on the fleet does.
 * Elsewhere the badge goes where it fits, smaller if need be, so the
 * preamplifier ships the plate at **plateCap 2.4** (slab 18.012 mm),
 * which is what lets it sit on its exact approved site. The badge is therefore
 * deliberately two sizes across the fleet, not one: 3.0 on the disc and
 * amplifier, 2.4 on the preamplifier. Judge a render against the board's own
 * entry below, not against a sibling.
 * The tape adaptor and power supply stay number-only, and both are arithmetic
 * rather than taste — the tape's proof is in its entry (its window floor would
 * have to reach 16.648 to leave the board name room above C3's courtyard, and a
 * plated window only reaches 15.010), the PSU's is that its site is 15.4 mm wide
 * against an 18.012 mm slab even at 2.4.
 * A BADGE-LESS BOARD CARRIES NO QUAD BADGE AT ALL. The old silk cartouche is
 * not kept on the two that miss out, so the tape adaptor
 * and power supply ship with the drawing number and nothing else — do not
 * "restore" a silk QUAD 33 to them on the grounds that the other three have one.
 *
 * disc-adapter — centred on (0,0). MCP `describe_region(0,0,r=32)` this date:
 * no pads, traces or vias anywhere in a 32 mm radius (nearest component R1 at
 * 27.99 mm), board edge 27 mm, DRC clean. AS SHIPPED (capNumber 2.2, see SCALE
 * below) the window is 34.003 × 11.032 mm = x[−17.001, 17.001] y[−5.516, 5.516]:
 * nearest non-mark copper 20.01 mm, board edge 21.48 mm, "DISC ADAPTOR" title
 * silk 2.86 mm. The 51.89 × 12.87 mm figure this paragraph used to quote was the
 * spec's cap-3.4 DEFAULT (51.24 × 12.98 in the present face), which was rendered
 * for review and never shipped; it is 17.2 mm wider and 1.9 mm taller than the
 * window on the board.
 *
 * SCALE: SETTLED 2026-08-11 at capNumber 2.2, the near-period-exact
 * setting — the original card sets "M 12021 ISS.3" at cap ≈2.0 mm over ≈19 mm
 * (measured off a photograph of the card), and 2.2 puts the 20-character GT line
 * at 31.603 mm on an 80 mm card. The spec's default 3.4 was built and rendered
 * first (49.489 × 10.467 mm, 2.6× the original's line) and is not a live option. The remaining alternative, if a shorter mark
 * is ever wanted, is the tape card's stacked composition
 * `numberLine: ["M12021", "GT ISS.1 2026"]` — again one edit here, because the
 * window is DERIVED from this record.
 */
export const COPPER_MARK_PLACEMENTS: Record<string, CopperMarkPlacement[]> = {
  amplifier: [
    /* STACKED + PLATE, capNumber 2.2 — with the disc, the only board where the
       QUAD 33 badge fits at its approved plateCap 3.0. 3.1 mm WEST of the approved
       site (28,3), and the shift is forced, not taste: the slab is 7.5052 × plateCap
       wide INDEPENDENT of capNumber, so any plated mark has a 22.516 mm ink
       floor and needs 12.458 mm of window half-width, against the 10.35 mm the
       east edge offers at x=28 (38.85 − 0.5 pour inset). The window is
       24.916 × 14.222, which leaves 0.992 mm of top pour east of it: just under
       the 1.0 mm this file prefers, and well over the ~0.5 mm where a carve
       starts to strand a sliver against the pour edge. The west frame is under
       it: 0.492 mm, 0.242 at the NW corner (was 0.546 and 0.296).
       v2-lite (floorplan v4, 5 Oct 2026): pcbY 3 → −2.58, so the ink sits
       midway between the board edge and C53's courtyard, AMPLIFIER above it.
       Window x[12.442, 37.358] y[−9.691, 4.531]. Measured on the built board
       (mark copper excluded): nearest top copper 0.442 mm (R18's pad), nearest
       courtyard 0.187 mm (R18's), nearest trace 0.692 mm (P7, R18 to A7),
       board edge 1.492 mm. The AMPLIFIER title sits 0.099 mm above the window,
       a pour-carve edge and not copper; ink to ink it clears the mark by 1.299.
       SINGLE-LINE was measured and rejected: its 34.467 mm window fits no closer
       than x=21.05 — 6.95 mm from the site, across the board's middle. */
    { name: "MARK1", numberLine: ["M12017", "GT ISS.2 2026"], plateText: "QUAD 33", pcbX: 24.9, pcbY: -2.58, capNumber: 2.2 },
  ],
  preamplifier: [
    /* STACKED + PLATE at plateCap 2.4, capNumber 1.8, on the approved site
       EXACTLY. A smaller badge buys back the board the period-size plate could
       not have: at plateCap 3.0 the slab is 22.516 mm wide and its window cannot
       simultaneously keep pour north of it (cy ≤ 20.503) and clear the C61
       film-cap body (cy ≥ 21.186). At 2.4 the slab is 18.012 mm and the whole
       thing lands on (33,19.5) with room to spare.
       capNumber drops 2.2 → 1.8 for the same reason and it is measured, not
       chosen: at 2.2 the number block (20.617 mm) is wider than the slab, so the
       window becomes 23.017 wide = x[21.491, 44.509], over the 44.45 mm board
       edge, and its floor drops to y=12.896, where it OVERLAPS the annulus of
       C61.pin1 (plated hole at (20.901,13.789), outer ⌀1.80, so copper out to
       x=21.801, y[12.889, 14.689]) by 0.310 mm. That is a real copper conflict,
       not a courtesy margin. At 1.8 the slab governs the width and the mark is
       18.012 × 9.581.
       Window 20.412 × 11.981 = x[22.794, 43.206] y[13.510, 25.490]. Measured on
       the built board (mark copper excluded): nearest top copper 0.993 mm, that
       same C61.pin1 annulus; board edge 1.244 mm from the window and 2.444 from
       the ink, pour frame E 0.744 N 2.510. The east frame is under the 1.0 mm
       this file prefers but well over the ~0.5 mm where a carve starts leaving
       copper slivers, and closing it would mean leaving the approved site.
       C61's COURTYARD (outline 18.0006 × 6.2912 at (13.3879,13.7892), so
       x[4.388, 22.388] y[10.644, 16.935]) clears the window by 0.406 mm. Read
       the courtyard here, not the silk rect (right edge 22.201, ink) and not the
       path centreline (22.15); those give 0.593 and 0.644 and both understate a
       real obstacle, which is the fleet trap the tape entry below turns on. The
       window is a pour carve, not a component, so it owes a courtyard no
       clearance at all; the figure is recorded because it is the honest one.
       ONE COORDINATION NOTE: the board's lettered title now sits at
       y[25.60, 27.80], i.e. 0.110 mm above this window. That is a pour-carve
       edge, not copper (ink to ink the title clears the mark by 1.310 mm), but
       it is tight enough that the title should not drift south. It has 0.7 mm of
       headroom to the 28.5 mm edge if it wants more air. */
    { name: "MARK1", numberLine: ["M12019", "GT ISS.1 2026"], plateText: "QUAD 33", pcbX: 33, pcbY: 19.5, capNumber: 1.8, plateCap: 2.4 },
  ],
  "power-supply": [
    /* STACKED, NO PLATE, capNumber 1.4 - a small mark here
       (~5 mm tall: the window is 5.859), which is also the period reading, the
       M12032 artwork lettering "DRG. M 12032.2" being the smallest of the five.
       No badge: the envelope is 15.4 mm wide, against the plate's 22.516 mm ink
       floor. Originally 1.0 mm EAST of the approved site (−10.5,29) to open the NW
       nylon-standoff NPTH; that hole is no longer what bounds this site.

       RE-SITED 2026-08-25 (+0.55 E, −0.40 S, from (−8.0, 26.175)) — THE POUR
       FRAME IS NOW THE BINDING CONSTRAINT, and it is a hard gate, not taste.
       The window had drifted OUTSIDE the SELV pour ring on two edges: west by
       0.2505 (the ring's west clip tracked T1 east, −17.6 → −16.1 drawn) and
       north by 0.0941 (the 90×60 shrink). Where the window ring crosses the
       outer ring the copper tapers to a point, and `check:copper`'s pour-neck
       rule measured 0.0248 mm at the SW corner and 0.0452 mm at the NE corner —
       two HARD fails under the 0.09 mm etch floor. The fix is to bring the
       window wholly INSIDE the ring with a frame wider than the 0.127 mm JLC
       preferred copper width, so no pinch exists to measure.
       Window 15.520 × 5.859 = x[−15.2100, 0.3100] y[22.8455, 28.7045];
       ink 13.120 × 3.459 = x[−14.0100, −0.8900] y[24.0455, 27.5045].
       Measured on the rebuilt board: pour frame **W 0.3900 · N 0.2955** (both
       ≥ 2.3× the 0.127 preferred floor, ≥ 3.2× the 0.09 hard floor); NW
       nylon-standoff NPTH (−20, 26.4) ⌀3.2 clear by 3.1900 (window) / 4.3900
       (ink), IMPROVED by the eastward move; board north edge 1.2955 / 2.4955;
       T1's courtyard (north edge 22.35) clear by 0.4955 / 1.6955, so the mark
       still reads north of the toroid; the "POWER SUPPLY" name (−33, 26.2, ink
       east −22.508) clear by 7.298; the east chassis-screw relief (r3.475 at
       (18,26), west edge 14.525) clear by 14.2150.
       T1's refdes is CAM-placed and will re-place around the moved mark — the
       mark's polygon pads are already in the placer's obstacle set
       (normalize-silkscreen.ts:785).
       MAINS: ink x[−14.0100, −0.8900] sits 1.5900 mm inside the SELV pour
       boundary (x=−15.6, power-supply.circuit.tsx SELV_POUR_RECT) and 11.5100 mm
       from the easternmost primary copper (T1 primary pad edge, x=−25.52),
       1.60× the 7.2 mm creepage the board's safety architecture is built on.
       (Both figures MOVED with T1 and the pour clip; the pre-relayout 3.85 /
       11.05 against x=−20 / −27.2 are superseded.) This is also the board with
       the fleet's tightest artwork gap: 0.1927 mm letter-to-letter, still 2.03×
       the 0.095 mm checkPadPadClearance trip point and 1.52× the 0.127 mm JLC
       copper floor. Any further cap reduction here must re-measure that. */
    { name: "MARK1", numberLine: ["M12032", "GT ISS.1 2026"], plateText: "", pcbX: -7.45, pcbY: 25.775, capNumber: 1.4 },
  ],
  "tape-adapter": [
    /* STACKED, NO PLATE, capNumber 1.8, at the approved site EXACTLY. Stacked is the
       tape original's own composition (that card sets its ISS. line above the number). Window 19.269 × 6.847 =
       x[−9.634, 9.634] y[17.576, 24.424]. Measured: nearest top copper 5.152 mm
       (C3's pads at y=11.56), board edge 2.576 (window) / 3.776 (ink), pour
       frame N 1.576. The board name sits at y[14.78, 17.02], clearing the window
       floor by 0.553 mm.
       NO BADGE, AND AT THIS SITE THAT IS ARITHMETIC, NOT PREFERENCE. A smaller
       plate, plateCap 2.4, was measured here properly. The mark would be 18.012 × 9.581,
       0.012 mm over the site's ≤18 mm width, which on its own rules it out; the window
       it needs is 11.981 tall, y[15.010, 26.990], and it fails on two more
       independent counts.
       (1) IT COLLIDES WITH THE BOARD NAME, and the binding number is a COURTYARD,
       not a pad span. The name has to clear C3, whose courtyard outline is
       5.6308 × 2.6844 at (7.15, 11.56) — top edge y = 12.902 (MCP
       describe_component). Its PAD span tops out at 12.425, understating the real
       obstacle by 0.477, and reading that instead is the documented fleet trap
       (.claude/rules/tscircuit-design.md § Gotchas). A 2.2-cap name between C3 and the mark needs
       windowFloor ≥ 12.902 + 3.746 = 16.648. No-plate's 17.576 clears it with
       0.928 to spare; plate-2.4's 15.010 misses by 1.638. Even relaxing the test
       from the window floor to the mark's own ink bottom (16.210) still misses by
       0.438, and shrinking the name below the 1.2 mm fleet silk floor is not an
       escape. Note this bound holds WHEREVER the name is placed — it is derived
       from C3, not from the name's current y[14.80, 17.00].
       (2) IT OVERRUNS THE POUR AND THE EDGE. Window top 26.990 leaves 0.010 mm to
       the 27 mm board edge (against 1.5–3.8 mm everywhere else on the fleet), and
       the built top pour ends at y = 26.0, so the carve would run ~0.95 mm past
       the pour's north edge — the stranding risk this file's ≥1.0 mm pour-frame
       rule exists to prevent, and exactly the h=12 cliff the free-envelope survey
       found at this site.
       Nor does a bigger plate help, obviously: window height goes 11.981 (2.4),
       12.318 (2.6), 12.994 (3.0), all worse on both counts.
       Two independent derivations reached this same NO, one via the name's shipped
       position and one via C3's courtyard, and the second is the one recorded here
       because it does not depend on where the name happens to sit. */
    { name: "MARK1", numberLine: ["M12027", "GT ISS.1 2026"], plateText: "", pcbX: 0, pcbY: 21, capNumber: 1.8 },
  ],
  "disc-adapter": [
    /* capNumber 2.2 (2026-08-11, period-exact sizing): the original card
       sets "M 12021 ISS.3" at cap ≈2.0 over ≈19 mm, so the spec default of 3.4
       shipped a 49.489 × 10.467 mm mark — 2.6× the original's line on an 80 mm
       card. At 2.2 the mark measures 31.603 × 8.632 mm (window 34.003 × 11.032,
       x[−17.001, 17.001] y[−5.516, 5.516]) and the GT line sits at the 1967
       drawing's own scale. Nothing else moved: the window is DERIVED from this
       record. */
    { name: "MARK1", numberLine: "M12021 GT ISS.1 2026", plateText: "QUAD 33", pcbX: 0, pcbY: 0, capNumber: 2.2 },
  ],
}

/** The TOP-pour windows for one board, derived from its placements. */
export function copperMarkWindows(board: string): CopperMarkWindowRect[] {
  return (COPPER_MARK_PLACEMENTS[board] ?? []).map((p) => ({
    ...copperMarkWindow(p, COPPER_MARK_WINDOW_MARGIN_MM),
    label: `${board}:${p.name}`,
  }))
}
