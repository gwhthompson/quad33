#!/usr/bin/env -S uv run --script
# /// script
# dependencies = ["numpy"]
# ///
"""
Post-processor for preamplifier-riaa-response.cir RIAA-deviation acceptance.

Reads /tmp/v5_endtoend_real.dat (12 cols: 4 complex AC vectors —
sk_out, riaa_out, cart_sig, cart_src) and gates the SHAPE deviation
of the preamp's RIAA-equalization response.

Reference frame: |sk_out| / |cart_sig|  (cart_sig = preamp input pin
voltage AFTER cartridge L+R + 47 kΩ load network). RIAA equalization
accuracy is a property of the preamp alone; the cartridge's own L+R
rolloff with the spec'd 47 kΩ load is part of the SOURCE, not the
preamp's job to undo.

GATE REFERENCE (rewritten 2026-07-10): the EXACT ideal-op-amp linear model of the implemented
V5.8-THT chain (ADR-034 nominal values) —

    H_exact(s) = H_in(s) × A1(s) × H23(s)

  H_in : 470 nF / 1 MΩ input-coupling high-pass
  A1   : non-inverting Config-A gain 1 + Zf/Z0 with
         Zf = R1∥C1 + R2∥C2, Z0 = R0 + 1/(s·C0)   (no R_DC on V5.8-THT)
  H23  : full 4-node nodal solve of the R3/C3 HF shelf feeding the
         single-stage 3rd-order Sallen-Key HP (C4 → [RA] → C_SK1 →
         [RB bootstrap to out] → C_SK2 → [RC] → ideal follower),
         INCLUDING the R3 source-impedance loading.

The old 4-factor product ideal (RIAA × T4 HP × T6 pole × SK quadratic)
ignored the R3↔SK interaction and the "+1" noise-gain shelf — real
circuit math of the network, not simulator drift — so the gate reported
a permanent 0.389 dB WARN that measured the REFERENCE MODEL's error, and
the 0.087 dB WARN threshold was meaningless. Against the exact-chain
reference the gate now measures deck-vs-linear-intent drift only
(macromodel GBW/loading residual, ≈0.03 dB), so:

    max |dev| ≤ 0.5 dB across 20 Hz – 20 kHz     (hard fail)
    WARN at 0.087 dB                              (regains meaning: any
        excursion above it is a genuine deck↔model divergence, e.g. a
        deck value edited without updating the constants below)

The DESIGN question — how far the V5.8-THT nominal network sits from the
ideal RIAA × 3rd-order-Butterworth(20 Hz) target — is adjudicated ONCE in
ADR-034 (0.089 dB exact-model nominal, 0.099 dB macromodel) and reported
here informationally (`design_target` block in the sidecar), NOT gated
per run.

Output: single-line PASS/FAIL/WARN plus dist/v5_riaa_deviation_result.json.
"""
import json
import sys
from pathlib import Path

import numpy as np

DAT_PATH = Path("/tmp/v5_endtoend_real.dat")
JSON_PATH = Path("dist/v5_riaa_deviation_result.json")

# ── V5.8-THT nominal network (ADR-034; must match preamplifier-riaa-response.cir) ──
R_BIAS = 1e6
C_IN = 470e-9
R1, C1 = 64.9e3, 49.2e-9      # Zf upper: 47n + 2.2n C0G
R2, C2 = 5.36e3, 14.0e-9      # Zf lower: 12n + 2n C0G
R0, C0 = 196.0, 470e-6        # Z0 leg; C0 bipolar = pure AC ground
R3, C3 = 768.0, 1.8e-9        # HF shelf
C4 = 470e-9                   # SK film 1: riaa_out → n4
CS1 = 470e-9                  # SK film 2: n4 → sk_a
CS2 = 470e-9                  # SK film 3: sk_a → sk_b
RA = 16.5e3                   # n4 → VGND
RB = 7.5e3                    # sk_a → sk_out bootstrap
RC = 61.9e3                   # sk_b → VGND

# Design target constants (informational only — see docstring)
T1, T2, T3 = 3180e-6, 318e-6, 75e-6   # IEC RIAA
F_B3 = 20.0                            # 3rd-order Butterworth HP corner

# Audio-band acceptance window
F_LO = 20.0
F_HI = 20000.0

# Thresholds
WARN_DB = 0.087
FAIL_DB = 0.5

# Reference frequency for shape normalization (mid-band — common audio choice)
F_REF_HZ = 1000.0


def h_in(s: np.ndarray) -> np.ndarray:
    """470 nF / 1 MΩ input-coupling high-pass (cart_sig to cart)."""
    return R_BIAS / (R_BIAS + 1 / (s * C_IN))


def a1(s: np.ndarray) -> np.ndarray:
    """Non-inverting Config-A closed-loop gain 1 + Zf/Z0 (ideal op-amp)."""
    zf = R1 / (1 + s * R1 * C1) + R2 / (1 + s * R2 * C2)
    z0 = R0 + 1 / (s * C0)
    return 1 + zf / z0


def h23(s: np.ndarray) -> np.ndarray:
    """Exact nodal solve, riaa_raw → sk_out (ideal follower), with R3 loading.

    Nodes: vro (C3 shunt; fed from input via R3), v4 (C4 from vro; RA→gnd),
    va (CS1 from v4; RB→out bootstrap), vb (CS2 from va; RC→gnd); out = vb.
    Same system as simulation/preamplifier_subsonic_filter.py's sympy derivation.
    """
    out = np.empty(len(s), dtype=complex)
    g3, gA, gB, gC = 1 / R3, 1 / RA, 1 / RB, 1 / RC
    for i, si in enumerate(s):
        y3, y4, ya, yb = si * C3, si * C4, si * CS1, si * CS2
        A = np.array([
            [g3 + y3 + y4, -y4,          0,             0],
            [-y4,          y4 + gA + ya, -ya,           0],
            [0,            -ya,          ya + gB + yb,  -(gB + yb)],
            [0,            0,            -yb,           yb + gC],
        ], dtype=complex)
        rhs = np.array([g3, 0, 0, 0], dtype=complex)  # v_in = 1
        out[i] = np.linalg.solve(A, rhs)[3]
    return out


def exact_chain_db(f: np.ndarray) -> np.ndarray:
    """Exact ideal-op-amp chain in dB: H_in × A1 × H23 (the gate reference)."""
    s = 1j * 2 * np.pi * f
    return 20 * np.log10(np.abs(h_in(s) * a1(s) * h23(s)))


def design_target_db(f: np.ndarray) -> np.ndarray:
    """Ideal RIAA(T1/T2/T3) × 3rd-order Butterworth HP at 20 Hz (informational)."""
    s = 1j * 2 * np.pi * f
    riaa = (1 + s * T2) / ((1 + s * T1) * (1 + s * T3))
    x = s / (2 * np.pi * F_B3)
    b3 = x**3 / ((x + 1) * (x**2 + x + 1))
    return 20 * np.log10(np.abs(riaa * b3))


def load_sweep(dat_path: Path) -> tuple[np.ndarray, np.ndarray]:
    """Returns (f, |sk_out / cart_sig|_dB) from wrdata of 4 complex AC
    vectors (12 cols: scale+Re+Im triple per vector, source order
    sk_out, riaa_out, cart_sig, cart_src)."""
    raw = np.loadtxt(dat_path)
    if raw.ndim == 1:
        raw = raw.reshape(1, -1)
    if raw.shape[1] != 12:
        raise SystemExit(
            f"Expected 12 columns; got {raw.shape[1]}. Check wrdata writes "
            f"v(sk_out) v(riaa_out) v(cart_sig) v(cart_src)."
        )
    f = raw[:, 0]
    sk_out = raw[:, 1] + 1j * raw[:, 2]
    cart_sig = raw[:, 7] + 1j * raw[:, 8]
    return f, 20 * np.log10(np.abs(sk_out) / np.abs(cart_sig))


def normalized_deviation(f: np.ndarray, meas_db: np.ndarray, ref_db: np.ndarray) -> np.ndarray:
    """Deviation after aligning ref to meas at F_REF_HZ (log-f interpolation).
    (Absolute gain offset is gated separately by post_gain.py.)"""
    log_f = np.log10(f)
    meas_at_ref = np.interp(np.log10(F_REF_HZ), log_f, meas_db)
    ref_at_ref = np.interp(np.log10(F_REF_HZ), log_f, ref_db)
    return meas_db - (ref_db + (meas_at_ref - ref_at_ref))


def band_max(f: np.ndarray, dev: np.ndarray) -> tuple[float, float, float]:
    """(max |dev|, f at max, signed dev at max) restricted to F_LO–F_HI."""
    mask = (f >= F_LO) & (f <= F_HI)
    if mask.sum() < 10:
        raise SystemExit("Too few samples in 20 Hz – 20 kHz; check sweep range.")
    f_band, dev_band = f[mask], dev[mask]
    i = int(np.argmax(np.abs(dev_band)))
    return float(np.abs(dev_band[i])), float(f_band[i]), float(dev_band[i])


def main() -> int:
    if not DAT_PATH.exists():
        print(f"FAIL: {DAT_PATH} missing — run ngspice -b preamplifier-riaa-response.cir first.", file=sys.stderr)
        return 2

    f, meas_db = load_sweep(DAT_PATH)

    # ── GATE: deck vs exact ideal-op-amp chain (linear-intent drift) ──
    dev_exact = normalized_deviation(f, meas_db, exact_chain_db(f))
    max_dev_db, f_at_max, dev_signed = band_max(f, dev_exact)

    # ── INFORMATIONAL: deck vs design target (RIAA × butter3 @ 20 Hz) ──
    dev_design = normalized_deviation(f, meas_db, design_target_db(f))
    design_max, design_f, design_signed = band_max(f, dev_design)

    if max_dev_db > FAIL_DB:
        verdict = "FAIL"
    elif max_dev_db > WARN_DB:
        verdict = "WARN"
    else:
        verdict = "PASS"

    message = (
        f"max |dev| vs exact-chain model = {max_dev_db:.3f} dB at {f_at_max:.1f} Hz "
        f"(signed {dev_signed:+.3f} dB); "
        f"warn ≤ {WARN_DB} dB / fail ≤ {FAIL_DB} dB; "
        f"normalized at {F_REF_HZ:.0f} Hz; "
        f"[info] vs RIAA×butter3 target: {design_max:.3f} dB at {design_f:.1f} Hz "
        f"(ADR-034 adjudicated)"
    )
    print(f"{verdict}  {message}")

    # Save deviation summary + model constants for plotting / debugging.
    JSON_PATH.parent.mkdir(parents=True, exist_ok=True)
    JSON_PATH.write_text(json.dumps({
        "verdict": verdict,
        "reference": "exact ideal-op-amp chain of the V5.8-THT network (ADR-034)",
        "max_dev_db_abs": max_dev_db,
        "f_at_max_hz": f_at_max,
        "dev_signed_at_max_db": dev_signed,
        "warn_db": WARN_DB,
        "fail_db": FAIL_DB,
        "band_hz": [F_LO, F_HI],
        "f_ref_hz": F_REF_HZ,
        "design_target": {
            "reference": "ideal RIAA (T1/T2/T3) × 3rd-order Butterworth HP @ 20 Hz",
            "max_dev_db_abs": design_max,
            "f_at_max_hz": design_f,
            "dev_signed_at_max_db": design_signed,
            "note": "informational — nominal design deviation adjudicated in ADR-034",
        },
        "model": {
            "R_BIAS": R_BIAS, "C_IN": C_IN,
            "R1": R1, "C1": C1, "R2": R2, "C2": C2,
            "R0": R0, "C0": C0, "R3": R3, "C3": C3,
            "C4": C4, "CS1": CS1, "CS2": CS2,
            "RA": RA, "RB": RB, "RC": RC,
            "T1_us": T1 * 1e6, "T2_us": T2 * 1e6, "T3_us": T3 * 1e6,
            "f_b3_hz": F_B3,
        },
        "data_path": str(DAT_PATH),
    }, indent=2))
    print(f"Sidecar: {JSON_PATH}")

    # Treat WARN as PASS for exit code (warning visible in the message);
    # only hard FAIL exits non-zero.
    return 0 if verdict in ("PASS", "WARN") else 1


if __name__ == "__main__":
    sys.exit(main())
