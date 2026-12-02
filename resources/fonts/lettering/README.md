# Lettering face

`BenchGothic-Regular.otf` and `.ttf` are the lettering face for the page and the boards: a round-pen drafting hand in the manner of the lettering templates used on 1960s drawings. They cover the 95 printable ASCII characters.

## What it is made from

The face is a Modified Version of [Routed Gothic](https://github.com/dse/routed-gothic) by Darren Embry, under the SIL Open Font License 1.1. Routed Gothic's stroke source draws each letter as a thin closed outline around its centreline, and its published fonts stroke that centreline with a 96-unit round pen. This build strokes the same centrelines with a 130-unit pen, which makes the stem 0.169 of the cap height. Every glyph gets the same side bearing of 53 units, except the underscore, which has none so that runs of it join, and the j, whose tail hangs under the letter before it. The em is 1114 units, so a word space of half an em is 0.72 of the cap height. The kerning pairs come from the source unchanged.

The licence and copyright notices are in `OFL.txt` and `COPYRIGHT.txt`, and they travel with the fonts.

## Rebuild

```sh
uv run --script build.py
uv run --script check.py BenchGothic-Regular.otf BenchGothic-Regular.ttf
```

`build.py` fetches the stroke source from the Routed Gothic repository at a pinned commit, checks its sha256 and writes both fonts beside itself. Pass `--source` to use a local copy of `routed-gothic-stroke-source.sfd` instead. Two builds from the same source are byte-identical, because the font's timestamps are fixed.

`check.py` reports the stem and x-height against the cap height, the side bearings, the board width of eight test strings, and any open contour, wrong winding or self-intersection. Pass `--reference` with another font to compare the string widths.

## Rebuild under another name

```sh
uv run --script build.py --family "New Name"
```

The family name goes into the name table and the file names (`NewName-Regular.otf`). The build refuses any name that contains the Reserved Font Name. Delete the old files after a rename, since the page's glyph generator reads the one `.ttf` in this folder.

## Known flaws

- Small notches where the bowls meet the stems in a, b, d, g, p and q. They are in the source's drawing: the bowl's centreline stops short of the stem. Filling them in the stroking step was tried and dropped, because it also closed the narrow counters of @ and %.
- The counters of @ and & are narrow at this weight.
- Counters narrower than a tenth of the pen are filled. Only the two slits either side of the bar in $ are affected.
- No hinting.
