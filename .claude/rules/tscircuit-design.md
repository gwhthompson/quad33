---
paths:
  - "boards/tscircuit/**"
  - "imports/**"
---

# V5 tscircuit Design Rules

The ADR numbers below name the project's design decision records. They and the V5 grounding and EMI handbook behind these rules stay in the working repository and are not published.

> **Placement:** before typing `pcbX=`/`pcbY=` for any IC or unfamiliar part, follow the MCP checklist in `.claude/rules/tscircuit-placement.md` (it loads alongside this file).

> **MCP freshness:** the `tscircuit` MCP rebuilds `dist/boards/tscircuit/<board>/circuit.json` when the source has been edited. The first call after editing a fast board (amplifier, disc-adapter, power-supply) adds up to 3 s; the preamp or tape adaptor adds about 20 to 28 s. Later calls are instant. `bun run dev` is browser-only and does not update `dist/`. To rebuild outside the MCP: `bun run build:board <name>`.

> **Refdes:** on 2026-07-08 board components were renamed from descriptive names to short per-board reference designators. SPICE decks and ADRs keep the design notation. Where a rule below cites an old name it shows `new (old)` on first use in each section.

Quad 33 V5 drop-in replacement PCBs manufactured by JLCPCB. Tone controls bypassed (Red Hill Audio / NET Audio precedent). Design follows Self SSAD 4th Ed (2024) Ch 9 for RIAA + AudioXpress 2023 op-amp tests for buffer selection.

## V5 layout rules, for every edit

- **Component height ceilings (measured chassis clearances):** preamp 16 mm,
  amp 26 mm, tape 13 mm, disc 13 mm above the component face; PSU 28.9 mm above the board top.
  Check every new part,
  substitute and mated connector against these before placing it.
- **Two traces that meet at one via:** one trace declares the via and the other ends there as a `pcbPaths` run on the layer it arrives on. Core 0.0.2491 drills a via at every via point of every trace, a `pcbPath` appends its end pad on the layer it arrives on, and two vias at one point fail `export:gerbers`.

1. **Single continuous GND plane on inner1; partition by function — never split.** (Ott Ch17, Pithadia, Maxim 5450, ADR-021) Clean/dirty returns must not share metal except at PSU 0V star. Decoupling caps return to power-entry. (Self EFV §16, Brokaw AN-202, ADR-023)
2. **4-layer stack-up:** TOP / inner1=GND / inner2=HT / BOTTOM. Outer layers carry full-board GND fill (`unbroken`). VGND is a routed star-point net, never a pour. (ADR-001/002/006/021) Tight outer-signal-to-plane (Ott Fig 16-13 verbatim: ≤10-mil prepreg outer / ≥40-mil core; +12 dB EMI / +24 dB crosstalk free. JLC7628 default = 8.28/41.9 mil — passes both; the old "5-mil" paraphrase was stricter than Ott. 2026-08-03 analysis: buying a thinner stackup moves fleet-worst crosstalk 0.0127 dB — never buy it.)
3. **Decoupling cap → via → plane → via → IC GND pin.** Never trace-routed. 100 nF per supply pin both V+ and V−. Avoid 10:1 cap ratios. (Brokaw AN-202, ADI BLD Fig 12.66, Ott §11.7, OPA2210 §10.1)
4. **Stitch vias for every top-side power/GND pad — except IC ground pins bonded to an exposed pad.** Use `bun run scripts/sync-stitch-vias.ts <board>` to auto-derive coordinates. Apply `unbroken` flag on every `<copperpour>`. (ADR-022) Central-ground-area amendment (2026-07-13, fleet-wide): ICs with an exposed pad (TAD5242, TPS7A4700, OPA2210) follow the TI pattern instead — GND pin pads carry no in-pad via; each bonds by an explicit octilinear `EPG_*` spoke trace into the EP, and the EP alone carries the via array (`dropPads`/`extraVias` in `sync-stitch-vias.ts`). Exceptions: ESP32 module EPAD grid + TPSM82913 PGND lands keep via-in-pad (vendor-mandated). A dropped pad without a spoke is a floating islet (outer pours are CAM-carved off every pad). Never drop an in-pad via unless the board has `routingDisabled` (all 5 do since 2026-07-13) — a live autorouter (capacity-autorouter 0.0.1165) MST-bonds bare plane pads with free-angle traces.
5. **Chassis↔PCB-GND bond is multi-point via the card-cage edge-finger GND ties** (no chassis screw — ADR-023 rescinded the "single bond at a preamp mounting screw" 2026-05-08; the Quad 33 is a card-cage, PCBs don't touch chassis metal). The V5 4-layer GND plane makes the multiple ties ≈ one bond. RCA outer shells direct to chassis at the rear panel, never to circuit GND (AES48). HBR 2.2-4.7 Ω at the disc-adapter input ground tie = candidate retrofit, not default BOM. (Russell 2023, Ott §3.2.5, ADR-023 revised, ADR-030)
6. **Mains transformer: distance + orientation > screening.** Place toroid at one chassis end, audio at the other. Both stereo channels physically adjacent. (Self EFV §16)
7. **No RC roofing filter on the V5 phono input.** ADR-027 reversed the original roofing-filter rule on 2026-05-08 (SPICE A/B: any 47 pF–1 nF shunt cap × the AT-VM95E's 550 mH kills 20 kHz response — 1 nF → −15 dB at 20 kHz). Rely on cartridge LR + 47 kΩ load (114 dB natural RF rejection at 1.6 MHz) + OPA2210 EMIRR (about 46 dB at 900 MHz, ADR-027 Amendment 4) + short input traces with adjacent GND return. Don't add "insurance" caps at RCA hot→chassis — they resurrect the reversed failure mode. (A future *line-level* input ⇒ Self SSAD §18's 100 Ω + 220 pF; the phono path has no filter.) (Self SSAD §18, Ott §14.2, ADR-027 reversed)
8. **TAD5242: AGND + DGND + EP all → single analog plane.** ≤ 0.2 V Δ between VSSA and EP. VREF cap return on top layer direct to VSS pin. (datasheet §7.4.1, Ott §17.5, ADI BLD Ch12, MT-031)
9. **TPSM82913: input cap directly VIN/PGND with no via in the hot loop. Ferrite > 8 mm. R2 ≤ 5 kΩ.** (datasheet §8.4.1, §8.2.2.2.5, Hegarty SLYY208, SLUP409c, ADR-028)
10. **Skin effect irrelevant for audio (466 µm at 20 kHz = 13× 1oz Cu).** Plane integrity matters; wide audio traces don't help. Default 0.15 mm signal traces; 0.3-0.4 mm power outer / ≥ 0.5 mm inner. (Ott Eq 5-12, ADR-025)

## V5 Preamp (boards/tscircuit/preamplifier.circuit.tsx) — M.12019

- **Self's Figure 9.32 Config-A**: (R1||C1) + (R2||C2) in series as Zf, R0+C0 to ground
- **3× OPA2210IDRGR** (U1=R, U2=L, U3=VGND follower; ADR-016/017/018). Z_opt=4.4 kΩ matches AT-VM95E (3.5 kΩ at 1 kHz).
- **V5.8-THT values (ADR-034, 2026-07-10, superseding ADR-019's V5.5 tables):** Stage-1 RIAA feedback R5/R55=64.9k, C4∥C5=49.2n (47n+2.2n C0G), R6/R56=5.36k, C6∥C7=14n (12n+2n C0G), R4/R54=196Ω (ADR-034 Amendment 2026-11-30, fitted 30 Oct) in series with C0 (C3/C53)=470µF Nichicon UES bipolar can to VGND (no R_DC; C3/C53 clear height measured 16 mm on 2026-09-03, so case ≤ 14.5 mm; 6.3 V decided 2026-09-03; fitted part = Panasonic SU ECEA0JN471XB 6.3 V 10×12.5). HF shelf R8/R58=768Ω + C8/C58=1.8n. Single-stage 3rd-order Butterworth SK: 3× 470n PP film per channel (≤2% required: LCR-binned Panasonic ECWFE2W474J ±5 % donors (the FE sibling of the FD); the Vishay MKP385 donor was retired 2026-09-03), RA=16.5k (R7/R57), RB=7.5k (R9/R59), RC=61.9k (R10/R60). C2/C52, the cartridge-load 100pF (ADR-035), were removed from the board on 12 Aug 2026.
- **+30.59 dB at 1 kHz** end-to-end (ADR-019 Amendment 2026-11-30; suite measures +30.587). Output 135 mV RMS from 4 mV AT-VM95E (ADR-034 Amendment 2026-11-30). C_IN (C1/C51) 470 nF C0G (ADR-018 Amendment 2026-11-30).
- **Stack-up: 4-layer.** Top + bottom = full-board GND fill (per ADR-021). Inner1 GND, inner2 HT.

## Amp card v2-lite (boards/tscircuit/amplifier.circuit.tsx) — M.12017

- **Parts:** U1 OPA2210 (U1A wiper buffer, U1B Sallen-Key follower), U2 OPA210 tone stage, U51 TLV1822 droop and mute detector driving K51, the one photorelay (series); R61 2.2 k holds XR at 0 V at all times and R62 220 Ω ends K51's LED string (ADR-041); passive VGND (R6/R7 22 k, C5 100 µF, D1 clamp to HT).
- **Layout:** hand-routed to plan4b, no guard rings (scored 7 Oct 2026, a ring bought no hum), top pour notched over the input stage and filter ladder (ADR-021 Amendment 1), the silk placer's outside rules switched on by `<board pcbStyle={{ silkscreenTextPosition: "outside" }}>`.
- **The V5.8-THT card it replaces** had a 47 Ω stopper and 2.2 µF PP couplers (ADR-036).

## V5 Power Supply (boards/tscircuit/power-supply.circuit.tsx) — M.12032

- **TPS7A4700RGWR** ULN LDO. 4 µVrms output noise, 78 dB PSRR at 1 kHz.
- 15 V output via ANY-OUT straps: 6P4V1+6P4V2+0P8V → GND.
- Decoupling per datasheet §10: C6 (C_IN) 10µF X5R 50V 1206, C8 (C_NR) 10µF X5R 0603 (was 1µF/0402 — SBVS204F Fig 25: 12µV→4µV) (pin 14, shortest return), C7 (C_OUT) ≥ 50µF effective post-derating.
- X-cap (CX1 B32921C3104M000 X2-class, 10 mm pitch) + MOV (RV1 B72207S0271K101) + Fuse (F1) + mains header (J1 TE 1-770166-0 Mini U-MNL, 4.14 mm). CX1 and J1 both swapped 2026-08-24 — ADR-024 Amendment 1; J1 is a loom re-termination, admissible because ADR-030's chassis-no-mod clause binds only the card-cage boards (ADR-030 Amendment 2026-08-24).
- **No PE participation** (chassis carries mains earth via IEC inlet; ADR-023).
- **Pending V5 fixes:** ADR-024 deferred (Y-caps / CM choke). unbroken+StitchVias rolled out 2026-05-07; C8/C7 (C_NR/C_OUT) placement validated against datasheet §10.

## V5 Tape Adaptor Streamer (boards/tscircuit/tape-adapter.circuit.tsx + streamer.tsx) — M.12027

- **ESP32-S3-WROOM-1-N16R8** (C2913202). Wi-Fi/BT5 SoC. Antenna at rear-protruding edge (chassis Faraday-cage egress).
- **TAD5242IRGER** (C42414591) 32-bit stereo audio DAC. Strap-configured (no I²C). Stock risk ~60 units at LCSC.
- **TPSM82912RDUR** (C22456640; 2 A sibling of the TPSM82913RDUR C5987117 — PN-only swap 2026-08-23, ADR-028 Amendment 1, 82913 at 0 JLC stock; same datasheet/package/footprint) 15V→3.3V buck. R2 fix per ADR-028: R1=15.8k / R2=5.11k → Vout=3.273V (board refdes R53/R51; datasheet §8.2.2.2.5 mandates R2 ≤ 5 kΩ).
- **Supply filter** (ADR-028 Amendment 2): R58 14 Ω from HT to VIN_FILT on the ferrite's old pads (fitted Panasonic ERJ-PA3F14R0V; JLC line ERJ-3EKF14R0V, C402992), C67 1000 µF EEEFT1E102UP from VIN_FILT to GND. FB2 BLE18PS080SN1D (C3764407) ferrite, 8.5 Ω @ 100 MHz, takes 3V3D to 3V3A.
- 22 µF X5R audio coupling. 1.55:1 attenuator (R5/R8 47 k, R6/R9 1.2 k, R7/R10 2.2 k — hand rework 2026-09-15; shipped 5.7:1 = 10 k / 4.7 k / 1 k).
- **USB-C** at upper-centre (~y=22). Native ESP32 USB.
- **TPSM82913 cluster** (NR/SS, SCONF and C51, the C_VIN input capacitor): hand-routed in the 2026-07-06 relayout.

## V5 Disc Adaptor (boards/tscircuit/disc-adapter.circuit.tsx) — M.12021

- **Active forward-path RC LPFs added in V5:** R1/R2 (R_DA3_L/R_DA14_R) 100 Ω + C1/C2 (C_DA3_L/C_DA14_R) 1 nF C0G on preamp output → switching matrix path.
- Original passive passthrough preserved for cartridge → preamp signal path.
- 4-layer since the ADR-029 migration.

## AT-VM95E Cartridge (ADR-035)

- 4.0 mV (1 kHz, 5 cm/s); 485 Ω DC; 550 mH (not µH); 47 kΩ + 100-200 pF spec'd load.
- ~3.5 kΩ at 1 kHz → ~34.6 kΩ at 10 kHz. Current noise dominates for MM op-amp selection.

## SPICE Validation

```bash
cd simulation/spice && ngspice -b preamplifier-riaa-response.cir       # preamplifier gain and RIAA response, TI's OPA2210 model
cd simulation/spice && ngspice -b tape-adapter-streamer-response.cir   # the streamer's path through the tape adaptor
cd simulation/spice && ngspice -b power-supply-regulator-headroom.cir  # the power supply as fitted, at its worst corner
```

Always model AT-VM95E as `L_CART 550m` + 47k load + 100p Cload.

## Finalisation gates: all must pass before a board is called done

Before any `tsci export`, before any PR that touches `boards/tscircuit/**`, before saying "the board is ready":

1. `bun run build`: exits 0 and its output does not contain `⚠ Build completed with errors`. `tsci build` exits 1 on build errors unless `--ignore-errors` is passed (cli 0.1.2490), and `scripts/build-board.ts` passes that status on. Read the output all the same: `routingDisabled` turns off the routing checks inside the build (core 0.0.2491), so trace overlaps, via clearances and disconnected endpoints never reach its error count; `check:routing` grades them.
2. `tsci check pin_specification <file>` on each board whose parts changed: output ends in `Errors: 0` (warnings OK if understood). `check:fab` does not run it.
3. `bun run check:fab`, which reads the build on disk and runs, in this order:
   - Stage 0, one after another: `staleness`, `check:gates-selftest`, `check:defect-registry`, `check:unit-tests`.
   - Stage 1, together: `check:bom`, `check:layout`, `check:citations`, `check:drc` (`tsci check netlist` and `tsci check placement` on every board, each ending in `Errors: 0`, and no warning beyond those accepted by name in `scripts/lib/gates/drc-gate.ts`), `check:pin-connections`, `check:octilinear`, `check:routing`, `check:crossings`, `check:connectivity`, `check:deck-values`, `check:amplifier-netlist`.
   - Stage 2: `export:gerbers`, then `export:assembly`.
   - Stage 3, together: `check:copper`, `check:fabdfm`, `check:panel`, `check:gerber-erc`, `check:drill-labels`.
   - Stage 4: `check:spice-acceptance`.

**Always pass the board file to `tsci check`.** With no file argument it falls back to `mainEntrypoint` = `boards/tscircuit/amplifier.circuit.tsx` (cli 0.1.2490 says so in one "Using entrypoint from tscircuit config" line), and since the MARK1 power/ground warning pair appears on every board the output looks plausible for whichever board you meant (found live 2026-08-12).

Three of the Stage 1 gates catch what the build does not check, and each also runs alone on named boards (`bun run check:octilinear <board>`):

- `check:pin-connections` — datasheet pin-connection audit (manifests in `boards/tscircuit/pin-requirements.ts`, fail-closed). Netlist DRC only validates declared connections; this gate catches pins the datasheet requires connected that nobody declared (found live 2026-07-06: TPS7A4700 SENSE/OUT1/GND floating, preamp U3 spare channel open-loop, TAD5242 corner VSS pads floating — all on a green `check:fab`). When adding or rewiring any active part, update its manifest; an unclassified pin is a hard fail by design. Pins deliberately parked on single-port `_nc` dummy nets count as floating (correct for must-float pins like TPSM82913 SW).
- `check:octilinear` — every built pcb_trace wire segment must be 0/45/90° (a hard style rule: free-angle slants are a regression even as the shortest via-to-via path). Walks post-transform world coords, so it also catches pcbPath frame mistakes invisible in source. Achieve straightness by aligning placement (pin rows/columns), then exact-45° for unavoidable bends. NB: the capacity-autorouter (0.0.1165) emits free-angle segments, so an autorouted board fails this gate unless the `simplify` reroute phase straightens it, as it did on three of the five boards on `tscircuit` 0.0.3313 (V5 ships hand-routed only; the tape-adapter relayout landed 2026-07-06, so all 5 boards now pass). 45°-into-pad trap (found live 2026-07-10, preamp R7/R57): a 45° segment ending on one pad of a 1.02 mm-pitch passive (0603-class) is geometrically pinned to a line that passes 0.30 mm from the other pad's corner — with a 0.4 mm trace that's a 0.10 mm different-net gap (below the 0.127 floor, soft `check:copper` finding, invisible to JLC's checker). Both 45° directions kiss (symmetric corners). Fix pattern: bend early and enter the pad orthogonally for the last ~0.7 mm; riding a same-net trace lane into a shared pad junction is fine.
- `check:crossings` — no two wire segments of different nets may cross on the same copper layer. `@tscircuit/checks` 0.0.283 flags a crossing in its routing tier (`checkEachPcbTraceNonOverlapping`), but board-level `routingDisabled` switches that tier off at build, so this gate covers it; on 2026-07-06 it found 7 shorts on tape-adapter (I2S lanes × USB D± columns, DAC_OUT_R × DAC_OUT_L) and 1 on the shipped preamplifier (RIAA_OUT_L × the VGND Vbridge arm), all on zero-error builds. Same-net junctions are exempt (union-find over source connectivity). A failure here is a manufactured short: fix with a 2-via bridge on the other layer or replan the corridor.

Advisory (review, don't block):
- `tsci check routing-difficulty <file>` — any `<CongestedRegion probabilityOfFailure="X%">` with X ≥ 10% warrants placement adjustment.
- `tsci check schematic-placement <file>` — schematic-view diagnostics only; doesn't affect PCB fab. Fix what it reports with the values it suggests; upstream's skill asks for it to be clean before a design is called finished.
- `tsci check shorts <circuit.json>` and `tsci check pcb-style <circuit.json>`, with `TSCI_TEST_MODE=true`: second opinions on the design's copper beside `check:gerber-erc` and `check:octilinear`.
- Look at the schematic and PCB images (`bun run render:all`, `tscircuit_render_board`) and fix visible readability and layout issues before calling a board finished.

If any hard gate fails, stop and fix; don't paper over with config edits. This is the one copy of the gate list: rules load on every path match, so it survives session compaction, and the `boards` skill points here.

## Silkscreen: emitted width, and the fleet title block (2026-08-10)

- **Never judge silk from a render.** `dist/renders/<b>.png` and `<b>-fab.png` draw silk text
  in a proportional sans; the gerber draws stock text in tscircuit's vector line alphabet
  (`circuit-json-to-gerber` 0.0.126 with `@tscircuit/alphabet` 0.0.25), upper and lower case,
  advancing **`0.692 × font_size`** per character with no extra letter spacing, so a string's
  ink runs to about **`0.68 × font_size × charCount`**. Judge silk on
  `dist/renders/<b>-gerber-top.png` (`bun run render:gerber`, rendered from the shipped
  gerbers) or measure with `silkTextExtent` / `silkTextStrokes` from
  `scripts/lib/normalize-silkscreen.ts`. NB `silkTextStrokes` returns local coords —
  translate so the segment bbox centre lands at `anchor + (dx,dy)` before comparing to
  anything. This gap shipped real defects: title text printed inside the QUAD badge on two
  boards, and legend words struck through by the very line they labelled.
- **Font size is the only stroke lever** for stock text (writer 0.0.126 strokes at
  `0.09 × font_size`), so `SILK_TEXT_FLOOR_FS` in `scripts/lib/normalize-silkscreen.ts`,
  1.8 mm, is the floor that meets JLC's 0.15 mm stroke and 1.0 mm text height; the CAM raises
  refdes and smaller fixed labels to it. A 20-character stock string at that floor is about
  24.5 mm wide.
- **Fleet title-block convention.** Board name above drawing number, centred on one axis,
  ~1.0–1.1 mm ink gap, never split across the board. Neither is stock text: the name is
  `<LetteringText cap={SILK.name}>` and the number line is the copper mark placed in
  `boards/tscircuit/silk/copper-mark-windows.ts`, so the stock-text figures above do not size
  them. Keep ≥1.5 mm to the QUAD badge and ≥1.0 mm to bodies/pads/holes.
- **Refdes are CAM-placed, not source-placed** — `scripts/lib/normalize-silkscreen.ts` decides
  their final position at export. Don't fight them in source; change the placer. It tries
  label-to-label spacing at 0.40 mm first and falls back to 0.15 mm, so a wider gap can move a
  label but never drop one.
- **Polarity "+" marks stay `silkscreentext`, never `silkscreenpath`** — the CAM pass clips
  paths off copper and destroyed PSC5's "+" that way. Pin-1 dots are `<silkscreencircle>` in
  source, which the CAM redraws as paths after clipping.

## Gotchas

- **Courtyards: `pcb_component.width/height` is not the courtyard** (found live 2026-08-04,
  cost a full build cycle + 6 `pcb_courtyard_overlap_error`s on the preamp film pocket). Those
  fields are the pad-span bbox; the DRC enforces the dedicated elements —
  `pcb_courtyard_rect` (carries an explicit `ccw_rotation` you must apply),
  `pcb_courtyard_outline` (already world coords), `pcb_courtyard_circle`. The gap is large:
  ECWFD2W474J reports 1.80 × 16.80 but its courtyard outline is 6.29 × 18.00 — the 6.3 mm
  body, 3.5× wider. Radial cans are circles (C0 = r 5.25), not rects. For any clearance or
  placement arithmetic read the `pcb_courtyard_*` elements, or the MCP's
  `describe_component.courtyards[]` which resolves all three shapes. A stale note in
  `preamplifier.circuit.tsx` used to claim the exporter emits rotated rects un-rotated — it
  does not; that was a reader ignoring `ccw_rotation`. No upstream bug here — the circuit-json
  model is complete and correct; don't file one.
- **Align pins, don't reproduce a drawing's absolute coordinates.** A hand
  sketch or reference layout specifies *pin-to-pin alignment relationships* (this pin's row
  equals that pin's row; these two pins share a column), and every alignment has two movable
  sides — so solve for whichever side is cheaper, not for the position the drawing happens to
  show. Live example: "C10.pin2 row == R9.pin1 row" read as absolutes demanded a 3.6 mm cluster
  drop that was blocked three ways; read as an alignment it was C10 moving up 1.84 mm with
  the front-end untouched. State residual gaps as *pin-pair distances against a fixed pitch or
  floor* (e.g. "C9↔stack row gap is 2.313 mm short of the 15.0012 film pitch"), never as
  distances from a picture. The same lens catches spurious bends: a run that leaves a pad
  perpendicular and only then takes its 45° usually has one bend too many.
- **Cartridge 550 mH not µH** — earlier SPICE bug fixed.
- **Config-A topology:** Zf = (R1||C1) + (R2||C2) in series, not parallel arms.
- **MM op-amp current noise > voltage noise.** OPA2210 chosen for Z_opt match.
- **VGND signal currents flow both ways** — needs bidirectional source (op-amp follower, not LDO).
- **MCP `padsInsideIsland=0` for top pads on inner pours is structural artefact** — bonding via stitch via drill walls is real.
- **JLCPCB hidden subcategories**: "Audio Amplifiers" (3031) has OPAx; "Polypropylene Film Capacitors CBB" (3057) has Vishay 1% PP.

## V5 ADR Index

For specific design decisions:
- ADR-001/002: 4-layer + GND/HT inner planes
- ADR-006: star-point VGND
- ADR-014: J1 dual-face stitching
- ADR-016/017: OPA2210 + op-amp follower VGND
- **ADR-019: V5.5 RIAA + 3rd-order Butterworth subsonic**
- **ADR-021: full-board GND outer fill** (supersedes ADR-015)
- **ADR-022: stitch-via strategy**
- **ADR-023: chassis/safety-earth bonding** — revised 2026-05-08: card-cage multi-bond via edge fingers; the "single bond at a preamp screw" prescription is rescinded
- **ADR-024: PSU mains hygiene** (defer Y-caps/CM choke)
- **ADR-025: trace-width policy**
- **ADR-026: chassis aperture rule** (≤ 6 mm)
- **ADR-027: RF roofing filter** at RCA inputs — reversed 2026-05-08: no filter on the phono input (cartridge L + OPA2210 EMIRR)
- **ADR-028: TPSM82913 R2 fix** (BOM bug)
- **ADR-029: disc-adapter 4-layer migration**
- **ADR-030: single-supply topology lock** (permanent V5 decision)

ADR-015 is superseded by ADR-021. ADR-018 is partly superseded (its subsonic stage by ADR-019).

ADRs 003/004/005/007/008/010/011/012/013 are V3-era; rules valid for V5 (citation refreshes for V5 components per 2026-05-07).
