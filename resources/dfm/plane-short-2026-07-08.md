# The inner-plane short (F0), 8 July 2026

These are the passages of the project's manufacturing audit and project record that describe F0, the short found on 8 July 2026 between the inner ground and supply planes at every plated hole on all five boards, quoted as recorded.
The round's other findings and pointers to working files are left out.

The files of 8 July, [kept in `fixtures/`](../../fixtures/dfm/live-snapshots/README.md), have 85 plated holes inside plane copper, 20 of them on the preamplifier, where the audit below counts 18 and 83 in all: the check of 8 July tested each hole's centre, and two preamplifier holes whose centres fell in a gap of the pour, with copper still touching their barrels, were found when it began testing the whole hole.

## The project record, 8 July 2026

**Round-2 DFM remediation + structural gate suite: COMPLETE 2026-07-08 (F0–F16), awaiting JLCDFM round 3.** Round-2 triage found and fixed THREE manufactured-short classes invisible to both JLCDFM (netlist-blind) and the old gates: **F0** inner-plane pours flooded every plated-hole barrel (GND×HT bridge, all 5 boards: copper-pour-solver never carves `pcb_plated_hole`; `layers:["top","bottom"]` describes pad copper, not the barrel).

## The manufacturing audit: 2026-07-08, round 2 (exporter 0.0.79)

Second systematic JLCDFM run: **disc-adapter fully clean; power-supply and amplifier warnings-only; preamplifier and tape-adapter retained Dangers.** A deeper internal review of the "clean / warnings-only" verdicts then found that JLCDFM's netlist-blindness was masking real, higher-severity defects it structurally cannot see, including one catastrophic class affecting **all five** boards. The internally-found defects are recorded first (per the pre-flight mandate: these never appear in a JLCDFM report), then the JLCDFM-visible findings are consolidated by class. This round also motivated a rearchitecture of the internal structural gates (`check:copper` / `check:fabdfm` / `check:routing` / `check:gates-selftest`); those close the discovery gap JLCDFM leaves.

### Internally-found defects (invisible to JLCDFM, recorded per the pre-flight mandate)

- **F0: inner-plane pours flood over every plated hole; no antipads in the shipped In1/In2
  gerbers (ALL 5 boards, catastrophic).** `@tscircuit/copper-pour-solver` carves antipads
  around vias (full-span `via.layers`) and around NPTH holes, but never considers
  `pcb_plated_hole`. Every THT leg, connector post and finger stitch hole landing inside plane
  copper therefore fuses to In1 (GND) **and** In2 (HT): GND×HT bridged and every THT signal
  grounded, all five boards **dead as exported** (preamp 18 / tape 25 / amp 13 / PSU 13 /
  disc 14 plated holes inside plane copper). Passed JLCDFM twice because that engine is
  netlist-blind and grades each layer in 2D. Found by the plan-adversary review and
  **independently re-verified by parsing the shipped gerbers** (on preamp: vias 48/61 + 57/61
  covered, as expected for different-net-only; plated holes ≈ 0/20). Design intent confirms it
  is unintentional: `edge-connector.tsx` adds parallel bonding vias precisely *because* plated
  holes cannot reach inner layers in tscircuit's model. Pre-fix artifacts snapshotted as the
  regression corpus. **Fix landed** (see F0 postmortem); round-3 re-verify pending.

### F0 postmortem

**What it was:** the shipped inner-plane gerbers (In1_Cu = GND, In2_Cu = HT) had no clearance
void at any plated through-hole, so the plane copper flooded over every THT barrel, shorting
GND to HT and grounding every through-hole signal on all five boards. As exported, the boards
were dead.

**Why it survived two JLCDFM rounds and every internal gate:** JLCDFM graded the boards
clean / warnings-only because it is netlist-blind and per-layer 2D: it never asks whether a
barrel that is copper on In1 *and* In2 belongs to one net. The internal gates missed it for a
different reason: they read *pre-CAM design intent* (where a plane is a pour that logically
excludes other nets), not the *emitted gerber* (where the raster floods the hole). Worse, the
`check:copper` prototype had explicitly codified hole-in-pour contact as *safe* ("fab
guarantees antipads from the netlist"), an assumption that is false for gerber-driven fab, and
that on 4 boards had silently exempted ~83 true positives while reporting "0 false positives."

**The two-sided fix:** (1) a CAM carve: `normalize-pours.ts` subtracts an antipad (hole outer
+ JLC clearance, circle or stadium) from the inner-plane pour breps at every plated hole, so
the emitted raster is truthful; (2) an artifact assertion: `export:gerbers --check` parses the
emitted In1/In2 gerbers and fails unless a clear region exists at every plated-hole coordinate
inside plane copper, and `check:copper` (run over the Layer-0 `fab.circuit.json`) now inverts
the prototype's rule: plated-hole×pour contact is a **short** unless same-net.

**The lesson:** *"antipads verified" must mean vias AND plated holes.* A
via-only antipad check is a false all-clear, and any DFM gate that reads design intent instead
of the emitted artifact cannot catch a rasterisation-stage short.
