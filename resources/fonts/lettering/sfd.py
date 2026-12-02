import re
from dataclasses import dataclass, field
from pathlib import Path

type Point = tuple[float, float]
type Matrix = tuple[float, float, float, float, float, float]

IDENTITY: Matrix = (1.0, 0.0, 0.0, 1.0, 0.0, 0.0)


@dataclass
class Segment:
    kind: str
    points: tuple[Point, ...]


@dataclass
class Contour:
    start: Point
    segments: list[Segment] = field(default_factory=list)


@dataclass
class Reference:
    glyph_index: int
    matrix: Matrix


@dataclass
class SourceGlyph:
    name: str
    codepoint: int = -1
    glyph_index: int = -1
    advance: int = 0
    contours: list[Contour] = field(default_factory=list)
    references: list[Reference] = field(default_factory=list)
    pair_kerns: list[tuple[int, int]] = field(default_factory=list)


@dataclass
class KernClassTable:
    left_classes: list[list[str]]
    right_classes: list[list[str]]
    values: list[int]

    def value(self, left: int, right: int) -> int:
        return self.values[left * (len(self.right_classes) + 1) + right]


@dataclass
class SourceFont:
    glyphs: dict[str, SourceGlyph]
    kern_tables: list[KernClassTable]

    def by_index(self) -> dict[int, SourceGlyph]:
        return {glyph.glyph_index: glyph for glyph in self.glyphs.values()}

    def by_codepoint(self) -> dict[int, SourceGlyph]:
        return {glyph.codepoint: glyph for glyph in self.glyphs.values() if glyph.codepoint >= 0}


def _add_spline(tokens: list[str], contours: list[Contour]) -> None:
    kind_at = next(index for index, token in enumerate(tokens) if token in ("m", "l", "c"))
    numbers = [float(token) for token in tokens[:kind_at]]
    points = tuple((numbers[i], numbers[i + 1]) for i in range(0, len(numbers), 2))
    kind = tokens[kind_at]
    if kind == "m":
        contours.append(Contour(start=points[0]))
    else:
        contours[-1].segments.append(Segment(kind, points))


def _read_glyph(lines: list[str], at: int) -> tuple[SourceGlyph, int]:
    glyph = SourceGlyph(name=lines[at].split(":", 1)[1].strip())
    layer = ""
    in_splines = False
    at += 1
    while not lines[at].startswith("EndChar"):
        row = lines[at]
        if row.startswith("Encoding:"):
            fields = row.split()
            glyph.codepoint, glyph.glyph_index = int(fields[2]), int(fields[3])
        elif row.startswith("Width:"):
            glyph.advance = int(row.split()[1])
        elif row in ("Fore", "Back") or row.startswith("Layer:"):
            layer = row
        elif row.startswith("SplineSet"):
            in_splines = True
        elif row.startswith("EndSplineSet"):
            in_splines = False
        elif in_splines and layer == "Fore":
            _add_spline(row.split(), glyph.contours)
        elif row.startswith("Refer:") and layer == "Fore":
            parts = row.split()
            values = tuple(float(value) for value in parts[4:10])
            glyph.references.append(Reference(int(parts[1]), (values[0], values[1], values[2], values[3], values[4], values[5])))
        elif row.startswith("Kerns2:"):
            glyph.pair_kerns.extend((int(index), int(offset)) for index, offset in re.findall(r"(\d+) (-?\d+) \"[^\"]*\"", row))
        at += 1
    return glyph, at


def _read_kern_classes(lines: list[str], at: int) -> tuple[KernClassTable, int]:
    left_count, right_count = (int(value) for value in lines[at].split()[1:3])
    left = [lines[at + 1 + k].split()[1:] for k in range(left_count - 1)]
    right = [lines[at + left_count + k].split()[1:] for k in range(right_count - 1)]
    values = [int(value) for value in re.findall(r"(-?\d+) \{[^}]*\}", lines[at + left_count + right_count - 1])]
    return KernClassTable(left, right, values), at + left_count + right_count


def read_sfd(path: Path) -> SourceFont:
    lines = path.read_text(encoding="utf-8").split("\n")
    glyphs: dict[str, SourceGlyph] = {}
    kern_tables: list[KernClassTable] = []
    at = 0
    while at < len(lines):
        if lines[at].startswith("KernClass2:"):
            table, at = _read_kern_classes(lines, at)
            kern_tables.append(table)
            continue
        if lines[at].startswith("StartChar:"):
            glyph, at = _read_glyph(lines, at)
            glyphs[glyph.name] = glyph
        at += 1
    return SourceFont(glyphs, kern_tables)


def _apply(point: Point, matrix: Matrix) -> Point:
    a, b, c, d, e, f = matrix
    return (a * point[0] + c * point[1] + e, b * point[0] + d * point[1] + f)


def _compose(inner: Matrix, outer: Matrix) -> Matrix:
    a, b, c, d, e, f = inner
    A, B, C, D, E, F = outer
    return (a * A + b * C, a * B + b * D, c * A + d * C, c * B + d * D, e * A + f * C + E, e * B + f * D + F)


def resolved_contours(font: SourceFont, glyph: SourceGlyph, matrix: Matrix = IDENTITY) -> list[Contour]:
    by_index = font.by_index()
    contours = [
        Contour(_apply(contour.start, matrix), [Segment(s.kind, tuple(_apply(p, matrix) for p in s.points)) for s in contour.segments])
        for contour in glyph.contours
    ]
    for reference in glyph.references:
        contours.extend(resolved_contours(font, by_index[reference.glyph_index], _compose(reference.matrix, matrix)))
    return contours
