#!/usr/bin/env bun
/**
 * Builds the static board viewer that the Board viewer workflow publishes to GitHub Pages:
 * tscircuit's own `tsci build --site` over the circuit.json files that `bun run build` wrote.
 *
 *   bun run build && bun scripts/build-viewer-site.ts    # writes dist/viewer/dist/
 *
 * The site is built in its own folder so that tsci reads none of the project's configuration
 * and evaluates no source. It fails if the site's copy of any board differs from the build.
 * The page presets two of the PCB viewer's stored preferences, each only until the visitor
 * changes it: the Canvas renderer, which needs no WebGPU, and group outlines off.
 */
import { spawnSync } from "node:child_process"
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { BOARD_NAMES } from "./lib/boards"

const ROOT = resolve(import.meta.dir, "..")
const SITE_PROJECT = join(ROOT, "dist", "viewer")
const SITE_TITLE = "Quad 33 boards"
const TSCI = join(ROOT, "node_modules", ".bin", "tsci")

const builtBoard = (board: string) => join(ROOT, "dist", "boards", "tscircuit", board, "circuit.json")
const stagedBoard = (board: string) => join(SITE_PROJECT, "boards", "tscircuit", `${board}.circuit.json`)
const siteBoard = (board: string) => join(SITE_PROJECT, "dist", "boards", "tscircuit", board, "circuit.json")

const missing = BOARD_NAMES.filter((board) => !existsSync(builtBoard(board)))
if (missing.length > 0) {
  console.error(`not built: ${missing.join(", ")}. Run bun run build first.`)
  process.exit(1)
}

rmSync(SITE_PROJECT, { recursive: true, force: true })
mkdirSync(join(SITE_PROJECT, "boards", "tscircuit"), { recursive: true })
writeFileSync(join(SITE_PROJECT, "package.json"), `${JSON.stringify({ name: SITE_TITLE, private: true }, null, 2)}\n`)
for (const board of BOARD_NAMES) copyFileSync(builtBoard(board), stagedBoard(board))

const build = spawnSync(TSCI, ["build", "--site", "--ignore-warnings"], { cwd: SITE_PROJECT, stdio: "inherit" })
if (build.status !== 0) process.exit(build.status ?? 1)

const VIEWER_DEFAULTS = {
  pcb_viewer_rendering_engine: "canvas",
  pcb_viewer_is_showing_pcb_groups: false,
}
const presetDefaults = `<script>
        try {
          for (const [key, value] of Object.entries(${JSON.stringify(VIEWER_DEFAULTS)}))
            if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify(value))
        } catch {}
      </script>`
const indexHtml = join(SITE_PROJECT, "dist", "index.html")
const page = readFileSync(indexHtml, "utf8")
if (!page.includes("<body>")) {
  console.error("index.html has no <body> to carry the viewer defaults")
  process.exit(1)
}
writeFileSync(indexHtml, page.replace("<body>", `<body>\n      ${presetDefaults}`))

const changed = BOARD_NAMES.filter((board) => !readFileSync(siteBoard(board)).equals(readFileSync(builtBoard(board))))
if (changed.length > 0) {
  console.error(`the site's copy differs from the build: ${changed.join(", ")}`)
  process.exit(1)
}
console.log(`site: ${join(SITE_PROJECT, "dist")}, ${BOARD_NAMES.length} boards identical to the build`)
