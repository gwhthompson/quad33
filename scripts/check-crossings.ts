/**
 * check-crossings: two checks for different-net copper conflicts. @tscircuit/checks
 * 0.0.283 has both, but every board's `routingDisabled` keeps them off at build:
 *
 * 1. CROSSINGS — no two wire segments of DIFFERENT nets may cross on the
 *    same copper layer. (Verified 2026-07-06: 7 live shorts on tape-adapter
 *    — all three I2S lanes × both USB D± columns, DAC_OUT_R × DAC_OUT_L —
 *    and 1 on the shipped preamplifier — RIAA_OUT_L × the VGND Vbridge arm
 *    — all on boards whose builds reported zero errors.)
 *
 * 2. VIA CLEARANCE — no wire segment of a DIFFERENT net may come within
 *    (via_outer/2 + trace_width/2 + 0.1 mm) of a via centre. Vias are
 *    full-stack through-holes on this project, so any-layer proximity is a
 *    conflict. (Verified 2026-07-07: the tape-adapter V3D_FERRITE bottom
 *    diagonal OVERLAPPED two DAC GND stitch-via pads by ~0.33 mm, both USB
 *    D± corridor vias overlapped the I2S BCLK trace, and the preamplifier
 *    CART_R bottom trace passed dead-centre through a GND via — all on
 *    zero-error builds that also passed the crossings check.)
 *
 * Net membership is derived by union-find over each source_trace's
 * connected port + net ids, so explicitly-declared same-net junctions
 * (T-joins, star points, co-linear overlaps, in-pad stitch vias on their
 * own net) never count. A hit in either check is a manufactured short (or
 * sub-0.1 mm spacing the fab may bridge) regardless of what DRC says.
 *
 * FAIL-CLOSED: a via whose net cannot be resolved is NOT assumed clear — it
 * becomes a blocking `unresolved` count (previously it printed a NOTE and was
 * skipped, so an orphaned via could hide a conflict). On well-formed boards
 * every via resolves (stitch vias via source_net_id, routed vias
 * via their trace), so this only fires on genuinely broken geometry.
 *
 * Usage: bun run scripts/check-crossings.ts [board ...]   (default: all built)
 */
import { readdirSync, existsSync } from "node:fs"
import { join } from "node:path"
import { unidentifiedCopper } from "./lib/copper-identity"

type Pt = { x: number; y: number }

const crosses = (p1: Pt, p2: Pt, p3: Pt, p4: Pt): boolean => {
  const d = (a: Pt, b: Pt, c: Pt) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
  const d1 = d(p3, p4, p1)
  const d2 = d(p3, p4, p2)
  const d3 = d(p1, p2, p3)
  const d4 = d(p1, p2, p4)
  return d1 > 0 !== d2 > 0 && d3 > 0 !== d4 > 0
}

const distPtSeg = (px: number, py: number, s: { a: Pt; b: Pt }): number => {
  const dx = s.b.x - s.a.x
  const dy = s.b.y - s.a.y
  const l2 = dx * dx + dy * dy
  let t = l2 ? ((px - s.a.x) * dx + (py - s.a.y) * dy) / l2 : 0
  t = Math.max(0, Math.min(1, t))
  return Math.hypot(px - (s.a.x + t * dx), py - (s.a.y + t * dy))
}

export interface CrossingResult {
  board: string
  /** different-net wire×wire crossings on a shared layer. */
  crossings: number
  /** different-net wire-segment-vs-via proximity/overlap hits. */
  viaHits: number
  /** vias whose net could not be resolved, plus copper with no id of its own; blocking. */
  unresolved: number
  /** human-readable detail lines (already board-tagged). */
  log: string[]
}

/** Pure per-board analysis — importable for the selftest; the CLI wraps this. */
export function analyzeBoardCrossings(cj: any[], board: string): CrossingResult {
  const log: string[] = []
  const unidentified = unidentifiedCopper(cj)
  for (const problem of unidentified) log.push(`  UNRESOLVED ${board}: ${problem}`)

  // Union-find over source ports/nets → connectivity roots
  const parent = new Map<string, string>()
  const find = (x: string): string => {
    if (!parent.has(x)) parent.set(x, x)
    while (parent.get(x) !== x) {
      parent.set(x, parent.get(parent.get(x)!)!)
      x = parent.get(x)!
    }
    return x
  }
  const union = (a: string, b: string) => parent.set(find(a), find(b))
  const sourceTraces = cj.filter((e) => e.type === "source_trace")
  for (const st of sourceTraces) {
    const ids: string[] = [
      ...(st.connected_source_port_ids ?? []),
      ...(st.connected_source_net_ids ?? []),
    ]
    for (let i = 1; i < ids.length; i++) union(ids[i - 1], ids[i])
  }
  const netName = new Map<string, string>()
  for (const n of cj.filter((e) => e.type === "source_net")) netName.set(n.source_net_id, n.name)
  const traceRoot = new Map<string, string>()
  for (const st of sourceTraces) {
    const ids: string[] = [
      ...(st.connected_source_port_ids ?? []),
      ...(st.connected_source_net_ids ?? []),
    ]
    if (ids.length) traceRoot.set(st.source_trace_id, find(ids[0]))
  }
  const label = (root: string): string => {
    for (const [nid, nm] of netName) if (find(nid) === root) return nm
    return root
  }

  type Seg = { layer: string; a: Pt; b: Pt }
  const segsOf = (t: any): Seg[] => {
    const out: Seg[] = []
    const r = t.route
    for (let i = 1; i < r.length; i++) {
      const a = r[i - 1]
      const b = r[i]
      if (a.route_type === "wire" && b.route_type === "wire" && a.layer === b.layer)
        out.push({ layer: a.layer, a, b })
    }
    return out
  }

  const traces = cj.filter((e) => e.type === "pcb_trace")
  let crossings = 0
  for (let i = 0; i < traces.length; i++) {
    for (let j = i + 1; j < traces.length; j++) {
      const r1 = traceRoot.get(traces[i].source_trace_id)
      const r2 = traceRoot.get(traces[j].source_trace_id)
      if (r1 !== undefined && r2 !== undefined && find(r1) === find(r2)) continue
      for (const s1 of segsOf(traces[i])) {
        for (const s2 of segsOf(traces[j])) {
          if (s1.layer !== s2.layer) continue
          if (crosses(s1.a, s1.b, s2.a, s2.b)) {
            crossings++
            log.push(
              `  SHORT ${board} layer=${s1.layer}: net[${label(find(r1!))}] ` +
                `(${s1.a.x.toFixed(3)},${s1.a.y.toFixed(3)})→(${s1.b.x.toFixed(3)},${s1.b.y.toFixed(3)})` +
                ` × net[${label(find(r2!))}] ` +
                `(${s2.a.x.toFixed(3)},${s2.a.y.toFixed(3)})→(${s2.b.x.toFixed(3)},${s2.b.y.toFixed(3)})`,
            )
          }
        }
      }
    }
  }

  // ── Phase 2: via clearance — different-net wire segments vs via barrels.
  // Vias are full-stack through-holes on this project, so a via conflicts with
  // copper on ANY layer.
  const CLEARANCE = 0.1
  const pcbTraceSrc = new Map<string, string>()
  for (const t of traces) pcbTraceSrc.set(t.pcb_trace_id, t.source_trace_id)
  const viaRoot = (v: any): string | undefined => {
    if (v.source_net_id) return find(v.source_net_id)
    const tid: string = v.pcb_trace_id ?? ""
    const st = pcbTraceSrc.get(tid)
    const root = st !== undefined ? traceRoot.get(st) : undefined
    return root !== undefined ? find(root) : undefined
  }
  let viaHits = 0
  let unresolved = unidentified.length
  for (const v of cj.filter((e) => e.type === "pcb_via")) {
    const vr = viaRoot(v)
    if (vr === undefined) {
      // Fail-closed: cannot prove this via clears every other net, so it BLOCKS
      // (was `console.log(NOTE …); continue` — a silent assumed-clear skip).
      unresolved++
      log.push(
        `  UNRESOLVED ${board}: via at (${v.x.toFixed(3)},${v.y.toFixed(3)}) has no resolvable net ` +
          `— cannot verify clearance, treated as a blocking conflict (was silently skipped)`,
      )
      continue
    }
    const viaR = (v.outer_diameter ?? 0.6) / 2
    for (const t of traces) {
      const tr = traceRoot.get(t.source_trace_id)
      if (tr !== undefined && find(tr) === vr) continue
      for (const s of segsOf(t)) {
        const w = (s.a as any).width ?? 0.15
        const d = distPtSeg(v.x, v.y, s)
        const need = viaR + w / 2 + CLEARANCE
        if (d < need) {
          viaHits++
          const overlap = d < viaR + w / 2
          log.push(
            `  ${overlap ? "SHORT" : "CLEAR"} ${board} via-net[${label(vr)}] at ` +
              `(${v.x.toFixed(3)},${v.y.toFixed(3)}) vs net[${tr !== undefined ? label(find(tr)) : "?"}] ` +
              `${s.layer} (${s.a.x.toFixed(3)},${s.a.y.toFixed(3)})→(${s.b.x.toFixed(3)},${s.b.y.toFixed(3)})` +
              ` d=${d.toFixed(3)} < ${need.toFixed(3)}${overlap ? " — copper OVERLAP" : " — sub-0.1mm spacing"}`,
          )
        }
      }
    }
  }

  return { board, crossings, viaHits, unresolved, log }
}

if (import.meta.main) {
  const distRoot = join(process.cwd(), "dist", "boards", "tscircuit")
  const boards = process.argv.length > 2
    ? process.argv.slice(2)
    : readdirSync(distRoot).filter((d) => existsSync(join(distRoot, d, "circuit.json")))

  // A gate that grades zero boards has verified nothing (verify-pipeline claim 4,
  // 2026-07-28 — demonstrated: `check-crossings.ts nonexistent-board` exited 0).
  const gradable = boards.filter((b) => existsSync(join(distRoot, b, "circuit.json")))
  if (gradable.length === 0) {
    console.error(`✗ crossings: no gradable boards from [${boards.join(", ") || "(discovery empty)"}] — nothing verified`)
    process.exit(2)
  }

  let totalBad = 0
  for (const board of boards) {
    const path = join(distRoot, board, "circuit.json")
    if (!existsSync(path)) {
      console.log(`SKIP:  ${board} (no circuit.json in dist)`)
      continue
    }
    const cj = (await Bun.file(path).json()) as any[]
    const r = analyzeBoardCrossings(cj, board)
    for (const line of r.log) console.log(line)
    const bad = r.crossings + r.viaHits + r.unresolved
    console.log(
      bad === 0
        ? `OK:    ${board} — no different-net crossings, via-clearance hits, or unresolved vias`
        : `FAIL:  ${board} — ${r.crossings} crossing(s), ${r.viaHits} via-clearance hit(s), ${r.unresolved} unresolved via(s)`,
    )
    totalBad += bad
  }

  if (totalBad > 0) {
    console.log(`\n✗ crossings: ${totalBad} different-net conflict(s) (crossings + via clearance + unresolved) — manufactured short(s) or unverifiable geometry; reroute.`)
    process.exit(1)
  }
  console.log(`\n✓ crossings: all boards clean (crossings + via clearance + net resolution).`)
}
