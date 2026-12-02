# PSU standalone bench test — 2026-09-10 (PASS, both stages)

The V5 power-supply board was proven on the bench, off-chassis, before any loom work: first on DC
with no mains anywhere near it, then on mains. Both stages pass. This closes the two "below-UVLO"
Ω rows left open by `bare-board-checks-2026-09-06.md` and proves the whole board (primary strip,
T1, bridge, snubbers, reservoir, LDO, LED drive, J2) before it is fitted.

Bench: UNI-T UT161E multimeter, Alientek DP100 bench supply (buck from a 20 V PD brick, so ≤ 19 V
out).

## Stage 1 — DC injection at HT_RAW, no mains

Why this is valid: DC fed at C5 reverse-biases the bridge, so nothing on the transformer side
conducts; it works with or without T1 fitted. The TPS7A4700 has **no minimum load** — overall
accuracy and load regulation are specified from 0 mA to 1 A and I(GND) is quoted at I(O) = 0
(TI's TPS7A4700 datasheet, Electrical Characteristics), and its stability
condition (≥ 10 µF on OUT) is met by the factory-fitted 47 µF ceramic C7 alone, so a dummy
resistor is optional. The pilot LED on J2 pin4/pin5 is the better "load": it confirms the rail
by eye and its ≈ 2.8 mA checks R5 (4.7 kΩ).

Setup: DP100 + to C5 "+", − to C5 "−"; 19.0 V (SPICE typical HT_RAW ≈ 19.4 V), current limit
50 mA, output OFF while connecting; LED anode J2 pin4, cathode pin5; meter on J2 pin2 (HT+) /
pin3 (0V).

| Reading | Expected | Measured | Verdict |
|---|---|---|---|
| HT2, J2 pin2–pin3, V(IN) = 19.0 V DC | 15.000 V, ±1 % nominal / ±2.5 % overall | **14.986 V** (−14 mV, −0.09 %) | PASS |
| Pilot LED | lit, dim (≈ 2.8 mA via R5) | lit | PASS |
| DP100 current / soft-start ramp | ≈ 3 mA (inside the DP100's ±5 mA readback error) / ≈ 1.4 s | not logged | — |

What stage 1 alone proved:
- **C5 → HT_RAW plane bond** (the 2026-07-27 defect F-A fix, vias V_HTC5A/B): the regulator only
  sees the injected supply through that path, so it is physically proven, not just in the gerbers.
- The ANY-OUT strap set (15 V), pass element, C6/C7/C8, R5 and the J2 wiring.
- The 20.24 kΩ (HT_RAW↔GND) and 84.38 kΩ (HT2↔GND) bare-board readings are healthy silicon
  conduction, not faults.

## Stage 2 — mains

**Caution:** this stage is mains work, for a competent person only. While it runs the board is
live at 230 V.

J1 is direct-solder (2026-09-04 decision; the TE header/plug were never bought), so the bench feed
is the FINAL 0.75 mm² L/N conductors soldered into J1's holes (L = pin1, far from the boss hole;
N = pin2, beside it) with their free ends joined to a fused, RCD-protected lead by lever
connectors — no extra soldering, no rework at install. F1 = T32 mA fitted. Never push loose pins
or clips into the J1 holes at 230 V (pads 1.94 mm apart; a lifted friction contact is a live tip).

| Reading | Expected | Result |
|---|---|---|
| HT2 at J2 | 15.0 V | **works** (George, 2026-09-10; numeric value not logged) |
| Pilot LED | lit, dim | lit |
| HT_RAW across C5 | see note | not logged |

Note for anyone repeating this: on the bench with only the LED (or a 470 Ω resistor) as load,
HT_RAW reads well ABOVE the power-on procedure's 18–20 V — that figure is at the full system load.
Open-circuit secondary is 21.4 V rms (Talema 3.2 VA row), so expect the mid-20s on 470 Ω and up to
≈ 29 V with only the LED; C5 is 35 V and the LDO input is rated 35 V (36 V abs max). Not a fault.

## What this closes / leaves open

- CLOSED: the power-on procedure's two PSU rows (§1a); the PSU line of `bare-board-checks` "What
  this closes"; the whole PSU board as a unit before install.
- STILL OPEN on the PSU: nothing electrical. The mechanical install, earth stud, J2 loom termination and the
  in-chassis rail check remain.
- The rest of the first-power procedure (audio boards, streamer) is unchanged.
