#!/bin/bash
# apply_noisy0.sh — Silence TI macromodel R_NOISELESS resistors in ngspice
#
# TI's PSpice macromodels mark internal resistors with the R_NOISELESS model
# (`.MODEL R_NOISELESS RES (T_ABS=-273.15)`) to make them thermally silent.
# In PSpice this works because T_ABS sets absolute model temperature to 0 K,
# zeroing thermal noise. In ngspice this DOES NOT work — even with
# `set ngbehavior=ltpsa` (which translates T_ABS→temp on .model lines per
# inpcompat.c:1063), the resistor's noise temperature settles at ~27 K, not
# 0 K (verified empirically and via source trace).
#
# This script applies the MINIMAL fix to each TI macromodel .lib file:
# rewrite the single .MODEL R_NOISELESS line to use ngspice's instance-level
# `noisy=0` keyword:
#
#   .MODEL R_NOISELESS RES (T_ABS=-273.15)
# → .MODEL R_NOISELESS R   (noisy=0)
#
# This works via an undocumented per-instance-default fallback in
# `src/spicelib/parser/inpgmod.c:135-174`: when a model parameter isn't
# in the model's IOP table but IS in the instance table, ngspice stores
# it as a per-instance default that gets applied to every instance of that
# model. `noisy=0` is in the instance table (`res.c:29`) and zeroes the
# noise gate at `resnoise.c:57`.
#
# Usage:
#   ./apply_noisy0.sh OPA2210_pspice.lib > OPA2210_pspice_ngspice.lib

set -euo pipefail

if [ $# -ne 1 ]; then
  echo "Usage: $0 <input.lib>" >&2
  exit 1
fi

sed 's|R_NOISELESS RES (T_ABS=-273.15)|R_NOISELESS R   (noisy=0)         |' "$1"
