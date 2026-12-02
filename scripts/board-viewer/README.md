# Board viewer

A local Vite server that shows each board exactly as `bun run build:board` wrote it, with a fab view of the shipped Gerber files. It is a read-only preview with no PCB drag editor. The PCB, 3D, Schematic, Assembly, BOM and Errors tabs come from runframe's published standalone bundle.

## Why this exists

The viewer shows each board exactly as `bun run build:board` wrote it to `dist/boards/tscircuit/<board>/circuit.json`, the file the MCP, the gates and the gerber export read, and it reruns that build on every save, stitch-via resync included. Its fab view shows the PNG rendered from the shipped gerbers, the only preview that shows the CAM passes. Every board is hand-routed, and since the 30 Nov 2026 toolchain refresh `bun run dev` (`tsci dev`) renders the same copper as the build, so that is a valid design preview as well, with the PCB drag editor and the exports; it does not resync stitch vias or write `dist/`.

## Running

```bash
bun run viewer
```

Opens at <http://localhost:5179>, or on another port with `bun run viewer --port <port>`. Pick a board from the dropdown or use `?board=<name>` in the URL.

The viewer serves the five boards of `scripts/lib/boards.ts`. To preview other boards, list them in an untracked `scripts/board-viewer/extra-boards.local.json`, an array of `{ name, circuitJson, buildCommand, watchDir }` with paths relative to the repository root and the command as an argument list; the server refuses to start if the file is malformed.

## How it works

```
.tsx edit → fs.watch fires → bun run build:board <name>
         → dist/boards/tscircuit/<name>/circuit.json updated
         → server.ws.send({ type: 'full-reload' })
         → App.tsx <iframe src="preview.html?board=…">
         → preview.html fetches /dist/.../circuit.json
         → sets window.CIRCUIT_JSON + CIRCUIT_JSON_PREVIEW_PROPS
         → loads runframe-standalone-preview.js
         → bundle auto-mounts <CircuitJsonPreview/> on #root
```

The PCB / 3D / Schematic / Assembly / BOM / Errors tabs come from **runframe's published `dist/standalone-preview.min.js`** (it auto-mounts on `#root` and reads `window.CIRCUIT_JSON`; loaded on runframe 0.0.3358, 30 Nov 2026). The bundle ships its own React tree, Tailwind CSS, and peer deps, so we don't need to set up Tailwind v3 with `prefix: rf-` or pull in 11 transitive peer deps to use runframe's lib mode in our React app.

The bundle is served at `/runframe-standalone-preview.js` by our Vite middleware proxying `node_modules/@tscircuit/runframe/dist/standalone-preview.min.js` — keeps the URL stable across runframe version bumps.

## Files

| File | Role |
|---|---|
| `vite.config.ts` | Vite config + custom plugin: `fs.watch` source watcher, `/api/*`, `/dist/*`, and `/runframe-standalone-preview.js` middleware, HMR full-reload via `server.ws.send`. Patterns documented at <https://vite.dev/llms.txt>. |
| `index.html` | Top-frame: `<App/>` with the board-picker header and an iframe to `preview.html`. |
| `preview.html` | Iframe target: fetches circuit JSON, sets `window.CIRCUIT_JSON`, loads the runframe standalone bundle. |
| `src/main.tsx` | React 19 root mount. |
| `src/App.tsx` | Board picker + DRC count + iframe to `preview.html`. |
| `tsconfig.json` | Bundler module resolution (the parent project tsconfig isn't bundler, so editor diagnostics on this dir's files require this local tsconfig). |

## DRC count

The header DRC count reads error-typed elements straight out of `circuit.json` (same source the MCP `tscircuit_describe_board` uses). It deliberately doesn't go through the runframe iframe — keeps the header synchronous and lets us see the count even if the iframe is still loading.

## When this stops being needed

When `bun run dev` can show the built `dist/` output and the shipped-gerber render, or when nobody needs those views. `scripts/render-board.ts` does not retire with the viewer: `bun run render:all` calls it.
