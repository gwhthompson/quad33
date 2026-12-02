/**
 * jlc-capabilities.ts — cited JLCPCB manufacturing-capability constants for the
 * fab-DFM gate (check:fabdfm). ONE place for every threshold, each with the
 * source it comes from, so a reviewer can trace any gate verdict back to a spec.
 *
 * Two source families:
 *
 *   (a) JLCPCB standard 4-layer capability (jlcpcb.com/capabilities/pcb-capabilities,
 *       "4-layer, 1 oz, 0.2 mm min drill" tier — the tier we fab at). Trace/space,
 *       annular ring, min drill, copper-to-edge, gold-finger setback, silk line
 *       width, and solder-mask dam all come from that page. NB the page carries
 *       SEPARATE rows for component-PTH annular ring and for vias — see the
 *       annular block below; treating them as one number was a live defect here
 *       until 2026-08-09.
 *
 *   (b) JLCDFM round-2 GRADING of THIS project's gerbers (the JLC DFM analyser's
 *       own severity bands, reverse-derived from where it painted Danger / Warning
 *       / Good on the silk-to-pad measurements). The silk
 *       clearance tiers below are that derivation:
 *         Danger  (red)    : silk-to-pad  < 0.13 mm
 *         Warning (yellow) : 0.13 mm ≤ silk-to-pad < 0.21 mm
 *         Good    (green)  : silk-to-pad ≥ 0.21 mm
 *       So the gate's HARD floor = 0.13 (JLC Danger), SOFT floor = 0.21 (JLC Good).
 *
 * All distances are millimetres. `Tol` values are floating-point guards, not
 * manufacturing tolerances: they keep a value engineered to sit EXACTLY on a
 * floor (e.g. a 0.150 mm annulus) from tripping the hard rule on FP round-off.
 */

export const JLC = {
  /** Copper trace-to-trace / trace-to-pad spacing. */
  traceSpacingHardMm: 0.09, // JLC 4-layer capability floor
  traceSpacingPreferredMm: 0.127, // JLC preferred (5 mil) — soft below this

  /**
   * ANNULAR RING = (outer_diameter − hole_diameter) / 2.
   *
   * JLC publishes TWO DISTINCT capability rows for this and they are NOT
   * interchangeable. Conflating them was a live defect in this file until
   * 2026-08-09 — the component-PTH row was being applied to vias, making a
   * legal, no-surcharge Ø0.45 via a HARD gate failure. Verbatim, from
   * jlcpcb.com/capabilities/pcb-capabilities (fetched 2026-08-09, two
   * independent fetches + a user capture of the same page):
   *
   *   (i)  PTH annular ring (component plated through-holes) —
   *        "Multilayer 1 oz: Recommended 0.20 mm or above; absolute minimum
   *         0.15 mm"
   *   (ii) Vias (a SEPARATE row) —
   *        "Min. Via hole size/diameter: 0.15mm / 0.25mm"  ⇒ 0.05 mm ring absolute
   *        "0.15mm hole size with any size via diameter, and 0.2mm or 0.25mm
   *         hole size with via diameter less than 0.45mm, will cost more"
   *        ⇒ on our Ø0.2 drill, Ø0.45 (ring 0.125) is exactly the NO-SURCHARGE
   *          boundary on multilayer.
   */
  /** Component plated-through-hole annulus — row (i). UNCHANGED by the split. */
  pthAnnularFloorMm: 0.15, // JLC absolute minimum (hard below)
  pthAnnularPreferredMm: 0.2, // JLC recommended (soft below this)

  /**
   * JLC's absolute via capability — row (ii), Ø0.25 pad on a Ø0.15 drill.
   * DELIBERATELY UNCONSUMED: recorded so the published limit is on file and
   * nobody has to re-derive it, and so the gap between it and the project floor
   * below is visible as a choice rather than an accident. Asserted in
   * check-fabdfm.test.ts so it cannot silently drift.
   */
  viaAnnularCapabilityFloorMm: 0.05,
  /**
   * PROJECT via floor: Ø0.45 on a Ø0.2 drill. Above JLC's 0.05 capability but
   * chosen as the hard floor because it is the no-surcharge boundary — below it
   * the order is BOTH surcharged and margin-poor, so we never want it.
   */
  viaAnnularFloorMm: 0.125,
  /** Preferred via annulus — soft below this (JLCDFM grades 0.150 as its warn point). */
  viaAnnularPreferredMm: 0.15,
  /** FP guard so a via engineered to EXACTLY a floor never fails on round-off. */
  annularTolMm: 0.001,

  innerLayerPthHoleToCopperMm: 0.3, // drill edge to inner-layer copper

  /** Minimum finished hole (drill) diameter. */
  minDrillMm: 0.2, // JLC 4-layer min drilled hole

  /** Copper-to-board-edge clearance. */
  padToEdgeMm: 0.3, // JLC copper-to-edge (routing/V-cut)

  /** Gold-finger / edge-connector setback from the board edge. */
  fingerSetbackMm: 0.5, // JLC gold-finger bevel setback

  /**
   * Silk legend clearance to exposed copper (pad/hole), from JLCDFM round-2
   * grading. HARD = Danger, SOFT = below Good.
   */
  silkToPadDangerMm: 0.13, // < this ⇒ JLC "Danger" ⇒ hard
  silkToPadGoodMm: 0.21, // ≥ this ⇒ JLC "Good"; [Danger, Good) ⇒ soft ("Warning")

  /**
   * Silk legend clearance to a DRILLED APERTURE (hole edge — via barrel, plated
   * through-hole barrel, or NPTH), which is a distinct JLCDFM check from
   * silk-to-pad: ink over an annulus is cosmetic, ink over a HOLE drops into the
   * barrel and smears. Single hard floor (no warn tier) — JLC grades this one
   * Danger-or-nothing. Derived from JLCDFM round 4 (2026-08-03) grading the
   * power-supply: PSC5's "+" measured 0.03 mm to `pcb_via_0`'s hole and was
   * painted Danger.
   */
  silkToHoleFloorMm: 0.15,

  /** JLC deletes silk closer than this to a pad (capabilities page, "Pad To
   *  Silkscreen 0.15mm"), so a pin-1 mark inside it never prints. */
  silkRemovedWithinMm: 0.15,

  /** Minimum silkscreen line width (aperture diameter). */
  silkStrokeFloorMm: 0.15, // JLC min silk line width (hard below)

  /** Minimum silkscreen text height, measured on the ink (JLCPCB capabilities page, Legend table,
   *  fetched 2026-11-30: "Minimum text height 40 mil (1.0mm)"). */
  silkTextHeightFloorMm: 1.0,

  /** Solder-mask dam (bridge) between adjacent openings. */
  maskDamMm: 0.2, // JLC min solder-mask dam

  /** Routed slot: length must be ≥ this multiple of its width to be a slot not a hole. */
  slotLenToWidthRatio: 2, // JLC slot definition (len ≥ 2×width)

  /**
   * Allowed Excellon drill-file span tokens. Our export emits exactly one plated
   * full-stack file (L1-L4) and, when NPTH holes exist, one NPTH file. Any other
   * span (blind/buried L1-L2 etc.) is not in the JLC standard 4-layer stackup we
   * order and is a hard finding.
   */
  drillSpanWhitelist: ["L1-L4", "npth"] as readonly string[],
} as const

/** Source strings attached to findings so the sidecar is self-documenting. */
export const CITATIONS = {
  traceSpacing: "JLCPCB 4-layer capability: trace/space 0.09 mm floor, 0.127 mm preferred",
  innerLayerPthHoleToCopper:
    "JLCPCB capability (fetched 2026-11-30), Traces table: 'Inner layer PTH pad hole to copper clearance 0.3mm'",
  pthAnnular:
    "JLCPCB capability (fetched 2026-08-09), PTH annular-ring row: 'Multilayer 1 oz: Recommended 0.20 mm or above; absolute minimum 0.15 mm'",
  viaAnnular:
    "JLCPCB capability (fetched 2026-08-09), VIA row (distinct from the PTH annular row): 'Min. Via hole size/diameter: 0.15mm / 0.25mm' (0.05 mm ring absolute); Ø0.45 on a Ø0.2 drill is the no-surcharge boundary — project hard floor 0.125 mm ring, preferred 0.150 mm",
  minDrill: "JLCPCB 4-layer capability: 0.20 mm minimum drilled hole",
  padToEdge: "JLCPCB capability: 0.30 mm copper-to-edge clearance",
  fingerSetback: "JLCPCB capability: 0.50 mm gold-finger setback",
  silkToPad:
    "JLCDFM round-2 grading: silk-to-pad Danger <0.13 mm, Good ≥0.21 mm",
  silkToHole:
    "JLCDFM round-4 grading (2026-08-03): silk-to-HOLE Danger <0.15 mm — measured to the drill edge (via barrel / plated-hole barrel / NPTH), not the annulus",
  silkStroke: "JLCPCB capability: 0.15 mm minimum silkscreen line width",
  maskDam: "JLCPCB capability: 0.20 mm minimum solder-mask dam",
  slotGeometry: "JLCPCB slot definition: routed slot length ≥ 2× width (else drilled hole)",
  drillSpan:
    "JLC standard 4-layer stackup: plated holes drill L1→L4 full-stack; NPTH in a separate file (no blind/buried spans ordered)",
  viaInPad:
    "Solder wicking: a via barrel under solder paste wicks the joint; cross-net barrel-in-paste is a short/starve (hard), same-net is a designed via-in-pad pattern to tent/fill (soft, F7)",
  g85: "Excellon G85 canned slot cycle emitted standalone — route/slot geometry to verify",
} as const
