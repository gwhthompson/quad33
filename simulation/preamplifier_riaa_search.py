# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "scipy", "sympy"]
# ///
"""
V5.8 preamp optimization (2026-07-09): the staged exact-model search whose
stage C rank 1 supplies the V5.8 Stage-1 values on the board
(R1 64.9k / C1 49.2n / R2 5.36k / C2 14.0n), adopted in ADR-034. The final
block prints the finalist with the best P95 under tolerances, for comparison;
it is not the set on the board. (The adopted V5.8-THT Stage-2 co-design is
preamplifier_subsonic_filter.py.)

Differences vs the earlier search (which produced the pre-surgery as-built values):
  1. EXACT model: full 3-node nodal solve of R3/C3 + Sallen-Key WITH R3 source
     impedance (the previous search used the textbook unloaded SK — the dominant
     -0.28 dB error), the non-inverting "+1" term, finite R0+1/sC0,
     and the 330n/1M input coupling. No R_DC (board convention — as-built omits it).
  2. TRUE target: ideal RIAA(T1/T2/T3) x 3rd-order Butterworth HP at 20 Hz
     (scipy butter), evaluated over the FULL 20 Hz - 20 kHz band (previous search
     masked out 20-30 Hz where the SK detune lives).
  3. JOINT search: C1/C2 combos, R1/R2 E96 neighborhoods, T6 (R3-C3), R0/C0 pair,
     and the SK resistors are all searched (previous search froze SK + R0/C0).
  4. Gain constrained to the enforced chain gate: +32.05 dB at 1 kHz ref cart_src
     (= |H(cart_sig->sk_out)| + cart-loading loss, computed exactly).
  5. Tolerance Monte Carlo (R 1%, C0G 2%, PP 3%, elec 20%) ranks finalists by P95.

Stages:
  A. model anchor vs the earlier exact-model numbers (V5.5 deck config).
  B. midband search (separable: SK assumed exactly tuned; T6 pole axis).
  C. full-band joint quantized search on stage-B survivors; rank 1 is adopted.
  D. Monte Carlo on finalists + reference variants (V5.5/FIX-A, as-built).
Run:  uv run simulation/preamplifier_riaa_search.py
"""
from __future__ import annotations

import time

import numpy as np
import scipy.signal as sps

t00 = time.time()

# ---------------------------------------------------------------- constants
E96_MANT = np.array([
    10.0, 10.2, 10.5, 10.7, 11.0, 11.3, 11.5, 11.8, 12.1, 12.4,
    12.7, 13.0, 13.3, 13.7, 14.0, 14.3, 14.7, 15.0, 15.4, 15.8,
    16.2, 16.5, 16.9, 17.4, 17.8, 18.2, 18.7, 19.1, 19.6, 20.0,
    20.5, 21.0, 21.5, 22.1, 22.6, 23.2, 23.7, 24.3, 24.9, 25.5,
    26.1, 26.7, 27.4, 28.0, 28.7, 29.4, 30.1, 30.9, 31.6, 32.4,
    33.2, 34.0, 34.8, 35.7, 36.5, 37.4, 38.3, 39.2, 40.2, 41.2,
    42.2, 43.2, 44.2, 45.3, 46.4, 47.5, 48.7, 49.9, 51.1, 52.3,
    53.6, 54.9, 56.2, 57.6, 59.0, 60.4, 61.9, 63.4, 64.9, 66.5,
    68.1, 69.8, 71.5, 73.2, 75.0, 76.8, 78.7, 80.6, 82.5, 84.5,
    86.6, 88.7, 90.9, 93.1, 95.3, 97.6])
E96_ALL = np.sort(np.concatenate([E96_MANT * 10.0**d for d in range(0, 7)]))


def e96_neighbors(v: float, n: int) -> np.ndarray:
    """The 2n+1 E96 values centered on the one nearest v."""
    i = int(np.argmin(np.abs(E96_ALL - v)))
    return E96_ALL[max(0, i - n): i + n + 1]


# stockable C0G list (pF) — same list the earlier search used
STOCK_PF = [
    5, 6, 6.8, 8, 10, 11, 12, 13, 14, 15, 16, 17, 18, 20, 22, 24, 27,
    30, 33, 36, 39, 43, 47, 51, 56, 62, 68, 75, 82, 91,
    100, 110, 120, 130, 150, 160, 180, 200, 220, 240, 270, 300, 330, 390,
    430, 470, 560, 620, 680, 750, 820,
    1000, 1200, 1500, 1600, 1800, 2000, 2200, 2700, 3300, 3900, 4700, 5600,
    6800, 10000, 12000, 15000, 18000, 20000, 22000, 27000, 33000, 47000, 100000,
]
STOCK_F = np.array(sorted(v * 1e-12 for v in STOCK_PF))

# RIAA + target
T1, T2, T3 = 3180e-6, 318e-6, 75e-6
F_C = 20.0                      # B3 subsonic corner (ADR-019 locked)
W_C = 2 * np.pi * F_C
T4 = 1.0 / W_C                  # 7957.7 us — B3 first-order factor
Q_SK_T, F_SK_T = 1.0, F_C       # B3 quadratic factor
GAIN_SPEC_DB = 32.05            # enforced chain gate, ref cart_src at 1 kHz
F1K = 1000.0
S1K = 2j * np.pi * F1K

# input network (fixed, deck- and board-verified)
R_BIAS, C_INV = 1e6, 330e-9     # C_IN 330n C0G (design intent; as-built 220u noted)
CS_SK = 470e-9                  # SK PP caps (fixed part)

# cartridge + load (only for the cart_src->cart_sig loss term in the gain spec)
R_CART, L_CART = 485.0, 550e-3
R_LOAD_IN = 1 / (1 / 150e3 + 1 / 68e3)      # 46.789k
C_LOAD_IN = 150e-12


def cart_loss_db(f: float) -> float:
    s = 2j * np.pi * f
    z_cin_branch = 1 / (s * C_INV) + R_BIAS
    y = 1 / R_LOAD_IN + s * C_LOAD_IN + 1 / z_cin_branch
    zl = 1 / y
    return 20 * np.log10(abs(zl / (zl + R_CART + s * L_CART)))


CART_LOSS_1K = cart_loss_db(F1K)   # ~ -0.091 dB

# ---------------------------------------------------------------- target
def target_db(f: np.ndarray) -> np.ndarray:
    s = 2j * np.pi * f
    riaa = (1 + s * T2) / ((1 + s * T1) * (1 + s * T3))
    z, p, k = sps.butter(3, W_C, btype="highpass", analog=True, output="zpk")
    b, a = sps.zpk2tf(z, p, k)
    b3 = np.polyval(b, s) / np.polyval(a, s)
    return 20 * np.log10(np.abs(riaa * b3))


# ---------------------------------------------------------------- exact model
def h_in(s):
    return R_BIAS / (R_BIAS + 1 / (s * C_INV))


def zf_of(s, R1, C1, R2, C2, r_dc=None):
    z = R1 / (1 + s * R1 * C1) + R2 / (1 + s * R2 * C2)
    if r_dc:
        z = z * r_dc / (z + r_dc)
    return z


def a1_of(s, R1, C1, R2, C2, R0, C0, r_dc=None):
    return 1 + zf_of(s, R1, C1, R2, C2, r_dc) / (R0 + 1 / (s * C0))


# closed-form loaded H23 (derived once with sympy, embedded here after
# verification against a numeric 3x3 solve):
# nodes: ro (C3 shunt), a, b; source behind R3; RF from a to out; follower out=b.
def h23_of(s, R3, C3, RF, RG, CS=CS_SK):
    y3 = s * C3
    yc = s * CS
    g3 = 1 / R3
    gf = 1 / RF
    gg = 1 / RG
    # 3x3 nodal, unknowns v_ro, v_a, v_b, v_out = v_b (ideal follower):
    #  [g3+y3+yc   -yc              0      ] [v_ro]   [g3]
    #  [-yc         2yc+gf     -(yc+gf)    ] [v_a ] = [0 ]
    #  [0           -yc          yc+gg     ] [v_b ]   [0 ]
    a11 = g3 + y3 + yc
    a22 = 2 * yc + gf
    a23 = -(yc + gf)
    a33 = yc + gg
    # det = a11*(a22*a33 - a23*(-yc)) - (-yc)*((-yc)*a33 - 0)
    det = a11 * (a22 * a33 + a23 * yc) - yc * (yc * a33)
    # v_b: replace col 3 with rhs -> cofactor expansion; rhs = [g3,0,0]
    # v_b = g3 * C31 / det, C31 = + (a12*a23 - a13*a22) pattern via Cramer:
    # matrix with col3 = rhs? Cleaner: Cramer on column of unknown v_b:
    #   det_b = | a11 -yc g3 ; -yc a22 0 ; 0 -yc 0 |  (rhs as 3rd col)
    # expand along 3rd col: g3 * ((-yc)*(-yc) - a22*0) = g3*yc^2
    det_b = g3 * (yc * yc)
    return det_b / det


def sk_comp(R3: np.ndarray | float):
    """Continuous SK resistors realizing (F_SK_T, Q_SK_T) with source R3.
    From: w0^2 = 1/(C^2 Rf (Rg+Rs)); Q = sqrt(Rf(Rg+Rs))/(2Rf+Rs)."""
    w0 = 2 * np.pi * F_SK_T
    root = 1.0 / (w0 * CS_SK)                 # sqrt(Rf(Rg+Rs))
    rf = (root / Q_SK_T - np.asarray(R3)) / 2.0
    rg = root**2 / rf - np.asarray(R3)
    return rf, rg


def shape_db_exact(f, R1, C1, R2, C2, R0, C0, R3, C3, RF, RG, r_dc=None):
    """Full network dB response cart_sig -> sk_out. Broadcasts cand x freq."""
    s = 2j * np.pi * np.asarray(f)
    h = h_in(s) * a1_of(s, R1, C1, R2, C2, R0, C0, r_dc) * h23_of(s, R3, C3, RF, RG)
    return 20 * np.log10(np.abs(h))


def eval_dev(f, tdb, shape_db_arr, shape_1k_db):
    """1 kHz-normalized deviation array (cand x freq)."""
    t1k = target_db(np.array([F1K]))[0]
    return (shape_db_arr - shape_1k_db[..., None]) - (tdb - t1k)[None, ...]


# ---------------------------------------------------------------- stage A: anchor
print("=" * 78)
print("STAGE A — model anchor (V5.5 deck config incl. R_DC, vs earlier exact-model numbers)")
print("=" * 78)
fgrid = np.geomspace(20, 20000, 600)
tdb = target_db(fgrid)

# gate's 4-factor ideal (for the anchor comparison only)
def gate_ideal_db(f):
    s = 2j * np.pi * f
    riaa = (1 + s * T2) / ((1 + s * T1) * (1 + s * T3))
    hp1 = s * 7950e-6 / (1 + s * 7950e-6)
    lp = 1 / (1 + s * (976 * 2.2e-9))
    w0 = 2 * np.pi * 19.978
    sk = s**2 / (s**2 + (w0 / 1.0) * s + w0**2)
    return 20 * np.log10(np.abs(riaa * hp1 * lp * sk))


v55 = dict(R1=63.4e3, C1=50e-9, R2=5.36e3, C2=13.9e-9, R0=169.0, C0=47e-6,
           R3=976.0, C3=2.2e-9, RF=8.45e3, RG=34e3)
sdb = shape_db_exact(fgrid, r_dc=10e6, **v55)
s1k = shape_db_exact(np.array([F1K]), r_dc=10e6, **v55)[0]
gdb = gate_ideal_db(fgrid)
g1k = gate_ideal_db(np.array([F1K]))[0]
dev_gate = (sdb - s1k) - (gdb - g1k)
i = int(np.argmax(np.abs(dev_gate)))
print(f"V5.5 vs GATE ideal : max|dev| = {abs(dev_gate[i]):.4f} dB at {fgrid[i]:.2f} Hz "
      f"(earlier exact-model: 0.404 dB at 23.2 Hz)")
dev_true = eval_dev(fgrid, tdb, sdb[None, :], np.array([s1k]))[0]
i = int(np.argmax(np.abs(dev_true)))
at = lambda d, ff: float(np.interp(np.log10(ff), np.log10(fgrid), d))
print(f"V5.5 vs TRUE RIAAxB3: max|dev| = {abs(dev_true[i]):.4f} dB at {fgrid[i]:.2f} Hz; "
      f"20Hz {at(dev_true,20):+.3f}, 100Hz {at(dev_true,100):+.3f}, "
      f"10k {at(dev_true,1e4):+.3f}, 20k {at(dev_true,2e4):+.3f}")
g_chain = s1k + CART_LOSS_1K
print(f"V5.5 chain gain at 1 kHz = {g_chain:+.3f} dB (gate {GAIN_SPEC_DB}±0.3)")

# ---------------------------------------------------------------- stage B: midband
print()
print("=" * 78)
print("STAGE B — midband search (SK assumed exactly tuned; T6 axis separable)")
print("=" * 78)
tb = time.time()

def cap_combos(lo, hi, max_count=2):
    out = {}
    for v in STOCK_F:
        if lo <= v <= hi:
            out[(v,)] = v
    if max_count >= 2:
        from itertools import combinations_with_replacement
        for a, b in combinations_with_replacement(STOCK_F, 2):
            t = a + b
            if lo <= t <= hi:
                k = tuple(sorted((a, b), reverse=True))
                if k not in out and not any(abs(t - x) / x < 2e-3 for x in
                                            STOCK_F[(STOCK_F >= lo) & (STOCK_F <= hi)]):
                    out[k] = t
    return list(out.items())


c1_list = cap_combos(30e-9, 120e-9)
c2_list = cap_combos(8e-9, 35e-9)
pairs = []
for t1c, C1v in c1_list:
    for t2c, C2v in c2_list:
        r = C1v / C2v
        if 3.2 <= r <= 4.1:
            pairs.append((t1c, C1v, t2c, C2v))
print(f"C1 combos {len(c1_list)}, C2 combos {len(c2_list)}, "
      f"ratio-filtered pairs {len(pairs)}")

# expand with R1/R2 E96 neighborhoods (±3 steps around analytic seeds)
cand = []
for t1c, C1v, t2c, C2v in pairs:
    for R1v in e96_neighbors(T1 / C1v, 3):
        for R2v in e96_neighbors(T3 / C2v, 3):
            cand.append((C1v, C2v, R1v, R2v, t1c, t2c))
C1a = np.array([c[0] for c in cand])
C2a = np.array([c[1] for c in cand])
R1a = np.array([c[2] for c in cand])
R2a = np.array([c[3] for c in cand])
M = len(cand)
print(f"stage-B candidates: {M:,}")

# continuous R0 solving the gain spec exactly, with C0 = T4/R0 (both LF
# constraints met simultaneously in the continuous domain):
# |1 + Zf(1k)/(R0*k1)| = G_A1,  k1 = 1 + 1/(s1k*T4)
ZF1K = zf_of(S1K, R1a, C1a, R2a, C2a)
HIN1K_DB = 20 * np.log10(abs(h_in(np.array([S1K / 1j * 1j]))[0])) if False else \
    20 * np.log10(abs(h_in(np.array([S1K]))[0]))
# residual chain terms at 1 kHz: h_in + SK quadratic + T6 pole (nominal 2.7us)
QUAD1K_DB = 20 * np.log10(abs((S1K**2) / (S1K**2 + (W_C / Q_SK_T) * S1K + W_C**2)))
LP1K_DB_NOM = 20 * np.log10(abs(1 / (1 + S1K * 2.7e-6)))
G_A1_DB = GAIN_SPEC_DB - CART_LOSS_1K - HIN1K_DB - QUAD1K_DB - LP1K_DB_NOM
G_A1 = 10 ** (G_A1_DB / 20)
k1 = 1 + 1 / (S1K * T4)
w = ZF1K / k1
aa, bb = w.real, w.imag
# (1 + a x)^2 + (b x)^2 = G^2, x = 1/R0
Acoef = aa**2 + bb**2
disc = 4 * aa**2 - 4 * Acoef * (1 - G_A1**2)
x = (-2 * aa + np.sqrt(disc)) / (2 * Acoef)
R0a = 1 / x
C0a = T4 / R0a
ok = (R0a > 40) & (R0a < 400)
print(f"R0 gain-solve in [40,400] ohm: {ok.sum():,}/{M:,} kept "
      f"(implied C0 {1e6*C0a[ok].min():.0f}-{1e6*C0a[ok].max():.0f} uF)")

# midband metric: |h_in x a1 x lp(T6)| vs RIAA x (T4 factor), 45 Hz - 20 kHz
fmid = np.geomspace(45, 20000, 140)
smid = 2j * np.pi * fmid
riaa_t4_db = 20 * np.log10(np.abs(
    (1 + smid * T2) / ((1 + smid * T1) * (1 + smid * T3))
    * (smid * T4) / (1 + smid * T4)))
riaa_t4_1k = 20 * np.log10(abs(
    (1 + S1K * T2) / ((1 + S1K * T1) * (1 + S1K * T3)) * (S1K * T4) / (1 + S1K * T4)))
T6_GRID = np.geomspace(0.8e-6, 5e-6, 25)
lp_db = 20 * np.log10(np.abs(1 / (1 + smid[None, :] * T6_GRID[:, None])))
lp_1k = 20 * np.log10(np.abs(1 / (1 + S1K * T6_GRID)))

idx = np.where(ok)[0]
best_mid = np.full(M, np.inf)
best_t6i = np.zeros(M, dtype=int)
CH = 40000
for i0 in range(0, len(idx), CH):
    ii = idx[i0:i0 + CH]
    s = smid[None, :]
    base = h_in(s) * a1_of(s, R1a[ii, None], C1a[ii, None], R2a[ii, None],
                           C2a[ii, None], R0a[ii, None], C0a[ii, None])
    base_db = 20 * np.log10(np.abs(base))
    b1k = 20 * np.log10(np.abs(
        h_in(np.array([S1K])) * a1_of(np.array([S1K]), R1a[ii, None], C1a[ii, None],
                                      R2a[ii, None], C2a[ii, None],
                                      R0a[ii, None], C0a[ii, None])))[:, 0]
    for ti in range(len(T6_GRID)):
        dev = (base_db + lp_db[ti][None, :] - (b1k + lp_1k[ti])[:, None]) \
            - (riaa_t4_db - riaa_t4_1k)[None, :]
        mx = np.max(np.abs(dev), axis=1)
        upd = mx < best_mid[ii]
        best_mid[ii[upd]] = mx[upd]
        best_t6i[ii[upd]] = ti
print(f"stage B done in {time.time()-tb:.1f} s; "
      f"best midband max|dev| = {best_mid.min()*1000:.1f} mdB")

order = np.argsort(best_mid)
TOPN = 400
top = order[:TOPN]
print("top-5 midband:")
for r, i in enumerate(top[:5], 1):
    print(f"  #{r} {best_mid[i]*1000:6.2f} mdB  C1={C1a[i]*1e9:.1f}n R1={R1a[i]:.0f} "
          f"C2={C2a[i]*1e9:.2f}n R2={R2a[i]:.0f} R0={R0a[i]:.1f} "
          f"C0->{C0a[i]*1e6:.1f}u T6={T6_GRID[best_t6i[i]]*1e6:.2f}us")

# ---------------------------------------------------------------- stage C: quantize
print()
print("=" * 78)
print("STAGE C — full-band joint quantized search on stage-B survivors (rank 1 = the board)")
print("=" * 78)
tc = time.time()
C0_AVAIL = np.array([47e-6, 68e-6, 100e-6])
C3_STOCK = np.array([1.0, 1.2, 1.5, 1.8, 2.0, 2.2, 2.7, 3.3, 3.9, 4.7]) * 1e-9
ffull = np.geomspace(20, 20000, 300)
tfull = target_db(ffull)
t1k = target_db(np.array([F1K]))[0]

results = []
for i in top:
    t6_star = T6_GRID[best_t6i[i]]
    # (R3, C3) stock pairs near T6*
    r3c3 = []
    for c3 in C3_STOCK:
        for r3 in e96_neighbors(t6_star / c3, 1):
            if 200 <= r3 <= 2200:
                r3c3.append((r3, c3))
    if not r3c3:
        continue
    for C0v in C0_AVAIL:
        # R0: E96 near BOTH constraints; gain enforced after exact eval
        r0_seed = T4 / C0v
        for R0v in e96_neighbors(r0_seed, 2):
            for (R3v, C3v) in r3c3:
                rf_star, rg_star = sk_comp(R3v)
                RFs = e96_neighbors(rf_star, 2)
                RGs = e96_neighbors(rg_star, 2)
                RFg, RGg = np.meshgrid(RFs, RGs, indexing="ij")
                RFf, RGf = RFg.ravel()[:, None], RGg.ravel()[:, None]
                sdb = shape_db_exact(ffull, R1a[i], C1a[i], R2a[i], C2a[i],
                                     R0v, C0v, R3v, C3v, RFf, RGf)
                s1kv = shape_db_exact(np.array([F1K]), R1a[i], C1a[i], R2a[i],
                                      C2a[i], R0v, C0v, R3v, C3v, RFf, RGf)[:, 0]
                gchain = s1kv + CART_LOSS_1K
                dev = (sdb - s1kv[:, None]) - (tfull - t1k)[None, :]
                mx = np.max(np.abs(dev), axis=1)
                gok = np.abs(gchain - GAIN_SPEC_DB) <= 0.15
                if not gok.any():
                    continue
                mx[~gok] = np.inf
                j = int(np.argmin(mx))
                results.append((mx[j], i, R0v, C0v, R3v, C3v,
                                float(RFf[j, 0]), float(RGf[j, 0]), gchain[j]))

results.sort(key=lambda r: r[0])
print(f"stage C done in {time.time()-tc:.1f} s; {len(results):,} configs evaluated")
print()
print(f"{'rank':>4} {'max|dev|':>9} {'gain':>7}  {'C1':>7} {'R1':>7} {'C2':>7} "
      f"{'R2':>7} {'R0':>6} {'C0':>5} {'R3':>6} {'C3':>5} {'R_SKF':>7} {'R_SKG':>7}")
seen_net = set()
finalists = []
for (mx, i, R0v, C0v, R3v, C3v, RFv, RGv, g) in results:
    key = (C1a[i], C2a[i], R1a[i], R2a[i])
    if key in seen_net:
        continue
    seen_net.add(key)
    finalists.append((mx, i, R0v, C0v, R3v, C3v, RFv, RGv, g))
    if len(finalists) <= 15:
        r = len(finalists)
        print(f"{r:>4} {mx:>9.4f} {g:>+7.3f}  {C1a[i]*1e9:>6.1f}n {R1a[i]:>7.0f} "
              f"{C2a[i]*1e9:>6.2f}n {R2a[i]:>7.0f} {R0v:>6.1f} {C0v*1e6:>4.0f}u "
              f"{R3v:>6.0f} {C3v*1e9:>4.1f}n {RFv:>7.0f} {RGv:>7.0f}")
    if len(finalists) >= 60:
        break

# cap-combo identity of the top finalists
def combo_str(i):
    c1parts = "+".join(f"{v*1e9:g}n" for v in cand[i][4])
    c2parts = "+".join(f"{v*1e9:g}n" for v in cand[i][5])
    return c1parts, c2parts


print()
for r, (mx, i, *_rest) in enumerate(finalists[:8], 1):
    c1s, c2s = combo_str(i)
    print(f"  #{r}: C1 = {c1s} = {C1a[i]*1e9:.1f}n ; C2 = {c2s} = {C2a[i]*1e9:.2f}n")

# ---------------------------------------------------------------- stage D: MC
print()
print("=" * 78)
print("STAGE D — tolerance Monte Carlo (R 1%, C0G 2%, PP 3%, elec 20%), P95")
print("=" * 78)
td = time.time()
rng = np.random.default_rng(20260709)
NMC = 3000


def mc_eval(R1v, C1v, R2v, C2v, R0v, C0v, R3v, C3v, RFv, RGv, n=NMC):
    u = lambda tol, size: 1 + tol * (2 * rng.random(size) - 1)
    R1m = R1v * u(0.01, n); C1m = C1v * u(0.02, n)
    R2m = R2v * u(0.01, n); C2m = C2v * u(0.02, n)
    R0m = R0v * u(0.01, n); C0m = C0v * u(0.20, n)
    R3m = R3v * u(0.01, n); C3m = C3v * u(0.02, n)
    RFm = RFv * u(0.01, n); RGm = RGv * u(0.01, n)
    # SK caps: two independent PP caps
    s = 2j * np.pi * ffull[None, :]
    csa = CS_SK * u(0.03, n)[:, None]
    csb = CS_SK * u(0.03, n)[:, None]
    y3 = s * C3m[:, None]; g3 = 1 / R3m[:, None]
    gf = 1 / RFm[:, None]; gg = 1 / RGm[:, None]
    yca = s * csa; ycb = s * csb
    a11 = g3 + y3 + yca
    a22 = yca + ycb + gf
    a23 = -(ycb + gf)
    a33 = ycb + gg
    det = a11 * (a22 * a33 + a23 * ycb) - yca * (yca * a33)
    h23 = g3 * (yca * ycb) / det
    h = h_in(s) * a1_of(s, R1m[:, None], C1m[:, None], R2m[:, None],
                        C2m[:, None], R0m[:, None], C0m[:, None]) * h23
    hdb = 20 * np.log10(np.abs(h))
    i1k = None
    # normalize at nearest grid point to 1 kHz for MC speed
    i1k = int(np.argmin(np.abs(ffull - F1K)))
    dev = (hdb - hdb[:, i1k:i1k + 1]) - (tfull - tfull[i1k])[None, :]
    mx = np.max(np.abs(dev), axis=1)
    g1kv = hdb[:, i1k] + CART_LOSS_1K + (tfull[i1k] - tfull[i1k])  # approx gain
    return mx, g1kv


print(f"{'variant':>34} {'nominal':>8} {'P50':>7} {'P95':>7} {'maxMC':>7}")
mc_rank = []
for r, (mx, i, R0v, C0v, R3v, C3v, RFv, RGv, g) in enumerate(finalists[:10], 1):
    mxs, _ = mc_eval(R1a[i], C1a[i], R2a[i], C2a[i], R0v, C0v, R3v, C3v, RFv, RGv)
    p50, p95 = np.percentile(mxs, [50, 95])
    mc_rank.append((p95, r - 1))
    print(f"{'stage C #' + str(r):>34} {mx:>8.4f} {p50:>7.4f} {p95:>7.4f} {mxs.max():>7.4f}")

# references through the SAME pipeline
mxs, _ = mc_eval(**{k: v for k, v in zip(
    ("R1v", "C1v", "R2v", "C2v", "R0v", "C0v", "R3v", "C3v", "RFv", "RGv"),
    (63.4e3, 50e-9, 5.36e3, 13.9e-9, 169.0, 47e-6, 976.0, 2.2e-9, 8.45e3, 34e3))})
sdb_v55 = shape_db_exact(ffull, 63.4e3, 50e-9, 5.36e3, 13.9e-9, 169.0, 47e-6,
                         976.0, 2.2e-9, 8.45e3, 34e3)
s1kv = shape_db_exact(np.array([F1K]), 63.4e3, 50e-9, 5.36e3, 13.9e-9, 169.0,
                      47e-6, 976.0, 2.2e-9, 8.45e3, 34e3)[0]
nom_v55 = np.max(np.abs((sdb_v55 - s1kv) - (tfull - t1k)))
p50, p95 = np.percentile(mxs, [50, 95])
print(f"{'FIX-A / V5.5 (restore)':>34} {nom_v55:>8.4f} {p50:>7.4f} {p95:>7.4f} {mxs.max():>7.4f}")

print(f"\nstage D done in {time.time()-td:.1f} s")

# ---------------------------------------------------------------- champion detail
best_p95, bi = min(mc_rank)
mx, i, R0v, C0v, R3v, C3v, RFv, RGv, g = finalists[bi]
c1s, c2s = combo_str(i)
print()
print("=" * 78)
print("BEST P95 UNDER TOLERANCES (comparison only; the board carries stage C rank 1)")
print("=" * 78)
print(f"  C1 = {c1s} = {C1a[i]*1e9:.1f}n   R1 = {R1a[i]:.0f}")
print(f"  C2 = {c2s} = {C2a[i]*1e9:.2f}n   R2 = {R2a[i]:.0f}")
print(f"  R0 = {R0v:.1f}   C0 = {C0v*1e6:.0f}u   (T4 = {R0v*C0v*1e6:.0f} us; ideal {T4*1e6:.0f})")
print(f"  R3 = {R3v:.0f}   C3 = {C3v*1e9:.1f}n   (T6 = {R3v*C3v*1e6:.2f} us)")
print(f"  R_SK_FB = {RFv:.0f}   R_SK_GND = {RGv:.0f}   C_SK = 470n x2")
print(f"  nominal max|dev| 20 Hz-20 kHz = {mx:.4f} dB ; chain gain {g:+.3f} dB")
sdb_c = shape_db_exact(ffull, R1a[i], C1a[i], R2a[i], C2a[i], R0v, C0v,
                       R3v, C3v, RFv, RGv)
s1kc = shape_db_exact(np.array([F1K]), R1a[i], C1a[i], R2a[i], C2a[i], R0v,
                      C0v, R3v, C3v, RFv, RGv)[0]
dev_c = (sdb_c - s1kc) - (tfull - t1k)
for fq in (20, 23.2, 30, 40, 50, 100, 300, 1000, 3000, 10000, 15000, 20000):
    print(f"    dev @{fq:>6g} Hz : {at2 if False else float(np.interp(np.log10(fq), np.log10(ffull), dev_c)):+.4f} dB")

# C0 signal-voltage proxy at LF (electrolytic distortion exposure), 5 cm/s ref
print()
print("  C0 LF signal exposure (V across C0 per 4 mV cart at f):")
for fq in (20.0, 30.0, 50.0, 100.0):
    s = np.array([2j * np.pi * fq])
    a1v = a1_of(s, R1a[i], C1a[i], R2a[i], C2a[i], R0v, C0v)[0]
    # V(inv1) ~= Vin (follower action); I(leg) = Vin/|Z0|; V_C0 = I/(wC0)
    zc0 = 1 / (2 * np.pi * fq * C0v)
    z0 = abs(R0v + 1 / (s[0] * C0v))
    vin = 0.004 * 10 ** (cart_loss_db(fq) / 20) * abs(h_in(s)[0])
    vc0 = vin / z0 * zc0
    a1_55 = a1_of(s, 63.4e3, 50e-9, 5.36e3, 13.9e-9, 169.0, 47e-6)[0]
    z0_55 = abs(169.0 + 1 / (s[0] * 47e-6))
    vc0_55 = vin / z0_55 * (1 / (2 * np.pi * fq * 47e-6))
    print(f"    {fq:>5.0f} Hz : best-P95 {vc0*1e3:7.2f} mV   V5.5 {vc0_55*1e3:7.2f} mV")

print(f"\nTOTAL {time.time()-t00:.1f} s")
