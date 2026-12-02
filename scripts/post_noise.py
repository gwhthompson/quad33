#!/usr/bin/env -S uv run --script
# /// script
# dependencies = ["numpy"]
# ///
"""
Post-processor for preamplifier-noise.cir end-to-end noise.

ngspice writes two files from the deck's .control block:
  /tmp/v5_noise.dat     — wrdata of onoise_spectrum + inoise_spectrum (2 REAL
                          vectors → 4 columns: f, onoise, f, inoise), the
                          .noise sweep over 20 Hz – 20 kHz (V/√Hz at sk_out
                          and input-referred to cart_src).
  /tmp/v5_noise_ac.dat  — wrdata of v(sk_out), v(cart_src) (2 COMPLEX vectors
                          → 6 columns: f, Re, Im per vector), the AC transfer.

This script integrates the OUTPUT noise (IEC 61672 A-weighting) across the
audio band, computes the chain gain at 1 kHz from the AC transfer, and gates:

  • A-weighted SNR at sk_out ≥ 75 dB(A) ref 4 mV cartridge EMF / 1 kHz
    (2 dB below the first-run 77.1 dB(A); allows for BOM/macromodel drift).
  • inoise(1 kHz) ≤ 6 nV/√Hz — a tripwire that trips immediately if the
    OPA2210 macromodel's noise model regresses (e.g. a lost R_NOISELESS
    noisy=0 patch would inflate input-referred noise at once).

The SNR is output-referred and A-weighted (not the impossible "EIN ≤ 100 nV"
of the deck's old header — the 485 Ω cartridge alone floors input-referred
noise near 1 µV). Self SSAD good-MM band is 76–83 dB(A) ref 5 mV.

Output: single-line PASS/FAIL plus dist/v5_noise_result.json sidecar.
"""
import json
import sys
from pathlib import Path

import numpy as np

DAT_PATH = Path("/tmp/v5_noise.dat")
AC_PATH = Path("/tmp/v5_noise_ac.dat")
JSON_PATH = Path("dist/v5_noise_result.json")

# Gate thresholds (mirror acceptance.yaml V5_NOISE snr-min metric).
SNR_MIN_DB_A = 75.0        # A-weighted SNR ref 4 mV/1 kHz; first run 77.1 dB(A)
REF_MV = 4.0               # AT-VM95E nominal cartridge EMF (5 cm/s)
GAIN_FREQ_HZ = 1000.0
INOISE_1K_MAX = 6e-9       # V/√Hz input-referred tripwire; first run 4.70 nV/√Hz

_trapz = getattr(np, "trapezoid", getattr(np, "trapz", None))


def a_weight(freq: np.ndarray) -> np.ndarray:
    """IEC 61672 A-weighting magnitude (linear), normalized to 0 dB at 1 kHz."""
    f2 = freq ** 2
    ra = (12194.0 ** 2 * f2 ** 2) / (
        (f2 + 20.6 ** 2)
        * np.sqrt((f2 + 107.7 ** 2) * (f2 + 737.9 ** 2))
        * (f2 + 12194.0 ** 2)
    )
    return ra / 0.7943  # A(1 kHz) = 1


def integrate_rms(freq: np.ndarray, dens: np.ndarray, weight=None) -> float:
    w = weight(freq) if weight is not None else np.ones_like(freq)
    return float(np.sqrt(_trapz((dens * w) ** 2, freq)))


def main() -> int:
    for p in (DAT_PATH, AC_PATH):
        if not p.exists():
            print(f"FAIL: {p} missing — run ngspice -b preamplifier-noise.cir first.", file=sys.stderr)
            return 2

    raw = np.loadtxt(DAT_PATH)
    if raw.ndim == 1:
        raw = raw.reshape(1, -1)
    if raw.shape[1] != 4:
        print(f"FAIL: expected 4 columns from wrdata of onoise+inoise; got {raw.shape[1]}.", file=sys.stderr)
        return 2
    f = raw[:, 0]
    onoise = raw[:, 1]   # V/√Hz at sk_out
    inoise = raw[:, 3]   # V/√Hz referred to cart_src

    ac = np.loadtxt(AC_PATH)
    if ac.ndim == 1:
        ac = ac.reshape(1, -1)
    if ac.shape[1] != 6:
        print(f"FAIL: expected 6 columns from wrdata of 2 complex AC vectors; got {ac.shape[1]}.", file=sys.stderr)
        return 2
    fac = ac[:, 0]
    h = np.abs(ac[:, 1] + 1j * ac[:, 2]) / np.abs(ac[:, 4] + 1j * ac[:, 5])
    gain_1k_db = float(np.interp(np.log10(GAIN_FREQ_HZ), np.log10(fac), 20 * np.log10(h)))

    on_unw = integrate_rms(f, onoise)
    on_aw = integrate_rms(f, onoise, a_weight)

    vsig = REF_MV * 1e-3 * 10 ** (gain_1k_db / 20)
    snr_unw = 20 * np.log10(vsig / on_unw)
    snr_aw = 20 * np.log10(vsig / on_aw)
    inoise_1k = float(np.interp(np.log10(GAIN_FREQ_HZ), np.log10(f), inoise))

    failures: list[str] = []
    if snr_aw < SNR_MIN_DB_A:
        failures.append(f"SNR(A) {snr_aw:.1f} dB(A) < {SNR_MIN_DB_A} dB(A)")
    if inoise_1k > INOISE_1K_MAX:
        failures.append(f"inoise(1 kHz) {inoise_1k*1e9:.2f} nV/√Hz > {INOISE_1K_MAX*1e9:.1f}")

    verdict = "PASS" if not failures else "FAIL"
    message = (
        f"gain@1k {gain_1k_db:+.2f} dB → Vout(4 mV)={vsig*1e3:.1f} mV; "
        f"onoise 20 Hz-20 kHz {on_aw*1e6:.2f} µV(A) / {on_unw*1e6:.2f} µV unw; "
        f"SNR {snr_aw:.1f} dB(A) (unw {snr_unw:.1f}) ref {REF_MV:.0f} mV "
        f"[gate ≥ {SNR_MIN_DB_A:.0f}]; inoise@1k {inoise_1k*1e9:.2f} nV/√Hz "
        f"[gate ≤ {INOISE_1K_MAX*1e9:.0f}]"
    )
    if failures:
        message += " | failures: " + "; ".join(failures)
    print(f"{verdict}  {message}")

    JSON_PATH.parent.mkdir(parents=True, exist_ok=True)
    JSON_PATH.write_text(json.dumps({
        "verdict": verdict,
        "gain_1k_db": gain_1k_db,
        "vsig_ref_mv": REF_MV,
        "onoise_aweighted_v": on_aw,
        "onoise_unweighted_v": on_unw,
        "snr_aweighted_db": snr_aw,
        "snr_unweighted_db": snr_unw,
        "inoise_1k_v_per_rthz": inoise_1k,
        "thresholds": {
            "snr_min_db_a": SNR_MIN_DB_A,
            "ref_mv": REF_MV,
            "inoise_1k_max_v_per_rthz": INOISE_1K_MAX,
        },
        "failures": failures,
        "n_noise_samples": int(len(f)),
        "noise_band_hz": [float(f[0]), float(f[-1])],
        "dat_path": str(DAT_PATH),
        "ac_path": str(AC_PATH),
    }, indent=2))
    print(f"Sidecar: {JSON_PATH}")

    return 0 if verdict == "PASS" else 1


if __name__ == "__main__":
    sys.exit(main())
