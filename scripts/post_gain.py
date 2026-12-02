#!/usr/bin/env -S uv run --script
# /// script
# dependencies = ["numpy"]
# ///
"""
Post-processor for preamplifier-riaa-response.cir end-to-end gain.

ngspice writes the AC sweep of v(sk_out), v(riaa_out), v(cart_sig),
v(cart_src) (all complex) to /tmp/v5_endtoend_real.dat — 12 columns
(scale + Re + Im triple per vector). This script reads it and computes
the end-to-end gain referenced to the OPEN-CIRCUIT cartridge source
voltage (cart_src = 4 mV by V_CART AC source) at 1 kHz, plus the
preamp-input gain (cart_sig reference) for diagnostics.

Standard MM phono spec convention: gain is defined relative to the
OPEN-CIRCUIT cartridge voltage (e.g. "5 mV in → 1 V out = +46 dB").
That's what this script gates.

Acceptance per ADR-019 (amended 2026-05-09 after first-run SPICE
measurement, and 2026-11-30 for R0 = 196 ohm, fitted 2026-10-30):
    end-to-end gain at 1 kHz = +30.59 dB ± 0.3 dB (cart_src reference)

The earlier "+29.5 dB" target in ADR-019 line 4 contradicted line 196
("~29 dB instead of exactly 30 dB") and the Python design output
(+32.41 dB). The BOM-locked
R0=169 Ω + R1=63.4 kΩ Lipshitz canonical Config-A genuinely delivers
+32 dB at 1 kHz; R0 = 196 ohm gives +30.59 dB (ADR-034 Amendment 2026-11-30).

Output: single-line PASS/FAIL plus dist/v5_gain_result.json sidecar.
"""
import json
import sys
from pathlib import Path

import numpy as np

DAT_PATH = Path("/tmp/v5_endtoend_real.dat")
JSON_PATH = Path("dist/v5_gain_result.json")

# ADR-019 spec (amended 2026-05-09 and 2026-11-30, see module docstring)
EXPECTED_GAIN_DB = 30.59
TOLERANCE_DB = 0.3
TARGET_FREQ_HZ = 1000.0


def load_complex_sweep(dat_path: Path) -> dict:
    """ngspice wrdata for 4 complex AC vectors writes 12 columns:
       (f, Re, Im) per vector, in source order: sk_out, riaa_out,
       cart_sig, cart_src. Returns dict of complex ndarrays.
    """
    raw = np.loadtxt(dat_path)
    if raw.ndim == 1:
        raw = raw.reshape(1, -1)
    if raw.shape[1] != 12:
        raise SystemExit(
            f"Expected 12 columns from wrdata of 4 complex AC vectors "
            f"(sk_out, riaa_out, cart_sig, cart_src); got {raw.shape[1]}."
        )
    f = raw[:, 0]
    return {
        "f": f,
        "sk_out": raw[:, 1] + 1j * raw[:, 2],
        "riaa_out": raw[:, 4] + 1j * raw[:, 5],
        "cart_sig": raw[:, 7] + 1j * raw[:, 8],
        "cart_src": raw[:, 10] + 1j * raw[:, 11],
    }


def gain_db_at(f: np.ndarray, num: np.ndarray, den: np.ndarray, target_hz: float) -> float:
    """Log-frequency interpolation of 20·log10(|num/den|) at target_hz."""
    ratio_db = 20 * np.log10(np.abs(num) / np.abs(den))
    return float(np.interp(np.log10(target_hz), np.log10(f), ratio_db))


def main() -> int:
    if not DAT_PATH.exists():
        print(f"FAIL: {DAT_PATH} missing — run ngspice -b preamplifier-riaa-response.cir first.", file=sys.stderr)
        return 2

    s = load_complex_sweep(DAT_PATH)
    f = s["f"]

    # Standard MM phono convention: gain referenced to open-circuit cart voltage.
    chain_open = gain_db_at(f, s["sk_out"], s["cart_src"], TARGET_FREQ_HZ)
    stage1_open = gain_db_at(f, s["riaa_out"], s["cart_src"], TARGET_FREQ_HZ)
    stage2 = chain_open - stage1_open

    # Diagnostic: gain referenced to preamp input pin (after cart LR + load).
    chain_loaded = gain_db_at(f, s["sk_out"], s["cart_sig"], TARGET_FREQ_HZ)
    cart_lr_loss = chain_open - chain_loaded  # always positive (load attenuation)

    err_db = chain_open - EXPECTED_GAIN_DB
    verdict = "PASS" if abs(err_db) <= TOLERANCE_DB else "FAIL"
    message = (
        f"gain @{TARGET_FREQ_HZ:.0f} Hz (cart_src ref): "
        f"chain={chain_open:+.3f} dB, stage1={stage1_open:+.3f} dB, "
        f"stage2={stage2:+.3f} dB; spec {EXPECTED_GAIN_DB:+.2f}±{TOLERANCE_DB:.1f} dB; "
        f"err={err_db:+.3f} dB; cart-LR loss at 1k={cart_lr_loss:+.3f} dB"
    )
    print(f"{verdict}  {message}")

    JSON_PATH.parent.mkdir(parents=True, exist_ok=True)
    JSON_PATH.write_text(json.dumps({
        "verdict": verdict,
        "target_freq_hz": TARGET_FREQ_HZ,
        "chain_open_db": chain_open,
        "chain_loaded_db": chain_loaded,
        "stage1_open_db": stage1_open,
        "stage2_db": stage2,
        "cart_lr_loss_db": cart_lr_loss,
        "expected_gain_db": EXPECTED_GAIN_DB,
        "tolerance_db": TOLERANCE_DB,
        "error_db": err_db,
        "n_samples": int(len(f)),
        "f_min_hz": float(f[0]),
        "f_max_hz": float(f[-1]),
        "data_path": str(DAT_PATH),
    }, indent=2))
    print(f"Sidecar: {JSON_PATH}")

    return 0 if verdict == "PASS" else 1


if __name__ == "__main__":
    sys.exit(main())
