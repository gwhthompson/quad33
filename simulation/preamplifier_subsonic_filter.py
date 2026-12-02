# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "scipy", "sympy"]
# ///
"""V5.8-THT Stage-2 derivation (ADR-034 — the script that produced the ADOPTED
network): single-stage 3rd-order Butterworth SK (Self EFV Fig 12.10 topology)
co-designed with the R3hf/C3hf source network. C0=470u pure AC ground.
Continuous optimize from Self-ratio seeds -> E96/stock snap -> full-band
metric -> tolerance MC (the ADR-034 "films must be ≤2 %" requirement comes
from the MC scenarios at the bottom).

The failed intermediate topologies are documented in ADR-034. Expected output:
quantized optimum R3=768 C3=1.8n RA=16.5k RB=7.5k RC=61.9k R0=165,
max|dev| ≈ 0.089 dB, gain +32.07 dB exact-model (+32.055 macromodel). Stage-1 constants (R1V/C1V/R2V/C2V)
come from preamplifier_riaa_search.py's stage C rank 1. The exact-chain model here
(chain_db) is the code basis of the scripts/post_riaa_deviation.py gate
reference. Run: uv run simulation/preamplifier_subsonic_filter.py
"""
import numpy as np
import scipy.signal as sps
import scipy.optimize as spo
import sympy as sp

T1, T2, T3 = 3180e-6, 318e-6, 75e-6
W_C = 2*np.pi*20.0
F1K = 1000.0
R_BIAS, C_INV = 1e6, 330e-9
CF = 470e-9              # all three filter films
CART_LOSS_1K = -0.0912
R1V, C1V, R2V, C2V = 64.9e3, 49.2e-9, 5.36e3, 14.0e-9
C0V = 470e-6

FF = np.geomspace(20, 20000, 400)
I1K = int(np.argmin(np.abs(FF-F1K)))
MIDBAND = (FF >= 40.0) & (FF <= 16000.0)
S = 2j*np.pi*FF
z, p, k = sps.butter(3, W_C, btype="highpass", analog=True, output="zpk")
bb, ba = sps.zpk2tf(z, p, k)
TDB = 20*np.log10(np.abs((1+S*T2)/((1+S*T1)*(1+S*T3)) * np.polyval(bb, S)/np.polyval(ba, S)))

E96_MANT = np.array([10.0,10.2,10.5,10.7,11.0,11.3,11.5,11.8,12.1,12.4,12.7,13.0,
 13.3,13.7,14.0,14.3,14.7,15.0,15.4,15.8,16.2,16.5,16.9,17.4,17.8,18.2,18.7,19.1,
 19.6,20.0,20.5,21.0,21.5,22.1,22.6,23.2,23.7,24.3,24.9,25.5,26.1,26.7,27.4,28.0,
 28.7,29.4,30.1,30.9,31.6,32.4,33.2,34.0,34.8,35.7,36.5,37.4,38.3,39.2,40.2,41.2,
 42.2,43.2,44.2,45.3,46.4,47.5,48.7,49.9,51.1,52.3,53.6,54.9,56.2,57.6,59.0,60.4,
 61.9,63.4,64.9,66.5,68.1,69.8,71.5,73.2,75.0,76.8,78.7,80.6,82.5,84.5,86.6,88.7,
 90.9,93.1,95.3,97.6])
E96_ALL = np.sort(np.concatenate([E96_MANT*10.0**d for d in range(0, 7)]))
def e96n(v, n):
    i = int(np.argmin(np.abs(E96_ALL-v)))
    return E96_ALL[max(0, i-n): i+n+1]

# nodal: ro(C3 shunt; from in via R3hf), n4(C4 from ro; RA->vgnd),
#        a(CSA from n4; RB->OUT bootstrap), b(CSB from a; RC->vgnd) ; out=b
g3_, y3_, y4_, gA_, ya_, gB_, yb_, gC_ = sp.symbols("g3 y3 y4 gA ya gB yb gC")
vro, v4, va, vb = sp.symbols("vro v4 va vb")
eqs = [
    sp.Eq(vro*(g3_+y3_+y4_) - v4*y4_, g3_),
    sp.Eq(-vro*y4_ + v4*(y4_+gA_+ya_) - va*ya_, 0),
    sp.Eq(-v4*ya_ + va*(ya_+gB_+yb_) - vb*(gB_+yb_), 0),   # RB from a to out(=vb)
    sp.Eq(-va*yb_ + vb*(yb_+gC_), 0),
]
sol = sp.solve(eqs, [vro, v4, va, vb], dict=True)[0]
h23_fn = sp.lambdify((g3_, y3_, y4_, gA_, ya_, gB_, yb_, gC_),
                     sp.simplify(sol[vb]), "numpy")

def chain_db(f, R3, C3, RA, RB, RC, R0, cf4=CF, cfa=CF, cfb=CF,
             R1=R1V, C1=C1V, R2=R2V, C2=C2V, C0=C0V):
    s = 2j*np.pi*np.asarray(f)
    hin = R_BIAS/(R_BIAS + 1/(s*C_INV))
    zf = R1/(1+s*R1*C1) + R2/(1+s*R2*C2)
    a1 = 1 + zf/(R0 + 1/(s*C0))
    h23 = h23_fn(1/R3, s*C3, s*cf4, 1/RA, s*cfa, 1/RB, s*cfb, 1/RC)
    return 20*np.log10(np.abs(hin*a1*h23))

def metrics(R3, C3, RA, RB, RC, R0, **kw):
    db = chain_db(FF, R3, C3, RA, RB, RC, R0, **kw)
    dev = (db - db[I1K]) - (TDB - TDB[I1K])
    return float(np.max(np.abs(dev))), db[I1K] + CART_LOSS_1K, dev

# --- continuous optimize (Nelder-Mead on log-params), Self-ratio seed scaled to 470n
# Self table (his C): 25.967k / 10.195k / 178.71k. Try positional mappings x scale guesses.
best0 = (np.inf, None)
for scale in (220/470, 100/470, 1.0):
    for perm in [(0, 1, 2), (1, 0, 2), (2, 1, 0), (0, 2, 1), (1, 2, 0), (2, 0, 1)]:
        base = np.array([25.967e3, 10.195e3, 178.71e3])*scale
        seed = base[list(perm)]
        x0 = np.log(np.array([1.0e3, 2.2e-9, *seed, 165.0]))
        def cost(x):
            R3, C3, RA, RB, RC, R0 = np.exp(x)
            m, g, _ = metrics(R3, C3, RA, RB, RC, R0)
            pad_db = 20*np.log10(RA/(RA+R3))
            pen = 10*max(0.0, abs(g-32.05)-0.02)
            pen += 5*max(0.0, -0.4 - pad_db)              # midband pad >= -0.4 dB
            pen += 5*max(0.0, (140-R0)/140) + 5*max(0.0, (R0-210)/210)
            pen += 2*max(0.0, (300-R3)/300) + 2*max(0.0, (R3-2500)/2500)
            pen += 2*max(0.0, (0.8e-9-C3)/0.8e-9) + 2*max(0.0, (C3-7e-9)/7e-9)
            return m + pen
        r = spo.minimize(cost, x0, method="Nelder-Mead",
                         options=dict(maxiter=4000, xatol=1e-6, fatol=1e-7))
        if r.fun < best0[0]:
            best0 = (r.fun, np.exp(r.x))
R3c, C3c, RAc, RBc, RCc, R0c = best0[1]
m, g, _ = metrics(R3c, C3c, RAc, RBc, RCc, R0c)
print(f"continuous optimum: max|dev|={m:.4f} dB gain={g:+.3f}")
print(f"  R3={R3c:.0f} C3={C3c*1e9:.2f}n RA={RAc:.0f} RB={RBc:.0f} RC={RCc:.0f} R0={R0c:.1f}")

# --- quantize: E96 +-1 on 5 Rs, C3 from stock
best = (np.inf, None)
C3_STOCK = np.array([1.0,1.2,1.5,1.8,2.2,2.7,3.3,3.9,4.7,5.6,6.8])*1e-9
for C3v in C3_STOCK:
    for R3v in e96n(R3c*C3c/C3v, 1):          # keep T6 ~ constant when C3 snaps
        for RAv in e96n(RAc, 1):
            for RBv in e96n(RBc, 1):
                for RCv in e96n(RCc, 1):
                    for R0v in e96n(R0c, 2):
                        m, g, _ = metrics(R3v, C3v, RAv, RBv, RCv, R0v)
                        if abs(g-32.05) > 0.15:
                            continue
                        if m < best[0]:
                            best = (m, (R3v, C3v, RAv, RBv, RCv, R0v, g))
mb, (R3b, C3b, RAb, RBb, RCb, R0b, gb) = best
print(f"\nquantized: max|dev|={mb:.4f} dB gain={gb:+.3f}")
print(f"  R3={R3b:.0f} C3={C3b*1e9:.1f}n RA={RAb:.0f} RB={RBb:.0f} RC={RCb:.0f} R0={R0b:.0f}")
_, _, dev = metrics(R3b, C3b, RAb, RBb, RCb, R0b)
for fq in (20, 25, 30, 40, 50, 100, 1000, 10000, 20000):
    print(f"  dev @{fq:>6g} Hz : {float(np.interp(np.log10(fq), np.log10(FF), dev)):+.4f} dB")

# --- MC: film 1%, C0G 1%, R 1%, C0 470u +-20%
NMC = 8000
rng = np.random.default_rng(3)
u = lambda tol: (1 + tol*(2*rng.random(NMC)-1)).reshape(-1, 1)
s = 2j*np.pi*FF[None, :]
hin = R_BIAS/(R_BIAS + 1/(s*C_INV))
zf = (R1V*u(.01))/(1+s*(R1V*u(.01))*(C1V*u(.01))) + (R2V*u(.01))/(1+s*(R2V*u(.01))*(C2V*u(.01)))
a1 = 1 + zf/((R0b*u(.01)) + 1/(s*(C0V*u(.20))))
h23 = h23_fn(1/(R3b*u(.01)), s*(C3b*u(.01)), s*(CF*u(.01)), 1/(RAb*u(.01)),
             s*(CF*u(.01)), 1/(RBb*u(.01)), s*(CF*u(.01)), 1/(RCb*u(.01)))
hdb = 20*np.log10(np.abs(hin*a1*h23))
devm = (hdb - hdb[:, I1K:I1K+1]) - (TDB - TDB[I1K])[None, :]
full = np.max(np.abs(devm), axis=1)
mid = np.max(np.abs(devm[:, MIDBAND]), axis=1)
g1 = hdb[:, I1K] + CART_LOSS_1K
gl, gr = g1[:NMC//2], g1[NMC//2:]
print(f"\nMC (film 1%, C0G 1%, R 1%, C0 470u ±20%):")
print(f"  full P50/P95 = {np.percentile(full,50):.4f} / {np.percentile(full,95):.4f} dB")
print(f"  mid  P50/P95 = {np.percentile(mid,50):.4f} / {np.percentile(mid,95):.4f} dB")
print(f"  balance P95 = {np.percentile(np.abs(gl-gr),95):.4f} dB")
m20, _, _ = metrics(R3b, C3b, RAb, RBb, RCb, R0b, C0=C0V*1.2)
print(f"  C0 +20% alone: {m20:.4f} dB")
mpp, _, _ = metrics(R3b, C3b, RAb, RBb, RCb, R0b, cf4=CF*1.01, cfa=CF*1.01, cfb=CF*1.01)
print(f"  all 3 films +1% together: {mpp:.4f} dB")
# film 5% scenario (if ECWFD J-grade parts are reused): worst aligned
mpp5, _, _ = metrics(R3b, C3b, RAb, RBb, RCb, R0b, cf4=CF*1.05, cfa=CF*1.05, cfb=CF*1.05)
print(f"  all 3 films +5% together (J-grade check): {mpp5:.4f} dB")

# film 2% scenario (G-grade PP, easier to source than 1%)
u2 = lambda tol: (1 + tol*(2*rng.random(NMC)-1)).reshape(-1, 1)
h23b = h23_fn(1/(R3b*u2(.01)), s*(C3b*u2(.01)), s*(CF*u2(.02)), 1/(RAb*u2(.01)),
              s*(CF*u2(.02)), 1/(RBb*u2(.01)), s*(CF*u2(.02)), 1/(RCb*u2(.01)))
zf2 = (R1V*u2(.01))/(1+s*(R1V*u2(.01))*(C1V*u2(.01))) + (R2V*u2(.01))/(1+s*(R2V*u2(.01))*(C2V*u2(.01)))
a12 = 1 + zf2/((R0b*u2(.01)) + 1/(s*(C0V*u2(.20))))
hdb2 = 20*np.log10(np.abs(hin*a12*h23b))
devm2 = (hdb2 - hdb2[:, I1K:I1K+1]) - (TDB - TDB[I1K])[None, :]
print(f"  [film 2% G-grade] full P95 = {np.percentile(np.max(np.abs(devm2), axis=1),95):.4f} dB, "
      f"mid P95 = {np.percentile(np.max(np.abs(devm2[:, MIDBAND]), axis=1),95):.4f} dB")
