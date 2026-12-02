#!/usr/bin/env bun
// Regenerate the full dist/renders/ set from EXISTING build outputs — never rebuilds.
// Per board: design view (dist/boards/.../circuit.json), as-fabricated view
// (dist/fab/<b>/fab.circuit.json — post-CAM truth), schematic (stacked sheets);
// plus the production panel as-fab. Run after board-source changes: renders and
// snapshots are NOT gated by check:fab, so nothing else keeps them fresh.
import { existsSync, mkdirSync } from "node:fs"
import { spawnSync } from "node:child_process"
import { BOARD_NAMES } from "./lib/boards.ts"

mkdirSync("dist/renders", { recursive: true })

const run = (args: string[]) => {
  const r = spawnSync("bun", args, { stdio: "inherit" })
  if (r.status !== 0) {
    console.error(`FAILED: bun ${args.join(" ")}`)
    process.exit(r.status ?? 1)
  }
}

for (const b of BOARD_NAMES) {
  const built = `dist/boards/tscircuit/${b}/circuit.json`
  const fab = `dist/fab/${b}/fab.circuit.json`
  if (!existsSync(built)) {
    console.error(`missing ${built} — run: bun run build:board ${b}`)
    process.exit(2)
  }
  run(["scripts/render-board.ts", b, `dist/renders/${b}`])
  if (existsSync(fab)) run(["scripts/render-board.ts", fab, `dist/renders/${b}-fab`])
  else console.warn(`skip ${b}-fab (no ${fab})`)
  run(["scripts/render-schematic.ts", b, `dist/renders/${b}-schematic`])
}

const panelFab = "dist/fab/panel/fab.circuit.json"
if (existsSync(panelFab)) run(["scripts/render-board.ts", panelFab, "dist/renders/panel-fab", "4800"])
else console.warn(`skip panel-fab (no ${panelFab})`)

console.log("render:all complete — dist/renders/ is current with the build outputs it read")
