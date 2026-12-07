# Refute: `.claude/plans/stock-return-vias-2026-12.md` (branch `stock-return-vias`, head `1b88443b`)

## Verdict: pass, with one procedural gap to fix in the plan before queuing

The change does what it claims. I re-ran it in the worktree: the shipped geometry is unchanged, the five pairs are gone, the assertion fires and names the point, and the gate figures match the plan. The only thing that would change how the build runs is finding 1, which is about the merge mechanics, not about the change itself. Everything else is latent, cosmetic, or a candidate cut.

Worktree left as found: `git status --short` empty, boards rebuilt, zips and assembly re-exported, `check:upload-fresh` 6/6 content-fresh, preamplifier and panel re-diffed at XOR 0 after the restore.

## Findings, ranked

### 1. The "merge conflict" in `upstream/README.md` is really a dirty-tree refusal

`main` is `ef0b97e8` and the branch descends from it, so at commit level the merge is a fast-forward with no conflict. The rewording of the "Two vias at one point" row exists only as an uncommitted edit in the main checkout.

- I checked every file the branch touches against `git status --porcelain` in main. Only one is dirty: ` M upstream/README.md`.
- The branch adds `vias.md` beside main's untracked `resources/dfm/reviews/2026-12-07-stock-return-2/upstream-candidates.md`, so that folder causes no collision.
- With `upstream/README.md` dirty, `git merge` aborts ("Your local changes … would be overwritten"). It does not conflict.
- The plan needs to say what the build session does with that uncommitted work: commit it first as its own commit, on George's word since it is not this task's work, or stash it and re-apply it.

The plan's resolution is right in content. Main's working copy already says S1 retires "Nothing once the branch `stock-return-vias` merges". After the merge, the row is deleted and S1 says "Nothing".

### 2. The writer already drops an exactly coincident via drill, so part of the assertion's stated reason is untrue

`node_modules/circuit-json-to-gerber/dist/chunk-2NLRQ7OT.js` (0.0.126):
- `:401`: `getViaDrillLocationKey = JSON.stringify([via.x, via.y, via.hole_diameter])`
- `:456-468`: `getDrillableElements` skips a second `pcb_via` with the same key and the same span.

What I ran: I added a second via at R12 pin 2. `fab.circuit.json` then held 53 `pcb_via`, but `preamplifier-drill-L1-L4.drl` held 76 hits with no duplicate (`uniq -d` empty). The copper layers would still get a duplicate flash.

So two statements are false for exact coincidence on this writer, and true only for near-coincident pairs (the fixture's 0.01 mm offset):
- the `scripts/lib/normalize-drills.ts` header line "JLCDFM reads two hits at one point as 'plated through-hole spacing 0 mm'"
- the new fixture's description "which the fab drills twice" (`fixtures/dfm/coincident-vias-same-net/expect.json`)

This does not change the decision. Keep the assertion, because it catches the near-coincident case and the duplicate copper. Correct the two sentences, and check the upstream S1 candidate's stated effect against this.

### 3. Shortened runs: two gates catch the open, two do not

`check:connectivity` and `check:pin-connections` miss the open; `check:routing` and `check:gerber-erc` catch it.

**Test A.** The `U3.OUTA--U3.IN2_POS` run was made to end at (0.7, −0.85) instead of 1.407.
- Passed: `check:connectivity`, `check:pin-connections`, `check:drc`, `check:crossings`, `check:octilinear`, `check:layout`, `check:copper`, and the export.
- `check:routing` failed: `[pcb_trace_error] Trace [.U3 > .OUTA to .U3 > .IN2_POS] has dangling endpoint at (0.70, 21.35)`.
- `check:gerber-erc` failed: `[open] net "VGND" is split across 2 copper islands` (preamplifier and panel).

**Test B.** The R3 run was made to end at (1.3, −0.475). This isolates R3.pin2.
- `check:connectivity` and `check:pin-connections` still passed.
- `check:routing` failed: dangling endpoint at (−24.19, −12.80).
- `check:gerber-erc` failed: `R3.pin2+pcb_via_51` is a separate island.

Both failing gates are in `check:fab` and in CI. VGND is a routed star with no pour or plane (`preamplifier.circuit.tsx:1089`, `:1231`). So the net-ending trace's blind spot, where an inner plane joins the net, does not apply here.

**Watch list (pre-existing, not this branch):** `scripts/check-connectivity.ts` passes a board with a pad cut off from its net's copper, so its header claim ("every named net must be one connected component") does not hold for opens in a trace.

### 4. The stitch-via generator: two latent changes, neither triggered on any board today

The skip keys on net and position only, with no board or part names (`scripts/sync-stitch-vias.ts:530-543`). Regenerating left the amplifier, preamplifier, tape adaptor and disc adaptor files unchanged. The power supply lost exactly the `U1.IN1` and `U1.EN` rows.

**a. `seenPorts.add` moved after the skip (`:610-611`).** Before, a port's first top pad took the stitch via and the port was marked done. Now, if that first pad is skipped, a second top pad on the same port gets a new stitch via. That is an unflagged behaviour change. The one-line fix is to keep `seenPorts.add(sourcePortId)` before the skip.

**b. The skip ignores the via's span and pad size.**
- Span: every via on all five boards spans 4 layers (`jq` over `dist/boards`). Core flags a blind or buried trace via as a `pcb_trace_error` unless `allowBlindAndBuriedVias` is set (core `index.js` ~5962-6005), and it is set nowhere in `boards`, `imports` or `scripts`. `check:routing` fails on that error. Risk: low.
- Pad size: the old merge kept the larger pad. Now the trace via's pad wins silently. Both are 0.55 mm today.

### 5. Docs the plan does not list

- `resources/design-rationale/adrs/ADR-039-single-truth-pipeline.md:26` still describes `normalizeDrills` as "duplicate-drill dedupe". It is a Proposed ADR and its paste row is already stale, so this is low priority.
- `README.md:87` says each net is drawn "with `pcbPath`". Uses of `pcbPaths` go from 11 to 14 (`git grep -c "pcbPaths={"`).
- `resources/dfm/DFM_AUDIT.md:319` is a historical row and can stay.
- No rule, skill or `CLAUDE.md` file describes the merge.

### 6. Coverage and message details

- The null-net fixture is deleted, and no fixture now covers a via-only group with an unresolved net. The code still fails it, but with "declare the via on one trace only", which hides that it could be a short.
- The conflict message names the union-find root, not the net: `(net source_port_138)` where the net is VGND.
- When the export fails, it still writes the zip. Exit 1 is the guard. This is pre-existing behaviour.
- Both fixtures fail for the reasons their `expect.json` names, run directly through `normalizeDrills`:
  - diffnet defect: "DIFFERENT-NET drills coincide … a manufactured short"
  - same-net defect: "2 vias coincide at (5.000, 5.000) (net NA)"
  - both clean twins: 0 conflicts
- `check:gates-selftest`: 66/0/0. `check:defect-registry`: 136 classes, 53/53 fixture dirs.

### 7. Facts checked

Each of these matches the plan:
- 6 commits.
- 811 tests across 31 files. Typecheck passes. All 10 snapshots match.
- `check:routing` 0/0/0, `check:drc` 5/5, `check:connectivity`, `check:pin-connections` (365 pins), `check:crossings` and `check:octilinear` pass.
- `check:copper` 0/24/19, `check:fabdfm` 0/228/166, `check:panel` 0/1, `check:gerber-erc` 0/0.
- `fabgeomdiff`: all 66 layer comparisons at XOR 0.0000 mm². Holes unchanged: amplifier 70, disc 22, power supply 47+8, preamplifier 76, tape 116+4, panel 401+156.
- `panel-bom.csv`, `panel-cpl.csv` and `panel-hand-solder.csv` are byte-identical to main's `dist/fab/panel`. FAB-NOTES are identical.
- The fingerprint compare fails on exactly the preamplifier, power supply and panel (B_Cu, F_Cu, In1, In2, drill).
- The baseline zips are identical in content to set `stock-return-2026-12`.
- The pcbPath and pcbPaths claim is true on core 0.0.2491:
  - pcbPath appends the other port on `currentLayer` (`index.js:6420-6429`).
  - `getRouteForPcbPath` returns only its points (`:5871-5957`).
- Props is at 0.0.746, and there are 11 `pcbPaths` uses at `ef0b97e8`.
- Independent element compare on the preamplifier, before against after:
  - `source_trace` 237/237, `pcb_trace` 90/90, 0 error elements, same names.
  - Segments are identical except two removed: the duplicate top stub (1.407, 21.35)–(1.407, 21.45), w0.4, whose twin on the right arm remains, and a 0.0004 mm sliver.
  - Three vias removed at the junctions. The C8 and R3 vias differ only in layer order.
  - At each junction, the new run's last point is a bottom wire at the other trace's via centre, at w0.4.

Inexact (detail only):
- "151 added and 183 removed" is the whole branch less the record (18 files). `normalize-drills.ts` alone is +28/−78. The plan puts the figure under the drill bullet.
- The evidence says the copper members "lose … the second via's pads". They do not, because the old merge ran before the writer. As sorted line multisets, every power supply member and the preamplifier and panel B_Cu, In1 and In2 are equal. Only F_Cu loses 9 lines (the stub and the sliver). B_Cu changes the draw direction of 4 runs.
- The plan's gate compares against "the zips of set `stock-return-2026-12`". Those zips live only in a session scratchpad, so the plan should say to build them from `ef0b97e8`.

Step 2 is complete for what CI compares. It edits the same five files that `19c00e42` did, and the canary's geometry step compares the pinned build, not a recorded set.

## Could be cut

- The rule that drops a same-net via inside a plated hole (`normalize-drills.ts` rule 3). It dropped 0 vias on every board before and after, and no fixture or test covers it. Turning it into a conflict would make the pass a pure assertion.
- The two paste unit tests are unrelated scope. They are harmless and the earlier review asked for them, so keep them, but they could ship on their own.
