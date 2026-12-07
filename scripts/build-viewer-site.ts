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
 * changes it: the Canvas renderer, which needs no WebGPU, and group outlines off. It names each
 * board by the title its source opens with, links to the board's source and the repository, and
 * shows "Loading the board" where runframe would show a tscircuit tip while a board downloads.
 */
import { spawnSync } from "node:child_process"
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { BOARD_NAMES, type BoardName, boardSourcePath, boardTitle } from "./lib/boards"

const ROOT = resolve(import.meta.dir, "..")
const SITE_PROJECT = join(ROOT, "dist", "viewer")
const SITE_TITLE = "Quad 33 boards"
const REPOSITORY_URL = "https://github.com/gwhthompson/quad33"
const TSCI = join(ROOT, "node_modules", ".bin", "tsci")

const stagedPathOf = (board: BoardName) => `boards/tscircuit/${board}.circuit.json`
const builtBoard = (board: BoardName) => join(ROOT, "dist", "boards", "tscircuit", board, "circuit.json")
const stagedBoard = (board: BoardName) => join(SITE_PROJECT, stagedPathOf(board))
const siteBoard = (board: BoardName) => join(SITE_PROJECT, "dist", "boards", "tscircuit", board, "circuit.json")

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
const boardStagedAt = new Map(BOARD_NAMES.map((board) => [stagedPathOf(board), board]))
const STATIC_FILE_LIST = /^(\s*window\.TSCIRCUIT_RUNFRAME_STATIC_FILE_LIST = )(.*);$/m

const labelBoards = (page: string) => {
  const fileList = page.match(STATIC_FILE_LIST)
  if (!fileList) throw new Error("index.html has no TSCIRCUIT_RUNFRAME_STATIC_FILE_LIST to label")
  const files: { filePath: string; fileStaticAssetUrl: string }[] = JSON.parse(fileList[2])
  const labelled = files.map((file) => {
    const board = boardStagedAt.get(file.filePath)
    if (!board) throw new Error(`the site lists ${file.filePath}, which is no board in BOARD_NAMES`)
    return { ...file, filePath: boardTitle(board) }
  })
  const serialised = JSON.stringify(labelled).replace(/</g, "\\u003c")
  return page.replace(STATIC_FILE_LIST, (_line, assignment: string) => `${assignment}${serialised};`)
}

const loadingInPlaceOfTip = `<style>
        div:has(> svg.lucide-lightbulb + p) > * { display: none; }
        div:has(> svg.lucide-lightbulb + p)::before { content: "Loading the board"; }
      </style>`

const sourceUrlByTitle = Object.fromEntries(
  BOARD_NAMES.map((board) => [boardTitle(board), `${REPOSITORY_URL}/blob/main/${boardSourcePath(board)}`]),
)
const sourceLinks = `<nav style="position: fixed; left: 12px; bottom: 8px; z-index: 50; display: flex; gap: 12px; font: 12px system-ui, -apple-system, sans-serif;">
        <a id="board-source" href="${sourceUrlByTitle[boardTitle(BOARD_NAMES[0])]}" target="_blank" rel="noopener" style="color: #64748b;">Board source</a>
        <a href="${REPOSITORY_URL}" target="_blank" rel="noopener" style="color: #64748b;">Repository</a>
      </nav>
      <script>
        {
          const sourceUrlByTitle = ${JSON.stringify(sourceUrlByTitle)}
          const boardSource = document.getElementById("board-source")
          const pointAtShownBoard = () => {
            const shown = new URLSearchParams(location.hash.slice(1)).get("file")
            if (shown in sourceUrlByTitle) boardSource.href = sourceUrlByTitle[shown]
          }
          for (const event of ["pointerenter", "focus"]) boardSource.addEventListener(event, pointAtShownBoard)
        }
      </script>`

const indexHtml = join(SITE_PROJECT, "dist", "index.html")
const page = labelBoards(readFileSync(indexHtml, "utf8"))
for (const marker of ["</head>", "<body>", "</body>"])
  if (!page.includes(marker)) throw new Error(`index.html has no ${marker} to carry the viewer's additions`)
writeFileSync(
  indexHtml,
  page
    .replace("</head>", `  ${loadingInPlaceOfTip}\n    </head>`)
    .replace("<body>", `<body>\n      ${presetDefaults}`)
    .replace("</body>", `  ${sourceLinks}\n    </body>`),
)

const changed = BOARD_NAMES.filter((board) => !readFileSync(siteBoard(board)).equals(readFileSync(builtBoard(board))))
if (changed.length > 0) {
  console.error(`the site's copy differs from the build: ${changed.join(", ")}`)
  process.exit(1)
}
console.log(`site: ${join(SITE_PROJECT, "dist")}, ${BOARD_NAMES.length} boards identical to the build`)
