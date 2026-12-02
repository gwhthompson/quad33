---
paths:
  - "boards/tscircuit/**/*.circuit.tsx"
---

# Before placing a component, query the tscircuit MCP

Guessing footprint sizes, courtyard bounds, or neighbour clearance leads to DRC
churn. The tscircuit MCP has the actual built-board geometry — use it.

## Required before typing `pcbX=` or `pcbY=`

The trigger is broader than "ICs only". Run the lookups below for **any** of:

- Any IC, connector, or chip-class part.
- Any body > 2 mm in either dimension (PP film caps, leaded radial, bulk
  aluminium electrolytics, larger inductors — these have courtyards much
  bigger than their bodies).
- Any through-hole or leaded part (the plated holes dominate the courtyard).
- Any part you haven't placed in this session.

In practice that's most parts on a fresh board. The 10 seconds per
`describe_component` call is far cheaper than the 30 minutes of DRC iteration
you avoid.

### The lookups

1. **`mcp__tscircuit__tscircuit_describe_component(component=".U1")`** —
   courtyard/body bounds, pad positions, current routed traces, anchor, and the
   `source_coords` offset needed to edit the right `.tsx`. Use this for **parts
   already on the board**.
2. **`mcp__tscircuit__tscircuit_jlc_get_part(lcsc="C12345")`** — use this for
   **parts not yet imported**. Returns the LCSC row, footprint availability,
   stock. Run before `tsci import <LCSC>`.
3. **`mcp__tscircuit__tscircuit_describe_region(x, y, radius=5)`** at your
   intended drop-point — reports intersecting components, pads, traces, DRC
   errors, and distance to the board edge. Catches "there's already something
   here" before the move.

## After every build — render before further edits

`bun run build` (or `--routing-disabled`) regenerates `dist/.../circuit.json`,
but the source coordinates in your editor are *not* the rendered world
positions when `pcbPack` / `pcbFlex` / `pcbGrid` / `<constraint>` are in play.
Eyeballing source numbers and iterating without rendering is unreliable.

After any build that touched placement:

- **`mcp__tscircuit__tscircuit_render_board`** with `highlight.nets` on the
  nets you touched (DRC badges are on by default). Zoom to a region if the
  board is large. Look before further edits.
- **`mcp__tscircuit__tscircuit_describe_net`** on any net you expected to
  shorten — confirms trace length went down, not up.

Do not fall back to `tsci build --all-images` + SVG conversion for iteration;
`render_board` reads directly from `circuit.json` and is always one call.

## Skip the lookup when

- Editing a docstring, `connections`, or any non-position prop.
- The same part was placed and described earlier this session.
- Nudging by < 0.5 mm (drift, not a move).

## Mixing `pcbPack` with anchored children — read this first

The most common silent failure: a `<group pcbPack>` (or `<subcircuit pcbPack>`)
that also has children with explicit `pcbX/pcbY`. The anchored children are
converted to **margin-less, pad-bbox-only obstacles** in the pack solver —
their courtyards (and any `pcbMarginX/Y`) are ignored. Packed siblings will
sit on top of them, then DRC flags the overlap.

Two clean patterns:

- **Either** the parent is `pcbPack` and **no** child has `pcbX/pcbY` — every
  part traverses the dynamic-packing path that honours courtyards.
- **Or** the parent is hand-placed and **every** child has explicit `pcbX/pcbY`.

If you need both (e.g. one cap aligned to a connector pin), drop the cap's
`pcbX/pcbY` and use `<constraint pcb sameY ... />` + `<constraint pcb xDist=...
centerToCenter ... />` to express the alignment. The constrained cluster
becomes a rigid unit the packer places cleanly.

The full rationale + the elongated-obstacle bug + constraint syntax footguns
live in `.claude/skills/boards/LAYOUT.md` § "pcbPack gotchas". Read it
before designing any group that pcbPacks complex audio passives.

## Dense layouts — spawn an Explore agent before placing

For ≥ 20 components in one cluster, or any redesign of an existing board,
spawn an Opus Explore agent before writing the layout. The agent should
source-verify the specific primitives you'll use against the installed
`@tscircuit/core` and `calculate-packing` source. Versions move; memory of
how `pcbPack` / `pcbGrid` / `<subcircuit>` behave goes stale fast.

```
Agent({
  description: "Source-verify pcbPack behaviour for <thing>",
  subagent_type: "Explore",
  model: "opus",
  prompt: "Read node_modules/@tscircuit/core/dist/index.js and
           node_modules/calculate-packing/dist/index.js. Answer: <question>.
           Cite file:line."
})
```

## Placement discipline

See `.claude/skills/boards/PLACEMENT.md` for the full strategy checklist.
Load-bearing principles for this repo:

- `pcbRotation ∈ {0, 90, 180, 270}` **for CPL-assembled (SMD) parts** — JLCPCB
  pick-and-place expects cardinal angles.
  **Hand-solder THT parts are EXEMPT**: they never enter a
  CPL (export-assembly routes plated-holes-only parts to panel-hand-solder.csv),
  drills are just coordinates, and free-angle THT is period-authentic for this
  replica. Live example: C3/C53 ship tilted −23.75°. Traces stay octilinear
  regardless — the octilinear rule constrains copper, not part angles.
- Make `(Δx, Δy)` between connected pins axial (`Δx=0` or `Δy=0`) or 45°
  (`|Δx|=|Δy|`). Traces run at 0°, 45° and 90° only (`check:octilinear`);
  matching that geometry cuts bends.
- One `<subcircuit>` per IC + its decoupling — isolates the routing mesh.

## George's layout bar (binding on every placement)

Every board is a portfolio piece as well as a circuit. It must read as neat, deliberate and drawn by a careful human, and be electrically optimal. Gates certify electrical truth, not quality: a placement can pass every gate and still be wrong.

- **Architect before placing.** For a new board or a re-placement, put a floorplan to George before any part moves: zones by function, signal flow as one story, the placement grid and alignment lines, each cluster's and each part's orientation, every net's planned route and layer, and the pour, stitching and silk composition. The layout must be architected visually and structurally, not grown part by part.
- **George approves placement by eye before any copper.** Show him the placement in `bun run viewer` and wait for his yes. While he iterates, the loop is edit, build, restart the viewer; no gates between iterations.
- **Placement serves routing.** Plan every net's route first, then place so the pins line up. Objective, in order: fewest bends, then shortest length, then fewest vias and crossings. Keep a before-and-after bends ledger for every part moved. A net with two or more bends means asking which endpoint can slide or rotate to make it straight.
- **Orientation is chosen against the neighbours.** Rotate each part so the pads it connects to face each other along one row or column. Aligned rows, uniform rotations and pitches, and signal flow that reads as a story. Where two channels exist, they mirror visibly.
- **Traces:** straight pad to pad where possible, otherwise octilinear (0, 45 or 90°) only. Never a free-angle slant. No 90° corners: every change of direction is 45°, so an L becomes a straight plus a 45° diagonal; T-junctions are not corners.
- **Op-amp passives follow the house pattern** (the preamp and the V5 amp card):
  - the op-amp cardinal;
  - one passive per pin row, perpendicular to the pin column, courtyard touching the IC, entered by a straight run;
  - the V+ decoupler on pin 8's row, with vias in both pads;
  - the output-side part on the output pin's column;
  - networks as banks on two bus lines;
  - bulk and reference parts one step out, fed by one straight run or one exact 45°.
- **Use the whole board with purpose.** No packing into a corner, no empty half. One pour polygon per layer; stitch vias in deliberate rings or edges, not fields; silk beside its part, top side only.
- **Hum:** take which edge faces the mains loom from the board's design record, and ask George if records conflict. Keep high-impedance nodes small and away from that edge.
- **A feature stays only when a calculation shows it earns its place.** Score a guard ring, stub or extra part against the plain alternative before keeping it; "good practice" alone is not a reason, and dead-end copper that does nothing reads as amateur.
- **Repeated unroutable corridors are a placement smell.** Step back and re-place rather than adjudicate local fixes.
- **The orchestrator reads the full-board render at every stage boundary** and holds it to this bar. It doesn't delegate that judgement to subagents.

## Rule of thumb

About to type `pcbX=`/`pcbY=` for any part matching the trigger above (body
> 2 mm, IC, connector, leaded/through-hole, or not-yet-placed-this-session)?
`describe_component` (or `jlc_get_part` if not yet imported) first,
`describe_region` at the target, edit, build, `render_board`. No guessing.
