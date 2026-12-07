# Stock return 2: build record, 7 December 2026

The plan `.claude/plans/stock-return-vias-2026-12.md` is built on the branch `stock-return-vias-build` from `main` at `28cd90a2` and merged into `main` at `3785a647`, with its fixes through `36ede80b`. No board's source drills two vias at one point, and the export fails if two coincide. The shipped geometry is unchanged. Nothing is pushed, filed upstream or cut to the public repository.

## What each step became

| Plan step | Commit | Result |
|---|---|---|
| 1. Merge `stock-return-vias` | `3785a647` | Merged as tested by the lane. The conflict in `upstream/README.md` was resolved by deleting the row "Two vias at one point" |
| 2. Fixes from the plan's refute | `0d89a33b`, `36ede80b` | All five. The README sentence is the plan's wording, which George chose on 7 December |
| 3. Fingerprint set | `2129d9f7` | Set `stacked-vias-2026-12-07` recorded from the final zips. CI, the canary, the README's check and `resources/dfm/fab-comparison-2026-11-30.md` compare against it |
| 4. Design rule | `31524398` | One bullet in `.claude/rules/tscircuit-design.md` |
| 5. Records | this commit | The project record, the 6 December watch list and the tracker's candidate S1 |

## Changes the plan did not name

- **The selftest reads the conflict's text.** A fixture's `expect.json` can give `conflictMatches`, and the three coincident-via fixtures do. Without it the fixture for an unresolved net could not show that its message says "possible short", and the build review found that the different-net and same-net fixtures passed with their rule removed (`cce4bd29`). Each now fails when its rule goes.
- **The registry has 137 classes.** `coincident-drills-unresolvable-net` is back beside `coincident-vias-same-net`, and the census moved from 136.
- **The different-net message names its nets too**, by the same lookup as the same-net message.
- **The drill pass's header gives the reason an exact pair fails.** With a second via declared at R12 pin 2, the preamplifier's drill file still held one hit there, and F_Cu, B_Cu, In1_Cu and In2_Cu each held one more flash at that point than the clean build. So an exactly coincident pair drills once and is flashed twice on every copper layer. The header also says how a via's net is resolved, which it had described wrongly since before this build.
- **`DrillStats.kept` is gone.** Nothing read it.

## Gates

| Gate | Tree | Result |
|---|---|---|
| Full `check:fab`, run alone | `main` at `28cd90a2` | Every stage passes except `check:bom`: 4 hard on stock (F1 C3204125, C1 and C51 C6049896, U2 C22456640) |
| Full `check:fab`, run alone | `2129d9f7` | The same in every gate's status, hard count and soft count, and the same four parts in `check:bom`. The selftest runs 67 checks in place of 66 |
| Geometry against zips built from `main` (`scripts/fabgeomdiff.py`) | `2129d9f7` | 66 of 66 layers at XOR 0.0000 mm²; no hole added, removed, moved or changed in size. The zips built from `main` are identical in content to set `stock-return-2026-12` |
| Assembly files against `main`'s | `2129d9f7` | `panel-bom.csv`, `panel-cpl.csv` and `panel-hand-solder.csv` byte-identical |
| Break one | `2129d9f7` | A second via declared at the end of `R12.pin2--R3.pin2` failed the export: "2 vias coincide at (-24.660, -13.275) (net VGND): declare the via on one trace only". Restored, rebuilt and re-exported: 6 artefacts content-fresh and identical to the set |
| Each fixture without its rule | `cce4bd29` | With the different-net branch removed, `coincident-drills-diffnet` fails the selftest; with the name lookup removed, `coincident-vias-same-net` fails |
| Unit tests, typecheck, snapshots, selftest, registry | `cce4bd29` | 811 pass; clean; all match; 67 of 67; 137 classes, 54 of 54 fixture directories |
| The stitch-via generator after the `seenPorts` fix | `0d89a33b` | `bun run build` left all five generated files unchanged |

## Reviews

- **Plan refute** (`plan-refute.md`): pass. Its findings are plan step 2.
- **Build review** (`build-review.md`, at `2129d9f7`): pass, with four findings and two cuts. Fix pass `cce4bd29`.
- **Check of the fix pass** (`cce4bd29`, and the README sentence `36ede80b` against the chosen wording): pass, by a fresh reviewer briefed with the findings and the diff. All four findings and both cuts are closed.

## Watch list

Each item is verified at the cite. None changes shipped copper.

| Item | Cite | Fix | Trigger |
|---|---|---|---|
| The rule that drops a same-net via inside a plated hole has no fixture or test, and drops no via on any board | `plan-refute.md`, "Could be cut"; `scripts/lib/normalize-drills.ts`, rule 3 | About 10 lines for a fixture, or the rule becomes a conflict | Next edit to `normalize-drills.ts` |
| The stitch-via skip compares net and position only. A trace via that did not span all four layers, or had a smaller pad than the stitch via it replaces, would be accepted. Every via on all five boards spans four layers with a 0.55 mm pad | `plan-refute.md` finding 4b; `scripts/sync-stitch-vias.ts`, `traceDrillsSameNetAt` | A few lines | The first blind or buried via, or a stitch pad override at a trace via |
| `pcbPaths` is not on tscircuit's docs site. 14 traces use it | `README.md`, "Every trace is drawn in the source"; props 0.0.746 | None here; the check and the snapshots fail if an upgrade changes what it appends | Each tscircuit upgrade |
