# Fabrication files on the current toolchain: comparison, 30 November 2026

The fabrication files exported on the current tscircuit toolchain describe the same boards as the files of 29 November 2026: holes, outlines, paste and nets are unchanged, and the outer copper changes only on the tape adapter.
The differences are silkscreen text at 1.8 mm with can rings printed, a pad on both inner layers at every plated hole, two pour changes on the tape adapter and four moved pick-and-place centres; nothing has been built from these files, and the unit runs on the boards of the two orders.

## The fingerprint sets

`resources/dfm/fab-fingerprints.json` holds seven sets. Each records, per zip, the raw SHA-256 and a content fingerprint that ignores the generation-stamp lines.

| Set | Contents | Ordered |
|---|---|---|
| `as-ordered-2026-08-25` | All six zips (five boards and the production panel) of the order of 25 August 2026 | Yes, in service |
| `as-ordered-2026-10-08-amplifier` | The redesigned amplifier, re-ordered on 8 October 2026 | Yes, in service |
| `bench-gothic-2026-11-29` | The board lettering redrawn in Bench Gothic, on the old toolchain | No |
| `toolchain-refresh-2026-11-30` | The same sources on the current toolchain | No |
| `sources-as-runs-2026-12-01` | The sources brought to the unit as it runs since 30 October 2026, on the current toolchain; its differences are in "The sources as the unit runs" below | No |
| `stock-return-2026-12` | The same boards, with the mask openings and the paste on fingers, test points, copper marks and polygon lands set by props in the board sources; its differences are in "The Gerber rework returned to the sources" below | No |
| `stacked-vias-2026-12-07` | The same boards, with one via drawn at each of the five points where the sources drew two; its differences are in "One via where the sources drew two" below | No |

The toolchain moved as follows.

| Package | Old | Current |
|---|---|---|
| `tscircuit` | 0.0.2003 | 0.0.3303 |
| `@tscircuit/core` | 0.0.1393 | 0.0.2491 |
| `circuit-json-to-gerber` | 0.0.79 | 0.0.126 |
| `@tscircuit/copper-pour-solver` | 0.0.35 | 0.0.74 |
| `circuit-to-svg` | 0.0.371 | 0.0.473 |

## What is identical

- A fresh export of the 29 November sources on the old toolchain matches `bench-gothic-2026-11-29` on all six zips, so every difference below comes from the toolchain.
- Byte-identical, generation stamps aside: the outline (`Edge_Cuts`), the fabrication notes and the drill files of every zip.
- The other members cannot be byte-identical. Writer 0.0.126 declares every silkscreen aperture in every layer's aperture table and each paste aperture in every layer of its side, which renumbers the D-codes that follow, and it adds aperture-function attributes.
- Geometrically identical: every drilled hole (position, size and plating), the outlines, the paste on every board, and the top and bottom copper on every board but the tape adapter and its panel instance. The solder mask differs only in how an opening is drawn, by 0.010 mm at most.
- The nets of all five boards, and the Comment, Designator and Part # columns of the panel bill of materials.

## What differs and why

| Difference | Where | Size | Cause |
|---|---|---|---|
| Silkscreen text at 1.8 mm with a 0.162 mm stroke, in place of 1.2 mm (1.4 mm on the amplifier); labels re-placed for the larger text, none lost. On the preamplifier, and in places on the amplifier and tape adapter, a label now sits further from its part or inside a neighbouring part's outline | Every board | Every refdes and every fixed label below 1.8 mm | Writer 0.0.126 strokes text at a fixed fraction of its size. 1.8 mm is the smallest size at which both the stroke and the shortest character meet JLC's minimums of 0.15 mm stroke and 1.0 mm text height. |
| Can rings printed, as 0.2 mm lines | Amplifier C2, C5, C8 and C31; preamplifier C3 and C53; power supply C9 | 7 rings | Writer 0.0.79 did not print silkscreen circles; 0.0.126 does. |
| A pad on `In1_Cu` and `In2_Cu` at every plated hole, isolated from the plane | Every board | Per inner layer: amplifier 39.42 mm², preamplifier 45.84, power supply 78.05, tape adapter 24.66, disc adapter 7.03 | Writer 0.0.126 flashes a through hole's pad on every copper layer. The clearance to the plane is unchanged: 0.2 mm nominal, 0.1937 mm at the tightest facet. |
| A floating GND pour island removed from the top copper | Tape adapter, (-12.41, -6.45) to (-5.13, -5.11) | 3.58 mm² | The newer pour solver does not emit it. Nothing was connected to it. |
| The GND pour beside U2's pins 13, 14, 17, 18 and 19 cut back | Tape adapter, top copper | 16 places, 0.117 mm² in all; narrowest same-net gap 0.074 to 0.188 mm; smallest different-net spacing 0.150 mm, unchanged | The newer pour solver clears U2's notched pads with its 0.2 mm margin. |
| Pick-and-place centres (`panel-cpl.csv`, against the file exported on 29 November, whose rows for these parts are those sent with the order of 25 August) | TAU1 Mid X -70.850 to -70.700; TASW1 Mid Y 48.950 to 49.125; TAJ2 Mid X -55.900 to -55.850; TAU2 Mid X -72.315 to -72.325; A1C33 Mid Y 64.082 to 64.083 | 0.150, 0.175, 0.050 and 0.010 mm; A1C33 is rounding only | The core upgrade moved the centre the export wrote. The export now writes the centre of each part's pad centres, which is the origin of JLC's library footprint for these parts. |
| Footprint column of `panel-bom.csv` | Eight rows | Package names in place of the part type ("capacitor", "chip") | The export reads the package from the local parts cache and falls back to the part type without it, so this column follows the cache and not the toolchain. |

The panel carries each board's differences in each instance; its outline and drills are unchanged.

## The sources as the unit runs, 1 December 2026

The set `sources-as-runs-2026-12-01` is the board sources brought to the unit's circuit and values as measured on 30 October 2026. The parts changed that day were fitted by hand to the ordered cards:

- On both amplifier cards, K52, the CPC1117N shunt photorelay, came off, and R61 (2.2 k) and R62 (220 ohm) went onto its pads.
- On the preamplifier, R4 and R54 became 196 ohm, and C1 and C51 470 nF.
- On the tape card, R58 (14 ohm) went onto the pads of the ferrite FB1, and C67 (1000 uF) was added east of SW1.

Where JLC had the fitted part at stock 0, the source names the fitted part and the JLC line is an in-stock part of the same value, package and tolerance: R4 and R54 are fitted as TE RN73C2A196RBTDF and listed as Yageo RT0805BRD07196RL, and R58 is fitted as Panasonic ERJ-PA3F14R0V and listed as Panasonic ERJ-3EKF14R0V.

Against `toolchain-refresh-2026-11-30`, the copper changes only on the amplifier and the tape card. On the amplifier, K52's land is gone, and R61 and R62 stand on standard 1206 lands with their own runs and 0 V vias. On the tape card, C67 has its own lands, a run to SW1's leg A and a stitch via; R58 sits on FB1's ordered pads. Those lands, runs and vias have never been made or checked by JLCDFM. The preamplifier and power supply differ from the refresh only in where their silkscreen labels sit, and the disc adapter is identical. On the silkscreen, the amplifier loses K52's body lines, pin-1 dot and label, R61 and R62 each gain a label and two body lines, and the tape card gains C67's outline and name and R58's name, with SW1's name moved to the switch's west side.

This set has never been ordered. A future order from these sources needs a JLCDFM run first.

## The Gerber rework returned to the sources, 6 December 2026

The set `stock-return-2026-12` is the same boards as `sources-as-runs-2026-12-01`. The non-plated holes and the USB-C shield pills set `solderMaskMargin`, the edge connector, the test points and the copper marks set `isSmt={false}`, and the TPSM82912's polygon lands set `solderPasteMargin={0}`, so the writer draws what the export used to rework afterwards.

A geometric compare of the two sets (`scripts/fabgeomdiff.py`) shows no difference on any layer of any zip, and no hole added, removed, moved or resized. The amplifier, the preamplifier and the disc adapter are identical in content. The F_Mask and B_Mask files of the power supply, the tape adapter and the panel differ in bytes, because the writer now draws the openings the export used to rework. The F_Cu, F_Paste and F_SilkScreen files of the tape adapter and the panel differ in bytes, because the TPSM82912's paste is eight regions in place of 24 flashes, and the apertures that go renumber the D-codes that follow.

This set has never been ordered or checked by JLCDFM.

## One via where the sources drew two, 7 December 2026

The set `stacked-vias-2026-12-07` is the same boards as `stock-return-2026-12`. At five points the sources drew two vias and the export merged each pair into one: U3 OUTA, U3 IN2_POS and R12 pin 2 on the preamplifier, and U1 IN1 and U1 EN on the power supply. The sources now draw one via at each point, and the export fails if two vias coincide.

A geometric compare of the two sets (`scripts/fabgeomdiff.py`) shows no difference on any layer of any zip, and no hole added, removed, moved or resized. The amplifier, the tape adapter and the disc adapter are identical in content. The four copper files and the plated drill file of the preamplifier, the power supply and the panel differ in bytes. The drill files, the inner copper files and all four of the power supply's copper files hold the same lines in another order. The preamplifier's F_Cu loses nine lines, which drew a 0.1 mm stub at U3 pin 5 a second time and two slivers of 0.0004 mm, and its B_Cu draws two runs from their other end. The panel's F_Cu and B_Cu differ in the same way.

This set has never been ordered or checked by JLCDFM.

## How to reproduce

Rebuild and compare against the recorded set. The compare exits 1 on any content difference.

```
bun install
bun run build
bun run export:gerbers
bun run scripts/fab-fingerprint.ts --compare resources/dfm/fab-fingerprints.json --set stacked-vias-2026-12-07
```

To measure the geometric differences between two exports, each a directory of `<board>.zip`:

```
uv run scripts/fabgeomdiff.py <old-dir> <new-dir> --json diff.json
```
