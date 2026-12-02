---
paths:
  - "simulation/**/*.cir"
  - "simulation/**/*.py"
  - "simulation/**/*.sh"
  - "scripts/check-spice-acceptance.ts"
  - "scripts/post_phase_margin.py"
  - "scripts/schemas/spice-acceptance.ts"
---

# SPICE work: read the manual first

1. Before writing any non-trivial `.meas`, B-source, Laplace or `option` line, read the ngspice manual's section on it. ngspice's behaviour on edge cases (how `cph()` unwraps, the `.meas WHEN` cross-product, multiple AC analyses) is documented and often differs from intuition. Do not trust a syntax claim that has not been checked against the manual.
2. If a TI macromodel will not converge or regulates wrongly, read the manual's section on convergence aids; a full cascade of real macromodels may need the LTspice Alternate solver. Where the macromodel uses PSpice-specific syntax (`PARAMS: VTHRESH={...}`, `D_*` subcircuit conventions) that ngspice or LTspice may treat differently, the manual's sections on parameters and subcircuits cover it.

## Known gotchas

- **KLU does not support `.NOISE` in ngspice 46.** `simulation/spice/.spiceinit` sets `option klu`; any deck that runs `.noise` must include `option sparse` in its `.control` block to override it. Without it the run stops with *"Noise simulation is not (yet) supported with 'option KLU'."*
- **TI macromodel R_NOISELESS resistors are not silenced by `T_ABS=-273.15` alone.** Even with `ngbehavior=ltpsa` translating to `temp=-273.15`, the per-instance default fallback in ngspice's `inpgmod.c:135-174` makes the resistor evaluate at T_eff = 27 K, not 0 K. For TI `.lib` files use the patched `_ngspice.lib` versions (`simulation/spice/models/apply_noisy0.sh`), or in your own decks use `.MODEL X R (noisy=0)` directly.
- **A `noise` analysis creates `noiseN` plots that increment per call.** The first `noise` call makes `noise1` (spectrum) and `noise2` (totals); the second makes `noise3` and `noise4`. `setplot noise1` always reads the first call. For A/B tests over several cells, run a separate `ngspice -b` process per cell, or read the spectrum straight after each `noise` call, while the current plot is still the spectrum just created.
