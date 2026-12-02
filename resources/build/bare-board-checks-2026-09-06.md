# Bare-board meter checks — 2026-09-06 (delivered SMT-assembled boards, THT parts not yet fitted)

Record of the pre-assembly DMM session (George at the bench, Claude walking through one step at a
time). Boards: preamplifier, amplifier ×2, disc adapter, tape adapter, power supply. Every active
part is JLC-placed; missing parts are the hand-solder lines only (preamp 6× 470 nF films + 2× 470 µF
bipolar cans; amp C1/C2 films; tape C1/C2 films; PSU T1/J1/J2/F1/CX1/RV1/C5/C9). Mains never connected.

**Meter:** UNI-T UT161E. Diode mode red-positive (manual §7). **Ω mode: COM/black lead is
POSITIVE** — established on a board PMEG6030 and confirmed on a loose 1N5399 (anode on black =
finite, anode on red = OL). Ω open-circuit ≈ 1 V, diode ≈ 3 V (manual spec table). All placements
below are stated as used; "normal polarity" = black on the positive node.

## Rails (normal polarity unless stated)

| Board | Node pair | Placement | Design | Measured | Verdict |
|---|---|---|---|---|---|
| Preamp | HT↔GND | black C83 left, red C83 right | 44.0 k (R80+R81) | 43.88 k | PASS |
| Preamp | HT↔GND reversed | red C83 left, black right | op-amp substrate diodes | 13.52 k steady | healthy (3 op-amps) |
| Amp A / B | HT↔GND | black C6 lower, red C6 upper | 44.0 k (R6+R7) | 44.11 / 44.07 k | PASS |
| Amp A / B | HT↔GND reversed | red lower, black upper | substrate diode | 15.14 / 15.16 k | healthy (1 op-amp) |
| Amp | diode mode, red lower (HT+) | | nothing conducts < 3 V | OL | healthy |
| Amp | diode mode, red upper (GND+) | | substrate diode | 0.745 V | healthy |
| Preamp | HT_DIVMID↔GND | black C82 upper, red lower | 22.0 k (R81) | 21.93 k | PASS |
| Amp A / B | HT_DIVMID↔GND | black C5 right, red left | 22.0 k (R7) | 21.98 / 22.00 k | PASS |
| PSU | HT_RAW↔GND | black C5 + hole, red − hole | no spec below UVLO 2.67 V; fault < 100 Ω | 20.24 k | not a short; **CLOSED by the powered test 2026-09-10** (`psu-bench-test-2026-09-10.md`) |
| PSU | HT2↔GND | black J2 pin2, red pin1 | finite via internal ANY-OUT ladder; fault < 100 Ω | 84.38 k | not a short; **CLOSED 2026-09-10: 14.986 V at J2** |
| Tape | HT↔GND | black A17, red A1 | fault < 100 Ω | fine (value not logged) | not a short |
| Tape | 3V3↔GND | black TP3, red TP4 | fault < 100 Ω | fine (value not logged) | not a short |
| Disc | HT↔GND | A1↔A5 | OL | OL | PASS |

Polarity by eye (band = negative): preamp C83 east, C82 south, amps C6 upper, C5 left — all correct.
PSU D1–D4 stripe pattern (upper of each pair right, lower left) — correct.

## Exact passive checks

| Board | Probes | Design | Measured |
|---|---|---|---|
| Disc | A1↔A2, A6↔A7, A10↔A11, A5↔A12 | 0 Ω | 0.1 Ω each |
| Disc | A3↔A4, A13↔A14 | 100 Ω | 99.63 / 99.76 Ω |
| Disc | A1↔A5, A6↔A5, A10↔A12 | OL | OL |
| PSU | D1–D4 diode mode, red plain / black stripe | 0.12–0.35 V | all pass (one logged 0.1355 V) |
| PSU | D1.K, D2.K ↔ C5 + hole; D3.A, D4.A ↔ C5 − hole; D1.A↔D3.K; D2.A↔D4.K | 0 Ω | all 0 Ω |
| PSU | J2 pin1, pin5 ↔ C5 − hole | 0 Ω | 0 Ω |
| PSU | J2 pin2 ↔ pin4 (R5) | 4.70 k | pass |
| PSU | J1 L↔N; J1 L, N ↔ GND | OL | OL (primary isolation) |
| PSU | U1 straps 6P4V2, 6P4V1, 0P8V ↔ GND; 3P2V, 1P6V, 0P4V not 0 | 0 Ω / not 0 | pass → 1.4+6.4+6.4+0.8 = 15.0 V programmed |
| Tape | A11↔A13, A4↔A6, A9↔A1, A16↔A1 | 0 Ω | 0 Ω |
| Tape | A14↔A1, A3↔A1 | 935 Ω (1 k ‖ 1 M ‖ 4.7 k+10 k) | 932 / 932 Ω |
| Tape | A13↔A1, A4↔A1 | 1.00 M | 1.0002 / 1.0009 M |
| Tape | A13↔A14 | 1 M + 935 Ω through GND (film absent) | 1.0012 M |
| Tape | A1↔TP4; A17↔FB1 upper; FB1 upper↔lower; SW1 C↔TP4; SW1 A↔FB1 lower | 0 Ω | 0 Ω |
| Tape | SW1 B↔A / B↔C vs lever | complementary | switch works |
| Preamp | A8↔C83 left; A5↔C83 right | 0 Ω | 0 Ω |
| Preamp | A4↔A5, A6↔A5 | 46.8 k (68 k ‖ 150 k) | pass |
| Preamp | A2↔C12 lower pad; A1↔C62 lower pad | 100 Ω | pass |
| Preamp | A1↔A2 | 44.0 k (R62+R12 via VGND) | pass |
| Amp A / B | A2↔C6 lower; A3↔C6 upper; A1↔C1 lower hole; A4↔C2 lower hole | 0 Ω | pass |
| Amp A / B | A5↔A6, A6↔A7 | 200 Ω | pass |
| Amp A / B | C1 upper hole ↔ A5 | 47.1 k | pass |

## What this closes / leaves open

- No HT↔GND short on any board (inner planes included); no reversed can; no rotated op-amp
  (a rotated OPA2210 would conduct hard in the reversed-Ω placement — none did).
- PSU bridge topology + regulator programming (15.0 V) proven pre-power. Primary copper isolated.
- Disc adapter fully verified. Tape adapter analog + power path + switch verified; USB-C pin mapping
  and I²S remain unverified until the streamer is powered.
- Open: HT_RAW/HT2 below-UVLO conduction figures (20.24 k / 84.38 k) — closed only by the powered PSU
  test (15.0 V at J2; "~0.6 mA ground current" = the LDO's I(GND) at I_O = 0, 0.58 mA typ, datasheet §6.5). The chassis work had not started
  *(superseded the same evening: the loom buzz-out was run and passed, as `loom-buzz-out.md` records,
  and the cage trial-fit is done; filing the panel tabs flush, cleaning the card-edge sockets, the flip
  guard and the rest of the chassis checks remain open as of 2026-09-10).*

## Lessons

Predictions for passive paths were right every time; predictions involving unpowered semiconductors
were wrong twice until the meter's Ω-mode polarity was established. Rule: number only for passive
paths; semiconductor readings get board-to-board and direction comparison, not a number.
