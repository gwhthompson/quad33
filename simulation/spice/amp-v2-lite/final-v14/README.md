# Amp card v2-lite, final-v14

final-v14 is final-v13 with George's decisions of 30 Sep and 4 Oct 2026: the Sallen-Key filter retuned for the driven DAC state, R4 at 1.2 k, C6 at 1000 µF, a hold on the mute's droop comparator, and the thump reference rebuilt on the same method as the new card. Nothing else changed. `SHA256SUMS` covers every file here.

## What changed against final-v13

The card changes are in both views (`card_c47.inc`, the transient view, and `card_c47.patch`, the AC view) and the mute changes in both mute files (`mute_c1822.inc`, the fitted TLV1822, and `mute_c1702.inc`, the TLV1702 fallback). Each changed element carries a `final-v14:` comment line.

- **R12, R13 and R14, the Sallen-Key filter retuned (refit14's cC, the halfway filter):** R12 [R_S1] 4.64 k (was 4.99 k), Yageo RT0603BRD074K64L (JLC C861444); R13 [R_S2] 3.01 k (was 3.65 k), Yageo RT0603BRD073K01L (JLC C705772, a new line: R_GF3 keeps the 3.65 k line); R14 [R_S3] 140 k (was 126 k), Yageo RT0603BRD07140KL (JLC C861125). All 0.1 % 25 ppm thin film 0603, extended. Why: with the streamer DAC driven, the normal state once `-C 30` was removed and SW1 stays on, the 31.5 Hz end-of-life worst case reached about -0.38 dB against the -0.3 dB gate, and three more inputs were missing from the gates (C12 and C0 on the preamp, the Monte Carlo at this unit's volume tracks, the A6 to A7 wiring capacitance; escape audit, 29 Sep). refit14 found no set of card values that passes every response gate in the driven state; only R12 to R14 shape the window. **Decided, George, 4 Oct:** cC, with the 31.5 Hz worst case gated at this unit's metered volume tracks. R14's Vishay 126 k TNPW0603126KBEEA (C4196692) and its fallback pair (Yageo 124 k plus 2.00 k) are retired.
- **R4 [R_A4], the card's output resistor, 1.2 k (was 47 ohm):** Vishay MRS25000C1201FCT00, MRS25 1 % 0.6 W axial (Farnell 9465251), the family of the 47 ohm part it replaces. Why: channel balance at the knob, 2.2 dB less card hiss at equal loudness, U1B at 84° into any cable, and a larger switch-on margin (claims file, the R4 note). **Decided, George, 30 Sep:** R4 at 1.2 k, with no make-up gain on the card.
- **C6 [C_A6], the card's HT bulk capacitor, 1000 µF 25 V (was 47 µF):** Panasonic FR EEUFR1E102 (Farnell 2508117; 10 × 20 mm, 5 mm pitch, under the 26 mm card limit). Why: with SW1 on permanently and the streamer playing at switch-off, the preamp's U3 +IN took 12.2 mA on the fitted supply against the op-amp's 10 mA absolute maximum (switch-off current study, 4 Oct). The extra capacitance on each card slows HT's collapse. **Decided, George, 4 Oct.** final-v13's views did not carry C6; it now sits in the card files once, so a deck that adds its own (events14's system deck) takes this line out.
- **The mute's hold, C55 [C_MH] and R60 [R_MH], with R56 [R_MX] at final-v13's 3.3 k:** C55 100 nF C0G 1 % 1206 from comparator A's output (m_p) to a new node m_hf, on the filter ladder's line (Murata GCM31C5C1H104FA16L, JLC C1864297); R60 1 M 0.1 % 0603 from m_hf to A's fast input (m_ta), on R_A5's line (Yageo RT0603BRD071ML, JLC C326730). Together they make comparator A an AC-coupled monostable: a trip steps A's input down about 73 mV against its 24.7 mV window and the step decays over 100 ms, so A stays tripped for about 30 to 37 ms in steady running (at least 10.5 ms from cold) and empties the hold capacitor C_T. Every trip now holds the full mute. Why: freeze14 found that the thump harness's 9 s event time hid a ceiling failure. At 9 s C_T has charged only to 9.92 V; in steady running it sits near 15 V, and a trip of under about 0.75 ms could not pull it under comparator B's 7.5 V. On AirPlay at full Bass boost, Fosi 100 %, breaks of 65.53 to 65.72 ms blipped the mute open for under 1 ms while the preamp's burst passed: up to 1.53 mm (1.36 mm at R0 187) against the 1 mm ceiling. **Decided, George, 4 Oct:** fix it before the freeze. latch14 designed it (option E, 5 Oct). R_MX had been set to 680 ohm in the interim final-v14 only to narrow that sliver; with the hold it returns to 3.3 k, because at 680 ohm the TLV1702 fallback's guaranteed-only unit pulls m_p down only 2.9 V and a short trip does not hold. `board-map.yaml` never carried the 680 ohm line. No new BOM line: C55 and R60 reuse lines the card already orders.
- **The thump reference, `thump_original_ref14.txt` in place of `thump_original_ref.txt`:** thump14's original Quad 33 cards modelled by the same methods as the new card: the mains event traced through the M12032 supply, Tr402 a BC114 built from its published parameters, leakage on every original signal electrolytic at the Mullard limit, and worst-case ranges over the original's part tolerances. The original's preamp stays whole-circuit while the new side keeps the 25 Sep recording, because the whole-circuit method under-predicts the V5 preamp's recorded burst about 6 times. The file's header gives the method and every key. **Decided, George, 29 and 30 Sep:** the yardstick is the original as it left the factory, modelled as accurately as possible by the same methods, plus an absolute ceiling of 1 mm at Fosi 100 %.

That is two more parts per card (C55 and R60), both on lines the card already orders. R13's 3.01 k is a new extended line; R14's Vishay line and its fallback pair retire; R4 and C6 stay Farnell through-hole parts.

Ten files are byte-identical to final-v13: `c2_leakage.inc`, `chain_base.cir`, the three `chassis_mesh_*.inc` views, `metered-L.patch`, `metered-R.patch`, `models_c.inc`, `models_fade.inc` and `photorelays_c.inc`.

## George's gate-basis decisions

- **Driven DAC (30 Sep):** final-v14 is fitted in the driven DAC state, the only normal state once `-C 30` is removed and SW1 stays on. The idle state is checked against Quad's ±0.5 dB line on the nominal response only.
- **R0 (30 Sep):** final-v14 must pass with the preamp's R0 at 165 and at 187 ohm, so the build does not wait for the bench. The rework is decided after the amp card is built.
- **No make-up gain (30 Sep):** with the DAC driven the level sits about 1.9 dB under the original with R4 at 1.2 k, about 3 dB with R0 at 187 as well.
- **31.5 Hz (4 Oct):** the straight worst case is gated at this unit's metered volume tracks, 55.17 k and 57.71 k, new and at end of life; the generic 45 to 60 k range is reported beside it.
- **Monte Carlo (4 Oct):** on final-v13's definition, the amp-card parts drawn; the version that also draws the preamp's C12 and C0 is reported beside it.
- **Thump (30 Sep):** like-for-like against the original modelled the same way, plus an absolute ceiling of 1 mm at Fosi 100 % on every event. The ratio is target over result, the smaller of Fosi 0.6 and 1.0: the original for switch-off, half the original for switch-on and the breaks. Switch-on must sit inside half the original in every view (a lead claim).
- **Breaks under 120 ms (4 Oct):** gated on the 1 mm ceiling and against half the original's 120 ms drop. The claims table states that AirPlay breaks of about 65 to 100 ms mute for about 5.3 s with a step of up to 0.19 mm, where the original thumps about 0.12 mm.
- **The early switch-off (30 Sep and 4 Oct):** R_MT stays 5.1 M. The switch-off within about 10 s of switch-on is gated on the 1 mm ceiling, not the original, and claimed "no louder than the original after 10 s, for C2 parts that pass goods-in".
- **Breaks and the mute (4 Oct):** 20 ms breaks never trip except at ADR-033's full compound corner; any trip must hold the full mute (fix before the freeze).

## The gate table

Every figure below comes from the frozen files in this folder. SOL is `dist/v2-study/solutions/`. The response, noise and stability rows were run by freeze14 (4 Oct, scratch `SOL/final-v14/`). No AC deck reads a mute file, and every other file those decks read is unchanged, so the response, noise and stability results stand. freeze14b re-ran the nominal response and warp at both R0 values, SNR(A) and PSRR from the re-frozen folder: 30 of the 37 decks are byte-identical to freeze14's apart from the folder their results are written to, the other 7 (SNR(A) at R0 165) differ from freeze14's stored copies only in R0's line, because freeze14's later R0 187 noise run reused their names, and every result log is byte-identical (`SOL/final-v14b/tools/acid_cmp.py`, output `SOL/final-v14b/out/acid_cmp.out`). freeze14b ran the power-event and thump rows on 5 Oct (scratch `SOL/final-v14b/`), because the mute takes part in all of them. The driven DAC state applies throughout, and the preamp's R0 is 165 ohm unless a row says otherwise.

### Response, noise and stability (freeze14)

| Gate | Limit | R0 165 | R0 187 | Source run (`SOL/final-v14/`) |
|---|---|---|---|---|
| 31.5 Hz straight worst case at the metered tracks, 55.17 k, new / end of life | -0.3 dB or better | -0.160 / -0.250 dB | -0.170 / -0.258 dB | `out/logs/wcmesh_f14_r<R0>_on[_eol]_pot55.17.log` |
| The same at 57.71 k | -0.3 dB or better | -0.145 / -0.235 dB | -0.155 / -0.243 dB | `out/logs/wcmesh_f14_r<R0>_on[_eol]_pot57.71.log` |
| The same over the generic 45 to 60 k range (information) | | -0.248 / -0.338 dB | -0.258 / -0.346 dB | `out/logs/wcmesh_f14_r<R0>_on[_eol].log` |
| Nominal band, 40 Hz to 20 kHz, A6 to A7 at 0 / 50 pF (the lead claim) | 0.08 dB | 0.059 / 0.072 dB | 0.071 / 0.070 dB | `out/ac/nom_*_f14_r<R0>_on[_w50].json` |
| Monte Carlo, 1,000 draws, amp-card parts drawn, 0 / 50 pF | every draw within 0.1 dB | 0.094 / 0.095 dB, all pass | 0.080 / 0.081 dB, all pass | `out/ac/mcpot_*_f14_r<R0>_on_w0 / _w50.json` |
| The same with the preamp's C12 and C0 drawn too (information) | | 0.101 / 0.102 dB; 999 and 998 of 1,000 pass | 0.087 / 0.087 dB, all pass | `out/ac/mcpot_*_f14_r<R0>_on_w0_pre / _w50_pre.json` |
| Warp margin at 5 / 10 Hz | | 19.64 / 8.25 dB | 19.51 / 8.23 dB | `out/ac/warp_*_f14_r<R0>_on.json` |
| Idle DAC state, nominal, worst deviation 31.5 Hz to 20 kHz, 0 / 50 pF | ±0.5 dB (Quad's line) | 0.286 / 0.287 dB | 0.274 / 0.274 dB | `out/ac/nom_*_f14_r<R0>_off[_w50].json` |
| Idle state, straight-sum worst case pushing 31.5 Hz up, new / end of life (information) | | 0.485 / 0.458 dB | 0.471 / 0.445 dB | `out/logs/wchi_f14_r<R0>_off[_eol].log` |
| Level at 1 kHz, Quad maximum, into the Fosi at 75 % | | 36.42 dB | 35.36 dB | `out/ac/nom_*_f14_r<R0>_on.json` |
| Level against the original (final-v13 gives 38.84 dB on the same harness, `out/logs/nom_v13_r165_on.log`, and sat 0.45 dB above the original driven, claims file) | no make-up gain | -1.97 dB | -3.03 dB | as above |
| SNR(A) at Quad maximum / -20 dB / -28.9 dB on the knob | | 77.11 / 74.86 / 70.32 dB | 77.08 / 74.38 / 69.44 dB | `out/logs/noise_f14_r<R0>.log` |
| PSRR, socket per volt of HT ripple at Quad maximum, 100 Hz / 1 kHz (C6 in the deck) | | -51.8 / -49.9 dB | | `out/logs/psrr_f14ns_r165_c1000.log` |
| The same at -20 dB on the knob | | -69.0 / -70.9 dB | | as above |
| Hum per pF at U1A's +IN, Cancel pressed / flat / full boost, Quad maximum | | 2,014 / 2,009 / 12,165 µV/pF | | `out/ac/hum_*_f14op0_r165_pressed.json`, `hum_*_f14op_r165_{flat,boost}.json` |
| Hum per pF at U2's -IN, the same three views | | 542 / 2,121 / 3,120 µV/pF | | as above |
| Hum per pF at U2's +IN, the same three views | | 538 / 538 / 1,852 µV/pF | | as above |
| Stability, every amplifier and mesh state, A6 to A7 0 to 100 pF (980 rows per lane): lowest phase margin, U2 / U1A / U1B | one 0 dB crossing, positive margin | 71.58° / 73.68° / 84.28°; no negative margin, no second crossing, no failed run | | `stab/out/f14_<lane>_a67_final.jsonl`, `tools/cmp_stab.py` |
| Stability, the escape audit's full wiring set to 2.2 nF per finger, U2 (information) | | 62.75° at 2.2 nF (final-v13 62.82°) | | `stab/out/f14_u2_full.jsonl` |
| a2-review's Cancel click, largest at Fosi 100 % | | 0.018 mm | | `review/out/click_f14_*.json`, `tools/cmp_review.py` |
| a2-review's Balance crosstalk | | identical to final-v13 at every wiper return | | `review/out`, `tools/cmp_review.py` |

The stability rows were run with the default solver; rows whose operating point was false were re-run with gminsteps=500 and gmin=1e-10 (511 rows) or with a nodeset (84 rows), and no row is folded or filtered. In each of U1A's two input-injection lanes, 42 rows keep a DC sanity flag although every node the check lists sits at 7.50 V; U1A's output-injection lane is sane on all 980 rows and carries the margin above.

### Power events (freeze14b)

events14's gates (`SOL/final-v14b/e/gates/`, latch14's copies with its run-file fixes), on a copy of this folder with the line `C_A6` taken out of `card_c47.inc`, C6 passed to the system deck as 1 mF per card (`SOL/final-v14b/sup/build.sh`). "Steady" is the warm-started deck with C_T at its running voltage, as at the 40 s event; "cold" holds C_T at 9.92 V when the break starts, above the 9.74 V the 9 s thump runs measure. Before is freeze14's run on the interim final-v14 (R_MX 680 ohm, no hold), `SOL/final-v14/e/results/`. Tables: `SOL/final-v14b/tools/ev_cmp.py`, output `SOL/final-v14b/e/ev_cmp.out`.

| Gate | Limit | Before | final-v14 | Source (`SOL/final-v14b/e/results/`) |
|---|---|---|---|---|
| Switch-off input current, worst pin (U3 +IN; fit B at ADR-033's load, everything stacked) | 10 mA | 9.30 mA | 9.30 mA | `switchoff_current_v14b.json` |
| The same on fit A at the AirPlay load | 10 mA | 5.41 mA | 5.41 mA | as above |
| Comparator inputs, worst | 1 mA | 0.055 mA | 0.054 mA | as above |
| Switch-off timing: Form A open after HT's 45 mV droop, AirPlay, fit A; slack | | 0.811 ms; 1.17 ms | 0.821 ms; 1.16 ms | `timing_v14b.json` |
| Start-up: unmute from cold; trips after 0.5 s | | 5.999 s; none | 6.087 s; none | `startup_v14b.json` |
| 20 ms breaks, every load and fit, ADR-033's worst load included | never trip | pass | pass | `breaks_suite_v14b.json` |
| 40 ms breaks | never trip | pass | pass | as above |
| 120 ms breaks: AirPlay trips on fits A, A at -6 % mains and B; idle on A and A at -6 % | every trip holds | hold | hold, no chatter | as above |
| ADR-033 compound corner, 20 ms break (trips) | the trip holds | held (events14, final-v13 with R_MX 680) | held on the TLV1822 typical and guaranteed-only units and the TLV1702 guaranteed-only unit: A held 31 to 32 ms, C_T to 0.03 V, about 5.0 s silence | `corner20_v14b/`, `lane_corner.log` |
| ADR-033 ledger with C6's leakage at its limit | in hand above 0 | 4.52 mA | 4.52 mA (headroom +1.290 V against the 1.0 V gate) | `lane_gates.log` |
| Knife, fit A, steady: last no-trip / first trip | | idle 114.84 / 115.04 ms; AirPlay 65.23 / 65.43 ms | idle 114.65 / 114.84 ms; AirPlay 65.23 / 65.43 ms | `breaks_knife_v14b_A_*.json` |
| Knife, fit B, steady | | not run | idle 147.44 / 147.62 ms; AirPlay 78.32 / 78.52 ms | `breaks_knife_v14b_B_*.json` |
| Every trip past each knife, steady and cold, fits A and B, TLV1822 typical and guaranteed-only, TLV1702 typical and guaranteed-only, 0.005 to 5 ms past the knife, and AirPlay breaks to 85 ms from cold | holds the full mute, no blip | the first 0.3 to 0.5 ms past each knife blipped open for under 1 ms or held only 0.36 s (C_T stayed above 7 V) | 279 points, 193 trips, every trip holds | `breaks_v14b*/` |
| The knife's edge bisected to 1.5 µs, the first trip, steady | holds | | A held 36 to 37 ms, C_T to 0.02 V, on every unit, fit and load | `edge_*.log` |
| The same from cold, and the shortest cold hold (AirPlay breaks of 68 to 72 ms) | holds | | edge: A held 22 ms, C_T to 0.13 V; shortest: A held 10.6 to 11.3 ms, C_T to 1.05 to 1.23 V, about 4.6 s silence | `edge_A_*_cold.log`, `breaks_v14b-cold*/` |

### Thump (freeze14b)

thump14's scorer and harness (`SOL/final-v14b/t/`, latch14's copies), events14's fitted supply (fit A unless stated) on the supply copy above, the reference `thump_original_ref14.txt`. Each run's operating point before the event was checked (HT 14.999 V, VGND 7.50 V, C2 7.49 V) and each run recorded this folder's digests. Ratio is target over result, the smaller of Fosi 0.6 and 1.0; mm is at Fosi 100 %. Before is freeze14's run of the same row on the interim final-v14 (`SOL/final-v14/t/h/runs/`). Table: `SOL/final-v14b/tools/thump_table.py`, output `SOL/final-v14b/t/thump_table.out`; runs `SOL/final-v14b/t/h/runs/Z*.json`.

| Row (Cancel pressed unless stated) | Gate | Before | final-v14, event at 9 s | final-v14, event at 40 s |
|---|---|---|---|---|
| Switch-off, streamer off, Quad maximum | ratio 1.0 or more against the original | 1.445 | 1.453 | 1.434 |
| Switch-off, streamer playing | as above | 1.498 | 1.497 | 1.650 |
| Switch-off, fit B | as above | 1.177 | 1.165 | 1.157 |
| Switch-off, R0 187 | as above | | | 1.622 |
| The 120 ms break, AirPlay (the worst break) | 1.0 or more against half the original | 2.068 | 2.128 | 2.122 |
| The same, R0 187 | as above | | | 2.400 |
| Switch-on with C2's leakage and absorption ladder at its 2.4 µA limit | 1.0 or more against half the original | 11.00 | 11.46 (volume zero), 11.41 (Quad maximum) | |
| Switch-on without the ladder (the 1 s break row) | as above | 18.22 | 18.23 | 18.27 |
| Early switch-off, 6.5 s after switch-on, the ladder at its limit | under 1 mm | 0.742 mm | 0.714 mm (volume zero), 0.712 mm (Quad maximum) | |
| Breaks across both slivers at full Bass boost, AirPlay 65.40 to 65.75 ms (12 points) | under 1 mm; 1.0 or more against half the original's 120 ms drop | up to 1.533 mm (FAIL) | | 0.112 mm at every point; 20.7 |
| The same, idle 114.90 to 115.30 ms (9 points) | as above | up to 1.145 mm (FAIL) | | 0.112 mm at every point; 20.7 |
| Just under each knife, full boost (no trip) | as above | 0.81 mm at the AirPlay knife (thump14, event at 9 s) | | AirPlay 65.234 ms 0.662 mm; idle 114.844 ms 0.886 mm, the largest event |
| The same, R0 187 | as above | 1.36 mm at the sliver (freeze14) | | sliver 0.112 mm; under the knives 0.586 / 0.783 mm |
| Sliver breaks at Cancel, AirPlay and idle | 1.0 or more against half the original's 120 ms drop | 1.176 (65.68 ms) | | 0.111 mm; 2.31 |
| The same, like-for-like at the same break (information, George's 4 Oct basis) | | 0.276 (65.68 ms) | | AirPlay 0.53; idle 2.02 |
| Silence after a sliver trip; after the 120 ms break | | under 1 ms (a blip); 5.37 s | 5.55 s after the 120 ms break | 5.30 s; 5.47 s |

The largest event at Fosi 100 % is 0.886 mm, a full-boost break just under the idle knife, which never trips; before the fix it was the sliver's 1.533 mm. Every ratio gate passes. thump14's remaining rows (the flat and full-boost views of the core and early events, the other cases and volume zero, and switch-on in the flat view) were not re-run: every one involves the mute, so none carries over by identity. thump14 scored every row on cC with the lowest ratio 1.18 (switch-off at Cancel on fit B, re-run here) and the largest event 0.81 mm; the ratios re-run here moved by -1.0 to +4.2 % against freeze14's runs of the same rows.

## The three views

The mesh is live, so there is one file per front-panel state, unchanged from final-v13:

| File | State |
|---|---|
| `chassis_mesh_pressed.inc` | Cancel pressed |
| `chassis_mesh_flat.inc` | Cancel released, with Bass, Treble and Balance at centre |
| `chassis_mesh_boost.inc` | Cancel released, with Bass at full boost and Treble and Balance at centre |

A transient deck includes the card, `c2_leakage.inc`, one mesh view and one mute file. The AC harness joins the metered patch, `card_c47.patch` and one mesh view; no AC deck reads a mute file. The power-event decks take a copy of this folder with the line `C_A6` removed from `card_c47.inc`, because the system deck adds each card's C6 itself (1 mF); every deck carries C6 once.

## Open

- **Records outside this folder:** `board-map.yaml` has no rows yet for C55 [C_MH], R60 [R_MH] or node m_hf (R56 there already reads 3.3 k, C22978). The design record, the claims file, ADR-033's dip wording and the bench plan's final-v14 numbers follow in the records pass.
- **The hold from cold is shorter:** at the 9 s event (C_T near 9.7 V) comparator A stays tripped for 10.6 to 22 ms rather than about 37 ms. AirPlay breaks of 68 to 72 ms leave C_T at 1.05 to 1.23 V and about 4.6 s of silence, where steady running gives 5.0 to 5.5 s. Every trip still holds.
- **The AirPlay band like-for-like:** at Cancel, AirPlay breaks just past the knife score 0.53 against half the original at the same break. George's 4 Oct basis gates them on the 1 mm ceiling and on half the original's 120 ms drop, where they score 2.31; the step is now 0.111 mm, inside the claims table's "up to 0.19 mm".
- **The original's BC114** rests on catalogue figures with no maker PDF (`SOL/thump14/src/bc114.txt`).
