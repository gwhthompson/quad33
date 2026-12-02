#!/usr/bin/env bun
/**
 * Rebuild a single board's circuit.json — MCP reads from dist/ so it must be refreshed after .tsx edits.
 *
 *   bun run build:board amplifier
 *   bun run build                                          # every board, one after another (--all)
 *   bun run build:board preamplifier --routing-disabled   # ~8× faster; drops traces/pours
 *   bun run build:board amplifier --no-sync-stitches      # skip auto-resync of stitch vias
 *
 * Stitch-via auto-sync: after the first build, runs sync-stitch-vias.ts against the
 * fresh circuit.json. If the regenerated `boards/tscircuit/generated/<board>.stitch-vias.ts`
 * differs from what was committed (i.e. pads moved since last sync), it rebuilds once
 * more so the second build's pours and DRC see the up-to-date stitches.
 *
 * Why: stale stitch-vias silently break inner-plane bonding — the previous pad position
 * still has a via at it, but the new pad position has none. Pour padsReached drops to 0
 * and HT/GND fragment into disconnected components. With this auto-sync, every pack
 * change is self-healing.
 *
 * Skip with `--no-sync-stitches` only for routing-debug experiments where you want the
 * board to remain bit-identical between consecutive builds.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { BOARD_NAMES } from "./lib/boards";
import { snapshotBuildInputs, writeBuildManifest } from "./lib/staleness";

const argv = process.argv.slice(2);
const noSyncIdx = argv.indexOf("--no-sync-stitches");
const skipSync = noSyncIdx >= 0;
if (skipSync) argv.splice(noSyncIdx, 1);

const [board, ...extra] = argv;
if (!board) {
  console.error("usage: bun run build:board <board-name> | --all [--routing-disabled | --no-sync-stitches | other tsci build flags]");
  console.error(`available: ${[...BOARD_NAMES, "panel"].join(", ")}`);
  process.exit(2);
}

if (board === "--all") {
  const passThrough = [...extra, ...(skipSync ? ["--no-sync-stitches"] : [])];
  for (const name of BOARD_NAMES) {
    const status = spawnSync("bun", ["scripts/build-board.ts", name, ...passThrough], { stdio: "inherit" }).status;
    if (status !== 0) process.exit(status ?? 1);
  }
  process.exit(0);
}

// "panel" has no .circuit.tsx — it is a merge of the five board builds
// (scripts/build-panel.ts). Delegate so `build:board panel` just works.
if (board === "panel") {
  process.exit(spawnSync("bun", ["run", "scripts/build-panel.ts"], { stdio: "inherit" }).status ?? 1);
}

const file = join("boards", "tscircuit", `${board}.circuit.tsx`);
if (!existsSync(file)) {
  console.error(`not found: ${file}`);
  process.exit(2);
}

const stitchFile = join("boards", "tscircuit", "generated", `${board}.stitch-vias.ts`);
const readStitchFile = () => (existsSync(stitchFile) ? readFileSync(stitchFile, "utf8") : "");

// Hashes of the sources as they stood when the build STARTED — recorded so a source edited
// while the build is running reads as stale (the safe direction) rather than being certified.
let preInputs: Record<string, string> = {};
const runTsciBuild = () => {
  preInputs = snapshotBuildInputs({ projectRoot: process.cwd(), board });
  return spawnSync("bun", ["x", "tscircuit-cli", "build", file, ...extra], { stdio: "inherit" }).status ?? 1;
};

/**
 * Every successful exit records the content hashes of what this build consumed
 * (dist/boards/tscircuit/<board>/build-manifest.json), so check:fab's staleness gate
 * can prove freshness by content instead of mtime. A build that ends any other way —
 * including a raw `tscircuit-cli build` — leaves the manifest stale, which the gate
 * reports as staleness rather than trusting the fresh mtime.
 */
const finish = (status: number): never => {
  if (status === 0) writeBuildManifest({ projectRoot: process.cwd(), board, buildArgs: extra, inputs: preInputs });
  process.exit(status);
};

const firstStatus = runTsciBuild();
if (firstStatus !== 0) process.exit(firstStatus);

if (skipSync) finish(0);

// Only some boards have a StitchVias import. If no generated file exists AND none is
// imported, sync would be a no-op; assume no stitch-via management for this board.
const tsxSource = readFileSync(file, "utf8");
const usesStitchVias = tsxSource.includes(`generated/${board}.stitch-vias`);
if (!usesStitchVias) finish(0);

const before = readStitchFile();

// Plane nets + skip list are derived from the board source inside
// sync-stitch-vias.ts itself (scripts/lib/stitch-plane-config.ts) — a bare
// invocation is the canonical one, so no per-board arguments here.
const syncStatus = spawnSync(
  "bun",
  ["run", "scripts/sync-stitch-vias.ts", board],
  { stdio: "inherit" },
).status;
if (syncStatus !== 0) {
  console.error("sync-stitch-vias.ts failed; not rebuilding");
  process.exit(syncStatus ?? 1);
}

const after = readStitchFile();
if (before === after) finish(0);

console.log(`\n→ stitch vias changed for ${board}; rebuilding with current pad positions`);
finish(runTsciBuild());
