# Build review: stock return 2 (`stock-return-vias-build`, head `2129d9f7` on `28cd90a2`)

## Verdict: pass

Steps 1 to 4 of `.claude/plans/stock-return-vias-2026-12.md` are done, and done as the plan states, with nothing beyond them in the commits. The shipped geometry is unchanged against zips built from `main`, the new fingerprint set matches the export, and every factual sentence in the new fab-comparison section checks out. One finding is worth fixing before the merge to `main`. It is a test-coverage gap introduced by the lane: the different-net fixture no longer guards the different-net rule. The rest are wording.

## Findings, ranked

### 1. `coincident-drills-diffnet` no longer guards the rule it is registered for

- Where: `fixtures/dfm/coincident-drills-diffnet/expect.json:7-9` (no `conflictMatches`); the rule is `scripts/lib/normalize-drills.ts:138-141`.
- Cause: since the lane's `21c4e73a`, every via-only group fails with "declare the via on one trace only". The fixture's defect is a via-only pair of two nets. If the different-net branch is removed, that pair still produces one conflict, so the fixture still passes. On `main` the same pair would have been merged silently, so the fixture did guard the rule there.
- What I ran: I changed line 138 to `if (false && nets.size > 1)`. `bun run check:gates-selftest` then reported 67 passed, 0 failed, including `coincident-drills-diffnet`.
- Concrete failing case under that change: a plated hole with two vias of different nets (HT and GND injected at a preamplifier plated hole in the built `circuit.json`). It returned 0 conflicts and dropped both vias (`dropped=2`). With the branch in place, it fails as "DIFFERENT-NET drills coincide ... HT vs GND, a manufactured short".
- Why it matters: rule 2 in the header ("vias of different nets in a plated hole: conflict") now has no fixture that fails without it. The refute checked this fixture's message but not whether it fails with the rule removed.

### 2. The same-net fixture says the message names the net, and nothing checks it

- Where: `fixtures/dfm/coincident-vias-same-net/expect.json:5` ("the export fails naming the point and the net").
- What I ran: I replaced `netName` at `normalize-drills.ts:82` with the identity function. The selftest still passed 67/67. In the fixture, the message would then say `net NA` in place of `NETA`. On a board it would say a port id, which is the fault the plan's step 2 fixed.
- The fix itself works on the real builds. Injected pairs read `net VGND` (preamplifier, trace vias), `net HT_RAW` (power supply), `net GND` (panel, ids prefixed `PR__` and `TA__`), and `net GND` for a via whose net is carried only on `pcb_trace_id = source_net_*`.

### 3. The header's reason for the check does not cover the pair the boards actually had

- Where: `scripts/lib/normalize-drills.ts:8-9`. It reads: "The writer drops a second via drill only at exactly the same position, hole and span, so a pair inside the tolerance drills twice".
- The first clause is true. Writer 0.0.126 keys on `[x, y, hole_diameter]` plus span (`node_modules/circuit-json-to-gerber/dist/chunk-2NLRQ7OT.js:401`, `:456-468`).
- The second clause is untrue for an exactly coincident pair, which is inside the tolerance, and which is what two traces declaring one via produce: that pair drills once.
- The header gives no reason left for failing an exact pair. The remaining harm is the second copper draw: the old preamplifier F_Cu carried a duplicate stub and two slivers that this build removed.
- The plan asked for the sentence to say that the double drill holds only for a pair that is not exactly coincident.

### 4. The header's net-resolution line describes something the code does not do (this predates the build)

- Where: `normalize-drills.ts:14-15` says the net is resolved through `source_trace.connected_source_net_ids`.
- The code keys a trace via by the union-find root of the source trace's first port or net (`:70-75`, `:89-92`), because port-to-port traces carry no net ids. Its own comment at `:42-46` says so.

## Stale text left behind, outside this build's step 1 to 4 scope

- `resources/project-state.md:11` still says CI, the canary and the README compare against `stock-return-2026-12`. This is for step 5.
- `README.md:87` (`pcbPath` only) is step 2's held wording, as the brief says.
- `scripts/build-panel.ts:49-50` calls normalize-drills idempotent "by explicit dedup predicate". That is still loosely true of the plated-hole drop, and I do not count it as a finding.

## Could be cut

- `DrillStats.kept` (`normalize-drills.ts:26`, `:163`) is written and never read anywhere in `scripts/`.
- `notes=` in the selftest's `normalizeDrills` detail line (`scripts/check-gates-selftest.ts:171`). Since `clean.minNotes` went, no fixture produces or reads notes.

## Checked and sound

- **Plan steps.** Steps 1 to 4 are present and complete:
  - the six lane commits are reachable from the merge;
  - `0d89a33b` holds four of step 2's five fixes, and the fifth (README line 87) is held as the brief says;
  - `31524398` holds step 4;
  - `2129d9f7` holds step 3.
  - Post-merge diffstat: no board source, generated file or snapshot changed after the merge.
- **The merge.** `git show --cc 3785a647` shows no hand resolution. Against `main`, `upstream/README.md` differs only by the deleted row "Two vias at one point", as the plan says.
- **Stitch-via generator.**
  - `seenPorts.add` is back after the `dropPads` return and before the new skip, the same position as on `main` (`scripts/sync-stitch-vias.ts:607-611`).
  - Running the generator for all five boards left every generated file unchanged.
  - Stitch vias in the built JSON carry `source_net_id` and no `pcb_trace_id`, so the skip cannot match a stitch via against itself.
- **Drill check messages.** All three messages fire correctly on all five boards and the merged panel, which carries `<INST>__` ids. Different-net pairs inside a plated hole fail on every board.
- **Fixtures.**
  - The null-net fixture fails for "possible short", and would fail if that branch went.
  - The same-net fixture would fail if the via-only conflict went: the group would fall through to the plated-hole drop and lose both vias.
  - No fixture uses `minNotes`.
  - `check:gates-selftest` 67/0/0. `check:defect-registry` 137 classes, 54/54 fixture dirs, 31/31 consumers.
- **Fingerprint set `stacked-vias-2026-12-07`.**
  - The compare reports 6 identical.
  - The baseline zips are identical in content to `stock-return-2026-12`.
  - The set differs from that set in exactly the 15 members named.
  - CI, the canary, the README and the fab comparison all point at the new set, and the file holds seven sets.
- **New fab-comparison section.** I checked each sentence against the unzipped files:
  - `fabgeomdiff` gives XOR 0.0000 mm² on every layer of all six zips, and no hole added, removed, moved or resized.
  - The amplifier, tape and disc zips are equal in content.
  - Sorted line sets of the drill files, the inner copper and all four power supply copper files are equal apart from the date line.
  - The preamplifier F_Cu loses 9 lines: three aperture selects, the 0.1 mm stub at (1.407, 21.35 to 21.45), and two slivers of about 0.0004 mm.
  - The preamplifier B_Cu swaps D01 and D02 at four endpoints, which is two runs reversed.
  - The panel F_Cu and B_Cu show the same pattern.
- **Design-rule bullet.** Every statement is true on core 0.0.2491:
  - pcbPath and pcbPaths each insert a `pcb_via` per via route point (`node_modules/@tscircuit/core/dist/index.js:6055-6077`, `:6452-6474`);
  - pcbPath appends the other port on `currentLayer` (`:6420-6429`);
  - two vias within 0.05 mm fail the export.
- **ADR-039.** Lines 25-26 are corrected as the plan asks.
- **Other gates.** `bun run typecheck` passes; `bun run test` 811 tests across 31 files; `bun run snapshot` all match.

## Not checked

- The full `check:fab`, `check:routing`, `check:drc` and the step 1 break test. The refute ran them on the lane, and no board source changed after the merge.
- Whether copper ERC catches a via of one net dropped inside a plated hole of another net. Rule 3 does not compare the hole's net (header line 16). This predates the build.
- The assembly CSVs against `main`'s.
- The two uncommitted record files, as the brief says.

## Worktree state at the end

I mutated `scripts/lib/normalize-drills.ts` twice and restored it each time with `git checkout`. I rebuilt and re-exported nothing. At the end:

- `git status --short` shows only the two record files and this report;
- `bun run check:upload-fresh` reports 6 artefacts content-fresh;
- the fingerprint compare against `stacked-vias-2026-12-07` reports 6 identical.
