# Live-snapshot regression corpus — 2026-07-08 pre-fix build

This is the **pre-fix** build of all five boards, captured on 2026-07-08 before the
round-2/3 DFM remediation landed. It is kept verbatim as a **reproducible regression
corpus** because git cannot resurrect this working-tree state: the defects lived in an
un-committed in-memory CAM stage and in board geometry that has since been rerouted.
Every gate in the suite is anchored against real, manufactured defects rather than
synthetic ones — if a gate stops flagging these, it has regressed.

## Contents

| File | What it is |
|---|---|
| `<board>.circuit.json` | evaluated circuit.json (design intent, pre-CAM) for each of the 5 boards |
| `<board>.zip` | the JLC-ready gerber zip exported from that build (pre-antipad-carve) |
| `SHA256SUMS.txt` | integrity manifest for the circuit.jsons + zips |
| `current-amplifier-gerbers/` | the **current** (post-fix) amplifier `In1_Cu`/`In2_Cu` gerbers — the *clean twin* for the antipad check |

## Defects carried (the regression anchors)

- **F0 — inner-plane pours flood every plated hole.** The pour solver never carves
  `pcb_plated_hole` antipads, so a full-stack barrel bridges its net straight into the
  inner GND/HT plane. Present on **all five** boards. `checkCopper` reports it as a
  `short` (rule) with the F0 citation, one per flooded feature:

  | board | F0 pour-flood shorts |
  |---|---|
  | amplifier | 13 (13 plated holes) |
  | preamplifier | 18 (18 plated holes) |
  | power-supply | 13 |
  | tape-adapter | 26 (25 plated holes + 1 smtpad) |
  | disc-adapter | 14 |

- **F1 — GND stitch via × CART_L trace via copper overlap** on the **preamplifier**
  (`pcb_via_13` × `pcb_via_40`, edge-to-edge gap −0.025 mm). `checkCopper` reports it
  as a `short` (`different-net copper overlap`). Drill edges were 0.475 mm apart, so
  tscircuit DRC and drill-spacing DFM saw nothing.

- **F2 — same-net 0.005 mm pad slivers** on the **preamplifier**: exactly **4**, at the
  CH1_OUT / CH2_OUT connector-to-resistor boundary. `checkCopper` reports them as
  `sliver` (rule), gap 0.0050 mm.

## Antipad clean-twin

`checkPlatedHoleAntipads(amplifier.circuit.json, <gerbers>)`:

- **defect** — In1_Cu/In2_Cu extracted from `amplifier.zip` (pre-fix): `ok === false`,
  0/13 holes cleared per plane (copper floods every barrel).
- **clean** — `current-amplifier-gerbers/amplifier-In{1,2}_Cu.gbr` (post-fix): `ok ===
  true`, 13/13 cleared per plane. The amplifier board is stable (not being edited), so
  the pre-fix circuit.json's hole positions still match the current gerbers — one
  circuit.json serves both twins.

## Consumed by

`scripts/check-gates-selftest.ts` (`bun run check:gates-selftest`) — the selftest loads
each snapshot, runs the pure gate cores, and asserts the exact counts above. It is the
first stage of `check:fab`, so a gate that goes blind to a real defect fails the build.
