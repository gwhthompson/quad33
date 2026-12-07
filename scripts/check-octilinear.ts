/**
 * check:octilinear: every pcb_trace wire segment runs at 0, 45 or 90 degrees. A free-angle slant fails
 * even when it is the shortest connection.
 *
 * It reads the built circuit.json in world coordinates, so it also catches frame mistakes in hand-drawn
 * pcbPath coordinates that the source does not show. Boards are found in dist/. tscircuit's autorouter
 * (capacity-autorouter 0.0.1165) draws free-angle segments unless its `simplify` reroute phase runs,
 * so an autorouted board can fail this gate, and every board is routed by hand.
 *
 * Usage: bun run scripts/check-octilinear.ts [board ...]   (default: every built board)
 */
import { readdirSync, existsSync } from "node:fs"
import { join } from "node:path"

const TOL = 0.001 // mm — axial / |dx|=|dy| equality tolerance

const distRoot = join(process.cwd(), "dist", "boards", "tscircuit")
const boards = process.argv.length > 2
  ? process.argv.slice(2)
  : readdirSync(distRoot).filter((d) => existsSync(join(distRoot, d, "circuit.json")))

// A gate that grades no board has verified nothing, so it fails.
const gradable = boards.filter((b) => existsSync(join(distRoot, b, "circuit.json")))
if (gradable.length === 0) {
  console.error(`✗ octilinear: no gradable boards from [${boards.join(", ") || "(discovery empty)"}] — nothing verified`)
  process.exit(2)
}

let totalBad = 0
for (const board of boards) {
  const path = join(distRoot, board, "circuit.json")
  if (!existsSync(path)) {
    console.log(`SKIP:  ${board} (no circuit.json in dist)`)
    continue
  }
  const cj = await Bun.file(path).json()
  let bad = 0
  let total = 0
  for (const t of cj.filter((e: any) => e.type === "pcb_trace")) {
    const pts = t.route
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]
      const b = pts[i]
      if (a.route_type !== "wire" || b.route_type !== "wire") continue
      if (a.layer !== b.layer) continue
      const dx = Math.abs(b.x - a.x)
      const dy = Math.abs(b.y - a.y)
      total++
      if (dx < TOL || dy < TOL) continue // axial
      if (Math.abs(dx - dy) < TOL) continue // exact 45°
      bad++
      const angle = ((Math.atan2(dy, dx) * 180) / Math.PI).toFixed(1)
      console.log(
        `  ${board}: ${t.pcb_trace_id} (${a.x.toFixed(3)},${a.y.toFixed(3)})->` +
          `(${b.x.toFixed(3)},${b.y.toFixed(3)}) ${angle}° layer=${a.layer}`,
      )
    }
  }
  console.log(`${bad ? "FAIL" : "OK"}:${bad ? "" : "   "} ${board} — ${total} segments, ${bad} non-octilinear`)
  totalBad += bad
}

if (totalBad > 0) {
  console.error(`\n✗ octilinear: ${totalBad} non-octilinear segment(s). Fix placement/pcbPath — 0/45/90° only.`)
  process.exit(1)
}
console.log(`\n✓ octilinear: all boards clean.`)
