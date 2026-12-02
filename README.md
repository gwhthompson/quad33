# Quad 33

[![CI](https://github.com/gwhthompson/quad33/actions/workflows/ci.yml/badge.svg)](https://github.com/gwhthompson/quad33/actions/workflows/ci.yml)
[![Canary](https://github.com/gwhthompson/quad33/actions/workflows/canary.yml/badge.svg)](https://github.com/gwhthompson/quad33/actions/workflows/canary.yml)

New circuit cards for my 1969 Quad 33, written in TypeScript with [tscircuit](https://tscircuit.com). The Quad 33 is a control unit, the box of knobs between the record player and the power amplifier, and Quad launched it in 1967. Mine is serial 6264, and the new cards plug into Quad's sockets behind the original controls.

I designed them with an AI model and had them made in one order, with no prototype. They worked first time. On 25 October 2026, with the redesigned amplifier cards fitted, the response from the Disc input to the output socket was within 0.21 dB of the record curve from 30 Hz to 20 kHz, less than half of the 0.5 dB Quad allowed.

<p>
  <img src="resources/readme/amplifier-1969.webp" width="49%" alt="Quad's amplifier card M12017, made in 1969, with its resistors and capacitors standing on a brown board">
  <img src="resources/readme/amplifier-2026.webp" width="49%" alt="The new amplifier card M12017, issue 2, made in 2026: a green board with surface-mount parts, lettered GT ISS.2 2026">
</p>

Quad's amplifier card from 1969, and the second issue of the card that replaces it.

The story of the build, with its measurements, is at **https://quad.gwht.uk**.

## The boards

There are six cards in five designs. The two amplifier cards are the same design.

| Card | What it does | |
|---|---|---|
| **Amplifier M12017**, fitted twice<br>[`amplifier.circuit.tsx`](boards/tscircuit/amplifier.circuit.tsx) | Gain stage, tone stage, high-pass filter and output mute, one card for each channel | <img src="resources/readme/amplifier.webp" width="150" alt="The amplifier card as tscircuit draws it"> |
| **Preamplifier M12019**<br>[`preamplifier.circuit.tsx`](boards/tscircuit/preamplifier.circuit.tsx) | The disc stage: RIAA equalisation (the standard record curve) and a subsonic filter, on an OPA2210 | <img src="resources/readme/preamplifier.webp" width="150" alt="The preamplifier card as tscircuit draws it"> |
| **Disc adaptor M12021**<br>[`disc-adapter.circuit.tsx`](boards/tscircuit/disc-adapter.circuit.tsx) | No active parts. It carries the cartridge to the preamplifier, and the preamplifier's output on to the selector keys | <img src="resources/readme/disc-adapter.webp" width="150" alt="The disc adaptor card as tscircuit draws it"> |
| **Tape adaptor M12027**<br>[`tape-adapter.circuit.tsx`](boards/tscircuit/tape-adapter.circuit.tsx)<br>[`streamer.tsx`](boards/tscircuit/streamer.tsx) | Passive coupling for the tape sockets, and a Wi-Fi streamer that Spotify and AirPlay can play to | <img src="resources/readme/tape-adapter.webp" width="150" alt="The tape adaptor card as tscircuit draws it"> |
| **Power supply M12032**<br>[`power-supply.circuit.tsx`](boards/tscircuit/power-supply.circuit.tsx) | Mains to the 15 V supply for every card, through a Talema toroid, a Schottky bridge and a TPS7A4700 regulator | <img src="resources/readme/power-supply.webp" width="150" alt="The power supply board as tscircuit draws it"> |

> [!WARNING]
> The power supply card connects to the mains, and building, fitting or testing it exposes lethal voltages. Build and fit it only with the unit unplugged, and only if you are competent to work on mains equipment. Test the result to your local electrical safety rules before use. The designs are provided as they are, without warranty (see [LICENSE](LICENSE)).

<img src="resources/readme/unit-system.svg" width="100%" alt="Block diagram of the unit. The Disc input socket feeds the disc adaptor, which passes the cartridge to the preamplifier and its output to the selector keys. The keys exchange signals with the tape adaptor and feed the volume control, which feeds the two amplifier cards. The amplifier cards work with the tone controls and drive the output socket. The power supply, fed with mains through the fuse and the volume control's switch, sends HT to the disc adaptor, the tape adaptor and the amplifier cards, and the disc adaptor passes it on to the preamplifier.">

How the cards meet the unit's sockets, keys and controls, for the disc input and the supply. Blue lines are signal and dashed orange lines are power, and each label names a card's edge-connector fingers. HT is the cards' 15 V supply, and the two amplifier cards share one box. The figure is drawn by tscircuit from [`unit-system.circuit.tsx`](resources/readme/unit-system.circuit.tsx).

## What the source looks like

These are the six parts that set the record curve on the preamplifier, from [`preamplifier.circuit.tsx`, lines 306 to 345](boards/tscircuit/preamplifier.circuit.tsx#L306-L345), with the comment before the last part left out. Each part carries its value, footprint, place on the board and in the schematic, its nets and its JLCPCB part number. The second capacitor in each pair trims the first. The `Channel` component draws the parts once for each channel, and `rn` and `cn` add 50 to the designator on the right channel.

```tsx
<capacitor name={cn(5)} capacitance="2.2nF" footprint="0805"
  pcbStyle={NO_REFDES}
  pcbX={0} pcbY={3.9} pcbRotation="180deg"
  schX={2.3} schY={sy(5.0)} schRotation={180}
  connections={{ pin1: n("RIAA_OUT"), pin2: n("MID") }}
  supplierPartNumbers={{ jlcpcb: [JLC.c2n2_0805] }} />
<capacitor name={cn(4)} capacitance="47nF" footprint="0805"
  pcbStyle={NO_REFDES}
  pcbX={0} pcbY={1.95} pcbRotation="180deg"
  schX={2.3} schY={sy(3.6)} schRotation={180}
  connections={{ pin1: n("RIAA_OUT"), pin2: n("MID") }}
  supplierPartNumbers={{ jlcpcb: [JLC.c47n_0805] }} />
<resistor name={rn(6)} resistance="5.36k" footprint="0805"
  pcbStyle={NO_REFDES}
  pcbX={0} pcbY={-1.95} pcbRotation="0deg"
  schX={-0.85} schY={sy(2.2)} schRotation={180}
  connections={{ pin1: n("MID"), pin2: n("INV") }}
  supplierPartNumbers={{ jlcpcb: [JLC.r5k36] }} />
<resistor name={rn(5)} resistance="64.9k" footprint="0805"
  pcbStyle={NO_REFDES}
  pcbX={0} pcbY={0} pcbRotation="180deg"
  schX={2.3} schY={sy(2.2)} schRotation={180}
  connections={{ pin1: n("RIAA_OUT"), pin2: n("MID") }}
  supplierPartNumbers={{ jlcpcb: [JLC.r64k9] }} />
<capacitor name={cn(6)} capacitance="12nF" footprint="0805"
  pcbStyle={NO_REFDES}
  pcbX={0} pcbY={-3.9} pcbRotation="0deg"
  schX={-0.85} schY={sy(3.6)} schRotation={180}
  connections={{ pin1: n("MID"), pin2: n("INV") }}
  supplierPartNumbers={{ jlcpcb: [JLC.c12n_0805] }} />
<capacitor name={cn(7)} capacitance="2nF" footprint="0603"
  pcbStyle={NO_REFDES}
  pcbX={-0.0875}
  pcbY={-5.604}
  pcbRotation="0deg"
  schX={-0.85} schY={sy(5.0)} schRotation={180}
  connections={{ pin1: n("MID"), pin2: n("INV") }}
  supplierPartNumbers={{ jlcpcb: [JLC.c2n_0603] }} />
```

## Where this goes beyond stock tscircuit

Each of these is something these boards needed that stock tscircuit did not do for them.

- **Every trace is drawn in the source.** Every board sets board-level `routingDisabled` and draws each net as an explicit trace. I used tscircuit's autorouter from April 2026 and moved the boards off it in July. Its traces run at free angles, and these boards keep to straight and 45-degree runs, which [`check:octilinear`](scripts/check-octilinear.ts) enforces. The tape adaptor's dense buck-converter cluster would not finish routing, and for a time neither would the preamplifier. Pads would not join their own net's inner plane through the via beside them without a local patch to the autorouter, which I sent upstream as [tscircuit-autorouter#1367](https://github.com/tscircuit/tscircuit-autorouter/pull/1367).
- **The Gerber files are reworked after the writer.** [`export-gerbers.ts`](scripts/export-gerbers.ts) runs the stock `circuit-json-to-gerber`, then a set of passes before it zips the files. They move silk labels off pads and holes, drop paste from through-hole pads and gold fingers, merge drill hits that share a point, and carve a clearance round every plated hole in the inner planes. They also widen mask openings, put each slot on one Excellon line and remove pour slivers narrower than the factory's minimum. Most of them close findings from JLCDFM runs on 7 July 2026.
- **The production panel is merged, not built.** The panel holds both amplifier cards and one of each other board. [`build-panel.ts`](scripts/build-panel.ts) merges the six verified board builds into it, because tscircuit's `<panel>` put each card's edge connector, which is anchored to the card's edge, at the card's own coordinates instead of the panel's. A further pass, [`panelize.ts`](scripts/lib/panelize.ts), draws the routing channels, mouse-bites, fiducials and rail lettering.

One fix these boards needed is in tscircuit itself: [core#2416](https://github.com/tscircuit/core/pull/2416) makes every via span the full layer stack, and shipped in core 0.0.1334.

## How it is checked

| Claim | Where to check it |
|---|---|
| The redesigned amplifier cards measured within 0.03 dB of the response simulated before they were ordered from 200 Hz to 5 kHz, and within 0.1 dB from 20 Hz to 20 kHz. The page's build, which is not in this repository, fails if any of the 136 readings falls outside that. | The prediction, [`pred_response.json`](simulation/spice/amp-v2-lite/bench-prediction-2026-10-05/solutions/benchnum14/out/pred_response.json); the readings, [left](resources/build/measurements/2026-10-25/phono-bench-v2lite-walk/response-L.json) and [right](resources/build/measurements/2026-10-25/phono-bench-v2lite-walk/response-R.json); the simulated circuit, [`final-v14/`](simulation/spice/amp-v2-lite/final-v14/), a frozen record of the circuit as predicted on 5 October 2026, whose harness and run folders are not published |
| Every board's files once joined supply to ground through 83 plated holes, and JLCDFM had passed them. The files are kept, and the gate self-test runs the copper check over them and expects the shorts on every board. | [`live-snapshots/`](fixtures/dfm/live-snapshots/) and [`check-gates-selftest.ts`](scripts/check-gates-selftest.ts) |
| A rebuild of this source makes the same fabrication files, member for member, as the recorded set. The files that were ordered are recorded there too. | [`fab-fingerprints.json`](resources/dfm/fab-fingerprints.json) and [`fab-fingerprint.ts`](scripts/fab-fingerprint.ts) |
| The record-curve values came from a search of 386,855 combinations of stocked parts, and the four values it ranked first are the ones in the file. | [`preamplifier_riaa_search.py`](simulation/preamplifier_riaa_search.py) and the parts above |
| The first amplifier cards measured 1.94 dB under the record curve at 40 Hz. The cause was two resistors on Quad's filter board, R15 and R16, which run to earth in this unit and metered 4.62 and 4.58 kΩ. The traced circuit the design worked from had no earth on either. | [`TONE.cir`, lines 232 to 240](simulation/original/TONE.cir#L232-L240), [`metered-L.patch`](simulation/spice/amp-v2-lite/final-v14/metered-L.patch) and [`metered-R.patch`](simulation/spice/amp-v2-lite/final-v14/metered-R.patch), and the [first cards' response](resources/build/phono-bench/archive/2026-09-24-v5-cards/new/response-L.json) |

## Run it yourself

You need [Bun](https://bun.sh), at the version in `package.json`'s `packageManager` field. These are the steps CI runs on the boards, in its order.

```sh
bun install --frozen-lockfile
bun scripts/sync-tscircuit-pins.ts --check
bun run build
git diff --exit-code
bun run typecheck
bun run snapshot
bun run check:fab --no-bom --skip check:defect-registry,check:citations,check:spice-acceptance,check:amplifier-netlist
bun run scripts/fab-fingerprint.ts --compare resources/dfm/fab-fingerprints.json --set sources-as-runs-2026-12-01
bun run test
```

The pins check confirms that every tscircuit package is at the version the installed `tscircuit` release names. `bun run build` builds all five boards into `dist/`, and `git diff --exit-code` confirms that the build wrote the committed stitch-via files back unchanged. `bun run typecheck` checks the TypeScript, and `bun run snapshot` compares each board's PCB and schematic drawings with the committed snapshots. `check:fab` exports the fabrication files and runs the manufacturing gates, and it reports each gate it was asked to skip as skipped, never as passed. The fingerprint compare exits 1 if any fabrication file differs from the recorded set, and `bun run test` runs the unit tests.

CI runs these steps on every push to `main` and every pull request. The monthly canary run does the same against the newest tscircuit release, and reports its snapshot, fingerprint and geometry compares without failing on them.

The five gates CI leaves out need material that is not published here: live JLCPCB stock figures for `check:bom`, the working records behind `check:defect-registry`, the makers' datasheets for `check:citations`, the makers' SPICE models for `check:spice-acceptance`, and the frozen amplifier design and its part map for `check:amplifier-netlist`, because that design includes Murata's model of the card's ferrite bead. To run the SPICE decks that use TI's models, download `OPAx210.LIB` from [TI's OPA2210 PSpice model](https://www.ti.com/lit/zip/sbomat3) and run `simulation/spice/models/apply_noisy0.sh OPAx210.LIB > simulation/spice/models/OPA2210_pspice_ngspice.lib`. Then save `TPS7A4700_TRANS.LIB` from [TI's TPS7A4700 transient model](https://www.ti.com/lit/zip/sbvm939) as `simulation/spice/models/TPS7A4700_pspice.lib`.

To look at a board, run `bun run viewer` and open http://localhost:5179. You can also look round the five boards without installing anything at https://gwhthompson.github.io/quad33/#tab=cad, which shows each board's PCB, schematic and 3D model.

## Having the boards made

The page shows the unit as it was built. The sources here are the current design on current tscircuit, and they describe the unit as it has run since 30 October 2026, when I changed some parts by hand on the cards from the two orders. [The comparison record](resources/dfm/fab-comparison-2026-11-30.md) lists what differs from the boards in the unit.

None of these files has been ordered or checked by JLCDFM, JLCPCB's design-for-manufacture check, so a board made from them needs a JLCDFM run first. Where JLCPCB had the fitted part out of stock, the source orders an in-stock part of the same value, package and tolerance and names the fitted one.

Two of the power supply board's mains spacings are below the 2.5 mm creepage its checks ask for (IEC 62368-1 at 250 V): 1.94 mm between the line and neutral pads of the mains connector, J1, and 1.76 mm between its neutral pad and the hole for its nylon locating peg. [`waivers.yaml`](resources/dfm/waivers.yaml) records each with its measurement and the reason it was accepted. The board is held down by two 4BA nylon screws, and they must stay nylon: a metal head in the west hole, beside the fuse, would come within 2.03 mm of the neutral track.

## How it was made

I designed the boards with Claude Code, Anthropic's coding agent. Its setup is in `.claude/`, and [`.claude/README.md`](.claude/README.md) explains each part. Five parts of it are worth a look:

- **A rule that must hold is a hook.** When Claude tries to end a turn, a Stop hook runs placement DRC on each board changed since the last commit and blocks the turn once for each new set of issues ([Hooks](.claude/README.md#hooks)).
- **The hook and the fabrication gate run the same module**, so what Claude is told during a session and what blocks an order cannot drift apart ([From a hook to a gate](.claude/README.md#from-a-hook-to-a-gate)).
- **The setup is shared in the repository.** `.claude/settings.json` registers the hooks, enables the board query server and asks before any push, pull request, new issue or release ([Setting it up](.claude/README.md#setting-it-up)).
- **Instructions load where they matter.** The layout rules load only for board and footprint files, and the SPICE rules only for the SPICE decks and their gate scripts ([Rules](.claude/README.md#rules)).
- **A project server answers questions about a built board**, such as placement, nets and pours, so a session reads geometry from the build ([The board query server](.claude/README.md#the-board-query-server)).

## Where things are

| Path | What it holds |
|---|---|
| [`boards/tscircuit/`](boards/tscircuit/) | The five boards, the streamer, the edge connector, outlines, lettering and the panel layout |
| [`imports/`](imports/) | Footprints for the parts tscircuit does not carry |
| [`scripts/`](scripts/) | The build, the Gerber passes, the manufacturing gates and the board viewer |
| [`fixtures/`](fixtures/) | Fabrication files with real defects, for the gate self-test |
| [`simulation/`](simulation/) | The SPICE decks and the Python design scripts |
| [`simulation/original/`](simulation/original/) | My tracing of Quad's circuit as a netlist, and a SPICE deck of the original unit's Disc path |
| [`resources/`](resources/) | The fabrication fingerprints and their comparison record, the manufacturing waivers, the lettering font, and the build and measurement records the page cites |
| [`.claude/`](.claude/) | The Claude Code hooks, rules and skills |
| [`tools/board-query/`](tools/board-query/) | The board query server those skills read built boards through, and its JLC parts search |

## Licences

The code and board sources are under the MIT licence ([LICENSE](LICENSE)), and the documents, photographs, pictures and measured data are under CC BY 4.0 ([LICENSE-docs](LICENSE-docs)). [NOTICE](NOTICE) says which files each covers, lists the third-party parts, and names what neither licence covers.

Quad and Quad 33 are trade marks of their owner. This is an independent project, and it is not made, endorsed or supported by Quad or its owners.

If you find a mistake, please open an issue. I'm not looking for pull requests.
