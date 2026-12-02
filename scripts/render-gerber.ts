#!/usr/bin/env bun
/**
 * Render the SHIPPED gerbers (dist/fab/<board>/) to realistic top/bottom
 * board images — soldermask, copper, silk and finish composited by
 * pcb-stackup (tracespace) from the exact bytes JLC receives.
 *
 * Why this exists: board viewer / 3D / MCP renders and even dist/renders/*-fab.png
 * all consume circuit.json (design intent or post-CAM fab.circuit.json), but
 * gerber-level CAM passes — the mask-relief QUAD badges (badge-relief.ts),
 * panelize channels/bites, mask normalization — exist ONLY in the gerber
 * strings. This is the one preview that shows them (ENIG gold panel with
 * green letters, etc.) without a JLC upload.
 *
 *   bun run render:gerber                # all boards + panel
 *   bun run render:gerber tape-adapter   # one board
 *
 * Output: dist/renders/<board>-gerber-top.{svg,png} + -bottom.{svg,png}
 */
import { readFileSync, readdirSync, writeFileSync, existsSync, mkdirSync } from "node:fs"
import { join } from "node:path"
import pcbStackup from "pcb-stackup"
import { Resvg } from "@resvg/resvg-js"
import { FAB_ARTEFACTS } from "./lib/boards.ts"

const named = process.argv.slice(2).filter((a) => !a.startsWith("--"))
const targets: readonly string[] = named.length ? named : FAB_ARTEFACTS
const fabDir = join(process.cwd(), "dist", "fab")
const outDir = join(process.cwd(), "dist", "renders")
mkdirSync(outDir, { recursive: true })

// ENIG board look: green mask, gold finish/fingers, white silk.
const color = {
  fr4: "#1a1a1a",
  cu: "#b8860b",
  cf: "#d4af37",
  sm: "rgba(13, 74, 43, 0.92)",
  ss: "#f4f6f1",
  sp: "#999999",
  out: "#000000",
}

for (const board of targets) {
  const dir = join(fabDir, board)
  if (!existsSync(dir)) {
    console.error(`✗ ${board}: ${dir} missing — run \`bun run export:gerbers\` first`)
    process.exitCode = 1
    continue
  }
  const layers = readdirSync(dir)
    .filter((f) => f.endsWith(".gbr") || f.endsWith(".drl"))
    .map((f) => ({ filename: f, gerber: readFileSync(join(dir, f), "utf8") }))
  const stackup = await pcbStackup(layers, { color, useOutline: true })
  for (const side of ["top", "bottom"] as const) {
    const svg: string = stackup[side].svg
    const stem = join(outDir, `${board}-gerber-${side}`)
    writeFileSync(`${stem}.svg`, svg)
    const png = new Resvg(svg, { fitTo: { mode: "width", value: 2600 } }).render().asPng()
    writeFileSync(`${stem}.png`, png)
    console.log(`✓ ${board} ${side} → ${stem}.png`)
  }
}
