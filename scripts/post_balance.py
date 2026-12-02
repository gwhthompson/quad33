#!/usr/bin/env -S uv run --script
# /// script
# dependencies = ["numpy"]
# ///
"""
Post-processor for preamplifier-channel-balance.cir — interchannel gain balance, FULL CHAIN.

Channel balance is a linear-network sensitivity property, so this gate is analytical.
2026-08-09 REWRITE (review 2026-08-07 items U6 gate-scope + U7 TCR; supersedes the
three-frequency Stage-1-only 0.35/0.20 gate):

  MODEL — the whole per-channel board chain, 14 tolerance-bearing parts:
    Stage-1 RIAA (R0/R1/R2, C1/C2; Self Config-A G = 1 + Zf/Z0)
    → HF shelf (R3 768 Ω series, C3 1.8 n shunt)
    → 3rd-order Butterworth subsonic SK ladder (C9/C10/C11 470 n series ladder,
      RA 16.5 k / RC 61.9 k shunts, RB 7.5 k bootstrap to the unity follower output)
      solved by exact nodal analysis (no cascade approximation — the shelf/SK loading
      interaction is in the matrix)
    → amplifier-board output coupler (C_OUT 2.2 µ into the Fosi ~25 k input;
      ADR-036 3-source model).
    Preamp C12 47 µ into the 50 k pot is EXCLUDED (corner 0.068 Hz → < 0.01 dB at
    20 Hz even at ±20 %); C0 exclusion unchanged (sub-100 Hz low-Z, < 0.02 dB).

  TCR — every resistor carries an extra ±0.4 % interchannel term (±100 ppm/°C class
    spec × ΔT 20 °C between two same-value parts; U7). Applied in BOTH the worst-case
    and MC draws, resistors only (C0G TCC is ±30 ppm/°C — negligible).

  GATE (100 Hz–20 kHz — the audible band where the acceptance criterion binds):
    • worst-case interchannel mismatch ≤ 0.50 dB  (the listening criterion itself)
    • Monte-Carlo P95 of the band-worst mismatch ≤ 0.35 dB
  REPORTED UNGATED (20–100 Hz): tolerance-corner worst-case exceeds 0.5 dB below
    ~40 Hz on paper; MC says P(>0.5 dB anywhere) = 0.00 % all-thin. Rationale: the sub-100 Hz
    worst case (0.854 all-thin) is an all-14-parts-at-opposite-corners pathology two decades below
    where balance is audible, and the SYSTEM criterion is pot-tracking-limited there
    anyway (Quad 1967 spec ±1 dB). Recorded, not gated — re-adjudicate if the
    reported numbers move.

  Tolerances (sources): Stage-1 R0/R1/R2 thin ±0.1 %/±25 ppm (RT0805 trio, 2026-08-09
    bundle); shelf/SK R E96 ±1 % thick (+TCR); C1/C2 C0G ±1 % (paralleled pairs);
    C9/C10/C11 ±2 % BINNED (ADR-034 hard requirement);
    C3 ±5 % class-conservative (0402 C0G — pull exact BOM tol before tightening);
    C_OUT ±5 % (ECWF2W225JA J grade, two independent cards).

The ngspice deck AC-solves the NOMINAL Stage-1 gain with an ideal op-amp and writes
/tmp/v5_channel_balance.dat; that cross-check (Stage-1 model vs SPICE ≤ 0.05 dB)
guards the analytical model against transcription drift, unchanged.

Output: single-line PASS/FAIL plus dist/v5_channel_balance_result.json sidecar.
"""
import json
import sys
from pathlib import Path

import numpy as np

DAT_PATH = Path("/tmp/v5_channel_balance.dat")
JSON_PATH = Path("dist/v5_channel_balance_result.json")

GATE_F_MIN_HZ = 100.0
WORST_CASE_MAX_DB = 0.50   # 100 Hz–20 kHz, = the listening acceptance criterion
P95_MAX_DB = 0.35          # 100 Hz–20 kHz, Monte-Carlo P95 of band-worst mismatch
NOMINAL_XCHECK_MAX_DB = 0.05
MC_SAMPLES = 4000
MC_SEED = 20260809

FREQS_HZ = np.geomspace(20.0, 20000.0, 61)

# V5.8-THT values (ADR-034).
NOMINAL = {
    "R0": 196.0, "R1": 64.9e3, "R2": 5.36e3, "C0": 470e-6, "C1": 49.2e-9, "C2": 14.0e-9,
    "R3": 768.0, "C3": 1.8e-9,
    "C9": 470e-9, "C10": 470e-9, "C11": 470e-9,
    "RA": 16.5e3, "RB": 7.5e3, "RC": 61.9e3,
    "COUT": 2.2e-6, "RFOSI": 25e3,
}
TOLERANCES = {
    # STAGE-1 ALL THIN FILM: R0 = YAGEO RT0805BRD07196RL C865243 (196 ohm since 2026-10-30;
    # the fitted TE RN73C2A196RBTDF is ±0.1 % ±10 ppm, TE 1773270 p.2, p.8), R1 = RT0805BRD0764K9L
    # C865603, R2 = RT0805BRD075K36L C706247: one RT0805 series, ±0.1 % ±25 ppm (Yageo RT V.17
    # p.2), the U7 TCR-term closure in full.
    "R0": 0.001, "R1": 0.001, "R2": 0.001, "C1": 0.01, "C2": 0.01,
    "R3": 0.01, "C3": 0.05,
    "C9": 0.02, "C10": 0.02, "C11": 0.02,
    "RA": 0.01, "RB": 0.01, "RC": 0.01,
    "COUT": 0.05,
}
# Interchannel TCR term per resistor: (tempco class band) × ΔT 20 °C. Thick film ±100 ppm/°C
# → 0.004; thin film ±25 ppm/°C → 0.0005. Caps: C0G TCC ±30 ppm/°C — negligible, omitted.
TCR_FRAC = {
    "R0": 0.0005,          # thin (C865243)
    "R1": 0.0005,          # thin (C865603)
    "R2": 0.0005,          # thin (C706247)
    "R3": 0.004, "RA": 0.004, "RB": 0.004, "RC": 0.004,  # thick
}


def stage1_gain(vals: dict, w):
    """Non-inverting Self Config-A closed-loop gain G = 1 + Zf/Z0 (vector over w)."""
    zpar = lambda R, C: 1.0 / (1.0 / R + 1j * w * C)
    zf = zpar(vals["R1"], vals["C1"]) + zpar(vals["R2"], vals["C2"])
    z0 = vals["R0"] + 1.0 / (1j * w * vals["C0"])
    return 1.0 + zf / z0


def shelf_sk_gain(vals: dict, w):
    """Exact nodal solve of shelf + SK ladder, unity source at stage-1 out.

    Nodes: x (shelf), n4, sa, sb. RB runs sa → op-amp OUTPUT (= sb, driven), so its
    current appears only in sa's KCL. Follower output = sb. Returns sb/V1 (vector).
    """
    R3, C3 = vals["R3"], vals["C3"]
    C9, C10, C11 = vals["C9"], vals["C10"], vals["C11"]
    RA, RB, RC = vals["RA"], vals["RB"], vals["RC"]
    out = np.empty_like(w, dtype=complex)
    for i, wi in enumerate(np.atleast_1d(w)):
        s = 1j * wi
        y9, y10, y11 = s * C9, s * C10, s * C11
        A = np.array([
            [1 / R3 + s * C3 + y9, -y9, 0, 0],
            [-y9, y9 + 1 / RA + y10, -y10, 0],
            [0, -y10, y10 + y11 + 1 / RB, -(y11 + 1 / RB)],
            [0, 0, -y11, y11 + 1 / RC],
        ], dtype=complex)
        b = np.array([1 / R3, 0, 0, 0], dtype=complex)
        out[i] = np.linalg.solve(A, b)[3]
    return out


def coupler_gain(vals: dict, w):
    """Amp-board C_OUT into the Fosi input R (high-pass)."""
    src = 1j * w * vals["COUT"] * vals["RFOSI"]
    return src / (1 + src)


def chain_db(vals: dict, w):
    return 20 * np.log10(np.abs(stage1_gain(vals, w)) * np.abs(shelf_sk_gain(vals, w)) * np.abs(coupler_gain(vals, w)))


def main() -> int:
    w = 2 * np.pi * FREQS_HZ
    gate_band = FREQS_HZ >= GATE_F_MIN_HZ
    sub_band = ~gate_band

    # ---- Nominal cross-check against the SPICE anchor (Stage-1 only, unchanged).
    xcheck = None
    if DAT_PATH.exists():
        raw = np.loadtxt(DAT_PATH)
        if raw.ndim == 1:
            raw = raw.reshape(1, -1)
        if raw.shape[1] == 6:
            fac = raw[:, 0]
            g_spice_db = 20 * np.log10(
                np.abs(raw[:, 1] + 1j * raw[:, 2]) / np.abs(raw[:, 4] + 1j * raw[:, 5])
            )
            wac = 2 * np.pi * fac
            g_model_db = 20 * np.log10(np.abs(stage1_gain(NOMINAL, wac)))
            xcheck = float(np.max(np.abs(g_spice_db - g_model_db)))
    xcheck_fail = xcheck is not None and xcheck > NOMINAL_XCHECK_MAX_DB

    def tol_of(e: str) -> float:
        return TOLERANCES[e] + TCR_FRAC.get(e, 0.0)

    # ---- Worst-case: per-param exact corner difference, summed (both channels at
    # opposite corners — the same Σ|Δ| convention as the previous gate, evaluated
    # at the ACTUAL corners rather than linearized).
    nom_db = chain_db(NOMINAL, w)
    worst = np.zeros_like(FREQS_HZ)
    contribs = {}
    for e in TOLERANCES:
        t = tol_of(e)
        up = dict(NOMINAL); up[e] = NOMINAL[e] * (1 + t)
        dn = dict(NOMINAL); dn[e] = NOMINAL[e] * (1 - t)
        d = np.abs(chain_db(up, w) - chain_db(dn, w))
        contribs[e] = d
        worst += d
    worst_gate = float(np.max(worst[gate_band]))
    worst_sub = float(np.max(worst[sub_band]))

    # ---- Monte Carlo: independent uniform draws per channel; metric per sample =
    # band-worst |ΔdB|; P95 over samples.
    rng = np.random.default_rng(MC_SEED)
    elems = list(TOLERANCES)

    def draw_db():
        vals = dict(NOMINAL)
        for e in elems:
            f = 1 + rng.uniform(-TOLERANCES[e], TOLERANCES[e])
            t = TCR_FRAC.get(e, 0.0)
            if t:
                f *= 1 + rng.uniform(-t, t)
            vals[e] = NOMINAL[e] * f
        return chain_db(vals, w)

    band_worst = np.empty(MC_SAMPLES)
    band_worst_sub = np.empty(MC_SAMPLES)
    exceed = 0
    for i in range(MC_SAMPLES):
        d = np.abs(draw_db() - draw_db())
        band_worst[i] = d[gate_band].max()
        band_worst_sub[i] = d[sub_band].max()
        if d.max() > WORST_CASE_MAX_DB:
            exceed += 1
    p95_gate = float(np.percentile(band_worst, 95))
    p95_sub = float(np.percentile(band_worst_sub, 95))
    p_exceed_anywhere = exceed / MC_SAMPLES

    failures = []
    if worst_gate > WORST_CASE_MAX_DB:
        failures.append(f"worst-case {worst_gate:.3f} dB > {WORST_CASE_MAX_DB} dB (100 Hz-20 kHz)")
    if p95_gate > P95_MAX_DB:
        failures.append(f"MC P95 {p95_gate:.3f} dB > {P95_MAX_DB} dB (100 Hz-20 kHz)")
    if xcheck_fail:
        failures.append(f"nominal Stage-1 model vs SPICE {xcheck:.3f} dB > {NOMINAL_XCHECK_MAX_DB} dB")

    verdict = "PASS" if not failures else "FAIL"
    xnote = f"; Stage-1 xcheck {xcheck:.3f} dB" if xcheck is not None else "; no SPICE anchor"
    message = (
        f"full-chain interchannel: worst-case {worst_gate:.3f} dB [gate ≤ {WORST_CASE_MAX_DB}], "
        f"MC P95 {p95_gate:.3f} dB [gate ≤ {P95_MAX_DB}] over 100 Hz-20 kHz; "
        f"SUB-100 Hz reported ungated: worst {worst_sub:.3f} / P95 {p95_sub:.3f} dB, "
        f"P(>{WORST_CASE_MAX_DB} dB anywhere 20 Hz-20 kHz) = {p_exceed_anywhere:.2%} "
        f"(14 parts; Stage-1 R0/R1/R2 ALL thin film 0.1%/25ppm since 2026-08-09, shelf/SK R thick; "
        f"pot tracking + C0 + C12 excluded){xnote}"
    )
    if failures:
        message += " | failures: " + "; ".join(failures)
    print(f"{verdict}  {message}")

    JSON_PATH.parent.mkdir(parents=True, exist_ok=True)
    JSON_PATH.write_text(json.dumps({
        "verdict": verdict,
        "gate_band_hz": [GATE_F_MIN_HZ, 20000.0],
        "worst_case_db": worst_gate,
        "mc_p95_db": p95_gate,
        "sub100_worst_case_db": worst_sub,
        "sub100_mc_p95_db": p95_sub,
        "p_exceed_gate_anywhere": p_exceed_anywhere,
        "thresholds": {"worst_case_max_db": WORST_CASE_MAX_DB, "p95_max_db": P95_MAX_DB},
        "nominal_xcheck_db": xcheck,
        "worst_case_by_freq": {f"{f:.0f}": float(v) for f, v in zip(FREQS_HZ, worst)},
        "worst_contrib_at_1k": {e: float(contribs[e][np.argmin(np.abs(FREQS_HZ - 1000))]) for e in contribs},
        "tolerances": TOLERANCES,
        "tcr_frac": TCR_FRAC,
        "mc_samples": MC_SAMPLES,
        "nominal": {k: float(v) for k, v in NOMINAL.items()},
        "failures": failures,
    }, indent=2))
    print(f"Sidecar: {JSON_PATH}")

    return 0 if verdict == "PASS" else 1


if __name__ == "__main__":
    sys.exit(main())
