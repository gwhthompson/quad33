#!/usr/bin/env bun
/**
 * Generate boards/tscircuit/silk/lettering-glyphs.gen.ts from the board
 * lettering face, Bench Gothic (resources/fonts/lettering/BenchGothic-Regular.otf,
 * the master cubic outlines; the .ttf beside it is a quadratic conversion).
 *
 *   bun run gen:lettering            # regenerate and write
 *   bun run gen:lettering --check    # regenerate and diff against the checked-in file
 *
 * Why a generator and not a runtime font parser: boards must build with no
 * Python / font dependency, and the glyph data must be reviewable in git.
 *
 * Output contract:
 *   - closed contours, flattened (cubic/quadratic → polyline, chord error ≤ 2
 *     font units), y-up, even-odd fill semantics
 *   - charset = printable ASCII 0x20–0x7E present in the font (all 95 are)
 *   - deterministic: keys sorted by codepoint, coordinates at fixed 1-decimal
 *     font-unit precision, header carries the source OTF sha256 (no timestamp —
 *     a timestamp would make every regeneration a diff)
 *
 * The OTF is read by fontTools via `uv run --with fonttools==4.69.1 python`, the
 * version the face is built with, so a rebuild is byte-identical. fontTools' BasePen decomposes CFF
 * charstrings (and any quadratics) into cubics for us; flattening is our own
 * de Casteljau subdivision against the tight cubic flatness bound
 * max|B(t) − chord| ≤ ¾·max(control-point offset from the chord).
 */
import { createHash } from "node:crypto"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { spawnSync } from "node:child_process"
import { join } from "node:path"

const REPO = join(import.meta.dir, "..")
const FONT_DIR = join(REPO, "resources/fonts/lettering")
const OTF = join(FONT_DIR, "BenchGothic-Regular.otf")
const COPYRIGHT = join(FONT_DIR, "COPYRIGHT.txt")
const OUT = join(REPO, "boards/tscircuit/silk/lettering-glyphs.gen.ts")
const FONTTOOLS = "fonttools==4.69.1"
/** max chord error of the polyline approximation, in font units */
const TOL_UNITS = 2.0

const PY = String.raw`
import json, sys
from fontTools.ttLib import TTFont
from fontTools.pens.basePen import BasePen

TOL = float(sys.argv[2])


def flat_cubic(p0, p1, p2, p3, out, depth=0):
    """Append the flattened cubic p0..p3 (excluding p0) to out."""
    x0, y0 = p0
    x3, y3 = p3
    dx, dy = x3 - x0, y3 - y0
    d = (dx * dx + dy * dy) ** 0.5
    if d < 1e-9:
        err = max(((p[0] - x0) ** 2 + (p[1] - y0) ** 2) ** 0.5 for p in (p1, p2))
    else:
        err = max(abs((p[0] - x0) * dy - (p[1] - y0) * dx) / d for p in (p1, p2))
    # tight cubic bound: max deviation from the chord <= 3/4 * max control offset
    if depth >= 16 or err * 0.75 <= TOL:
        out.append(p3)
        return
    m = lambda a, b: ((a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0)
    p01, p12, p23 = m(p0, p1), m(p1, p2), m(p2, p3)
    p012, p123 = m(p01, p12), m(p12, p23)
    mid = m(p012, p123)
    flat_cubic(p0, p01, p012, mid, out, depth + 1)
    flat_cubic(mid, p123, p23, p3, out, depth + 1)


class FlattenPen(BasePen):
    """BasePen turns every segment type into lines + cubics for us."""

    def __init__(self, glyphSet):
        BasePen.__init__(self, glyphSet)
        self.contours = []
        self._cur = None

    def _moveTo(self, pt):
        self._cur = [pt]

    def _lineTo(self, pt):
        self._cur.append(pt)

    def _curveToOne(self, p1, p2, p3):
        flat_cubic(self._cur[-1], p1, p2, p3, self._cur)

    def _closePath(self):
        if self._cur:
            self.contours.append(self._cur)
            self._cur = None

    def _endPath(self):
        self._closePath()


def main(path):
    f = TTFont(path)
    cmap = f.getBestCmap()
    gs = f.getGlyphSet()
    hmtx = f["hmtx"]
    glyphs = {}
    for code in range(0x20, 0x7F):
        gname = cmap.get(code)
        if gname is None:
            continue
        pen = FlattenPen(gs)
        gs[gname].draw(pen)
        cs = []
        for c in pen.contours:
            pts = [(round(x, 1) + 0.0, round(y, 1) + 0.0) for (x, y) in c]
            ded = [pts[0]]
            for p in pts[1:]:
                if p != ded[-1]:
                    ded.append(p)
            if len(ded) >= 3:
                if ded[0] != ded[-1]:
                    ded.append(ded[0])  # explicit closure
                cs.append(ded)
        glyphs["%04X" % code] = {"advance": hmtx[gname][0], "contours": cs}
    json.dump(
        {
            "unitsPerEm": f["head"].unitsPerEm,
            "capHeight": f["OS/2"].sCapHeight,
            "glyphs": glyphs,
        },
        sys.stdout,
    )


main(sys.argv[1])
`

interface RawGlyph {
  advance: number
  contours: [number, number][][]
}
interface RawFont {
  unitsPerEm: number
  capHeight: number
  /** keyed by 4-digit uppercase hex codepoint */
  glyphs: Record<string, RawGlyph>
}

/** 1-decimal fixed precision, and never "-0". */
const u = (v: number) => {
  const s = (Math.round(v * 10) / 10).toFixed(1)
  return s === "-0.0" ? "0" : s.replace(/\.0$/, "")
}

function extract(): RawFont {
  const r = spawnSync(
    "uv",
    ["run", "--with", FONTTOOLS, "python", "-", OTF, String(TOL_UNITS)],
    { input: PY, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  )
  if (r.status !== 0) {
    throw new Error(`fontTools extraction failed (${r.status}):\n${r.stderr}`)
  }
  return JSON.parse(r.stdout) as RawFont
}

/** The copyright paragraph of COPYRIGHT.txt: every line up to the first blank one. */
function copyrightLines(): string[] {
  const lines = readFileSync(COPYRIGHT, "utf8").split("\n")
  const end = lines.findIndex((l) => l.trim() === "")
  return lines.slice(0, end === -1 ? lines.length : end)
}

function render(font: RawFont, sha: string): string {
  const codes = Object.keys(font.glyphs)
    .map((k) => Number.parseInt(k, 16))
    .sort((a, b) => a - b)
  const L: string[] = []
  L.push("// AUTO-GENERATED by scripts/gen-lettering-glyphs.ts. Do not edit by hand.")
  L.push("// Source: resources/fonts/lettering/BenchGothic-Regular.otf (Bench Gothic)")
  L.push(`// sha256: ${sha}`)
  L.push("//")
  for (const line of copyrightLines()) L.push(`// ${line}`)
  L.push("//")
  L.push("// This table is the font's outlines in another format, so it is a Modified")
  L.push("// Version of the font and is licensed under the SIL Open Font License,")
  L.push("// Version 1.1: resources/fonts/lettering/OFL.txt.")
  L.push("//")
  L.push(`// Contours: closed, y-up, even-odd fill, chord error <= ${TOL_UNITS} font units.`)
  L.push("// Coordinates are FONT UNITS (unitsPerEm below), 1-decimal fixed precision.")
  L.push("")
  L.push("export interface LetteringGlyph {")
  L.push("  /** horizontal advance, font units */")
  L.push("  advance: number")
  L.push("  /** closed contours (first point repeated last), [x, y] font units */")
  L.push("  contours: [number, number][][]")
  L.push("}")
  L.push("")
  L.push("export const LETTERING: {")
  L.push("  unitsPerEm: number")
  L.push("  capHeight: number")
  L.push("  sourceSha256: string")
  L.push("  glyphs: Record<string, LetteringGlyph>")
  L.push("} = {")
  L.push(`  unitsPerEm: ${font.unitsPerEm},`)
  L.push(`  capHeight: ${font.capHeight},`)
  L.push(`  sourceSha256: ${JSON.stringify(sha)},`)
  L.push("  glyphs: {")
  for (const code of codes) {
    const g = font.glyphs[code.toString(16).toUpperCase().padStart(4, "0")]!
    const key = JSON.stringify(String.fromCodePoint(code))
    L.push(`    ${key}: { advance: ${g.advance}, contours: [`)
    for (const c of g.contours) {
      L.push(`      [${c.map(([x, y]) => `[${u(x)},${u(y)}]`).join(",")}],`)
    }
    L.push("    ] },")
  }
  L.push("  },")
  L.push("}")
  L.push("")
  return L.join("\n")
}

const check = process.argv.includes("--check")
if (!existsSync(OTF)) throw new Error(`missing source font: ${OTF}`)
const sha = createHash("sha256").update(readFileSync(OTF)).digest("hex")
const font = extract()
const out = render(font, sha)
const nGlyphs = Object.keys(font.glyphs).length
const nPts = Object.values(font.glyphs).reduce(
  (n, g) => n + g.contours.reduce((m, c) => m + c.length, 0),
  0,
)

if (check) {
  const prev = existsSync(OUT) ? readFileSync(OUT, "utf8") : ""
  if (prev !== out) {
    console.error(`✗ ${OUT} is stale: run \`bun run gen:lettering\``)
    process.exit(1)
  }
  console.log(`✓ lettering-glyphs.gen.ts current (${nGlyphs} glyphs, sha ${sha.slice(0, 12)})`)
} else {
  writeFileSync(OUT, out)
  console.log(
    `✓ wrote ${OUT}\n  ${nGlyphs} glyphs, ${nPts} points, upm ${font.unitsPerEm}, cap ${font.capHeight}\n  source sha256 ${sha}`,
  )
}
