#!/usr/bin/env bun
// Render a built board's SCHEMATIC to SVG + PNG.  Usage: bun scripts/render-schematic.ts <board|path.json> <out-stem> [png-width=3200]
// Sibling of render-board.ts (PCB). Reads the build output, never rebuilds.
import { readFileSync, writeFileSync } from "node:fs"
import { convertCircuitJsonToStackedSchematicSheetsSvg } from "circuit-to-svg"
import { Resvg } from "@resvg/resvg-js"

const [boardOrPath, outStem, widthArg] = process.argv.slice(2)
if (!boardOrPath || !outStem) {
  console.error("usage: bun scripts/render-schematic.ts <board|path.json> <out-stem> [png-width=3200]")
  process.exit(2)
}
const pngWidth = widthArg ? Number(widthArg) : 3200
const path = boardOrPath.endsWith(".json")
  ? boardOrPath
  : `dist/boards/tscircuit/${boardOrPath}/circuit.json`
const circuitJson = JSON.parse(readFileSync(path, "utf8"))
// Stacked variant renders EVERY schematic sheet (falls back to single-sheet
// when there is only one) - the plain converter silently drops extra sheets.
const svg = convertCircuitJsonToStackedSchematicSheetsSvg(circuitJson, {
  grid: false,
})
writeFileSync(`${outStem}.svg`, svg)
const png = new Resvg(svg, { fitTo: { mode: "width", value: pngWidth } })
  .render()
  .asPng()
writeFileSync(`${outStem}.png`, png)
console.log(`wrote ${outStem}.svg (${svg.length}B) + ${outStem}.png (${png.length}B)`)
