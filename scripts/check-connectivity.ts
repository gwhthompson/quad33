#!/usr/bin/env bun
/**
 * Connectivity DRC — every named net must be one connected component.
 *
 * tscircuit DRC catches missing routes on individual source_traces, but
 * it does NOT catch the case where a multi-pad net has all its
 * source_traces routed individually yet ends up fragmented because the
 * autorouter left two pad-groups on different connectivity components
 * (e.g. plane-bonded vs surface-routed segments that never meet).
 *
 * Empirical anchor: the 2026-05-10 amplifier audit found `GND` fragmented
 * into 5 disjoint connectivityComponents after a `pcbPack` reshuffle moved
 * pads off their previous stitch-via positions. `bun run build` passed
 * (DRC clean per-trace) but the board was electrically broken — only
 * MCP `tscircuit_describe_net` exposed it. This script makes that
 * invariant a build-time check.
 *
 *   bun run check:connectivity                # all boards
 *   bun run check:connectivity amplifier       # one board
 *
 * For each named source_net (skipping unnamed nets like `connectivity_net_*`),
 * gather all member pcb_smtpad + pcb_plated_hole IDs, run them through
 * `getFullConnectivityMapFromCircuitJson`, and check `areAllIdsConnected`.
 *
 * Exit 0 if every named net is one connected component; 1 on any fragmentation;
 * 2 on harness error.
 *
 * Side effect: dist/check-connectivity-result.json sidecar.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join, relative } from "node:path"
import { getFullConnectivityMapFromCircuitJson } from "circuit-json-to-connectivity-map"
import { BOARD_NAMES, type BoardName } from "./lib/boards.ts"
import { unidentifiedCopper } from "./lib/copper-identity"

const projectRoot = process.cwd()
const distDir = join(projectRoot, "dist")
const sidecarPath = join(distDir, "check-connectivity-result.json")


type NetFragment = {
  net: string
  componentCount: number
  components: string[][]
}
type BoardResult = {
  board: string
  circuitJsonPath: string
  status: "pass" | "fail" | "no-build"
  totalNets: number
  fragmentedNets: NetFragment[]
  unidentifiedCopper: string[]
}

/**
 * Exit-code decision, pure so the selftest can assert it directly.
 * Fail-closed: a fragmented net → 1; a MISSING build → 2 in EVERY mode. The
 * previous CLI gated the missing-build exit on `argv.length > 0`, so an
 * all-boards run (`check:connectivity` with no args, the check:fab path) exited
 * 0 when a board had never been built — a broken board could ship unchecked.
 */
export function decideExit(results: BoardResult[]): number {
  if (results.some((r) => r.status === "fail")) return 1
  if (results.some((r) => r.status === "no-build")) return 2
  return 0
}

const argv = process.argv.slice(2)
const requestedBoards = argv.length > 0
  ? argv.filter((a): a is BoardName => (BOARD_NAMES as readonly string[]).includes(a))
  : [...BOARD_NAMES]

export function checkBoard(board: string): BoardResult {
  const cjPath = join(distDir, "boards", "tscircuit", board, "circuit.json")
  if (!existsSync(cjPath)) {
    return {
      board,
      circuitJsonPath: relative(projectRoot, cjPath),
      status: "no-build",
      totalNets: 0,
      fragmentedNets: [],
      unidentifiedCopper: [],
    }
  }

  const cj = JSON.parse(readFileSync(cjPath, "utf8")) as Array<Record<string, any>>
  const unidentified = unidentifiedCopper(cj)
  const connMap = getFullConnectivityMapFromCircuitJson(cj as any)

  // Source nets: only named, user-authored
  const sourceNets = cj.filter((e) => e.type === "source_net" && typeof e.name === "string")

  // Build map: source_port_id → SMT pad id (top layer canonical)
  // For each source_port, find the first pcb_smtpad/platedhole whose pcb_port → source_port matches.
  const sourcePortsByNet = new Map<string, string[]>()
  for (const trace of cj.filter((e) => e.type === "source_trace")) {
    for (const netId of trace.connected_source_net_ids ?? []) {
      const list = sourcePortsByNet.get(netId) ?? []
      list.push(...(trace.connected_source_port_ids ?? []))
      sourcePortsByNet.set(netId, list)
    }
  }

  // For each named net, derive pad IDs to check.
  const fragmented: NetFragment[] = []
  for (const net of sourceNets) {
    const sourcePortIds = Array.from(new Set(sourcePortsByNet.get(net.source_net_id) ?? []))
    if (sourcePortIds.length < 2) continue // single-pin net cannot fragment

    // Map each source_port_id → the pad id(s) downstream.
    const padIds: string[] = []
    for (const sp of sourcePortIds) {
      const pcbPorts = cj.filter(
        (e) => e.type === "pcb_port" && e.source_port_id === sp,
      )
      for (const pp of pcbPorts) {
        // Find pads citing this pcb_port_id
        const pads = cj.filter(
          (e) =>
            (e.type === "pcb_smtpad" || e.type === "pcb_plated_hole") &&
            e.pcb_port_id === pp.pcb_port_id,
        )
        for (const pad of pads) {
          const id = pad.pcb_smtpad_id ?? pad.pcb_plated_hole_id
          if (id) padIds.push(id)
        }
      }
    }
    if (padIds.length < 2) continue

    const allConnected = connMap.areAllIdsConnected(padIds)
    if (!allConnected) {
      // Group pads by their component
      const groups = new Map<string, string[]>()
      for (const id of padIds) {
        const root = connMap.getNetConnectedToId(id) ?? id
        const g = groups.get(root) ?? []
        g.push(id)
        groups.set(root, g)
      }
      fragmented.push({
        net: net.name,
        componentCount: groups.size,
        components: Array.from(groups.values()),
      })
    }
  }

  return {
    board,
    circuitJsonPath: relative(projectRoot, cjPath),
    status: fragmented.length === 0 && unidentified.length === 0 ? "pass" : "fail",
    totalNets: sourceNets.length,
    fragmentedNets: fragmented,
    unidentifiedCopper: unidentified,
  }
}

if (import.meta.main) {
  const results = requestedBoards.map(checkBoard)

  // Markdown summary
  console.log("")
  console.log("| Board | Status | Nets | Fragmented |")
  console.log("|---|---|---:|---:|")
  for (const r of results) {
    const statusGlyph =
      r.status === "pass" ? "✓ pass" :
      r.status === "fail" ? "✗ **fail**" :
      "— no-build"
    console.log(`| ${r.board} | ${statusGlyph} | ${r.totalNets} | ${r.fragmentedNets.length} |`)
  }
  console.log("")

  for (const r of results) {
    if (r.fragmentedNets.length === 0 && r.unidentifiedCopper.length === 0) continue
    console.log(`Board ${r.board}:`)
    for (const problem of r.unidentifiedCopper) console.log(`  ✗ ${problem}`)
    for (const f of r.fragmentedNets) {
      console.log(`  ✗ net "${f.net}" fragmented into ${f.componentCount} component(s):`)
      for (const [i, comp] of f.components.entries()) {
        console.log(`     [${i + 1}] ${comp.join(", ")}`)
      }
    }
  }

  // Fail-closed: name every board with no build — a missing circuit.json is a
  // hard failure, not a silent skip (see decideExit).
  for (const r of results.filter((r) => r.status === "no-build"))
    console.error(`  ✗ no build for ${r.board} (${r.circuitJsonPath}) — run \`bun run build\` first`)

  mkdirSync(dirname(sidecarPath), { recursive: true })
  writeFileSync(
    sidecarPath,
    JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2),
  )
  console.log(`Sidecar: ${relative(projectRoot, sidecarPath)}`)

  process.exit(decideExit(results))
}
