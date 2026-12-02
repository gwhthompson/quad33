#!/usr/bin/env -S uv run --script
# /// script
# dependencies = []
# ///
"""
Post-processor for the preamplifier-distortion-{4mv,40mv}.cir .fourier output.

ngspice's `.fourier` directive prints the harmonic table to stdout but
does not expose THD as a nutmeg `let` variable. This script parses the
captured stdout (passed as a file path argument) and extracts the THD
percentage for each Fourier block, then gates against the
acceptance.yaml thd-max threshold for the named pass.

ONE pass per invocation (the deck pass-split of 2026-07-27 — C5). Each
split deck runs a single .fourier call emitting TWO blocks, v(sk_out)
then v(riaa_out). The script gates the sk_out block (final output);
riaa_out THD is reported informationally.

Beyond THD it ground-truth-checks the AMPLITUDE: the sk_out fundamental
(harmonic 1) magnitude must land within ±20 % of the level that pass is
supposed to drive. A 4 mV/40 mV mix-up is a 10× miss, so this catches
the class of bug that let the monolithic deck's pass 2 silently re-run
at 4 mV for its whole life - without relying on
the two passes being compared against each other in one process.

Usage:
    uv run scripts/post_thd.py --pass 4mv  /tmp/preamplifier-distortion-4mv.stdout
    uv run scripts/post_thd.py --pass 40mv /tmp/preamplifier-distortion-40mv.stdout

Format expected (ngspice 46 .fourier output):

    Fourier analysis for v(sk_out):
      No. Harmonics: 10, THD: 0.000234 %, Gridsize: 200, ..., No. Periods: 1

    Harmonic Frequency   Magnitude   Phase       Norm. Mag   Norm. Phase
     0       0           7.49998     0           0           0
     1       1000        0.191396    -51.117     1           0
    ...

Output: single-line PASS/FAIL plus a dist/v5_thd_<pass>_result.json sidecar.
"""
import argparse
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

# MACROMODEL REGRESSION-DETECTOR thresholds (NOT silicon spec).
#
# Per ADR-032: the OPA2210 GWL macromodel (SBOMAT3 Final 1.2) does not
# model harmonic distortion. The .fourier reading is FFT / numerical
# floor — empirically ~0.001 % at tran=1u/100ms with default fourier
# interp degree 1, identical at 4 mV and 40 mV cart input (proving
# floor is not amplitude-dependent silicon distortion).
#
# Silicon-level HARMONIC THD for V5 is anchored in the OPA2210
# datasheet's distortion-dominated point (SBOS924H electrical
# characteristics: THD+N 0.000025 % at G=+1, 1 kHz, 20 V_PP, 600 Ω),
# scaled by Stage 1's 36.20 distortion gain per sboa580 §3, giving
# ≤ 0.001 % at the 135 mV_RMS operating level (1.35 V_RMS at the 40 mV
# warp peak). Fig 6-7 at those levels is NOISE-dominated (sboa580 §3.4)
# and is NOT a distortion bound; the earlier claim read it as one, at a
# level that was itself 3.01 dB low. See ADR-032 Amendment 1
# (2026-09-21). THD+N at the reference level is 0.02 %, set by the
# card's own noise and gated by preamplifier-noise.cir, not here.
#
# These macromodel gates catch a model regression (convergence to a
# wildly different operating point) without overreaching beyond what
# the macromodel can deliver. They are NOT a silicon performance gate.
# The silicon claim is the analytical bound in ADR-032.
#
# `h1_v_pk` is the sk_out fundamental peak amplitude this pass must drive
# (0.191396 / 1.91396 V pk, exactly 10x, i.e. the chain's +30.59 dB acting on
# 4 mV / 40 mV RMS, expressed as a peak; R0 = 196 ohm, ADR-034 Amendment
# 2026-11-30, was 0.226629 / 2.26629 at R0 = 165 ohm). It is an AMPLITUDE ground truth, not a
# performance gate: the ±20 % band is far wider than any plausible component
# drift and far narrower than the 10× a pass mix-up costs.
# Changed 2026-09-21 from 0.160251 / 1.60251 (ADR-032 Amendment 1): the decks
# wrote `sin(0 4m 1000)`, and ngspice's SIN amplitude argument is a PEAK, so
# they ran 3.01 dB below the cartridge's RMS spec. Both decks now declare
# 5.656854m / 56.56854m peak and these values follow.
PASSES = {
    "4mv": {
        "input_mv": 4,
        "thd_max_pct": 0.005,   # 5× observed numerical floor (~2e-6 %)
        "h1_v_pk": 0.191396,
        "sidecar": Path("dist/v5_thd_4mv_result.json"),
    },
    "40mv": {
        "input_mv": 40,
        "thd_max_pct": 0.05,    # 50× floor — accommodates any amplitude-dependent
        "h1_v_pk": 1.91396,     # macromodel artefact at warp peak
        "sidecar": Path("dist/v5_thd_40mv_result.json"),
    },
}
H1_TOL_FRAC = 0.20

# Header pattern from ngspice .fourier output:
#   Fourier analysis for v(sk_out):
#     No. Harmonics: 10, THD: 0.000234 %, Gridsize: 200, ...
HEADER_RE = re.compile(r"Fourier analysis for\s+(\S+):", re.IGNORECASE)
THD_RE = re.compile(r"THD:\s*([\d.eE+-]+)\s*%")
# Harmonic-table row: " 1       1000        0.191396    -51.117     1     0"
H1_RE = re.compile(r"^\s*1\s+\d+(?:\.\d+)?\s+([\d.eE+-]+)\s")


def parse_blocks(text: str) -> list[dict]:
    """Returns ordered list of {node, thd_pct, h1_v_pk} dicts for every Fourier
    block in the captured stdout. `h1_v_pk` is the harmonic-1 Magnitude column
    of that block's table (None if the table was truncated)."""
    lines = text.splitlines()
    blocks: list[dict] = []
    current_node = None
    awaiting_h1: dict | None = None
    for line in lines:
        h = HEADER_RE.search(line)
        if h:
            current_node = h.group(1).strip().rstrip(":")
            awaiting_h1 = None  # a new block ends any unfinished table
            continue
        if awaiting_h1 is not None:
            m = H1_RE.match(line)
            if m:
                awaiting_h1["h1_v_pk"] = float(m.group(1))
                awaiting_h1 = None
                continue
        if current_node is None:
            continue
        t = THD_RE.search(line)
        if t:
            blocks.append({"node": current_node, "thd_pct": float(t.group(1)), "h1_v_pk": None})
            awaiting_h1 = blocks[-1]
            current_node = None
    return blocks


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--pass", dest="pass_name", required=True, choices=sorted(PASSES),
                    help="which split deck's stdout this is")
    ap.add_argument("stdout_path", help="captured ngspice stdout for that deck")
    args = ap.parse_args()
    spec = PASSES[args.pass_name]

    src = Path(args.stdout_path)
    if not src.exists():
        print(f"FAIL: stdout capture missing: {src}", file=sys.stderr)
        return 2

    blocks = parse_blocks(src.read_text())
    sk_blocks = [b for b in blocks if "sk_out" in b["node"].lower()]
    riaa_blocks = [b for b in blocks if "riaa" in b["node"].lower()]

    failures: list[str] = []
    summary: list[str] = []
    label = f"{spec['input_mv']} mV"

    # Structural: a split deck runs exactly ONE .fourier -> one block per node.
    # Two sk_out blocks means a two-pass deck was pointed at a single-pass gate,
    # which would silently gate pass 1's number against pass 2's threshold.
    if len(sk_blocks) != 1:
        print(
            f"FAIL: expected exactly 1 sk_out .fourier block in the {args.pass_name} "
            f"deck's output; found {len(sk_blocks)} in {src}",
            file=sys.stderr,
        )
        return 2

    sk = sk_blocks[0]
    thd = sk["thd_pct"]
    summary.append(f"{label} sk_out THD={thd:.4f}% ({thd:.6g}%) (gate ≤ {spec['thd_max_pct']}%)")
    if thd > spec["thd_max_pct"]:
        failures.append(f"{label} THD {thd:.6g}% > {spec['thd_max_pct']}%")

    # Amplitude ground truth (see PASSES comment).
    want = spec["h1_v_pk"]
    h1 = sk["h1_v_pk"]
    if h1 is None:
        failures.append(f"{label} sk_out harmonic-1 magnitude not found (truncated table?)")
    else:
        dev = abs(h1 - want) / want
        summary.append(f"{label} sk_out H1={h1:.6g} V pk (expect {want:g} ±{H1_TOL_FRAC:.0%}, dev {dev:+.1%})")
        if dev > H1_TOL_FRAC:
            failures.append(
                f"{label} sk_out fundamental {h1:.6g} V pk is {dev:.0%} off the expected "
                f"{want:g} V pk — deck ran at the wrong input amplitude"
            )

    for rb in riaa_blocks:
        summary.append(f"{label} riaa_out THD={rb['thd_pct']:.4f}% ({rb['thd_pct']:.6g}%) (info)")

    verdict = "PASS" if not failures else "FAIL"
    detail = " | ".join(summary)
    if failures:
        detail += " | failures: " + "; ".join(failures)
    print(f"{verdict}  {detail}")

    json_path = spec["sidecar"]
    json_path.parent.mkdir(parents=True, exist_ok=True)
    json_path.write_text(json.dumps({
        # Timestamped because the two halves now write SEPARATE sidecars: under
        # `--only` one can be refreshed while the other stays behind, and a
        # reader comparing the amplitudes needs to see that.
        "generatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "verdict": verdict,
        "pass": args.pass_name,
        "input_mv": spec["input_mv"],
        "blocks": blocks,
        "thresholds_pct": {"sk_out": spec["thd_max_pct"]},
        "expected_h1_v_pk": want,
        "h1_tol_frac": H1_TOL_FRAC,
        "failures": failures,
        "stdout_path": str(src),
    }, indent=2))
    print(f"Sidecar: {json_path}")

    return 0 if verdict == "PASS" else 1


if __name__ == "__main__":
    sys.exit(main())
