/**
 * Local board viewer: shows each board exactly as `bun run build:board` wrote
 * it, plus a fab view of the shipped gerbers (scripts/board-viewer/README.md).
 *
 * Architecture:
 *  - The `circuit-json` is the Node-side `bun run build:board <name>` output in
 *    dist/, the file the MCP, the gates and the gerber export read.
 *  - A custom Vite plugin watches the .tsx sources via node:fs/promises
 *    `watch()`, rebuilds the matching board on change, and pushes a
 *    full-reload over Vite's HMR websocket.
 *  - The PCB / 3D / Schematic / Assembly / BOM tabs are rendered by
 *    runframe's own `dist/standalone-preview.min.js` loaded inside an
 *    iframe (`./preview.html`). That bundle ships with its own React tree,
 *    Tailwind CSS, and peer dependencies — sidesteps the lib-mode CSS-prefix
 *    setup that the consumer would otherwise need. The bundle auto-mounts on
 *    `#root` and reads `window.CIRCUIT_JSON` (verified at runframe@0.0.1944).
 *
 * Vite v8 canonical patterns used (per https://vite.dev/llms.txt):
 *  - `searchForWorkspaceRoot()` to root-allow the parent project for fs.allow.
 *  - `configureServer` runs BEFORE internal middlewares by default, so our
 *    `/api/*` and `/dist/*` routes intercept cleanly.
 *  - `server.ws.send({ type: 'full-reload' })` — current v8 channel for
 *    plugin → client messages (`server.hot.send` is older).
 */
import { defineConfig, searchForWorkspaceRoot, type ViteDevServer, type Plugin } from "vite"
import react from "@vitejs/plugin-react"
import { resolve } from "node:path"
import { spawn } from "node:child_process"
import { existsSync, createReadStream, readFileSync } from "node:fs"
import { watch } from "node:fs/promises"
import { z } from "zod"
import { BOARD_NAMES } from "../lib/boards"

const ROOT = resolve(__dirname, "../..")
const EXTRA_BOARDS_FILE = resolve(__dirname, "extra-boards.local.json")

const ServedBoardSchema = z.object({
  name: z.string().regex(/^[a-z-]+$/),
  circuitJson: z.string().min(1),
  buildCommand: z.array(z.string().min(1)).nonempty(),
  watchDir: z.string().min(1).optional(),
})
type ServedBoard = z.infer<typeof ServedBoardSchema>

const ExtraBoardsSchema = z
  .array(ServedBoardSchema.required({ watchDir: true }))
  .superRefine((extras, ctx) => {
    const seen = new Set<string>(BOARD_NAMES)
    for (const { name } of extras) {
      if (seen.has(name)) ctx.addIssue({ code: z.ZodIssueCode.custom, message: `duplicate board name: ${name}` })
      seen.add(name)
    }
  })

const readExtraBoards = (): ServedBoard[] => {
  if (!existsSync(EXTRA_BOARDS_FILE)) return []
  const parsed = ExtraBoardsSchema.safeParse(JSON.parse(readFileSync(EXTRA_BOARDS_FILE, "utf8")))
  if (!parsed.success) throw new Error(`${EXTRA_BOARDS_FILE} is malformed:\n${parsed.error.message}`)
  return parsed.data
}

const BOARDS: ServedBoard[] = [
  ...BOARD_NAMES.map((name) => ({
    name,
    circuitJson: `dist/boards/tscircuit/${name}/circuit.json`,
    buildCommand: ["bun", "run", "build:board", name] as [string, ...string[]],
  })),
  ...readExtraBoards(),
]
const boardNamed = (name: string) => BOARDS.find((b) => b.name === name)

interface BuildState {
  running: boolean
  queued: boolean
}
const buildStates = new Map<string, BuildState>()

const distPath = (board: ServedBoard) => resolve(ROOT, board.circuitJson)

const buildBoard = (board: ServedBoard, onComplete?: (exitCode: number | null) => void) => {
  const { name } = board
  const cur = buildStates.get(name) ?? { running: false, queued: false }
  if (cur.running) {
    cur.queued = true
    buildStates.set(name, cur)
    return
  }
  cur.running = true
  cur.queued = false
  buildStates.set(name, cur)
  console.log(`[viewer] building ${name}…`)
  const [command, ...args] = board.buildCommand
  const child = spawn(command, args, {
    cwd: ROOT,
    stdio: ["ignore", "pipe", "pipe"],
  })
  child.stdout.on("data", (d) => process.stdout.write(`[${name}] ${d}`))
  child.stderr.on("data", (d) => process.stderr.write(`[${name}] ${d}`))
  child.on("close", (code) => {
    const s = buildStates.get(name)!
    s.running = false
    buildStates.set(name, s)
    console.log(`[viewer] ${name} done (exit ${code})`)
    onComplete?.(code)
    if (s.queued) buildBoard(board, onComplete)
  })
}

const viewerPlugin = (): Plugin => ({
  name: "quad33-board-viewer",
  configureServer(server: ViteDevServer) {
    /* ── Initial-build any board missing its dist/circuit.json ─── */
    for (const b of BOARDS) {
      if (!existsSync(distPath(b))) buildBoard(b)
    }

    /* ── Watch board sources via node:fs/promises watch() ──────────
       Native fs.watch is more reliable than vite's watcher.add() for
       paths outside the vite root. Recursive watch is supported on
       macOS and Windows; on Linux you'd need chokidar, but we're on
       darwin per the project setup. */
    const sourcesDir = resolve(ROOT, "boards/tscircuit")
    const ac = new AbortController()
    server.httpServer?.on("close", () => ac.abort())
    process.once("SIGINT", () => ac.abort())
    process.once("SIGTERM", () => ac.abort())
    ;(async () => {
      try {
        const stream = watch(sourcesDir, { recursive: true, signal: ac.signal })
        for await (const event of stream) {
          if (!event.filename) continue
          const f = event.filename.toLowerCase()
          if (!f.endsWith(".tsx") && !f.endsWith(".ts")) continue
          // Skip the build pipeline's own outputs. `bun scripts/sync-stitch-vias.ts`
          // (invoked by build-board.ts after each build) writes
          // `boards/tscircuit/generated/<board>.stitch-vias.ts`. The watcher would
          // see "amplifier" in that filename → rebuild amplifier → re-emit the
          // file → rebuild → infinite loop. Same trap for any future
          // generated/ artefacts.
          // fs.watch returns filenames RELATIVE to the watched dir, so
          // `generated/amplifier.stitch-vias.ts` has no leading slash —
          // match both startsWith and includes to be safe.
          if (
            f.startsWith("generated/") ||
            f.startsWith("generated\\") ||
            f.includes("/generated/") ||
            f.includes("\\generated\\")
          ) continue
          // boards/tscircuit/<board>.circuit.tsx → match by exact basename.
          // Substring matching is unsafe because "preamplifier" contains
          // "amplifier" — any preamp edit would fire an amp rebuild instead
          // and leave preamp dist stale (lost ~45 min on this 2026-05-15).
          // Each board's stitch-vias artefact also ends with the board name
          // (generated/<board>.stitch-vias.ts) but is filtered above; only
          // <board>.circuit.tsx files reach this line. Helpers like
          // outlines.ts / edge-connector.tsx don't match → rebuild all
          // (the import surface is small enough).
          // Exact basename compare — NOT endsWith: "preamplifier.circuit.tsx"
          // .endsWith("amplifier.circuit.tsx") is true, so endsWith would match
          // "amplifier" (first in BOARDS) for every preamp edit, rebuild the
          // wrong board, and leave preamp dist stale. fs.watch gives filenames
          // relative to the watched dir, so pop the basename and compare it.
          const base = f.split(/[\\/]/).pop() ?? f
          const matched = BOARDS.find((b) => base === `${b.name}.circuit.tsx`)
          const targets = matched ? [matched] : BOARDS
          for (const t of targets) {
            buildBoard(t, () => {
              server.ws.send({ type: "full-reload", path: "*" })
            })
          }
        }
      } catch (e: any) {
        if (e.name !== "AbortError") console.error("[viewer] watcher error:", e)
      }
    })()

    for (const board of BOARDS) {
      if (!board.watchDir) continue
      const watchDir = resolve(ROOT, board.watchDir)
      ;(async () => {
        try {
          const stream = watch(watchDir, { recursive: true, signal: ac.signal })
          for await (const event of stream) {
            const f = event.filename?.toLowerCase() ?? ""
            if (!f.endsWith(".tsx") && !f.endsWith(".ts")) continue
            buildBoard(board, () => {
              server.ws.send({ type: "full-reload", path: "*" })
            })
          }
        } catch (e: any) {
          if (e.name !== "AbortError") console.error(`[viewer] ${board.name} watcher error:`, e)
        }
      })()
    }

    /* ── Custom middleware: /dist/<board>/circuit.json + /api/* +
       /runframe-standalone-preview.js (proxies the published bundle out of
       node_modules at a stable URL so preview.html can static-load it).
       configureServer runs BEFORE internal middlewares by default. */
    const RUNFRAME_BUNDLE = resolve(
      ROOT,
      "node_modules/@tscircuit/runframe/dist/standalone-preview.min.js",
    )
    server.middlewares.use((req, res, next) => {
      const url = req.url ?? ""

      if (url.startsWith("/runframe-standalone-preview.js")) {
        res.setHeader("content-type", "application/javascript")
        res.setHeader("cache-control", "public, max-age=3600")
        createReadStream(RUNFRAME_BUNDLE).pipe(res)
        return
      }

      if (url.startsWith("/api/healthcheck")) {
        res.setHeader("content-type", "application/json")
        res.end(JSON.stringify({ ok: true, boards: BOARDS.map((b) => b.name) }))
        return
      }

      /* Fab view. `dist/renders/<board>-gerber-<side>.png` is rendered by
         `bun run render:gerber` from the SHIPPED gerber bytes, so it is the only
         preview that shows the CAM passes (mask-relief badges, panelize, and the
         lettering G36 silk fill) — the design view above reads circuit.json and
         cannot. Deliberately a plain static-file route: no watcher, no rebuild,
         `no-store` so a browser refresh picks up a newer PNG. Re-render with
         `bun run render:gerber <board>`. */
      const render = url.split("?")[0].match(/^\/renders\/([a-z-]+)-gerber-(top|bottom)\.png$/)
      if (render) {
        const p = resolve(ROOT, "dist", "renders", `${render[1]}-gerber-${render[2]}.png`)
        if (!existsSync(p)) {
          res.statusCode = 404
          res.end("no gerber render — run `bun run export:gerbers && bun run render:gerber`")
          return
        }
        res.setHeader("content-type", "image/png")
        res.setHeader("cache-control", "no-store")
        createReadStream(p).pipe(res)
        return
      }

      const m = url.match(/^\/dist\/([a-z-]+)\/circuit\.json/)
      if (m) {
        const board = boardNamed(m[1])
        if (!board) {
          res.statusCode = 400
          res.end(`unknown board: ${m[1]}`)
          return
        }
        const path = distPath(board)
        if (!existsSync(path)) {
          // Missing → kick off a build, ask the client to retry.
          buildBoard(board, () => server.ws.send({ type: "full-reload", path: "*" }))
          res.statusCode = 503
          res.setHeader("retry-after", "2")
          res.end(`building ${board.name}…`)
          return
        }
        res.setHeader("content-type", "application/json")
        res.setHeader("cache-control", "no-store")
        createReadStream(path).pipe(res)
        return
      }

      next()
    })
  },
})

export default defineConfig({
  root: __dirname,
  plugins: [react(), viewerPlugin()],
  server: {
    host: true, // bind all interfaces so the viewer is reachable from other machines
    port: 5179,
    fs: { allow: [searchForWorkspaceRoot(__dirname)] },
  },
  optimizeDeps: {
    include: [
      "circuit-json",
      "react",
      "react-dom",
      "react-dom/client",
    ],
  },
})
