#!/usr/bin/env bun
// Render a built board's PCB to SVG + PNG.  Usage: bun scripts/render-board.ts <board> <out-stem>
import { readFileSync, writeFileSync } from "node:fs"
import { convertCircuitJsonToPcbSvg } from "circuit-to-svg"
import { Resvg } from "@resvg/resvg-js"

const [boardOrPath, outStem, widthArg] = process.argv.slice(2)
if (!boardOrPath || !outStem) {
  console.error("usage: bun scripts/render-board.ts <board|path.json> <out-stem> [png-width=3200]")
  process.exit(2)
}
const pngWidth = widthArg ? Number(widthArg) : 3200
const path = boardOrPath.endsWith(".json")
  ? boardOrPath
  : `dist/boards/tscircuit/${boardOrPath}/circuit.json`
const circuitJson = JSON.parse(readFileSync(path, "utf8"))
const svg = convertCircuitJsonToPcbSvg(circuitJson, {
  showCourtyards: true,
  shouldDrawErrors: true,
})
writeFileSync(`${outStem}.svg`, svg)
const png = new Resvg(svg, { fitTo: { mode: "width", value: pngWidth } })
  .render()
  .asPng()
writeFileSync(`${outStem}.png`, png)
console.log(`wrote ${outStem}.svg (${svg.length}B) + ${outStem}.png (${png.length}B)`)
