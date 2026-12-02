#!/usr/bin/env -S uv run --script
# /// script
# dependencies = ["numpy"]
# ///
"""
Post-processor for preamplifier-phase-margin.cir loop-gain data.

ngspice writes Re{T}, Im{T} per frequency to /tmp/v5_phase_margin_endtoend.dat.
This script reads it, computes |T| and properly-unwrapped arg(T), finds the
unity-gain crossover frequency f_c, and reports exact phase margin
PM = 180° + arg(T(j2πf_c)) (arg is negative through the loop), normalized into
(-180°, 180°]. It additionally fails the loop outright if arg(T) crosses −180° while |T| > 0 dB. (The old
180 − |arg| form passed an already-unstable −233.9° loop as +53.9°.)

Acceptance: PM > 60° (audio-grade per ADI BLD Ch13 + OPA2210 datasheet
80° baseline at R_L=10 kΩ, C_L=25 pF).

Output is a single-line PASS/FAIL plus a small JSON summary written to
dist/v5_phase_margin_result.json (consumed by check-spice-acceptance.ts).
"""
import json
import sys
from pathlib import Path

import numpy as np

DAT_PATH = Path("/tmp/v5_phase_margin_endtoend.dat")
JSON_PATH = Path("dist/v5_phase_margin_result.json")
PM_THRESHOLD_DEG = 60.0


def load_loop_gain(dat_path: Path) -> tuple[np.ndarray, np.ndarray]:
    """ngspice wrdata format: each output vector emits two columns
    (frequency, value) per point. With two output vectors (T_re, T_im)
    the row layout is `f Re f Im` — frequency duplicated, drop the
    second copy.
    """
    raw = np.loadtxt(dat_path)
    if raw.ndim == 1:
        raw = raw.reshape(1, -1)
    if raw.shape[1] != 4:
        raise SystemExit(
            f"Expected 4 columns (f, Re, f, Im); got {raw.shape[1]}. "
            "Was wrdata invoked with both T_re and T_im?"
        )
    f = raw[:, 0]
    re = raw[:, 1]
    im = raw[:, 3]
    return f, re + 1j * im


def find_unity_crossover(f: np.ndarray, T: np.ndarray) -> float:
    """Linear-in-log interpolation between adjacent samples that bracket
    |T| = 1 (0 dB). Returns the crossover frequency in Hz, or 0.0 if the
    loop never crosses unity within the swept range.
    """
    mag_db = 20 * np.log10(np.abs(T))
    sign_changes = np.where(np.diff(np.sign(mag_db)))[0]
    if len(sign_changes) == 0:
        return 0.0
    # Take the LAST crossover (the one before final HF rolloff).
    i = sign_changes[-1]
    f1, f2 = f[i], f[i + 1]
    m1, m2 = mag_db[i], mag_db[i + 1]
    # Linear interp in log-frequency, log-magnitude space.
    log_f1, log_f2 = np.log10(f1), np.log10(f2)
    log_fc = log_f1 + (0 - m1) / (m2 - m1) * (log_f2 - log_f1)
    return float(10 ** log_fc)


def main() -> int:
    if not DAT_PATH.exists():
        print(f"FAIL: {DAT_PATH} missing — re-run ngspice first.", file=sys.stderr)
        return 2

    f, T = load_loop_gain(DAT_PATH)

    # Properly unwrap phase across the full sweep.
    phase_rad_wrapped = np.angle(T)
    phase_rad = np.unwrap(phase_rad_wrapped)
    phase_deg = np.degrees(phase_rad)
    mag_db = 20 * np.log10(np.abs(T))

    fc = find_unity_crossover(f, T)
    if fc == 0.0:
        verdict = "FAIL"
        pm_deg = float("nan")
        message = "Loop gain never crosses unity within sweep — extend AC range."
    else:
        # Interpolate UNWRAPPED phase at fc (linear in log-frequency).
        log_f = np.log10(f)
        log_fc = np.log10(fc)
        phase_at_fc = float(np.interp(log_fc, log_f, phase_deg))

        # The loop gain T was defined in-deck as -V(opamp_out)/V(fb_loop_in), so arg(T)
        # is negative through the loop and the phase margin is
        #     PM = 180° + arg(T(j·fc))
        # normalized into (-180°, 180°]. Do NOT use 180 - |arg|: numpy.unwrap
        # can carry the phase past -180° for an already-unstable loop (e.g.
        # -233.9°), and 180 - |·| then maps that onto a spurious POSITIVE margin
        # (+53.9°), passing an oscillator.
        # Source: Sergio Franco, "Design with Op Amps and Analog ICs" §6.7;
        # ADI BLD Ch13 §13.27.
        pm_deg = 180.0 + phase_at_fc
        pm_deg = (pm_deg + 360.0) % 360.0
        if pm_deg > 180.0:
            pm_deg -= 360.0

        # Independent instability flag: if arg(T) crosses -180° anywhere the
        # loop gain is still above unity (|T| > 0 dB), the loop is unstable
        # regardless of the PM reading at fc (conditional stability / Barkhausen).
        sign_180 = np.sign(phase_deg + 180.0)
        cross_180_idx = np.where(np.diff(sign_180) != 0)[0]
        unstable_180 = any(mag_db[i] > 0.0 for i in cross_180_idx)

        verdict = "PASS" if (pm_deg > PM_THRESHOLD_DEG and not unstable_180) else "FAIL"
        message = (
            f"fc = {fc:.3e} Hz; phase_at_fc = {phase_at_fc:+.2f}°; PM = {pm_deg:.2f}°"
            + ("; UNSTABLE: arg(T) crosses -180° while |T| > 0 dB" if unstable_180 else "")
        )

    print(f"{verdict}  {message}")

    # Sidecar for check-spice-acceptance.ts
    JSON_PATH.parent.mkdir(parents=True, exist_ok=True)
    JSON_PATH.write_text(json.dumps({
        "verdict": verdict,
        "fc_hz": fc,
        "pm_deg": pm_deg,
        "pm_threshold_deg": PM_THRESHOLD_DEG,
        "phase_lf_deg": float(phase_deg[0]) if fc > 0 else None,
        "f_min_hz": float(f[0]),
        "f_max_hz": float(f[-1]),
        "magnitude_lf_db": float(mag_db[0]),
        "n_samples": int(len(f)),
        "data_path": str(DAT_PATH),
    }, indent=2))
    print(f"Sidecar: {JSON_PATH}")

    return 0 if verdict == "PASS" else 1


if __name__ == "__main__":
    sys.exit(main())
