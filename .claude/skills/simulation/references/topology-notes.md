# Circuit Topology Notes

Detailed topology documentation for each board, derived from `simulation/original/TONE.cir`. These are the authoritative corrections to common errors in reference sources.

## Preamplifier M12019 Topology

The Quad 33 disc preamplifier (M12019) uses two common-emitter BC109 stages with RIAA equalization provided by a frequency-dependent feedback network in the plug-in disc adaptor (M12021).

### Signal Path

1. **TR300** (CE stage 1): Input via C300(25µF) + R317(1K) to base. Collector load R305(82K).
2. **TR302** (CE stage 2): Base = TR300 collector (direct coupling). Collector load R315(3.3K).
3. **C305** (330nF): Couples TR302 collector output to disc adaptor pin 2→4.
4. **Disc adaptor CRC**: C103(29nF) → R109(8.2K) || C102(10nF) → provides frequency-dependent feedback impedance.
5. **C301** (100µF): Returns feedback from disc adaptor pin 8→3 to TR300 emitter.

### RIAA Feedback Path

```
TR302_C → C305(330nF) → Disc pin 4 → C103(29nF) → R109(8.2K)||C102(10nF) → Disc pin 8 → C301(100µF) → TR300_E
```

This is **series negative feedback** at TR300's emitter. The CRC impedance varies with frequency, creating the RIAA equalization curve. R303(120K) provides DC feedback from TR302_C to TR300_E.

### TR302 Emitter Circuit (Critical — was previously wired wrong)

```
TR302_E → R311(560Ω) → emit_jct → R312(1K) → GND
                                  → R309(47K) → bootstrap
C311(50µF): TR302_E → GND (bypasses entire emitter circuit at AC)
```

**R312 goes to GROUND**, providing the DC bias path for TR302. C311 bypasses the emitter to ground at AC, giving TR302 maximum voltage gain. This was confirmed from the Baxandall M1/M2 positions diagram.

### DC Operating Point (Baxandall reference values)

| Node | Voltage | Notes |
|------|---------|-------|
| Supply (after R300) | +11.4V | R300=560Ω from +12V HT |
| TR300 emitter | +0.7V | Via R306(5.6K) to GND |
| TR300 collector / TR302 base | +2.6V | Direct coupling |
| TR302 collector | ~7-8V | Via R315(3.3K) from supply |
| TR302 emitter | +1.85-2.1V | Via R311+R312 to GND |

- Ic(TR300) ≈ 0.11 mA
- Ic(TR302) ≈ 1.2 mA

### Key Time Constants (M2 mode, serial 6264)

- R109 × C102 = 8.2K × 10nF = **82µs** (RIAA τ3 = 75µs)
- C103 = 29nF (0.029µF per service supplement; NOT 33nF or 22nF)
- C305 = 330nF (0.33µF)

### BC109 SPICE Model

Use the **Zetex BC109BP** Gummel-Poon model with:
- BF=400, ISE=5.0E-14, NE=1.46
- hFE ≈ 213 at Ic=100µA, ≈ 299 at Ic=2mA

**Critical**: ISE must be 5e-14, NOT 5e-12. The 100x error crushes effective beta to ~6 at the low bias currents in this circuit, making TR302 non-functional.

### Bugs Found and Fixed

1. **BC109 ISE parameter**: 5e-12 → 5e-14 (100x typo in original model). At Ic≈100µA, ISE dominated base current, giving β_eff≈6 instead of ~300.

2. **R312 wiring in iCircuit netlist**: R312(1K) was connected in a loop with C311(50µF) through a floating node, instead of going to ground. This starved TR302 of DC bias current (Ie≈0.5µA instead of ≈1.2mA).

3. **C103/C104 value**: 33nF in iCircuit netlist → 29nF per service supplement for serial 6264. The later substitution to 22nF does not apply.

## Amplifier M12017 Topology (from TONE.cir)

- Tr400: **emitter follower** (C at HT). Output via R404->N3->C402->pin5.
- Tr401: **common emitter**. R408+R409 series collector load from HT.
- Tr402: **emitter follower** (C at HT). Base from Tr401_C. R413+C407 output path.
- R400/R401: voltage divider HT->GND. R402: input to divider midpoint.
- R407: Tr401_B to GND. C406: bootstrap N9->Tr402_E. R412: pin7->GND.

## Baxandall Tone Controls (from TONE.cir)

- LH: pin5=left of H-bridge, pin6=center(summing), pin7=right.
- RH: **MIRRORED** — pin7=left, pin6=center, pin5=right.
- Bass pot wiper connects directly to pin6. Treble pot wiper connects through R6/R14 (560 Ohm) to pin6 via CANCEL switch.
- R7/R12 (1M): from treble node to pin6 (NOT pin6 to GND).
- C3/C4, C9/C10: from bass nodes to/from pin6 (NOT pin5/pin7 to pin6).
- Balance coupling: R8/R9 connect pin7-to-pin7 (NOT pin6).
- R6/R14 are series resistors (treble wiper -> pin6), NOT shelving resistors.

## Tape Adaptor M12027 Topology

- 12 screw holes modeled as SPST switches (4 groups x 3 positions). Default: M position.
- Two functions: replay input sensitivity (R202/R214=3.9K for H, R200/R217=15K for M, R201/R213=33K for L) and recording output level (emitter chain taps via R207/R208/R209).
- Tr200/Tr201 are emitter followers.
- Pins 4/13 are separate per-channel volume inputs (NOT shorted together).

### Tape Adaptor Pin Mapping

- Pin 14 = source selector L input (->C200->Tr200 base)
- Pin 3 = source selector R input (->C201->Tr201 base)
- Pin 13 = vol_in_L (C202 output)
- Pin 4 = vol_in_R (C203 output)
- Pin 16 = tape_rec_L
- Pin 1 = tape_rec_R
- Pin 12/15 = GND

## iCircuit Export Bugs

### R202/R214 Node-Merge Error
R202/R214 = replay input attenuator (H sensitivity, 3.9K). These connect from pin 12 to H screw contacts — they do NOT connect to the volume input (pins 4/13). The iCircuit export had a confirmed node-merge error placing them on the volume input node, creating a 250 Hz high-pass that destroyed bass. Tape replay input goes through the resistive attenuator ONLY — it does NOT pass through Tr200/Tr201. All other inputs (Radio, Disc) route through the emitter followers.

## Schematic Errors in M.12065 Iss.2

- H and L labels are **transposed** on the tape adaptor replay input attenuator. R202/R214 (3.9K) = H setting (most attenuation, 1V input), NOT L.
- C400 shown as 680nF should be 68nF per parts list.

## Baxandall Bass Peak

+0.9 dB at 35 Hz on LINE is real circuit behaviour, not a modeling error. C3/C4 (33nF) become high impedance below ~100 Hz, partially disengaging negative feedback (feedback impedance rises ~2.7x between 1 kHz and 35 Hz). The sub-audio filter (L1/L2, bypassed) would further shape this region. Broad hump >+0.5 dB from ~28-52 Hz.

## Measured Voltages

- **V_RECT measured**: 17.04 V across C502 (230 V AC mains, serial 6264, unmodified). The full set of readings is `resources/build/original-unit-readings-2026-04-03.md`.
