#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.12"
# dependencies = ["fonttools==4.69.1", "skia-pathops==0.9.2"]
# ///
import argparse
import hashlib
import tempfile
import urllib.request
from dataclasses import dataclass
from pathlib import Path

import pathops
from fontTools.feaLib.builder import addOpenTypeFeaturesFromString
from fontTools.fontBuilder import FontBuilder
from fontTools.misc.timeTools import timestampFromString
from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.pens.t2CharStringPen import T2CharStringPen
from fontTools.pens.ttGlyphPen import TTGlyphPen

from sfd import Contour, SourceFont, read_sfd, resolved_contours

SOURCE_COMMIT = "365e340d64c55cb7c57940744773e6c833e3efd9"
SOURCE_URL = f"https://raw.githubusercontent.com/dse/routed-gothic/{SOURCE_COMMIT}/src/basefont/routed-gothic-stroke-source.sfd"
SOURCE_SHA256 = "d8e442ed52bcd8cc2c3fcfc40e84b37804d28e3f4aa0b20d7097677c7257d7f4"

RESERVED_FONT_NAME = "routedgothic"

SOURCE_OUTLINE_HALF_WIDTH = 7.998431284
CENTRELINE_BASELINE = 48.0
CENTRELINE_CAP = 688.0
PEN_WIDTH = 130.0
CAP_HEIGHT = CENTRELINE_CAP - CENTRELINE_BASELINE + PEN_WIDTH
UNITS_PER_EM = 1114
SIDE_BEARING = round(CAP_HEIGHT * 48 / 692)
WORD_SPACE = round(UNITS_PER_EM * 0.235)
CURVE_TOLERANCE = 0.05
SLIT_WIDTH = PEN_WIDTH / 10
JOINING_GLYPHS = {"underscore"}
TAIL_HANGING_GLYPHS = {"j"}
BUILD_TIMESTAMP = "Thu Nov 26 00:00:00 2026"

VERSION = "1.000"
COPYRIGHT = (
    "Copyright (c) 2017, Darren Embry (https://webonastick.com/), with Reserved Font Name Routed Gothic. "
    "Copyright (c) 2026, George Thompson."
)
LICENCE = "This Font Software is licensed under the SIL Open Font License, Version 1.1. This license is available with a FAQ at: https://openfontlicense.org"
LICENCE_URL = "https://openfontlicense.org"
DESIGNERS = "Darren Embry (drawings), George Thompson (this version)"


@dataclass(frozen=True)
class BuiltGlyph:
    name: str
    outline: pathops.Path
    advance: int


def source_path(given: Path | None) -> Path:
    path = given or Path(tempfile.gettempdir()) / "lettering-source" / f"{SOURCE_SHA256}.sfd"
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        with urllib.request.urlopen(SOURCE_URL) as response:
            path.write_bytes(response.read())
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    if digest != SOURCE_SHA256:
        raise SystemExit(f"{path} has sha256 {digest}, expected {SOURCE_SHA256}")
    return path


def contour_path(contour: Contour) -> pathops.Path:
    path = pathops.Path()
    path.moveTo(*contour.start)
    for segment in contour.segments:
        if segment.kind == "l":
            path.lineTo(*segment.points[0])
        else:
            path.cubicTo(*segment.points[0], *segment.points[1], *segment.points[2])
    path.close()
    return path


def segment_paths(contour: Contour) -> list[pathops.Path]:
    pieces: list[pathops.Path] = []
    start = contour.start
    for segment in contour.segments:
        piece = pathops.Path()
        piece.moveTo(*start)
        if segment.kind == "l":
            piece.lineTo(*segment.points[0])
        else:
            piece.cubicTo(*segment.points[0], *segment.points[1], *segment.points[2])
        pieces.append(piece)
        start = segment.points[-1]
    return pieces


def round_pen_stroke(segment: pathops.Path, width: float) -> pathops.Path:
    stroked = pathops.Path(segment)
    stroked.stroke(width, pathops.LineCap.ROUND_CAP, pathops.LineJoin.ROUND_JOIN, 4)
    stroked.convertConicsToQuads(CURVE_TOLERANCE)
    stroked.simplify(fix_winding=True, clockwise=False)
    return stroked


def without_slits(outline: pathops.Path) -> pathops.Path:
    kept = pathops.Path()
    for contour in outline.contours:
        left, bottom, right, top = contour.bounds
        if not contour.clockwise or min(right - left, top - bottom) >= SLIT_WIDTH:
            contour.draw(kept.getPen())
    return kept


def union(paths: list[pathops.Path]) -> pathops.Path:
    builder = pathops.OpBuilder(fix_winding=True, clockwise=False)
    for path in paths:
        builder.add(path, pathops.PathOp.UNION)
    return builder.resolve()


def source_region(contours: list[Contour]) -> pathops.Path:
    region = pathops.Path()
    region.fillType = pathops.FillType.EVEN_ODD
    for contour in contours:
        contour_path(contour).draw(region.getPen())
    region.simplify(fix_winding=True, clockwise=False)
    return region


def round_pen_letter(contours: list[Contour], pen_width: float) -> pathops.Path:
    width = pen_width - 2 * SOURCE_OUTLINE_HALF_WIDTH
    strokes = [round_pen_stroke(segment, width) for contour in contours for segment in segment_paths(contour)]
    return without_slits(union([source_region(contours), *strokes]))


def body_bounds(outline: pathops.Path) -> tuple[float, float, float, float]:
    body = pathops.Path()
    body.moveTo(-10_000, 0)
    body.lineTo(10_000, 0)
    body.lineTo(10_000, CAP_HEIGHT)
    body.lineTo(-10_000, CAP_HEIGHT)
    body.close()
    within = pathops.op(outline, body, pathops.PathOp.INTERSECTION)
    return within.bounds


def build_glyphs(font: SourceFont) -> list[BuiltGlyph]:
    lift = PEN_WIDTH / 2 - CENTRELINE_BASELINE
    built = [BuiltGlyph(".notdef", notdef_outline(), round(CAP_HEIGHT * 0.6))]
    for codepoint, glyph in sorted(font.by_codepoint().items()):
        if not 32 <= codepoint < 127:
            continue
        contours = resolved_contours(font, glyph)
        if not contours:
            built.append(BuiltGlyph(glyph.name, pathops.Path(), WORD_SPACE))
            continue
        outline = round_pen_letter(contours, PEN_WIDTH).transform(1, 0, 0, 1, 0, lift)
        bearing = 0 if glyph.name in JOINING_GLYPHS else SIDE_BEARING
        left, _, right, _ = body_bounds(outline) if glyph.name in TAIL_HANGING_GLYPHS else outline.bounds
        shift = round(bearing - left)
        built.append(BuiltGlyph(glyph.name, outline.transform(1, 0, 0, 1, shift, 0), round(right + shift + bearing)))
    return built


def notdef_outline() -> pathops.Path:
    width, inset = round(CAP_HEIGHT * 0.6) - 2 * SIDE_BEARING, PEN_WIDTH / 2
    box = pathops.Path()
    for left, bottom, right, top, clockwise in (
        (SIDE_BEARING, 0, SIDE_BEARING + width, CAP_HEIGHT, False),
        (SIDE_BEARING + inset, inset, SIDE_BEARING + width - inset, CAP_HEIGHT - inset, True),
    ):
        corners = [(left, bottom), (right, bottom), (right, top), (left, top)]
        if clockwise:
            corners.reverse()
        box.moveTo(*corners[0])
        for corner in corners[1:]:
            box.lineTo(*corner)
        box.close()
    return box


def kerning_feature(font: SourceFont, kept: set[str]) -> str:
    by_index = font.by_index()
    rules: list[str] = []
    for glyph in font.glyphs.values():
        for other_index, offset in glyph.pair_kerns:
            other = by_index[other_index].name
            if glyph.name in kept and other in kept and offset:
                rules.append(f"  pos {glyph.name} {other} {offset};")
    for table in font.kern_tables:
        for left_index, left in enumerate(table.left_classes, start=1):
            left_kept = [name for name in left if name in kept]
            for right_index, right in enumerate(table.right_classes, start=1):
                right_kept = [name for name in right if name in kept]
                offset = table.value(left_index, right_index)
                if offset and left_kept and right_kept:
                    rules.append(f"  pos [{' '.join(left_kept)}] [{' '.join(right_kept)}] {offset};")
    return "languagesystem DFLT dflt;\nlanguagesystem latn dflt;\nfeature kern {\n" + "\n".join(rules) + "\n} kern;\n"


def postscript_name(family: str) -> str:
    return "".join(family.split()) + "-Regular"


def write_font(glyphs: list[BuiltGlyph], source: SourceFont, family: str, out_dir: Path, flavour: str) -> Path:
    order = [glyph.name for glyph in glyphs]
    by_name = {glyph.name: glyph for glyph in glyphs}
    cmap = {codepoint: glyph.name for codepoint, glyph in source.by_codepoint().items() if glyph.name in by_name}
    ps_name = postscript_name(family)
    builder = FontBuilder(UNITS_PER_EM, isTTF=flavour == "ttf")
    builder.setupGlyphOrder(order)
    builder.setupCharacterMap(cmap)
    if flavour == "otf":
        charstrings = {}
        for glyph in glyphs:
            pen = T2CharStringPen(glyph.advance, None)
            glyph.outline.draw(pen)
            charstrings[glyph.name] = pen.getCharString()
        builder.setupCFF(ps_name, {"FullName": f"{family} Regular", "FamilyName": family, "Weight": "Regular"}, charstrings, {})
    else:
        tt_glyphs = {}
        for glyph in glyphs:
            pen = TTGlyphPen(None)
            clockwise = pathops.Path(glyph.outline)
            clockwise.reverse()
            clockwise.draw(Cu2QuPen(pen, max_err=0.5, reverse_direction=False))
            tt_glyphs[glyph.name] = pen.glyph()
        builder.setupGlyf(tt_glyphs)
    inked = [glyph.outline.bounds for glyph in glyphs if len(glyph.outline)]
    y_max, y_min = round(max(b[3] for b in inked)), round(min(b[1] for b in inked))
    ascender, descender = round(UNITS_PER_EM * 0.8), -round(UNITS_PER_EM * 0.2)
    builder.setupHorizontalMetrics({glyph.name: (glyph.advance, round(glyph.outline.bounds[0]) if len(glyph.outline) else 0) for glyph in glyphs})
    builder.setupHorizontalHeader(ascent=ascender, descent=descender, lineGap=0)
    builder.setupNameTable(
        {
            "copyright": COPYRIGHT,
            "familyName": family,
            "styleName": "Regular",
            "uniqueFontIdentifier": f"{VERSION};NONE;{ps_name}",
            "fullName": f"{family} Regular",
            "version": f"Version {VERSION}",
            "psName": ps_name,
            "designer": DESIGNERS,
            "description": "A round-pen lettering face for drawings and labels, printable ASCII only.",
            "licenseDescription": LICENCE,
            "licenseInfoURL": LICENCE_URL,
        },
        windows=True,
        mac=False,
    )
    x_glyph = by_name[cmap[ord("x")]]
    underscore = by_name[cmap[ord("_")]].outline.bounds
    builder.setupOS2(
        version=4,
        sTypoAscender=ascender,
        sTypoDescender=descender,
        sTypoLineGap=0,
        usWinAscent=max(ascender, y_max),
        usWinDescent=max(-descender, -y_min),
        sCapHeight=round(CAP_HEIGHT),
        sxHeight=round(x_glyph.outline.bounds[3]),
        achVendID="NONE",
        usWeightClass=400,
        fsType=0,
        fsSelection=0b1100_0000,
        usDefaultChar=0,
        usBreakChar=32,
        usMaxContext=2,
    )
    builder.setupPost(underlinePosition=round((underscore[1] + underscore[3]) / 2), underlineThickness=round(underscore[3] - underscore[1]))
    addOpenTypeFeaturesFromString(builder.font, kerning_feature(source, set(order)))
    builder.font["OS/2"].recalcUnicodeRanges(builder.font)
    builder.font["OS/2"].recalcCodePageRanges(builder.font)
    pinned = timestampFromString(BUILD_TIMESTAMP)
    builder.font["head"].created = pinned
    builder.font["head"].modified = pinned
    builder.font.recalcTimestamp = False
    path = out_dir / f"{''.join(family.split())}-Regular.{flavour}"
    builder.save(path)
    return path


def main() -> None:
    parser = argparse.ArgumentParser(description="Build the lettering face from the round-pen stroke source.")
    parser.add_argument("--family", default="Bench Gothic", help="family name written into the font and its file names")
    parser.add_argument("--source", type=Path, help="local copy of the stroke source; fetched and checked by sha256 when absent")
    parser.add_argument("--out", type=Path, default=Path(__file__).resolve().parent)
    args = parser.parse_args()
    if RESERVED_FONT_NAME in "".join(args.family.lower().split()):
        raise SystemExit("the family name may not use the source's Reserved Font Name")
    source = read_sfd(source_path(args.source))
    glyphs = build_glyphs(source)
    args.out.mkdir(parents=True, exist_ok=True)
    for flavour in ("otf", "ttf"):
        print(write_font(glyphs, source, args.family, args.out, flavour))


if __name__ == "__main__":
    main()
