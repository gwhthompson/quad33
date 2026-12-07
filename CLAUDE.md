# Quad 33

New circuit cards for George's 1969 Quad 33 control unit, serial 6264, written in TypeScript with tscircuit. They plug into Quad's sockets behind the original controls.

Use the `/boards` skill for board work. For placement, dimension, overlap, or visual-review questions on a built board, the `tscircuit` MCP (`tscircuit_describe_board` / `_component` / `_group` / `_net` / `_pour` / `_region`, `tscircuit_render_board`) is the authoritative source; query it before reading coordinates off a `.tsx` file or rebuilding SVGs. External docs: https://docs.tscircuit.com/llms.txt.

## Sources

1. `simulation/original/TONE.cir` is George's own iCircuit tracing of the full Quad 33 circuit, and the first source for full-circuit topology and inter-board wiring. Known export artefacts: tapped inductor self-loops (L1/L2, C13/C14), simplified transistor models (BF=109/100), some broken node connections in the switching section. R15/R16 (M12029 filter board) hang off the Cancel contacts with no earth; in the unit both are earthed there (Quad's drawing shows the earth on the right channel only), confirmed by the 25 Sep 2026 bench.
2. `boards/tscircuit/*.circuit.tsx` are the current boards. Verify them against the netlists and against Quad's documents.

Quad's service documents, the vendor datasheets and the book extracts that the boards were checked against are kept in the private working repository and are not published.

## Serial 6264

- **Built in 1969:** Quad's production history table puts serial 5630 at 1969 and 11900 at 1970, and the service manual's "March 1974 (Serial No. 41,000 approx)" shows each figure is the serial at about the start of its year. 1967 is the 33's launch year, so "the 1967 Quad 33" names the design. Older notes that call the unit or its parts "1966" are wrong.
- **Earlier switching** (before serial 7500): no 2-channel mono switching for Radio 2 or Tape Replay.
- **C200 to C203 are .33uF:** all four are the original value (C202/C203 were later increased to .68uF).
- **DC switching output present:** MR503, R502, C503 and C504 are included (removed at serial 80,000).
- **DIN pin assignments:** pin 2 earth, pin 3 left, pin 5 right (after serial 1225).
- **Original edge connectors** (changed at serial 21,913 and 41,000).
- **Chassis height limits** (measured by George on 2026-09-04): every part, substitute and mated connector stays under these. Preamp card 16 mm, amp cards 26 mm, tape and disc adaptors 13 mm, all above the card's component face. PSU 42 mm in total from the cage floor; the board stands on four 9.5 mm supports on a 2 mm steel sheet laid on that floor, so its top is at 13.1 mm and 28.9 mm is clear above it.

## Value differences: supplement against the later service manual

The later service manual shows component substitutions that do not apply to serial 6264:

| Component | Supplement (correct) | Later manual (wrong for 6264) |
|-----------|---------------------|-------------------------------|
| C500, C501 | 640uF 16V | 1000uF 25V |
| C300, C303, C307, C308 | 25uF 25V | 22uF 40V |
| C311, C312 | 50uF 12V | 47uF 16V |
| C313 | 100uF 12V | 100uF 16V |
| C401 | 2uF 25V | 2.2uF 63V |
| C405 | 50uF 12V | 47uF 16V |
| C406 | 12uF 50V | 10uF 63V |
| C103, C104 | .029uF | .022uF |

## Build and tools

- **tscircuit:** use the `/boards` skill. It runs on bun, not npm. Rebuild one board with `bun run build:board <name>`, or every board with `bun run build`; both go through `scripts/build-board.ts`, which writes the build manifests the staleness gate certifies. A raw `tscircuit-cli build` writes none, so the gate refuses its outputs. Then query the `tscircuit` MCP rather than exporting SVGs.
- **DRC:** board-level `routingDisabled` also switches off core's routing DRC tier at build (`@tscircuit/core` 0.0.2491), so `bun run build` checks none of the hand-drawn copper; `bun run check:routing` runs that tier on the built boards. `bun run dev` evaluates with the core bundled in the `tscircuit` package, which can differ from the project's core pin; on 30 Nov 2026 its copper and warnings matched the build on all five boards. Trust a DRC warning George reports from either.
- **No board is autorouted:** every board sets board-level `routingDisabled` and draws each net as explicit hand-routed traces, and `connections` only declare the netlist. A new board does the same.
- **Decoupling distance and trace length:** `check:layout` grades each `decoupling-distance` rule in `resources/datasheets/requirements/*.yaml`, pad edge to pad edge, one cited limit per decoupled supply pin; bulk capacitors and feed traces carry none. `check:routing` grades a `maxLength` authored on a `<trace>`, with nothing passed over. Core puts a 1 mm limit on every trace of a capacitor that is wired port to port from a supply pin to ground, so no board wires one that way: a trace from a decoupling capacitor to a supply pin ends on the supply's net, with its copper drawn as one `pcbPaths` path from pad to pad, so core's automatic 1 mm limit never applies. Builds make no stock lookups (`tscircuit.config.ts`, `checkAvailability: false`); `check:bom` is the stock gate. Builds still fetch each part's supplier footprint over the network and write the comparison into `circuit.json` as warnings; on 30 Nov 2026 those warnings carried fresh ids, so two builds of one source were not byte-identical. `scripts/lib/package-land.ts` reads those warnings, so the parts engine stays on.
- **tscircuit version:** every tscircuit-family package is declared at exactly the version the installed `tscircuit` release names in its own `package.json`, with no `overrides` and no `bun patch`. To upgrade, set `tscircuit` and each family package to the new release's versions (`scripts/sync-tscircuit-pins.ts`). Three are declared only to fix the top-level copy: `@tscircuit/math-utils`, which the gerber writer (0.0.126) imports without declaring it as a dependency, `@tscircuit/circuit-json-util`, which the writer declares as a peer dependency, and `@tscircuit/alphabet`, whose glyphs the silk CAM and the panel rail silk measure text with (0.0.27 redraws lowercase `i` and `l` against the installed 0.0.25). `circuit-json-to-gerber` is not in the umbrella and moves on its own.
- **Upstream:** nothing is pushed, filed or published upstream without George's approval.
- **Gerber export:** `bun run export:gerbers` writes JLC-ready `dist/fab/<board>.zip` (gerbers including `In1_Cu`/`In2_Cu`, plus Excellon drills) for all five boards and the production panel, with the stock standalone `circuit-json-to-gerber` 0.0.126. Its `--check` mode (run by `check:fab`'s `gerber-inner-cu` gate) asserts that inner copper is present and non-empty on 4-layer boards.
- **Production panel:** one JLC panel is one full set: two amplifier cards, preamp, tape, disc and PSU (6 instances, 5 designs), tab-routed with mouse-bites, 193.7×215.5 mm, 7 mm rails, with fiducials, tooling holes and the order-number marker on the rails. The spec is `boards/tscircuit/panel-spec.ts`. `scripts/build-panel.ts` merges the six verified per-board circuit JSONs (id-prefix and translate). It is not a native `<panel>` build: on core 0.0.2491 a native panel leaves an edge-anchored J1 and an outlined pour in each card's own frame, adds the board offset twice to a group placed with `calc(board.minX ...)`, and refuses `<paneltab>` on outlines that are not rectangles, and the stock writer draws only the panel rectangle in Edge_Cuts. Merging makes the panel geometry the verified content by construction. The `scripts/lib/panelize.ts` CAM pass draws channels, bites, fiducials and rail silk into the shipped gerbers. `bun run export:assembly` emits the JLC assembly files (`panel-bom.csv`, `panel-cpl.csv` and `panel-hand-solder.csv`, with instance-prefixed designators such as A1R5 and PRC12). `check:panel` (`check:fab` stage 3) proves per-instance geometric equivalence against the standalone builds, exact Edge_Cuts, NPTH and fiducial bytes, and BOM/CPL consistency. Order settings (locked 2026-07-08): Panel by Customer, Different Design = 5, Standard PCBA, ENIG, no-chamfer fingers.
- **Board viewer:** `bun run viewer` (port 5179) shows the Node-side `build:board` output, which is exactly what the MCP, the gates and the fab export read. It reruns that build, stitch-via resync included, on every `boards/tscircuit/*.tsx` save, and its fab view shows the shipped gerbers. `bun run dev` (`tsci dev`) evaluates the source in the browser and rendered the same copper on all five boards on 30 Nov 2026, but it does not resync stitch vias or write `dist/`; it has the PCB drag editor that the read-only viewer lacks. See `scripts/board-viewer/README.md`.
- **Renders are not gated, and snapshots are gated only in CI:** regenerate both after any round of board-source changes. Nothing fails locally when they go stale, and CI's `bun run snapshot` fails when a board's PCB or schematic drawing differs from its snapshot. `bun run render:all` rebuilds the full `dist/renders/` set (per board: the design view from `dist/boards/`, the as-fabricated view from `dist/fab/<b>/fab.circuit.json`, and the schematic; plus `panel-fab`) from existing build outputs, and never rebuilds a board. `scripts/render-schematic.ts` uses the stacked-sheets converter (the plain one renders one chosen sheet). `bun run snapshot:update` refreshes `boards/tscircuit/__snapshots__/`. `dist/` is gitignored.
- **Edge-connector pins are asymmetric,** so the left and right channels cannot have matched trace lengths. On the shipped (mirrored) preamplifier the finger X coordinates are A1=−28.99 (CH2_OUT), A2=−23.91 (CH1_OUT), A4=−13.75 (CH1_IN), A6=+1.49 (CH2_IN), A8=+11.65 (HT), in world mm, with J1's centre at x=−8.67 and A5=−3.59=GND (verified through the tscircuit MCP and `dist/fab/preamplifier`). The earlier figures (A1=+11.65 to A8=−28.99) were from before the mirror: `mirrored` was added to J1 on 2026-07-09 to match the original M12019 card and the chassis socket (`boards/tscircuit/outlines.ts`), flipping every finger about x=−8.67. Do not correct the shipped coordinates back to the pre-mirror set.
- **SPICE:** use the `/simulation` skill. External ngspice `.cir` files are the authoritative validation; each board has a comment pointing to its deck, run with `ngspice -b <file>.cir`. The rule `.claude/rules/spice-references.md` loads when a deck or a SPICE script is edited.
- **tscircuit's in-tool simulation (`@tscircuit/core` 0.0.2491):**
  - The `<opamp>` primitive carries a built-in model (`simulation_op_amp`). A `<chip>` import is simulated only when it carries a SPICE subcircuit through `spiceModel` or `<spicemodel>`, and none of `imports/` (OPA2210IDRGR and the rest) does.
  - RIAA frequency-response validation stays in the external `simulation/spice/*.cir` files, by this project's choice. `<analogsimulation>` takes only `spice_transient_analysis`; core also has `<analogacsweepsimulation>` for an AC sweep.
  - On `spicey` 0.0.14, the default engine, a feedback stage built on the GENERIC_OPAMP model fails with "Singular matrix"; ngspice solves the same netlist.
  - `spicey` (JS) is the default engine; `ngspice` needs platform config registration.
  - `tsci export <file> -f spice -o out.cir` dumps the generated netlist for debugging.
- **Part swaps:** the gate inputs keyed by MPN or C-number follow every part swap: `scripts/lib/normalize-paste.ts` (rule 6), `scripts/check-bom.ts` LCSC_OVERRIDES, `resources/datasheets/requirements/<part>.yaml` mpn and lcsc, and the `boards/tscircuit/pin-requirements.ts` manifest (which fails closed). Live stock is a `jlcpcb.com …/selectSmtComponentList` POST per C-number, never the MCP or yaqwsx cache.
- **Before any upload:** `bun run check:upload-fresh` must report every artefact content-fresh.
- **Single supply:** single-supply topology is permanently locked.
- **Layout rules:** the ten layout essentials are rules 1 to 10 of `.claude/rules/tscircuit-design.md`, which loads whenever a board or import file is edited.
