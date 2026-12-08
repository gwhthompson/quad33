# Quad 33

[![CI](https://github.com/gwhthompson/quad33/actions/workflows/ci.yml/badge.svg)](https://github.com/gwhthompson/quad33/actions/workflows/ci.yml)
[![Canary](https://github.com/gwhthompson/quad33/actions/workflows/canary.yml/badge.svg)](https://github.com/gwhthompson/quad33/actions/workflows/canary.yml)

New circuit cards for my 1969 Quad 33, written in TypeScript with [tscircuit](https://tscircuit.com). The Quad 33 is a control unit, the box of knobs between the record player and the power amplifier, and Quad launched it in 1967. Mine is serial 6264, and the new cards plug into Quad's sockets behind the original controls.

I designed them with Claude Code, Anthropic's coding agent, and had them made in one order, with no prototype. They worked first time. On 25 October 2026, with the redesigned amplifier cards fitted, the response from the Disc input to the output socket was within 0.21 dB of the record curve from 30 Hz to 20 kHz, less than half of the 0.5 dB Quad allowed. That response had been simulated on 5 October, before the cards were ordered on 8 October, and every reading from 20 Hz to 20 kHz came within 0.1 dB of the simulation.

<p>
  <img src="resources/readme/amplifier-1969.webp" width="49%" alt="Quad's amplifier card M12017, made in 1969, with its resistors and capacitors standing on a brown board">
  <img src="resources/readme/amplifier-2026.webp" width="49%" alt="The new amplifier card M12017, issue 2, made in 2026: a green board with surface-mount parts, lettered GT ISS.2 2026">
</p>

Quad's amplifier card from 1969, and the second issue of the card that replaces it.

The story of the build, with its measurements, is at **https://quad.gwht.uk**. You can look round the five boards, each as PCB, schematic and 3D model, without installing anything at https://gwhthompson.github.io/quad33/#tab=cad.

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

## How it was made

I directed the work and made the decisions. Claude wrote the board files and ran the simulations and the checks. From September 2026 the main sessions ran on Claude Opus 5.5 and Claude Fable 5.1 and 5.2, and the agents they started on Claude Opus. The setup is in `.claude/`, and [`.claude/README.md`](.claude/README.md) explains each part.

- **The checks are graded against the defects they once missed.** The files of 8 July 2026, which joined supply to ground at 85 plated holes and which JLCDFM had not flagged, are kept in [`fixtures/`](fixtures/dfm/live-snapshots/). The first stage of `check:fab` runs each gate over its defect and over a clean twin, 67 checks in all, and fails if a gate stops finding its defect ([the record of the short](resources/dfm/plane-short-2026-07-08.md)). The files I ordered passed all 23 gates.
- **The model took measurements in the finished unit.** With the unit on a smart plug and its output socket wired into an audio interface, it cut the mains, switched on again and recorded the result forty times unattended ([the record](resources/build/measurements/2026-09-30/dac-wake/README.md)). What it could not reach came through me, with a meter, callipers and a coil of wire, and [the ledger of faults](resources/build/faults-after-first-order.md) says where each fault came from and what found it.
- **A reply that waves a warning away is caught.** If a reply calls a warning a tool limitation while saying the board will fabricate fine, a hook puts into the next prompt what the reply said and when this project counts a warning as benign ([Hooks](.claude/README.md#hooks)).
- **Each build is reviewed by an agent that did not write it.** The plan is refuted, the build is reviewed once and fixed once, and a fresh reviewer checks the findings against the fix's diff. [One build's set](resources/dfm/reviews/2026-12-07-stock-return-2/) is published as it stands.
- **The hook and the fabrication gate run the same module**, so what Claude is told during a session and what blocks an order cannot drift apart ([From a hook to a gate](.claude/README.md#from-a-hook-to-a-gate)).

Of the 48 decisions recorded for the second amplifier card, 45 were mine ([the table](resources/build/amplifier-second-issue-decisions.md)). The sessions, agents and tokens from 8 September to 7 December 2026 are counted in [what the model work came to](resources/build/model-usage.md).

## What the source looks like

Each channel of the preamplifier is one `Channel` component, used twice in [`preamplifier.circuit.tsx`](boards/tscircuit/preamplifier.circuit.tsx). Its audio parts are placed once, in the left channel's coordinates, and the right channel is the same group turned 180 degrees. Each part carries its value, footprint, place on the board and in the schematic, its nets and its JLCPCB part number. These lines are from the file, with `...` where others are left out.

```tsx
const CH_L: ChannelCfg = { s: "L", inPin: 4, outPin: 2, inNet: "CH1_IN", outNet: "CH1_OUT", ic: "U2" }
const CH_R: ChannelCfg = { s: "R", inPin: 6, outPin: 1, inNet: "CH2_IN", outNet: "CH2_OUT", ic: "U1" }

const Channel = ({ ch }: { ch: ChannelCfg }) => {
  const { s, ic, inPin, outPin, inNet, outNet } = ch
  const n = (name: string) => `net.${name}_${s}`
  // ...
      <group name={`audio_${s}`}
        pcbX={s === "L" ? cx(0) : cx(-12.26)} pcbY={s === "L" ? 3.2130 : 11.1232}
        pcbRotation={s === "L" ? "0deg" : "180deg"}
        schX={0} schY={0} schSheetName={sheet}>
        // ...
        <capacitor name={cn(5)} capacitance="2.2nF" footprint="0805"
          pcbStyle={NO_REFDES}
          pcbX={0} pcbY={3.9} pcbRotation="180deg"
          schX={2.3} schY={sy(5.0)} schRotation={180}
          connections={{ pin1: n("RIAA_OUT"), pin2: n("MID") }}
          supplierPartNumbers={{ jlcpcb: [JLC.c2n2_0805] }} />
// ...
    <Channel ch={CH_R} />
    <Channel ch={CH_L} />
```

## What is stock tscircuit here, and what is added

The board sources, the parts, the schematics, the routing and the build are stock tscircuit, at exactly the versions one `tscircuit` release pins and with no patches.

**Every trace is drawn in the source.** Every board sets tscircuit's board-level `routingDisabled` and draws each net as an explicit trace with `pcbPath`, the prop tscircuit's docs give for drawing a route yourself, or its plural `pcbPaths`. I used tscircuit's autorouter from April 2026 and moved the boards off it in July. At the time the router hung or ran out of iterations on the tape adaptor's dense buck-converter cluster, and for a while on the preamplifier too. That has changed. On 5 December 2026, on `tscircuit` 0.0.3313, the autorouter connected every net on all five boards in under 30 seconds a board. It needed the copper identity mark taken off, `routeRemaining` set on three boards and, on the amplifier and power supply, the `beta_pipeline7` router in place of the default. It left one clearance error on the preamplifier and two on the tape adaptor, and the amplifier keeps one error that comes from a net name in my own source. Two things still separate its output from these boards. Its traces leave the straight and 45-degree runs the boards keep to, which [`check:octilinear`](scripts/check-octilinear.ts) enforces, and tscircuit's `simplify` reroute phase brings three of the five boards back onto them. The other is a pad that I have already joined to an inner plane through its own via: the router adds a second via and a surface trace there, at 6 to 39 pads a board. I carried a local patch for that from May and sent it upstream in June as [tscircuit-autorouter#1367](https://github.com/tscircuit/tscircuit-autorouter/pull/1367), which closed unmerged after five days without activity.

Two things are added on top.

- **The Gerber files are finished after the writer.** [`export-gerbers.ts`](scripts/export-gerbers.ts) runs the stock `circuit-json-to-gerber`, then a set of passes before it zips the files. Some of them apply this project's own rules: no bond between a plated barrel and a plane on its own net, a 0.2 mm minimum silk stroke, and filled lettering. The rest do things tscircuit (core 0.0.2491, writer 0.0.126) has no setting for yet: one Excellon line for each slot, a paste aperture scaled by a ratio, a minimum size for a pour island or neck, reference designators placed clear of pads and holes, and no paste on the plated holes of a surface-mount part. The mask openings, and the paste on gold fingers, test points and copper marks, used to be reworked here as well. They are now props in the board sources.
- **The production panel is merged from the board builds.** The panel holds both amplifier cards and one of each other board. [`build-panel.ts`](scripts/build-panel.ts) merges the six verified board builds into it, which is also how tscircuit's own `basic-usbc-devices` example composes its panel. A further pass, [`panelize.ts`](scripts/lib/panelize.ts), draws the routing channels, mouse-bites, fiducials and rail lettering. tscircuit's `<panel>` has gained tooling holes and rail lettering since I built this, and on core 0.0.2491 it will hold all six boards after small changes to their sources. What it cannot do yet for these boards is route tabs round an outline that is not a rectangle. Three placement faults also remain under a panel: a part anchored to the card's edge and a pour outline both stay in the card's own frame, and a group positioned from the board's edge is moved twice.

One fix these boards needed is in tscircuit itself: [core#2416](https://github.com/tscircuit/core/pull/2416) makes a via's record list every layer it passes through, so an inner-plane pour clears the vias of other nets. It shipped in core 0.0.1334.

## How it is checked

| Claim | Where to check it |
|---|---|
| The redesigned amplifier cards measured within 0.03 dB of the response simulated before they were ordered from 200 Hz to 5 kHz, and within 0.1 dB from 20 Hz to 20 kHz. The page's build, which is not in this repository, fails if any of the 136 readings falls outside that. | [The prediction](simulation/spice/amp-v2-lite/bench-prediction-2026-10-05/solutions/benchnum14/out/pred_response.json), with [a note](simulation/spice/amp-v2-lite/bench-prediction-2026-10-05/README.md) naming the set each channel is compared with; the readings, [left](resources/build/measurements/2026-10-25/phono-bench-v2lite-walk/response-L.json) and [right](resources/build/measurements/2026-10-25/phono-bench-v2lite-walk/response-R.json); [the simulated circuit](simulation/spice/amp-v2-lite/final-v14/), frozen on 5 October 2026, whose harness and run folders are not published |
| Every board's files once joined supply to ground at its plated holes, 85 across the five boards, and JLCDFM had not flagged them. The files are kept, and the gate self-test runs the copper check over them and expects the shorts on every board. | [The record of 8 July 2026](resources/dfm/plane-short-2026-07-08.md), [`live-snapshots/`](fixtures/dfm/live-snapshots/) and [`check-gates-selftest.ts`](scripts/check-gates-selftest.ts) |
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
bun run check:fab:public
bun run check:fingerprint
bun run test
```

The pins check confirms that every tscircuit package is at the version the installed `tscircuit` release names. `bun run build` builds all five boards into `dist/`, and `git diff --exit-code` confirms that the build wrote the committed stitch-via files back unchanged. `bun run typecheck` checks the TypeScript, and `bun run snapshot` compares each board's PCB and schematic drawings with the committed snapshots. `check:fab:public` exports the fabrication files and runs the manufacturing gates that need nothing unpublished, and it reports each gate it leaves out as skipped, never as passed. `check:fingerprint` exits 1 if any fabrication file differs from the recorded set, and `bun run test` runs the unit tests.

CI runs these steps on every push to `main` and every pull request. The monthly canary run does the same against the newest tscircuit release, and reports its snapshot, fingerprint and geometry compares without failing on them.

The five gates CI leaves out need material that is not published here: live JLCPCB stock figures for `check:bom`, the working records behind `check:defect-registry`, the makers' datasheets for `check:citations`, the makers' SPICE models for `check:spice-acceptance`, and the frozen amplifier design and its part map for `check:amplifier-netlist`, because that design includes Murata's model of the card's ferrite bead. To run the SPICE decks that use TI's models, download `OPAx210.LIB` from [TI's OPA2210 PSpice model](https://www.ti.com/lit/zip/sbomat3) and run `simulation/spice/models/apply_noisy0.sh OPAx210.LIB > simulation/spice/models/OPA2210_pspice_ngspice.lib`. Then save `TPS7A4700_TRANS.LIB` from [TI's TPS7A4700 transient model](https://www.ti.com/lit/zip/sbvm939) as `simulation/spice/models/TPS7A4700_pspice.lib`.

To look at a board on your own machine, run `bun run viewer` and open http://localhost:5179.

## Having the boards made

The page shows the unit as it was built. The sources here are the current design on current tscircuit, and they describe the unit as it has run since 30 October 2026, when I changed some parts by hand on the cards from the two orders. [The comparison record](resources/dfm/fab-comparison-2026-11-30.md) lists what differs from the boards in the unit.

None of these files has been ordered or checked by JLCDFM, JLCPCB's design-for-manufacture check, so a board made from them needs a JLCDFM run first. Where JLCPCB had the fitted part out of stock, the source orders an in-stock part of the same value, package and tolerance and names the fitted one.

Two of the power supply board's mains spacings are below the 2.5 mm creepage its checks ask for (IEC 62368-1 at 250 V): 1.94 mm between the line and neutral pads of the mains connector, J1, and 1.76 mm between its neutral pad and the hole for its nylon locating peg. [`waivers.yaml`](resources/dfm/waivers.yaml) records each with its measurement and the reason it was accepted. The board is held down by two 4BA nylon screws, and they must stay nylon: a metal head in the west hole, beside the fuse, would come within 2.03 mm of the neutral track.

## Where things are

| Path | What it holds |
|---|---|
| [`boards/tscircuit/`](boards/tscircuit/) | The five boards, the streamer, the edge connector, outlines, lettering and the panel layout |
| [`imports/`](imports/) | Footprints for the parts beyond tscircuit's built-in elements |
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
