#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.12"
# dependencies = ["fonttools==4.69.1", "skia-pathops==0.9.2"]
# ///
import argparse
import string
from dataclasses import dataclass
from pathlib import Path
from statistics import median

import pathops
from fontTools.pens.areaPen import AreaPen
from fontTools.pens.recordingPen import RecordingPen
from fontTools.ttLib import TTFont

TEST_STRINGS = [
    "drawn",
    "redrawn",
    "boards",
    "streams",
    "measured",
    "amplifier card",
    "QUAD 33 M12017 ISS 2",
    "R15 4k7 C12 100n +15V GND",
]
NAMING_IDS = (1, 2, 3, 4, 6, 16, 17, 18, 21, 22, 25)
RESERVED_FONT_NAME = "routedgothic"


@dataclass
class Face:
    font: TTFont

    @property
    def cmap(self) -> dict[int, str]:
        return self.font.getBestCmap()

    @property
    def units_per_em(self) -> int:
        return self.font["head"].unitsPerEm

    def outline(self, char: str) -> pathops.Path:
        path = pathops.Path()
        self.font.getGlyphSet()[self.cmap[ord(char)]].draw(path.getPen())
        return path

    def advance(self, char: str) -> int:
        return self.font["hmtx"][self.cmap[ord(char)]][0]

    @property
    def cap_height(self) -> float:
        bounds = self.outline("H").bounds
        return bounds[3] - bounds[1]

    def board_width(self, text: str) -> float:
        return sum(self.units_per_em / 2 if char == " " else self.advance(char) for char in text) / self.cap_height


def chord(outline: pathops.Path, y: float) -> float:
    band = pathops.Path()
    band.moveTo(-10_000, y - 0.5)
    band.lineTo(10_000, y - 0.5)
    band.lineTo(10_000, y + 0.5)
    band.lineTo(-10_000, y + 0.5)
    band.close()
    cut = pathops.op(outline, band, pathops.PathOp.INTERSECTION)
    return min(piece.bounds[2] - piece.bounds[0] for piece in cut.contours)


def contour_problems(face: Face, char: str) -> list[str]:
    name = face.cmap[ord(char)]
    recording = RecordingPen()
    face.font.getGlyphSet()[name].draw(recording)
    problems: list[str] = []
    openings = sum(1 for operator, _ in recording.value if operator == "moveTo")
    closings = sum(1 for operator, _ in recording.value if operator == "closePath")
    if openings != closings:
        problems.append("open contour")
    contours = list(face.outline(char).contours)
    for contour in contours:
        alone = pathops.Path(contour)
        alone.simplify(fix_winding=False)
        if len(list(alone.contours)) != 1 or abs(alone.area - contour.area) > 0.5:
            problems.append("self-intersection")
    for index, contour in enumerate(contours):
        for other in contours[index + 1 :]:
            shared = pathops.op(contour, other, pathops.PathOp.INTERSECTION).area
            if 0.5 < shared < min(contour.area, other.area) - 0.5:
                problems.append("contours cross")
    outer_sign = 1 if "CFF " in face.font else -1
    for index, contour in enumerate(contours):
        depth = sum(
            1
            for other_index, other in enumerate(contours)
            if other_index != index and abs(pathops.op(contour, other, pathops.PathOp.INTERSECTION).area - contour.area) < 0.5
        )
        area = AreaPen()
        contour.draw(area)
        expected = outer_sign if depth % 2 == 0 else -outer_sign
        if area.value * expected <= 0:
            problems.append("winding")
    return sorted(set(problems))


def report(path: Path, reference: Path | None) -> None:
    face = Face(TTFont(path))
    cap = face.cap_height
    h_outline = face.outline("H")
    stem = chord(h_outline, cap * 0.25)
    x_height = face.outline("x").bounds[3]
    print(f"{path.name}: {face.units_per_em} units per em, cap {cap:.0f} ({cap / face.units_per_em:.4f} em)")
    print(f"  stem {stem:.1f}, stem / cap {stem / cap:.4f}; x-height {x_height:.0f}, x-height / cap {x_height / cap:.4f}")
    bearings: dict[str, tuple[int, int]] = {}
    for code in range(33, 127):
        char = chr(code)
        bounds = face.outline(char).bounds
        bearings[char] = (round(bounds[0]), round(face.advance(char) - bounds[2]))
    uneven = {char: pair for char, pair in bearings.items() if pair != bearings["H"]}
    print(f"  side bearings {bearings['H']} on {94 - len(uneven)} of 94 inked glyphs; others {uneven}")
    print(f"  word space {face.advance(' ')} ({face.advance(' ') / face.units_per_em:.4f} em); half em / cap {face.units_per_em / 2 / cap:.4f}")
    lowercase = [face.advance(char) for char in string.ascii_lowercase]
    print(f"  median lowercase advance / cap {median(lowercase) / cap:.4f}")
    other = Face(TTFont(reference)) if reference else None
    for text in TEST_STRINGS:
        width = face.board_width(text)
        line = f"  {text!r:30} {width:7.3f} cap"
        if other:
            line += f"  reference {other.board_width(text):7.3f} cap  ratio {width / other.board_width(text) * 100:6.1f} %"
        print(line)
    problems = {chr(code): found for code in range(33, 127) if (found := contour_problems(face, chr(code)))}
    print(f"  outline problems: {problems or 'none'}")
    missing = "".join(chr(code) for code in range(32, 127) if code not in face.cmap)
    print(f"  printable ASCII missing: {missing or 'none'}")
    names = {record.nameID: record.toUnicode() for record in face.font["name"].names}
    reserved = [name_id for name_id in NAMING_IDS if RESERVED_FONT_NAME in "".join(names.get(name_id, "").lower().split())]
    print(f"  naming records using the Reserved Font Name: {reserved or 'none'}")
    for name_id in sorted(names):
        print(f"    name {name_id}: {names[name_id]}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Measure and validate the built lettering face.")
    parser.add_argument("fonts", type=Path, nargs="+")
    parser.add_argument("--reference", type=Path, help="a font whose string widths the face is compared against")
    args = parser.parse_args()
    for path in args.fonts:
        report(path, args.reference)


if __name__ == "__main__":
    main()
