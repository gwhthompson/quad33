---
name: simulation
description: "Run and validate SPICE simulations for the Quad 33 preamp. Use when running ngspice, comparing circuit variants, checking RIAA accuracy, or debugging simulation results. Do not use kicad-happy's /spice for this project: it works from KiCad schematics, and these are hand-written .cir files. Before writing non-trivial SPICE syntax (.meas WHEN, behavioural B/E/G sources, LAPLACE/s_xfer, convergence options, phase-margin extraction), read the ngspice or LTspice manual's section on it."
argument-hint: "[deck]"
---

# SPICE Simulation Workflow

All simulations are hand-written ngspice `.cir` files: the gate decks in `simulation/spice/` and the original unit in `simulation/original/`.

Read the manual's section before writing syntax you have not used here before. `.claude/rules/spice-references.md` loads with any deck and holds the known gotchas.

The gate decks are listed in `simulation/spice/acceptance.yaml` and run by `bun run check:spice-acceptance`; TI's macromodels are patched for ngspice by `simulation/spice/models/apply_noisy0.sh`.

## Running a deck

```bash
bun run check:spice-acceptance                  # every gate deck, with its post-processors
bun run check:spice-acceptance --only <deck>    # one gate deck
cd simulation/spice && ngspice -b <deck>.cir    # one deck by hand: includes and .spiceinit resolve from this folder
ngspice -b simulation/original/disc-path.cir    # the original unit's Disc path, from the repository root
```

## Validation Criteria

- **RIAA spec (Quad's original)**: ±0.5 dB, 30 Hz to 20 kHz. The new boards' limits are the metrics in `simulation/spice/acceptance.yaml`.
- **Cartridge**: Audio-Technica AT-VM95E: 4.0 mV output (1 kHz, 5 cm/s), 485 Ohm DC resistance, 550 mH inductance (millihenry, not microhenry: typical of a moving-magnet cartridge; 550 µH would be a moving coil). Coil impedance rises from 485 Ohm at DC to ~3.5 kOhm at 1 kHz to ~34.6 kOhm at 10 kHz. 47 kOhm / 100-200 pF recommended load.

## Gotchas

These errors come back unless they are prevented explicitly:

- **BC109 ISE is 5e-14, not 5e-12.** The 100x error crushes beta to ~6 at Ic~100uA.
- **C103/C104 = 29nF** for serial 6264, per the supplement; not 33nF (the iCircuit default) or 22nF (the later substitution).
- **R403 = 4.7K**, not 47K. The factor-of-ten error appears in many sources.
- **R313/R314 swap in `simulation/original/TONE.cir`**: R313=560 and R314=1k are transposed on the right-hand channel. Its lines 32-33 still have the old values.
  `simulation/original/disc-path.cir` carries the corrected values.
- **Filter board L1/L2**: Tapped inductors with unknown values. Bypassed in all simulations.

For circuit topology notes (preamplifier, amplifier, tone controls, switching, tape adaptor) and iCircuit export bug documentation, see [references/topology-notes.md](references/topology-notes.md).
