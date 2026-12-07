# Stacked vias out at source, and two paste unit tests

Branch `stock-return-vias` on `ef0b97e8`, 7 Dec 2026.

## Verdict

The sources no longer produce two vias at one point on any board, so the export's via merge had nothing left to do and is now an assertion that fails the export and names the point. The power supply's pair went from the stitch-via generator, which now skips a pad that a trace of the same net already drills at that point. The preamplifier's three went with stock props: at each shared junction one trace declares the via and the other is a `pcbPaths` run that ends there on the bottom. The shipped geometry is unchanged: XOR 0.0000 mm² on every layer of all six zips, and every drill file holds the same holes.

## Test 1: pairs before the change

Counted as `pcb_via` elements at equal x, y in `dist/boards/tscircuit/<board>/circuit.json` after `bun run build` at `ef0b97e8`, and confirmed by the export log's drill notes.

| Board | Vias | Coincident groups | Where |
|---|---:|---:|---|
| amplifier | 49 | 0 | |
| preamplifier | 55 | 3 | U3 OUTA (-1.407, 22.950), U3 IN2_POS (1.407, 21.350), R12 pin 2 (-24.660, -13.275), each two trace vias on VGND |
| power supply | 24 | 2 | U1 IN1 (39.200, 9.468) and U1 EN (40.500, 9.468), each a stitch via on HT_RAW and a via of the EN-to-IN1 trace |
| tape adaptor | 91 | 0 | |
| disc adaptor | 8 | 0 | |

The export dropped 3 and 2 duplicate vias and 0 vias inside plated holes on every board.

## Test 2: power supply

`scripts/sync-stitch-vias.ts` now reads each trace's `pcb_via` and its source trace's union-find root, and `harvestPad` returns before emitting a stitch via when a trace via of the same net lies within `COINCIDENT_DRILL_TOL_MM` (0.05 mm, now exported from `normalize-drills.ts`) of the stitch point. No board name is involved. After `bun run build:board power-supply` the generated file lost exactly the `U1.IN1` and `U1.EN` rows, and the board has 22 vias with no pair. Running the generator against the other four builds left their generated files unchanged.

The two stitch vias and the trace vias had the same 0.55 mm pad and 0.2 mm hole, and the merge had kept the stitch via, so the kept via is now the trace's, at the same point.

## Test 3: preamplifier

Core 0.0.2491 inserts one `pcb_via` for every route point of type via, per trace (`node_modules/@tscircuit/core/dist/index.js:6055-6077` for `pcbPaths`, `:6452-6474` for `pcbPath`). A `pcbPath` point has no layer field and accepts `fromLayer` and `toLayer` only with `via: true` (props `:1765-1787`), and `pcbPath` starts its route at the anchor port on the port's first layer and appends the other port on the layer the route arrives on (`:6327-6437`). So a `pcbPath` run cannot arrive on the bottom at another trace's via without either declaring its own via or adding a bottom stub to the pad. `pcbPaths` appends nothing (`getRouteForPcbPath`, `:5871-5957`): each path is exactly its points, a port selector becomes a wire at the pad, and the starting layer is the first selector's.

The form used, in each case keeping the frame of the trace's `from` port:

- `U3.OUTA--U3.IN2_POS` keeps its OUTA via and ends on the bottom at (1.407, -0.85), where `U3.IN2_POS--C53.pin2` already drills. Its top stub from that via to pin 5 duplicated the right arm's stub, same 0.4 mm width, and is gone.
- `U3.OUTA--C8.pin2` starts at `.C8 > .pin2`, drops through its own via there and ends on the bottom at the OUTA via.
- `R12.pin2--R3.pin2` starts at `.R3 > .pin2`, drops through its own via there and ends on the bottom at the R12 pin 2 via, which `R12.pin2--C3.pin2` drills.

One trace carrying both runs in `pcbPaths` was not used: the two runs are separate source connections, and merging them would change the netlist. The board's comments now say how a shared via is authored. After the rebuild the preamplifier has 52 vias, no pair and no error element, and the five routes are the old routes with the duplicate via and stub removed and two runs written from their other end.

## Test 4: the assertion

`normalizeDrills` now reports a conflict for any group of vias with no plated hole ("N vias coincide at (x, y) (net ...): declare the via on one trace only"), and the export already fails on any conflict. Different-net groups keep their "manufactured short" message. Vias of one net inside a plated hole are still dropped (0 on every board at baseline and after). Removed as dead: the keep-the-largest-pad merge, `droppedDuplicateVias`, the null-net fail-closed branch for via-only groups (every via-only group now fails), and each hole's unused drill and pad sizes. `export-gerbers.ts` prints the plated-hole line only when it has something to say.

Fixtures and registry: `coincident-drills-diffnet` keeps its defect, and its clean twin is now two same-net vias 1 mm apart. `coincident-drills-nullnet` became `coincident-vias-same-net`: its defect is a same-net pair at one point and its clean twin two vias 1 mm apart. In `resources/dfm/defect-classes.yaml` the null-net row became `coincident-vias-same-net`, and `duplicate-stacked-drills` now names only the slot case that `normalizeExcellon` catches. The README's list of export passes and the upstream tracker's row "Two vias at one point" no longer describe a merge.

## Test 5: paste unit tests

`scripts/lib/normalize-paste.test.ts` gains "paste on a gold-finger pad fails the pass (rule 3)" and "paste on a test-point pad fails the pass (R6.0)", each a rect pad with core's paste under a J1 or a `simple_test_point` component. The same input under an ordinary part (R5) gives no failure, so each test fails if its rule goes.

## Gates

| Gate | Result |
|---|---|
| `bun run typecheck` | pass |
| `bun run test` | 811 tests across 31 files, pass |
| `check:gates-selftest` | 66 passed, 0 failed, 0 pending |
| `check:defect-registry` | 136 classes (98 gated, 38 accepted), 53/53 fixture dirs, 31/31 consumers |
| `bun run build` | exit 0, no build errors; `git diff --exit-code` clean after it |
| `export:gerbers`, `export:assembly` | exit 0; no drill line printed for any board |
| `check:routing` | 0 hard, 0 soft, 0 waived |
| `check:drc` | 5 of 5 boards pass |
| `check:connectivity`, `check:pin-connections` (365 pins), `check:crossings`, `check:octilinear` | pass |
| `check:copper` | 0 hard, 24 soft, 19 waived |
| `check:fabdfm` | 0 hard, 228 soft, 166 waived |
| `check:panel` | 0 hard, 1 soft |
| `check:gerber-erc` | 0 hard, 0 soft |
| `bun run snapshot` | matches after the update below |

`uv run scripts/fabgeomdiff.py` against the `ef0b97e8` zips: XOR 0.0000 mm² on all 11 layers of all six zips, no flash changed, and every drill file with no hole added, removed, moved or resized (amplifier 70, disc 22, power supply 47 plus 8 NPTH, preamplifier 76, tape 116 plus 4 NPTH, panel 401 plus 156 NPTH).

Members that differ in bytes beyond the creation-date lines, which every member carries: the B_Cu, F_Cu, In1_Cu, In2_Cu and plated drill members of the preamplifier, the power supply and the panel. The drill files hold the same hit lines in another order, because the kept via is now a later element. The copper members lose duplicate draws and flashes (the second via's pads and the duplicate stub) and list the remaining ones in another order. Every other member of those zips, and every member of the amplifier, tape and disc zips, differs only in its date lines.

The PCB snapshots of the power supply and the preamplifier changed, which the brief treats as copper moving. It is not: the only element changes are the five duplicate via circles gone, the duplicate top stub gone, and two bottom runs drawn from their other end; the bottom pour's 28 subpaths have the same vertices in the same order, two of them differing by about 1e-13 SVG units. The snapshots are updated in their own commit, which can be dropped if that judgement is not accepted.

Lines: 18 files, 151 added and 183 removed against `ef0b97e8`, before this record.

## What was not established

- `check:fab` in full, the SPICE gate and JLC's own DFM on these zips were not run.
- `tsci check pin_specification` was not run; no part changed.
- The panel's assembly files were exported but not compared with the baseline's beyond `check:panel`.
- Whether a fab's CAM treats the reordered drill hits any differently; Excellon hit order carries no meaning for the hole set.
