#!/usr/bin/env python3
"""Post-process tran-PSRR output from ngspice into a PSRR number per frequency.

Reads ngspice wrdata files, computes AC RMS of each saved vector over a
measurement window, and PSRR_dB = 20·log10(vin_ac/output_ac).

Usage:
    # Standalone LDO (file pattern /tmp/_psrr_<freq>.dat with vin, ht columns):
    uv run python scripts/post_psrr_tran.py 100 1000 10000

    # End-to-end (file pattern /tmp/_psrr_endtoend_<freq>.dat with vin, ht, sk_out):
    uv run python scripts/post_psrr_tran.py 100 1000 10000 --endtoend

Per-frequency files are produced by `ngspice -b _tps7a4700_psrr_tran.cir`
or power-supply-regulator-ripple.cir after sed substitution of @FREQ@ and @TSTEP@.
"""
import sys
import math
from pathlib import Path

# ngspice wrdata writes pairs of (time, value) per saved vector, all on one row.
# Standalone:    time, vin, time, ht        — 4 columns, take 0, 1, 3
# End-to-end:    time, vin, time, ht, time, sk_out — 6 columns, take 0, 1, 3, 5

WIN_START = 0.200  # 200 ms — start of measurement window
WIN_END   = 0.400  # 400 ms — end of measurement window

ENDTOEND = "--endtoend" in sys.argv

def parse(path: Path, with_skout: bool):
    times, vin, ht, sk = [], [], [], []
    needed_cols = 6 if with_skout else 4
    with path.open() as f:
        for line in f:
            parts = line.split()
            if len(parts) < needed_cols:
                continue
            try:
                t = float(parts[0])
                v = float(parts[1])
                h = float(parts[3])
                s = float(parts[5]) if with_skout else None
            except ValueError:
                continue
            times.append(t)
            vin.append(v)
            ht.append(h)
            if with_skout:
                sk.append(s)
    return times, vin, ht, sk

def ac_rms(times, vals):
    """Sum-of-squares RMS of (vals - mean) over the measurement window."""
    win = [(t, v) for t, v in zip(times, vals) if WIN_START <= t <= WIN_END]
    if len(win) < 10:
        raise ValueError(f"Only {len(win)} samples in window — need ≥10")
    vs = [v for _, v in win]
    avg = sum(vs) / len(vs)
    sq = sum((v - avg) ** 2 for v in vs)
    return math.sqrt(sq / len(vs)), avg

def main():
    freqs = [a for a in sys.argv[1:] if not a.startswith("--")] or ["100", "1000", "10000"]
    print()
    if ENDTOEND:
        print(f"=== End-to-end V5.5 PSRR (LDO + RIAA + SK), window {WIN_START*1e3:.0f}–{WIN_END*1e3:.0f} ms ===")
        print(f"{'Freq':>8s}  {'HT_avg':>10s}  {'VIN_AC':>12s}  {'HT_AC':>12s}  {'SK_OUT_AC':>12s}  {'PSRR_LDO':>10s}  {'PSRR_chain':>11s}")
        prefix = "_psrr_endtoend"
    else:
        print(f"=== TPS7A4700 standalone PSRR (window {WIN_START*1e3:.0f}–{WIN_END*1e3:.0f} ms) ===")
        print(f"{'Freq':>8s}  {'HT_avg':>10s}  {'VIN_AC_rms':>14s}  {'HT_AC_rms':>14s}  {'PSRR_dB':>10s}")
        prefix = "_psrr"
    for f in freqs:
        path = Path(f"/tmp/{prefix}_{f}.dat")
        if not path.exists():
            print(f"  {f:>6s}  -- file missing: {path} --")
            continue
        try:
            times, vin, ht, sk = parse(path, with_skout=ENDTOEND)
            vin_ac, vin_avg = ac_rms(times, vin)
            ht_ac,  ht_avg  = ac_rms(times, ht)
            psrr_ldo = 20 * math.log10(vin_ac / ht_ac) if ht_ac > 0 else float("inf")
            if ENDTOEND:
                sk_ac, sk_avg = ac_rms(times, sk)
                psrr_chain = 20 * math.log10(vin_ac / sk_ac) if sk_ac > 0 else float("inf")
                print(f"{f:>6s}Hz  {ht_avg:>10.4f}  {vin_ac:>12.4e}  {ht_ac:>12.4e}  {sk_ac:>12.4e}  {psrr_ldo:>10.2f}  {psrr_chain:>11.2f}")
            else:
                print(f"{f:>6s}Hz  {ht_avg:>10.4f}  {vin_ac:>14.6e}  {ht_ac:>14.6e}  {psrr_ldo:>10.2f}")
        except Exception as e:
            print(f"{f:>6s}Hz  ERROR: {e}")
    print()

if __name__ == "__main__":
    main()
