# PSU silk-over-via-hole — JLCDFM round-4 pre-fix snapshot (2026-08-03)

Verbatim slice of the **shipped, pre-fix** power-supply fab set, kept because the fix
(moving PSC5's `+` anchor clear of the via column in `power-supply.circuit.tsx`) destroys
the artifact that carried the defect. This is the real-bytes anchor for the
`silk-over-via-hole` class; the synthetic defect/clean pair lives at
`fixtures/dfm/silk-over-via-hole/`.

## Contents

| File | What it is |
|---|---|
| `power-supply-F_SilkScreen.gbr` | byte-identical copy of `dist/fab/power-supply/power-supply-F_SilkScreen.gbr` as exported 2026-07-28T08:48:15Z |
| `power-supply-geometry.circuit.json` | the drilled/copper geometry slice of that build's `fab.circuit.json` — every `pcb_smtpad`, `pcb_plated_hole`, `pcb_via`, `pcb_hole` (105 elements), other element types dropped because `silkScan` never reads them |

Source SHA-256 (2026-07-28 export, `dist/fab/power-supply/`):

```
9bf36d7a3baae028eff22f7dc6d08bf418ecc5a5a989b714574fa77e24493e3a  power-supply-F_SilkScreen.gbr   (copied verbatim)
98acbed5deb69333599b9107b60f84066422deaa3c433a63d1499107651a3713  fab.circuit.json                 (sliced)
```

## The defect it carries

JLCDFM round 4 (3 August 2026) painted
one Danger on this artifact: **silk-to-hole 0.03 mm**. PSC5's polarity `+` is a
`pcb_silkscreen_text` (font 1.5, anchor 23.9, −7.72) drawn with the 0.1875 mm aperture `D25`;
its lower vertical stroke ends at (23.7231, −7.7820), and GND stitch via `pcb_via_0` sits at
(23.7, −8.0) with Ø0.2 drill / Ø0.55 pad:

```
centre-to-stroke-end  hypot(0.0231, 0.2180) = 0.21922 mm
− drill radius                        0.100  = 0.11922 mm
− stroke half-width (0.1875/2)       0.09375 = 0.02547 mm   → JLC rounds to 0.03, Danger
```

`check:fabdfm` shipped 22/22 green over these exact bytes because `silkScan` excluded
`pcb_via` from the obstacle grid entirely ("vias tented → excluded"). Ink over a tented
**annulus** is fine and must stay excluded; ink over the **barrel** is not. The gate now runs
a second, independent pass against drill edges at `JLC.silkToHoleFloorMm` = 0.15 mm.

## What the selftest asserts on it

`scripts/check-gates-selftest.ts` § 1 runs `silkScan(geometry, thisDir, "power-supply", …)` and
requires **exactly one** `silk-to-hole` finding, on `pcb_via_0(drill)`, at 0.0255 mm. That count
is the anti-false-positive proof at scale: the same pass sweeps all 144 kB of real PSU legend —
including strokes that legitimately sit on tented via annuli — and must find nothing else.
