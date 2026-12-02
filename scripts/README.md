# Scripts

These are the build, the manufacturing checks, the exports for the factory and the board viewer. Each runs through a `package.json` script.

- Build every board into `dist/`: `bun run build`, or one board with `bun run build:board amplifier`
- Run the manufacturing gates in order, starting with their self-test: `bun run check:fab`
- Write the Gerber and drill files for each board and the panel: `bun run export:gerbers`
- Write the panel's assembly files for JLCPCB: `bun run export:assembly`
- Look at a built board in the browser, at http://localhost:5179: `bun run viewer`

[`check-fab.ts`](check-fab.ts) lists every gate it runs. The gate it calls `check:unit-tests` is the unit suite, `bun run test`. `check:drc` fails on any warning a board raises except the eleven accepted by name, each with its reason, in [`lib/gates/drc-gate.ts`](lib/gates/drc-gate.ts). Shared code is in [`lib/`](lib/), and the viewer is in [`board-viewer/`](board-viewer/).
