#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.12"
# dependencies = [
#   "gerbonara==1.6.3",
#   "numpy>=2.1",
#   "opencv-python-headless>=4.10",
#   "shapely>=2.0",
# ]
# ///
"""Geometric diff of two PCB fabrication sets (Gerber RS-274X layers and Excellon drills, one zip per board).

Every Gerber layer is rasterised from both sets onto one grid with pixel-centre sampling and file-order dark and
clear polarity. The symmetric difference is grouped into 8-connected clusters, each with its area, bounding box,
sign (copper added or removed in B) and edge displacement (furthest distance from a differing pixel to the other
set's copper). Clusters that are more than edge noise are re-rendered at a finer pixel to measure their width
and the copper spacing around them. Every drilled hole is measured on the inner planes in both sets: whether it
joins the plane, its pad and antipad radii, and its radial clearance to the plane. Drills are compared as hole
multisets, flashes as (position, aperture) multisets, and pours present in only one set are listed from each
set's fab.circuit.json.

Usage:
    uv run fabgeomdiff.py <dirA> <dirB> [--board NAME ...] [--json out.json] [--pixel 0.01] [--fine 0.0025]

Each <dir> holds <board>.zip and, optionally, <board>/fab.circuit.json, which names the element at each
difference and the nets of holes and pours. Without --board, every zip present in both directories is compared.
"""

from __future__ import annotations

import argparse
import json
import math
import re
import sys
import time
import warnings
import zipfile
from collections import Counter, defaultdict
from collections.abc import Iterator
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import cv2
import numpy as np
import shapely
from gerbonara import ExcellonFile, GerberFile
from gerbonara import graphic_objects as go
from gerbonara import graphic_primitives as gp
from gerbonara.apertures import ApertureMacroInstance
from gerbonara.utils import MM, approximate_arc
from shapely import STRtree
from shapely.geometry import LineString, MultiPoint, Point, Polygon, box
from shapely.geometry.base import BaseGeometry

NOISE_PX = 1.5
SAMPLES_PER_CLUSTER = 24
WINDOW_EXPAND_MM = 0.6
HOLE_WINDOW_EXTRA_MM = 1.5
HOLE_PIXEL_MM = 0.005
MAX_WINDOWS_PER_LAYER = 3000
SILK_STROKE_DISP_MM = 0.05

LAYER_SIDE = {
    "F_Cu": "top", "B_Cu": "bottom", "In1_Cu": "inner1", "In2_Cu": "inner2",
    "F_Mask": "top", "B_Mask": "bottom", "F_Paste": "top", "B_Paste": "bottom",
    "F_SilkScreen": "top", "B_SilkScreen": "bottom",
}
INNER_LAYERS = {"In1_Cu": "inner1", "In2_Cu": "inner2"}


def layer_family(layer: str) -> str:
    if layer.endswith("_Cu"):
        return "copper"
    for family in ("Mask", "Paste", "SilkScreen"):
        if layer.endswith(family):
            return family.lower()
    return "edge"


@dataclass(frozen=True)
class FlashRec:
    x: float
    y: float
    signature: str
    extent: tuple[float, float]


@dataclass
class ShapeSet:
    pts: list[np.ndarray]
    dark: np.ndarray
    bbox: np.ndarray

    @classmethod
    def build(cls, pts: list[np.ndarray], dark: list[bool]) -> ShapeSet:
        bbox = np.array([[p[:, 0].min(), p[:, 1].min(), p[:, 0].max(), p[:, 1].max()] for p in pts]) if pts else np.zeros((0, 4))
        return cls(pts, np.array(dark, dtype=bool), bbox)


@dataclass
class ParsedLayer:
    shapes: ShapeSet
    flashes: list[FlashRec]
    objects: Counter[str]
    unsupported: Counter[str]
    warnings: list[str]


@dataclass(frozen=True)
class Hole:
    x: float
    y: float
    diameter: float
    plated: bool
    slot_to: tuple[float, float] | None
    label: str


def circle_points(x: float, y: float, r: float, tol: float) -> np.ndarray:
    n = 8 if r <= tol else max(8, math.ceil(math.pi / math.acos(1 - tol / r)))
    a = np.linspace(0.0, 2 * math.pi, n, endpoint=False)
    return np.column_stack((x + r * np.cos(a), y + r * np.sin(a)))


def stadium_points(x1: float, y1: float, x2: float, y2: float, w: float, tol: float) -> np.ndarray:
    r = w / 2
    if math.hypot(x2 - x1, y2 - y1) < 1e-9:
        return circle_points(x1, y1, r, tol)
    ang = math.atan2(y2 - y1, x2 - x1)
    n = 4 if r <= tol else max(4, math.ceil(math.pi / (2 * math.acos(1 - tol / r))))
    a2 = np.linspace(ang - math.pi / 2, ang + math.pi / 2, n + 1)
    a1 = a2 + math.pi
    return np.vstack((
        np.column_stack((x2 + r * np.cos(a2), y2 + r * np.sin(a2))),
        np.column_stack((x1 + r * np.cos(a1), y1 + r * np.sin(a1))),
    ))


def rect_points(p: gp.Rectangle) -> np.ndarray:
    c, s = math.cos(p.rotation), math.sin(p.rotation)
    corners = np.array([[-p.w / 2, -p.h / 2], [p.w / 2, -p.h / 2], [p.w / 2, p.h / 2], [-p.w / 2, p.h / 2]])
    return corners @ np.array([[c, s], [-s, c]]) + np.array([p.x, p.y])


def tessellate(prim: gp.GraphicPrimitive, tol: float, unsupported: Counter[str]) -> list[np.ndarray]:
    match prim:
        case gp.Circle():
            return [circle_points(prim.x, prim.y, prim.r, tol)]
        case gp.Rectangle():
            return [rect_points(prim)]
        case gp.Line():
            if prim.width <= 0:
                unsupported["zero-width stroke, no area, not drawn"] += 1
                return []
            return [stadium_points(prim.x1, prim.y1, prim.x2, prim.y2, prim.width, tol)]
        case gp.Arc():
            if prim.width <= 0:
                unsupported["zero-width arc, no area, not drawn"] += 1
                return []
            pts = approximate_arc(prim.cx, prim.cy, prim.x1, prim.y1, prim.x2, prim.y2, prim.clockwise, max_error=tol)
            return [stadium_points(*a, *b, prim.width, tol) for a, b in zip(pts, pts[1:])]
        case gp.ArcPoly():
            outline = prim.approximate_arcs(max_error=tol).outline
            return [np.asarray(outline, dtype=float)] if len(outline) >= 3 else []
    unsupported[f"primitive {type(prim).__name__}, not drawn"] += 1
    return []


def primitive_signature(prims: list[gp.GraphicPrimitive], x: float, y: float) -> str:
    parts = []
    for p in prims:
        match p:
            case gp.Circle():
                parts.append(f"circle d{2 * p.r:.4f}@{p.x - x:+.4f},{p.y - y:+.4f}")
            case gp.Rectangle():
                parts.append(f"rect {p.w:.4f}x{p.h:.4f} r{math.degrees(p.rotation):.1f}@{p.x - x:+.4f},{p.y - y:+.4f}")
            case gp.Line():
                parts.append(f"stroke w{p.width:.4f} {p.x1 - x:+.4f},{p.y1 - y:+.4f}>{p.x2 - x:+.4f},{p.y2 - y:+.4f}")
            case gp.ArcPoly():
                parts.append(f"poly{len(p.outline)}")
            case _:
                parts.append(type(p).__name__)
    return " + ".join(sorted(parts))


def aperture_name(ap: Any) -> str:
    if isinstance(ap, ApertureMacroInstance):
        return f"macro {ap.macro.name}(" + ",".join(f"{float(v):.4f}" for v in ap.parameters) + ")"
    return str(ap).strip("<>")


def parse_gerber(text: str, name: str, tol: float) -> ParsedLayer:
    unsupported: Counter[str] = Counter()
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        gf = GerberFile.from_string(text, filename=name)
    pts: list[np.ndarray] = []
    dark: list[bool] = []
    flashes: list[FlashRec] = []
    objects: Counter[str] = Counter()
    for obj in gf.objects:
        objects[f"{type(obj).__name__}{'' if obj.polarity_dark else ' clear'}"] += 1
        prims = list(obj.to_primitives(MM))
        drawn = [(poly, bool(prim.polarity_dark)) for prim in prims for poly in tessellate(prim, tol, unsupported)]
        pts += [poly for poly, _ in drawn]
        dark += [d for _, d in drawn]
        if isinstance(obj, go.Flash):
            fx, fy = MM(obj.x, obj.unit), MM(obj.y, obj.unit)
            extent = (0.0, 0.0)
            if drawn:
                stacked = np.vstack([poly for poly, _ in drawn])
                extent = (round(float(np.ptp(stacked[:, 0])), 3), round(float(np.ptp(stacked[:, 1])), 3))
            polarity = "" if obj.polarity_dark else "clear "
            flashes.append(FlashRec(round(fx, 4), round(fy, 4), f"{polarity}{aperture_name(obj.aperture)} = {primitive_signature(prims, fx, fy)}", extent))
    regions_in_text = len(re.findall(r"G36\*", text))
    if objects["Region"] + objects["Region clear"] != regions_in_text:
        unsupported[f"{regions_in_text} G36 blocks parsed as {objects['Region'] + objects['Region clear']} regions"] += 1
    return ParsedLayer(ShapeSet.build(pts, dark), flashes, objects, unsupported, sorted({str(w.message) for w in caught}))


def excellon_hit_labels(text: str) -> dict[tuple[float, float], str]:
    labels: dict[int, str] = {}
    pending, tool, in_body = "", -1, False
    hits: dict[tuple[float, float], str] = {}
    for raw in text.splitlines():
        line = raw.strip()
        if not in_body:
            if m := re.match(r";\s*#@!\s*TA\.AperFunction,(.*)", line):
                pending = m.group(1).strip()
            elif m := re.match(r"T(\d+)C", line):
                labels[int(m.group(1))] = pending
                pending = ""
            elif line == "%":
                in_body = True
        elif m := re.fullmatch(r"T(\d+)", line):
            tool = int(m.group(1))
        elif m := re.match(r"X(-?[\d.]+)Y(-?[\d.]+)", line):
            hits[(round(float(m.group(1)), 4), round(float(m.group(2)), 4))] = labels.get(tool, "")
    return hits


def parse_excellon(text: str, name: str) -> tuple[list[Hole], list[str]]:
    plated = "NonPlated" not in text and "npth" not in name.lower()
    labels = excellon_hit_labels(text)
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        ef = ExcellonFile.from_string(text, filename=name, plated=plated)
    holes = []
    for obj in ef.objects:
        dia = round(MM(obj.aperture.diameter, obj.aperture.unit), 4)
        if isinstance(obj, go.Flash):
            x, y = round(MM(obj.x, obj.unit), 4), round(MM(obj.y, obj.unit), 4)
            holes.append(Hole(x, y, dia, plated, None, labels.get((x, y), "unlabelled")))
        elif isinstance(obj, go.Line):
            x, y = round(MM(obj.x1, obj.unit), 4), round(MM(obj.y1, obj.unit), 4)
            end = (round(MM(obj.x2, obj.unit), 4), round(MM(obj.y2, obj.unit), 4))
            holes.append(Hole(x, y, dia, plated, end, labels.get((x, y), "unlabelled")))
        else:
            holes.append(Hole(math.nan, math.nan, dia, plated, None, f"unsupported {type(obj).__name__}"))
    return holes, sorted({str(w.message) for w in caught})


def fill_polygon(img: np.ndarray, uv: np.ndarray, value: int) -> None:
    height, width = img.shape
    u1, v1 = uv[:, 0], uv[:, 1]
    u2, v2 = np.roll(u1, -1), np.roll(v1, -1)
    r_start = np.clip(np.ceil(np.minimum(v1, v2)), 0, height).astype(np.int64)
    r_end = np.clip(np.ceil(np.maximum(v1, v2)), 0, height).astype(np.int64)
    k = r_end - r_start
    keep = np.flatnonzero(k > 0)
    c_lo = max(0, math.ceil(float(u1.min())))
    c_hi = min(width - 1, math.floor(float(u1.max())))
    if keep.size == 0 or c_lo > c_hi:
        return
    kk = k[keep]
    edge = np.repeat(keep, kk)
    rows = r_start[edge] + (np.arange(kk.sum()) - np.repeat(np.cumsum(kk) - kk, kk))
    x = u1[edge] + (rows - v1[edge]) * (u2[edge] - u1[edge]) / (v2[edge] - v1[edge])
    ncol = c_hi - c_lo + 1
    cols = np.clip(np.ceil(x).astype(np.int64) - c_lo, 0, ncol)
    rmin, rmax = int(rows.min()), int(rows.max())
    nrow = rmax - rmin + 1
    keys, counts = np.unique((rows - rmin) * (ncol + 1) + cols, return_counts=True)
    toggles = np.zeros(nrow * (ncol + 1), dtype=np.uint8)
    toggles[keys] = (counts & 1).astype(np.uint8)
    inside = np.bitwise_xor.accumulate(toggles.reshape(nrow, ncol + 1), axis=1)[:, :ncol].view(bool)
    img[rmin:rmax + 1, c_lo:c_hi + 1][inside] = value


def render(ss: ShapeSet, x0: float, ytop: float, p: float, w: int, h: int) -> np.ndarray:
    img = np.zeros((h, w), dtype=np.uint8)
    if not ss.pts:
        return img
    x1, ybot = x0 + w * p, ytop - h * p
    bb = ss.bbox
    for i in np.flatnonzero((bb[:, 2] >= x0 - p) & (bb[:, 0] <= x1 + p) & (bb[:, 3] >= ybot - p) & (bb[:, 1] <= ytop + p)):
        pts = ss.pts[i]
        uv = np.column_stack(((pts[:, 0] - x0) / p - 0.5, (ytop - pts[:, 1]) / p - 0.5))
        fill_polygon(img, uv, 1 if ss.dark[i] else 0)
    return img


@dataclass
class Grid:
    x0: float
    ytop: float
    p: float
    w: int
    h: int


def board_grid(layers: list[ParsedLayer], p: float) -> Grid:
    boxes = np.vstack([layer.shapes.bbox for layer in layers if layer.shapes.pts])
    xmin, ymin = boxes[:, 0].min() - 0.5, boxes[:, 1].min() - 0.5
    xmax, ymax = boxes[:, 2].max() + 0.5, boxes[:, 3].max() + 0.5
    x0, ytop = math.floor(xmin / p) * p, math.ceil(ymax / p) * p
    return Grid(x0, ytop, p, math.ceil((xmax - x0) / p), math.ceil((ytop - ymin) / p))


class DisjointSet:
    def __init__(self) -> None:
        self.parent: list[int] = []

    def add(self, n: int) -> int:
        start = len(self.parent)
        self.parent.extend(range(start, start + n))
        return start

    def find(self, a: int) -> int:
        root = a
        while self.parent[root] != root:
            root = self.parent[root]
        while self.parent[a] != root:
            self.parent[a], a = root, self.parent[a]
        return root

    def union(self, a: int, b: int) -> None:
        ra, rb = self.find(a), self.find(b)
        if ra != rb:
            self.parent[max(ra, rb)] = min(ra, rb)


@dataclass
class Piece:
    area: int
    c0: int
    r0: int
    c1: int
    r1: int
    added: int
    disp: float
    sx: float
    sy: float
    samples: list[tuple[int, int]]

    def absorb(self, o: Piece) -> None:
        self.area += o.area
        self.c0, self.r0, self.c1, self.r1 = min(self.c0, o.c0), min(self.r0, o.r0), max(self.c1, o.c1), max(self.r1, o.r1)
        self.added += o.added
        self.disp = max(self.disp, o.disp)
        self.sx += o.sx
        self.sy += o.sy
        self.samples = (self.samples + o.samples)[:: max(1, (len(self.samples) + len(o.samples)) // SAMPLES_PER_CLUSTER)]


def sample_per_label(lab: np.ndarray, rr: np.ndarray, cc: np.ndarray, n: int) -> list[list[tuple[int, int]]]:
    order = np.argsort(lab, kind="stable")
    sl = lab[order]
    starts = np.searchsorted(sl, np.arange(n))
    counts = np.bincount(lab, minlength=n)
    step = np.maximum(1, counts // SAMPLES_PER_CLUSTER)
    rank = np.arange(sl.size) - starts[sl]
    pick = order[rank % step[sl] == 0]
    out: list[list[tuple[int, int]]] = [[] for _ in range(n)]
    for i, r, c in zip(lab[pick].tolist(), rr[pick].tolist(), cc[pick].tolist()):
        out[i].append((r, c))
    return out


def raster_diff(a: ShapeSet, b: ShapeSet, grid: Grid, strip_px: int) -> tuple[int, int, list[Piece]]:
    rows_per_strip = max(256, strip_px // max(1, grid.w))
    margin = 64
    dsu = DisjointSet()
    pieces: list[Piece] = []
    prev_row: np.ndarray | None = None
    xor_px = added_px = 0
    for r0 in range(0, grid.h, rows_per_strip):
        r1 = min(grid.h, r0 + rows_per_strip)
        top, bottom = max(0, r0 - margin), min(grid.h, r1 + margin)
        ytop = grid.ytop - top * grid.p
        ia = render(a, grid.x0, ytop, grid.p, grid.w, bottom - top)
        ib = render(b, grid.x0, ytop, grid.p, grid.w, bottom - top)
        core = slice(r0 - top, r1 - top)
        xor = (ia ^ ib)[core]
        if not xor.any():
            prev_row = None
            continue
        n, labels, stats, _ = cv2.connectedComponentsWithStats(xor, connectivity=8, ltype=cv2.CV_32S)
        start = dsu.add(n - 1)
        dist_a = cv2.distanceTransform((ia == 0).astype(np.uint8), cv2.DIST_L2, cv2.DIST_MASK_PRECISE)[core]
        dist_b = cv2.distanceTransform((ib == 0).astype(np.uint8), cv2.DIST_L2, cv2.DIST_MASK_PRECISE)[core]
        nz = np.flatnonzero(xor)
        lab = labels.ravel()[nz]
        added = ib[core].ravel()[nz].astype(bool)
        disp = np.where(added, dist_a.ravel()[nz], dist_b.ravel()[nz]).astype(np.float64)
        rr, cc = np.divmod(nz, grid.w)
        rr += r0
        dmax = np.zeros(n)
        np.maximum.at(dmax, lab, disp)
        n_added = np.bincount(lab, weights=added, minlength=n)
        sx = np.bincount(lab, weights=cc, minlength=n)
        sy = np.bincount(lab, weights=rr, minlength=n)
        samples = sample_per_label(lab, rr, cc, n)
        for i in range(1, n):
            x, y, w, h, area = (int(v) for v in stats[i])
            pieces.append(Piece(area, x, y + r0, x + w - 1, y + r0 + h - 1, int(n_added[i]), float(dmax[i]), float(sx[i]), float(sy[i]), samples[i]))
        first = np.where(labels[0] > 0, labels[0] + start, 0).astype(np.int64)
        if prev_row is not None:
            for dx in (-1, 0, 1):
                pa = prev_row[max(0, -dx):grid.w - max(0, dx)]
                pb = first[max(0, dx):grid.w - max(0, -dx)]
                both = (pa > 0) & (pb > 0)
                for ga, gb in set(zip(pa[both].tolist(), pb[both].tolist())):
                    dsu.union(ga - 1, gb - 1)
        prev_row = np.where(labels[-1] > 0, labels[-1] + start, 0).astype(np.int64)
        xor_px += int(nz.size)
        added_px += int(added.sum())
    merged: dict[int, Piece] = {}
    for i, piece in enumerate(pieces):
        root = dsu.find(i)
        if root in merged:
            merged[root].absorb(piece)
        else:
            merged[root] = piece
    return xor_px, added_px, list(merged.values())


def piece_to_cluster(pc: Piece, grid: Grid) -> dict[str, Any]:
    p = grid.p
    return {
        "area_mm2": pc.area * p * p,
        "added_mm2": pc.added * p * p,
        "removed_mm2": (pc.area - pc.added) * p * p,
        "sign": "added" if pc.added == pc.area else "removed" if pc.added == 0 else "mixed",
        "bbox": [grid.x0 + pc.c0 * p, grid.ytop - (pc.r1 + 1) * p, grid.x0 + (pc.c1 + 1) * p, grid.ytop - pc.r0 * p],
        "centroid": [grid.x0 + (pc.sx / pc.area + 0.5) * p, grid.ytop - (pc.sy / pc.area + 0.5) * p],
        "disp_mm": pc.disp * p,
        "samples": [[grid.x0 + (c + 0.5) * p, grid.ytop - (r + 0.5) * p] for r, c in pc.samples],
    }


def spacing_from(touched: np.ndarray, others: np.ndarray, p: float) -> float | None:
    found = spacing_at(touched, others, p)
    return None if found is None else found[0]


def spacing_at(touched: np.ndarray, others: np.ndarray, p: float) -> tuple[float, tuple[int, int], tuple[int, int]] | None:
    if not touched.any() or not others.any():
        return None
    dt = cv2.distanceTransform((~touched).astype(np.uint8), cv2.DIST_L2, cv2.DIST_MASK_PRECISE)
    r, c = np.unravel_index(np.argmin(np.where(others, dt, np.inf)), dt.shape)
    k = int(math.ceil(dt[r, c])) + 2
    r0, c0 = max(0, r - k), max(0, c - k)
    tr, tc = np.nonzero(touched[r0:r + k + 1, c0:c + k + 1])
    j = int(np.argmin((tr + r0 - r) ** 2 + (tc + c0 - c) ** 2))
    return float((dt[r, c] - 1) * p), (int(r), int(c)), (int(tr[j] + r0), int(tc[j] + c0))


def window_metrics(a: ShapeSet, b: ShapeSet, cluster: dict[str, Any], pf: float) -> dict[str, Any]:
    bx0, by0, bx1, by1 = cluster["bbox"]
    x0, ytop = bx0 - WINDOW_EXPAND_MM, by1 + WINDOW_EXPAND_MM
    w, h = math.ceil((bx1 - bx0 + 2 * WINDOW_EXPAND_MM) / pf), math.ceil((by1 - by0 + 2 * WINDOW_EXPAND_MM) / pf)
    ia, ib = render(a, x0, ytop, pf, w, h), render(b, x0, ytop, pf, w, h)
    xor = (ia ^ ib).astype(bool)
    e = math.floor(WINDOW_EXPAND_MM / pf)
    mask = np.zeros_like(xor)
    mask[e:h - e, e:w - e] = xor[e:h - e, e:w - e]
    out: dict[str, Any] = {"fine_pixel_mm": pf, "fine_area_mm2": float(mask.sum() * pf * pf)}
    if not mask.any():
        return out
    inner = cv2.distanceTransform(mask.astype(np.uint8), cv2.DIST_L2, cv2.DIST_MASK_PRECISE)
    out["width_mm"] = float((2 * inner.max() - 1) * pf)
    grown = cv2.dilate(mask.astype(np.uint8), np.ones((3, 3), np.uint8)).astype(bool)
    for tag, img in (("A", ia), ("B", ib)):
        _, lab = cv2.connectedComponents(img, connectivity=8)
        ids = np.unique(lab[grown & (img > 0)])
        touched = np.isin(lab, ids[ids > 0])
        found = spacing_at(touched, (lab > 0) & ~touched, pf)
        out[f"spacing_{tag}_mm"] = None if found is None else found[0]
        if found is not None:
            out[f"spacing_{tag}_other_xy"] = [x0 + (found[1][1] + 0.5) * pf, ytop - (found[1][0] + 0.5) * pf]
            out[f"spacing_{tag}_own_xy"] = [x0 + (found[2][1] + 0.5) * pf, ytop - (found[2][0] + 0.5) * pf]
    return out


@dataclass
class HoleSite:
    x: float
    y: float
    drill: float
    plated: bool
    element: str
    net: str | None
    plane_net: dict[str, str | None] = field(default_factory=dict)


def measure_hole(win: np.ndarray, cu: float, cv: float, drill_r: float, p: float) -> dict[str, Any]:
    rows, cols = np.indices(win.shape)
    dist = np.hypot(cols - cu, rows - cv) * p
    _, lab = cv2.connectedComponents(win, connectivity=8)
    edge_ids = set(np.unique(np.concatenate((lab[0], lab[-1], lab[:, 0], lab[:, -1]))).tolist()) - {0}
    centre = int(lab[int(round(cv)), int(round(cu))])
    if centre and centre in edge_ids:
        return {"status": "joined", "pad_r": None, "antipad_r": None, "gap_plane": 0.0, "gap_other": None}
    plane = np.isin(lab, list(edge_ids))
    own = lab == centre if centre else dist <= drill_r
    other = (lab > 0) & ~plane & ~own
    return {
        "status": "pad" if centre else "bare",
        "pad_r": float(dist[own].max() + p / 2) if centre else None,
        "antipad_r": float(dist[plane].min() - p / 2) if plane.any() else None,
        "gap_plane": spacing_from(own, plane, p),
        "gap_other": spacing_from(own, other, p),
    }


def hole_metrics(a: ShapeSet, b: ShapeSet, site: HoleSite, side: str) -> dict[str, Any]:
    rad = site.drill / 2 + HOLE_WINDOW_EXTRA_MM
    p = HOLE_PIXEL_MM
    n = 2 * math.ceil(rad / p) + 1
    x0, ytop = site.x - n * p / 2, site.y + n * p / 2
    centre = (site.x - x0) / p - 0.5
    entry: dict[str, Any] = {"x": site.x, "y": site.y, "drill": site.drill, "plated": site.plated, "element": site.element,
                             "net": site.net, "plane_net": site.plane_net.get(side)}
    for tag, ss in (("A", a), ("B", b)):
        entry[tag] = measure_hole(render(ss, x0, ytop, p, n, n), centre, centre, site.drill / 2, p)
    return entry


@dataclass
class Feature:
    geom: BaseGeometry
    kind: str
    label: str
    net: str | None


def net_key(e: dict[str, Any]) -> str | None:
    key = e.get("subcircuit_connectivity_map_key")
    return None if key is None else f"{e.get('subcircuit_id', '')}|{key}"


class CircuitIndex:
    def __init__(self, cj: list[dict[str, Any]]) -> None:
        self.by_id = {e[f"{e['type']}_id"]: e for e in cj if f"{e['type']}_id" in e}
        self.net_names: dict[str, str] = {}
        for e in cj:
            if e["type"] == "source_net" and e.get("subcircuit_connectivity_map_key"):
                self.net_names.setdefault(net_key(e) or "", e.get("name", "?"))
        self.features: dict[str, list[Feature]] = defaultdict(list)
        self.pours: dict[str, list[tuple[BaseGeometry, str | None, str]]] = defaultdict(list)
        self.holes: list[tuple[float, float, str, str | None]] = []
        for e in cj:
            self._add(e)

    def component_name(self, e: dict[str, Any]) -> str:
        comp = self.by_id.get(e.get("pcb_component_id") or "")
        src = self.by_id.get(comp.get("source_component_id") or "") if comp else None
        return src.get("name", "?") if src else "?"

    def port_net(self, port_id: str | None) -> str | None:
        port = self.by_id.get(port_id or "")
        src = self.by_id.get(port.get("source_port_id") or "") if port else None
        return net_key(src) if src else None

    def net_name(self, key: str | None) -> str | None:
        return None if key is None else self.net_names.get(key, key.rsplit("_", 1)[-1])

    @staticmethod
    def pin_name(e: dict[str, Any]) -> str:
        hints = e.get("port_hints") or []
        return next((h for h in hints if h.startswith("pin")), hints[0] if hints else "")

    def _put(self, layers: tuple[str, ...], geom: BaseGeometry, kind: str, label: str, net: str | None) -> None:
        for layer in layers:
            self.features[layer].append(Feature(geom, kind, label, net))

    def _add(self, e: dict[str, Any]) -> None:
        copper = ("top", "bottom", "inner1", "inner2")
        match e["type"]:
            case "pcb_smtpad":
                net = self.net_name(self.port_net(e.get("pcb_port_id")))
                label = f"pad {self.component_name(e)} {self.pin_name(e)} ({net})"
                self._put((e["layer"], f"mask:{e['layer']}"), pad_geom(e), "smtpad", label, net)
            case "pcb_plated_hole":
                net = self.net_name(self.port_net(e.get("pcb_port_id")))
                label = f"plated hole {self.component_name(e)} {self.pin_name(e)} ({net})"
                self._put((*copper, "mask:top", "mask:bottom"), pad_geom(e), "plated_hole", label, net)
                self.holes.append((e["x"], e["y"], label, net))
            case "pcb_via":
                net = self.net_name(net_key(e))
                label = f"via ({net})"
                self._put(copper, Point(e["x"], e["y"]).buffer(e["outer_diameter"] / 2), "via", label, net)
                self.holes.append((e["x"], e["y"], label, net))
            case "pcb_hole":
                d = e.get("hole_diameter") or max(e.get("hole_width", 0), e.get("hole_height", 0))
                label = f"NPTH {self.component_name(e)}"
                self._put((*copper, "mask:top", "mask:bottom"), Point(e["x"], e["y"]).buffer(d / 2), "npth", label, None)
                self.holes.append((e["x"], e["y"], label, None))
            case "pcb_trace":
                route = e.get("route", [])
                for s, t in zip(route, route[1:]):
                    if s.get("route_type") == "wire" and t.get("route_type") == "wire" and s.get("layer") == t.get("layer"):
                        geom = LineString([(s["x"], s["y"]), (t["x"], t["y"])]).buffer(s.get("width", 0.15) / 2)
                        net = self.net_name(net_key(self.by_id.get(e.get("source_trace_id") or "", {})))
                        self._put((s["layer"],), geom, "trace", f"trace {e.get('source_trace_id', '')} ({net})", net)
            case "pcb_copper_pour" if e.get("shape") == "brep":
                bs = e["brep_shape"]
                outer = [(v["x"], v["y"]) for v in bs["outer_ring"]["vertices"]]
                inner = [[(v["x"], v["y"]) for v in r["vertices"]] for r in bs.get("inner_rings", [])]
                poly = shapely.make_valid(Polygon(outer, inner))
                key = net_key(self.by_id.get(e.get("source_net_id") or "", {}))
                self.pours[e["layer"]].append((poly, key, e["pcb_copper_pour_id"]))
                self._put((e["layer"],), poly.boundary, "pour", f"pour {e['pcb_copper_pour_id']} ({self.net_name(key)})", self.net_name(key))
            case "pcb_solder_paste":
                self._put((f"paste:{e['layer']}",), pad_geom(e), "paste", f"paste {self.component_name(e)}", None)
            case "pcb_silkscreen_text":
                fs = e.get("font_size", 1.0)
                ax, ay = e["anchor_position"]["x"], e["anchor_position"]["y"]
                half = max(fs, 0.7 * fs * len(e.get("text", "")))
                self._put((f"silk:{e['layer']}",), box(ax - half, ay - fs, ax + half, ay + fs), "silk_text", f"silk text '{e.get('text', '')}'", None)
            case "pcb_silkscreen_circle":
                c = Point(e["center"]["x"], e["center"]["y"])
                ring = c.buffer(e["radius"] + 0.2).difference(c.buffer(max(0.0, e["radius"] - 0.2)))
                self._put((f"silk:{e['layer']}",), ring, "silk_circle", f"silk circle {self.component_name(e)} r{e['radius']}", None)
            case "pcb_silkscreen_path" | "pcb_silkscreen_line" | "pcb_silkscreen_rect":
                geom = silk_geom(e)
                if geom is not None:
                    self._put((f"silk:{e['layer']}",), geom, "silk_path", f"silk {e['type'].removeprefix('pcb_silkscreen_')} {self.component_name(e)}", None)

    def plane_net_at(self, layer: str, x: float, y: float) -> str | None:
        pt = Point(x, y)
        for poly, key, _ in self.pours.get(layer, []):
            for part in getattr(poly, "geoms", [poly]):
                if isinstance(part, Polygon) and Polygon(part.exterior).contains(pt):
                    return self.net_name(key)
        return None

    def copper_at(self, layer: str, x: float, y: float, tol: float) -> tuple[str, str | None]:
        pt = Point(x, y)
        for kinds in (("smtpad", "plated_hole", "via"), ("trace",)):
            hits = sorted(((f.geom.distance(pt), f) for f in self.features.get(layer, []) if f.kind in kinds and f.geom.distance(pt) <= tol), key=lambda t: t[0])
            if hits:
                return hits[0][1].label, hits[0][1].net
        for poly, key, pid in self.pours.get(layer, []):
            if poly.distance(pt) <= tol:
                return f"pour {pid}", self.net_name(key)
        return "copper with no circuit element", None

    def hole_at(self, x: float, y: float) -> tuple[str, str | None]:
        best = min(self.holes, key=lambda h: (h[0] - x) ** 2 + (h[1] - y) ** 2, default=None)
        if best and math.hypot(best[0] - x, best[1] - y) < 0.01:
            return best[2], best[3]
        return "hole with no circuit element", None


def pad_geom(e: dict[str, Any]) -> BaseGeometry:
    x, y = e.get("x", 0.0), e.get("y", 0.0)
    shape = e.get("shape", "rect")
    if shape == "polygon" and e.get("points"):
        return shapely.make_valid(Polygon([(q["x"], q["y"]) for q in e["points"]]))
    if shape == "circle":
        return Point(x, y).buffer(e.get("radius") or e.get("outer_diameter", 0.5) / 2)
    w = e.get("width") or e.get("outer_width") or e.get("outer_diameter") or e.get("rect_pad_width") or 0.5
    h = e.get("height") or e.get("outer_height") or e.get("outer_diameter") or e.get("rect_pad_height") or 0.5
    if e.get("ccw_rotation") or e.get("rotation"):
        return Point(x, y).buffer(max(w, h) / 2)
    return box(x - w / 2, y - h / 2, x + w / 2, y + h / 2)


def silk_geom(e: dict[str, Any]) -> BaseGeometry | None:
    sw = e.get("stroke_width", 0.1) / 2 + 0.1
    if len(e.get("route", [])) >= 2:
        return LineString([(q["x"], q["y"]) for q in e["route"]]).buffer(sw)
    if {"x1", "y1", "x2", "y2"} <= e.keys():
        return LineString([(e["x1"], e["y1"]), (e["x2"], e["y2"])]).buffer(sw)
    if "center" in e and "width" in e:
        cx, cy, w, h = e["center"]["x"], e["center"]["y"], e["width"], e["height"]
        return box(cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2).boundary.buffer(sw)
    return None


class FeatureLookup:
    def __init__(self, indexes: list[CircuitIndex], key: str) -> None:
        self.items = [f for ix in indexes for f in ix.features.get(key, [])]
        self.tree = STRtree([f.geom for f in self.items]) if self.items else None

    def near(self, geom: BaseGeometry, reach: float) -> list[tuple[float, Feature]]:
        if self.tree is None:
            return []
        hits = self.tree.query(geom.buffer(reach))
        return sorted(((self.items[i].geom.distance(geom), self.items[i]) for i in hits), key=lambda t: t[0])


def one_set_pours(own: CircuitIndex, other: CircuitIndex, layer: str) -> list[dict[str, Any]]:
    others = [g for g, _, _ in other.pours.get(layer, [])]
    tree = STRtree(others) if others else None
    elems = [f for f in own.features.get(layer, []) if f.kind in ("smtpad", "via", "plated_hole", "trace")]
    etree = STRtree([f.geom for f in elems]) if elems else None
    out = []
    for poly, key, pid in own.pours.get(layer, []):
        overlap = sum(poly.intersection(others[i]).area for i in tree.query(poly)) if tree is not None else 0.0
        if poly.area <= 0 or overlap / poly.area >= 0.5:
            continue
        touching = sorted({elems[i].label for i in etree.query(poly) if elems[i].geom.intersects(poly)}) if etree is not None else []
        minx, miny, maxx, maxy = poly.bounds
        out.append({"pour": pid, "net": own.net_name(key), "area_mm2": poly.area, "bbox": [minx, miny, maxx, maxy],
                    "size_mm": [maxx - minx, maxy - miny], "overlap_fraction": overlap / poly.area, "touches": touching, "geom": poly})
    return out


def classify(cluster: dict[str, Any], family: str, lookup: FeatureLookup | None,
             islands: dict[str, list[dict[str, Any]]], noise_mm: float) -> tuple[str, list[str]]:
    mp = MultiPoint(cluster["samples"]) if cluster["samples"] else Point(*cluster["centroid"])
    if family == "copper":
        for tag in ("A", "B"):
            if cluster["sign"] in ("mixed", "removed" if tag == "A" else "added"):
                for isl in islands.get(tag, []):
                    if isl["geom"].buffer(0.02).intersects(mp):
                        return f"pour island in {tag} only", [f"{isl['pour']} ({isl['net']})"]
    near = lookup.near(mp, 0.6) if lookup else []
    labels = [f.label for _, f in near[:3]]
    if cluster["disp_mm"] <= noise_mm:
        return "edge noise (same shape)", labels
    kinds = [(d, f.kind) for d, f in near]

    def within(kind_set: tuple[str, ...], reach: float) -> bool:
        return any(k in kind_set and d <= reach for d, k in kinds)

    match family:
        case "copper":
            if within(("smtpad",), 0.0):
                return "pad shape", labels
            if within(("via", "plated_hole", "npth"), 0.35):
                return "hole pad or clearance", labels
            if within(("trace",), 0.0):
                return "trace", labels
            if within(("smtpad",), 0.45):
                return "pour beside pad", labels
            if within(("trace",), 0.45):
                return "pour beside trace", labels
            if within(("pour",), 0.1):
                return "pour outline", labels
            return "unattributed copper", labels
        case "silkscreen":
            stroke = cluster["disp_mm"] <= SILK_STROKE_DISP_MM
            if within(("silk_circle",), 0.0):
                return ("silk circle stroke" if stroke else "silk circle printed in one set"), labels
            if within(("silk_text",), 0.0):
                return ("silk text stroke width" if stroke else "silk text glyph position"), labels
            if within(("silk_path",), 0.0):
                return ("silk path stroke" if stroke else "silk path shape"), labels
            return "silk unattributed", labels
        case "mask":
            return ("mask opening" if kinds else "mask unattributed"), labels
        case "paste":
            return ("paste aperture" if kinds else "paste unattributed"), labels
    return "outline", labels


def flash_diff(a: list[FlashRec], b: list[FlashRec], lookup: FeatureLookup | None) -> dict[str, list[dict[str, Any]]]:
    ca, cb = Counter((f.x, f.y, f.signature) for f in a), Counter((f.x, f.y, f.signature) for f in b)
    extent = {(f.x, f.y, f.signature): f.extent for f in [*a, *b]}
    removed, added = list((ca - cb).elements()), list((cb - ca).elements())

    def name(x: float, y: float) -> str:
        hits = lookup.near(Point(x, y), 0.02) if lookup else []
        return hits[0][1].label if hits else ""

    changed, moved = [], []
    for r in list(removed):
        q = next((q for q in added if abs(q[0] - r[0]) < 1e-3 and abs(q[1] - r[1]) < 1e-3), None)
        if q:
            changed.append({"x": r[0], "y": r[1], "A": r[2], "B": q[2], "extent_A": extent[r], "extent_B": extent[q], "element": name(r[0], r[1])})
            removed.remove(r)
            added.remove(q)
    for r in list(removed):
        q = min((q for q in added if q[2] == r[2]), key=lambda q: math.hypot(q[0] - r[0], q[1] - r[1]), default=None)
        if q and math.hypot(q[0] - r[0], q[1] - r[1]) < 0.5:
            moved.append({"A": [r[0], r[1]], "B": [q[0], q[1]], "shift_mm": math.hypot(q[0] - r[0], q[1] - r[1]), "aperture": r[2], "element": name(r[0], r[1])})
            removed.remove(r)
            added.remove(q)
    return {
        "changed": changed,
        "moved": moved,
        "removed": [{"x": r[0], "y": r[1], "aperture": r[2], "element": name(r[0], r[1])} for r in removed],
        "added": [{"x": q[0], "y": q[1], "aperture": q[2], "element": name(q[0], q[1])} for q in added],
    }


def drill_diff(ha: list[Hole], hb: list[Hole]) -> dict[str, Any]:
    def key(h: Hole) -> tuple[Any, ...]:
        return (h.x, h.y, h.diameter, h.plated, h.slot_to)

    ca, cb = Counter(map(key, ha)), Counter(map(key, hb))
    removed, added = list((ca - cb).elements()), list((cb - ca).elements())
    moved, resized = [], []
    for r in list(removed):
        same = next((q for q in added if q[:2] == r[:2]), None)
        if same:
            resized.append({"x": r[0], "y": r[1], "A": list(r[2:]), "B": list(same[2:])})
            removed.remove(r)
            added.remove(same)
            continue
        near = min((q for q in added if q[2:] == r[2:]), key=lambda q: math.hypot(q[0] - r[0], q[1] - r[1]), default=None)
        if near and math.hypot(near[0] - r[0], near[1] - r[1]) < 0.5:
            moved.append({"A": list(r[:2]), "B": list(near[:2]), "diameter": r[2]})
            removed.remove(r)
            added.remove(near)
    la, lb = Counter((h.x, h.y, h.diameter, h.label) for h in ha), Counter((h.x, h.y, h.diameter, h.label) for h in hb)
    return {
        "holes_A": len(ha), "holes_B": len(hb),
        "added": [list(h) for h in added], "removed": [list(h) for h in removed], "moved": moved, "resized": resized,
        "labels_A": dict(Counter(h.label for h in ha)), "labels_B": dict(Counter(h.label for h in hb)),
        "label_changes": [list(x) for x in (la - lb).elements()],
    }


def read_set(directory: Path, board: str) -> dict[str, str]:
    with zipfile.ZipFile(directory / f"{board}.zip") as z:
        return {n.removeprefix(f"{board}-"): z.read(n).decode() for n in z.namelist() if n.endswith((".gbr", ".drl"))}


def read_circuit(directory: Path, board: str) -> CircuitIndex | None:
    path = directory / board / "fab.circuit.json"
    return CircuitIndex(json.loads(path.read_text())) if path.exists() else None


def summarise_causes(clusters: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    causes: dict[str, dict[str, Any]] = {}
    for c in clusters:
        agg = causes.setdefault(c["cause"], {"count": 0, "area_mm2": 0.0, "added_mm2": 0.0, "removed_mm2": 0.0,
                                             "max_disp_mm": 0.0, "max_width_mm": None, "min_spacing_A_mm": None,
                                             "min_spacing_B_mm": None, "min_diffnet_spacing_A_mm": None,
                                             "min_diffnet_spacing_B_mm": None, "worst": None})
        agg["count"] += 1
        for k in ("area_mm2", "added_mm2", "removed_mm2"):
            agg[k] += c[k]
        agg["max_disp_mm"] = max(agg["max_disp_mm"], c["disp_mm"])
        win = c.get("window", {})
        for k, src, pick in (("max_width_mm", "width_mm", max), ("min_spacing_A_mm", "spacing_A_mm", min), ("min_spacing_B_mm", "spacing_B_mm", min)):
            if win.get(src) is not None:
                agg[k] = win[src] if agg[k] is None else pick(agg[k], win[src])
        for tag in ("A", "B"):
            k, v = f"min_diffnet_spacing_{tag}_mm", win.get(f"spacing_{tag}_mm")
            if v is not None and win.get(f"spacing_{tag}_same_net") is False:
                agg[k] = v if agg[k] is None else min(agg[k], v)
        if agg["worst"] is None or (c["disp_mm"], c["area_mm2"]) > (agg["worst"]["disp_mm"], agg["worst"]["area_mm2"]):
            agg["worst"] = {k: v for k, v in c.items() if k != "samples"}
    return dict(sorted(causes.items(), key=lambda kv: -kv[1]["area_mm2"]))


def compare_board(board: str, dir_a: Path, dir_b: Path, p: float, pf: float, strip_px: int) -> dict[str, Any]:
    t0 = time.time()
    fa, fb = read_set(dir_a, board), read_set(dir_b, board)
    cja, cjb = read_circuit(dir_a, board), read_circuit(dir_b, board)
    indexes = [ix for ix in (cja, cjb) if ix is not None]
    ref = cjb or cja
    out: dict[str, Any] = {"board": board, "pixel_mm": p, "fine_pixel_mm": pf, "hole_pixel_mm": HOLE_PIXEL_MM,
                           "members_only_A": sorted(set(fa) - set(fb)), "members_only_B": sorted(set(fb) - set(fa)),
                           "drills": {}, "layers": {}}

    holes_a: list[Hole] = []
    holes_b: list[Hole] = []
    for member in sorted(n for n in fa if n.endswith(".drl") and n in fb):
        ha, wa = parse_excellon(fa[member], member)
        hb, wb = parse_excellon(fb[member], member)
        holes_a += ha
        holes_b += hb
        out["drills"][member] = drill_diff(ha, hb) | {"parser_warnings": sorted(set(wa) | set(wb))}

    gerbers = sorted(n.removesuffix(".gbr") for n in fa if n.endswith(".gbr") and f"{n}" in fb)
    parsed = {n: (parse_gerber(fa[f"{n}.gbr"], n, p / 10), parse_gerber(fb[f"{n}.gbr"], n, p / 10)) for n in gerbers}
    grid = board_grid([layer for pair in parsed.values() for layer in pair], p)
    out["grid"] = {"x0": grid.x0, "ytop": grid.ytop, "width_px": grid.w, "height_px": grid.h}

    sites: dict[tuple[float, float], HoleSite] = {}
    for h in holes_a + holes_b:
        if h.slot_to is None and (h.x, h.y) not in sites:
            element, net = ref.hole_at(h.x, h.y) if ref else ("", None)
            site = HoleSite(h.x, h.y, h.diameter, h.plated, element, net)
            if ref:
                site.plane_net = {side: ref.plane_net_at(side, h.x, h.y) for side in INNER_LAYERS.values()}
            sites[(h.x, h.y)] = site

    noise_mm = NOISE_PX * p
    for layer in gerbers:
        side = LAYER_SIDE.get(layer, "edge")
        family = layer_family(layer)
        la, lb = parsed[layer]
        key = {"copper": side, "mask": f"mask:{side}", "paste": f"paste:{side}", "silkscreen": f"silk:{side}"}.get(family)
        lookup = FeatureLookup(indexes, key) if key else None
        islands = {"A": one_set_pours(cja, cjb, side), "B": one_set_pours(cjb, cja, side)} if family == "copper" and cja and cjb else {}
        xor_px, added_px, pieces = raster_diff(la.shapes, lb.shapes, grid, strip_px)
        clusters = sorted((piece_to_cluster(pc, grid) for pc in pieces), key=lambda c: -c["area_mm2"])
        windows = 0
        for c in clusters:
            c["cause"], c["elements"] = classify(c, family, lookup, islands, noise_mm)
            if family in ("copper", "mask", "paste") and c["disp_mm"] > noise_mm and windows < MAX_WINDOWS_PER_LAYER:
                c["window"] = window_metrics(la.shapes, lb.shapes, c, pf)
                windows += 1
                if family == "copper":
                    for tag, ix in (("A", cja), ("B", cjb)):
                        if ix is not None and f"spacing_{tag}_own_xy" in c["window"]:
                            own = ix.copper_at(side, *c["window"][f"spacing_{tag}_own_xy"], 2 * pf)
                            other = ix.copper_at(side, *c["window"][f"spacing_{tag}_other_xy"], 2 * pf)
                            c["window"][f"spacing_{tag}_between"] = [own[0], other[0]]
                            c["window"][f"spacing_{tag}_nets"] = [own[1], other[1]]
                            c["window"][f"spacing_{tag}_same_net"] = None if None in (own[1], other[1]) else own[1] == other[1]
        holes = [hole_metrics(la.shapes, lb.shapes, s, INNER_LAYERS[layer]) for s in sites.values()] if layer in INNER_LAYERS else []
        pairs = hole_pairs(holes)
        out["layers"][layer] = {
            "xor_mm2": xor_px * p * p,
            "added_mm2": added_px * p * p,
            "removed_mm2": (xor_px - added_px) * p * p,
            "cluster_count": len(clusters),
            "windows_measured": windows,
            "windows_capped": windows >= MAX_WINDOWS_PER_LAYER,
            "causes": summarise_causes(clusters),
            "clusters": clusters,
            "holes": holes,
            "hole_pairs": pairs,
            "flashes": flash_diff(la.flashes, lb.flashes, lookup),
            "objects_A": dict(la.objects), "objects_B": dict(lb.objects),
            "unsupported_A": dict(la.unsupported), "unsupported_B": dict(lb.unsupported),
            "parser_warnings": sorted(set(la.warnings) | set(lb.warnings)),
            "pours_one_set": {k: [{kk: vv for kk, vv in i.items() if kk != "geom"} for i in v] for k, v in islands.items()},
        }
    out["seconds"] = time.time() - t0
    return out


def hole_pairs(holes: list[dict[str, Any]]) -> dict[str, Any]:
    def own_r(h: dict[str, Any], tag: str) -> float | None:
        m = h[tag]
        return None if m["status"] == "joined" else m["pad_r"] if m["status"] == "pad" else h["drill"] / 2

    rows = []
    for i, h in enumerate(holes):
        for k in holes[i + 1:]:
            if h["net"] is None or k["net"] is None or h["net"] == k["net"]:
                continue
            d = math.hypot(h["x"] - k["x"], h["y"] - k["y"])
            if d > 8.0:
                continue
            gap = {}
            for tag in ("A", "B"):
                ra, rb = own_r(h, tag), own_r(k, tag)
                gap[tag] = None if ra is None or rb is None else d - ra - rb
            rows.append({"a": f"{h['element']} at ({h['x']:.3f}, {h['y']:.3f})", "b": f"{k['element']} at ({k['x']:.3f}, {k['y']:.3f})",
                         "gap_A": gap["A"], "gap_B": gap["B"]})
    shrunk = sorted((r for r in rows if r["gap_A"] is not None and r["gap_B"] is not None and r["gap_B"] < r["gap_A"] - 0.01), key=lambda r: r["gap_B"])
    def low(tag: str) -> dict[str, Any] | None:
        vals = [r for r in rows if r[f"gap_{tag}"] is not None]
        return min(vals, key=lambda r: r[f"gap_{tag}"]) if vals else None
    return {"pairs_checked": len(rows), "min_A": low("A"), "min_B": low("B"), "shrunk_count": len(shrunk), "shrunk": shrunk[:12]}


def hole_lines(holes: list[dict[str, Any]]) -> Iterator[str]:
    transitions = Counter(f"{h['A']['status']}>{h['B']['status']}" for h in holes)
    if transitions:
        yield "      hole status A>B: " + ", ".join(f"{k} {v}" for k, v in sorted(transitions.items()))
    for tag in ("A", "B"):
        gaps = [h[tag]["gap_plane"] for h in holes if h[tag]["status"] != "joined" and h[tag]["gap_plane"] is not None]
        if gaps:
            yield f"      min radial clearance to plane in {tag}: {min(gaps):.3f} mm over {len(gaps)} unjoined holes"
    for h in holes:
        a, b = h["A"], h["B"]
        where = f"{h['element']} at ({h['x']:.3f}, {h['y']:.3f})"
        if b["status"] == "joined" and a["status"] != "joined":
            verdict = "same net" if h["net"] is not None and h["net"] == h["plane_net"] else "DIFFERENT NET"
            yield f"      JOINED in B only: {where}, hole net {h['net']}, plane {h['plane_net']} ({verdict})"
        elif a["status"] == "joined" and b["status"] != "joined":
            yield f"      joined in A only: {where}"


def summarise(result: dict[str, Any]) -> None:
    g = result["grid"]
    print(f"\n== {result['board']}  grid {g['width_px']}x{g['height_px']} px at {result['pixel_mm']} mm, fine windows at {result['fine_pixel_mm']} mm  ({result['seconds']:.0f} s)")
    for name in ("members_only_A", "members_only_B"):
        if result[name]:
            print(f"  {name}: {result[name]}")
    for member, d in result["drills"].items():
        print(f"  {member}: holes {d['holes_A']}/{d['holes_B']}  added {len(d['added'])} removed {len(d['removed'])} moved {len(d['moved'])} resized {len(d['resized'])} label changes {len(d['label_changes'])}")
    for layer, info in result["layers"].items():
        fl = info["flashes"]
        dominant = next(iter(info["causes"]), "-")
        print(f"  {layer:13s} XOR {info['xor_mm2']:9.4f} mm2 (+{info['added_mm2']:.4f} / -{info['removed_mm2']:.4f})  clusters {info['cluster_count']:5d}  dominant: {dominant}"
              f"  | flashes changed {len(fl['changed'])} moved {len(fl['moved'])} added {len(fl['added'])} removed {len(fl['removed'])}")
        for cause, agg in info["causes"].items():
            w = agg["worst"]
            extra = "".join(f" {k.removesuffix('_mm')}={agg[k]:.3f}" for k in ("max_width_mm", "min_spacing_A_mm", "min_spacing_B_mm", "min_diffnet_spacing_A_mm", "min_diffnet_spacing_B_mm") if agg[k] is not None)
            print(f"      {cause:32s} n={agg['count']:5d} area {agg['area_mm2']:8.4f} disp<={agg['max_disp_mm']:.3f}{extra}  worst ({w['centroid'][0]:.3f}, {w['centroid'][1]:.3f}) {w['sign']} {w['elements'][:2]}")
        for tag, pours in info["pours_one_set"].items():
            for isl in pours:
                print(f"      pour only in {tag}: {isl['pour']} ({isl['net']}) {isl['size_mm'][0]:.3f}x{isl['size_mm'][1]:.3f} mm, {isl['area_mm2']:.4f} mm2, touches {len(isl['touches'])}")
        for k in ("unsupported_A", "unsupported_B"):
            if info[k]:
                print(f"      {k}: {info[k]}")
        for line in hole_lines(info["holes"]):
            print(line)
        hp = info["hole_pairs"]
        if hp.get("pairs_checked"):
            for tag in ("A", "B"):
                m = hp[f"min_{tag}"]
                if m:
                    print(f"      min different-net hole copper gap in {tag}: {m[f'gap_{tag}']:.3f} mm, {m['a']} to {m['b']}")
            print(f"      different-net hole pairs whose inner copper gap shrank: {hp['shrunk_count']}")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("dir_a", type=Path)
    ap.add_argument("dir_b", type=Path)
    ap.add_argument("--board", action="append")
    ap.add_argument("--json", type=Path)
    ap.add_argument("--pixel", type=float, default=0.01)
    ap.add_argument("--fine", type=float, default=0.0025)
    ap.add_argument("--strip-px", type=int, default=32_000_000)
    args = ap.parse_args()
    boards = args.board or sorted(z.stem for z in args.dir_a.glob("*.zip") if (args.dir_b / z.name).exists())
    results = []
    for board in boards:
        result = compare_board(board, args.dir_a, args.dir_b, args.pixel, args.fine, args.strip_px)
        summarise(result)
        results.append(result)
    if args.json:
        args.json.write_text(json.dumps(results, indent=1, default=lambda o: list(o) if isinstance(o, tuple) else str(o)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
