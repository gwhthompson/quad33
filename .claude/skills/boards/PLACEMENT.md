# Placement strategy for the tscircuit autorouter

These are the rules that make the tscircuit autorouter produce short, via-light
traces on the first pass. Each one is here because violating it costs routing
iterations, DRC churn, or JLCPCB assembly offsets.

For the layout *mechanics* (`pcbPack` / `pcbFlex` / `pcbGrid` / `calc()` /
edge anchors / constraints), see [LAYOUT.md](LAYOUT.md). This file is about
*strategy*.

In this repository every board sets `routingDisabled` and is routed by hand
with `pcbPath`, so no autorouter runs (SKILL.md, "This project's boards are
routed by hand"). The placement rules below hold for hand routes as well; the
lines about what the router does or needs describe an autorouted board.

> **If a group will use `pcbPack` with any anchored children, read
> [LAYOUT.md § "pcbPack gotchas"](LAYOUT.md) first** — rules 2 and 7 cover
> how the packer treats anchored children and parts without a courtyard. The
> project's pattern uses `<constraint>` instead of `pcbX/pcbY` to keep parts
> inside the dynamic-packing path.

## How the router thinks

This project's traces run at **0°, 45° and 90°** only, and `check:octilinear`
fails any other angle. tscircuit's autorouter does not keep to that: on
`@tscircuit/capacity-autorouter` 0.0.1165 it drew 134 of 488 segments off-axis
on the preamplifier and 20 of 42 on the disc adaptor. Consequence: pin-pair
vectors that already sit on 0°, 45° or 90° route as single straight segments;
other angles need a bend.

You don't need to tune solver internals. You need to present the router with
placements it can route cleanly.

## The rules

### 1. Orthogonal component rotations only

`pcbRotation ∈ {0, 90, 180, 270}`.

- JLCPCB and other PCBA services expect cardinal angles for pick-and-place —
  other rotations trigger the well-known CPL rotation-offset quirk.

Mounting holes can rotate freely — the constraint is on component bodies.

### 2. Keep connected pin-pair vectors on 0° / 45° / 90°

For two pins that must connect, choose `(Δx, Δy)` so the vector is axial
(`Δx=0` or `Δy=0`) or diagonal (`|Δx| = |Δy|`).

| Δx | Δy | Trace | Quality |
|---:|---:|---|---|
| 10 | 0  | Pure horizontal | ★★★ |
| 0  | 10 | Pure vertical   | ★★★ |
| 10 | 10 | Pure 45°        | ★★★ |
| 10 | 5  | One 45° elbow   | ★★ |
| 10 | 3  | Multi-bend      | avoid |

Anchor the main IC at the origin and choose every other part's coordinates
as readable offsets from it. Use a consistent grid (0.5 mm or 1 mm) for both
components and `<group>` offsets.

### 3. Rotate to face the neighbours

Instead of trying to move a chip, rotate it in 90° steps so its pin rows
face the parts they connect to. This is cheaper than re-laying-out the
neighbourhood.

### 4. Group IC + decoupling into a `<subcircuit>`

Each `<subcircuit>` routes against its own capacity mesh. Wrapping an IC and
its decoupling caps isolates their routing from the rest of the board and
keeps their traces local. This is the single biggest lever for dense boards.

### 5. Decoupling caps: wire them to the supply's net

Core 0.0.2491 puts an automatic 1 mm `max_decoupling_trace_length` on a
two-pin capacitor whose power-side port is wired by a trace straight to a
chip's supply pin, as `decouplingFor` wires it, and whose other port reaches
ground. The limit then applies to every trace of one or two ports on that capacitor. No board here uses `decouplingFor` or `decouplingTo`. Put both pads on their
nets, and end the leg from the supply pin on the supply's net, its copper drawn
as one `pcbPaths` path from pad to pad:

```tsx
<capacitor
  name="C80"
  capacitance="100nF"
  footprint="0402"
  connections={{ pin1: "net.HT", pin2: "net.GND" }}
/>
<trace from=".U3 > .V_POS" to="net.HT" pcbPaths={[[".U3 > .V_POS", { x: 2.49, y: 0.75 }, ".C80 > .pin1"]]} />
```

- Place the cap so its inner pad is ≤ 1–2 mm from the VCC pin it filters,
  on the axis of that pin.
- One cap per VCC pin if the chip has several — don't try to share.
- A distance limit lives in one place: a cited `decoupling-distance` rule in
  `resources/datasheets/requirements/<MPN>.yaml`, which `check:layout` grades
  pad edge to pad edge. `check:routing` grades every trace limit it finds, so
  no board carries `maxDecouplingTraceLength`.

### 6. Custom footprints need a `<courtyardrect>`

DRC's `checkCourtyardOverlap` enforces non-overlapping courtyards and emits
`pcb_courtyard_overlap_error`. Custom footprints without `<courtyardrect>`,
`<courtyardcircle>`, or `<courtyardoutline>` skip the overlap check; the
placement checks report each such part as `pcb_component_missing_courtyard_warning`
(`@tscircuit/checks` 0.0.283).

### 7. Leave elbow room

1–3 mm of clear space on both sides of expected trace paths. The router needs
somewhere to tune elbow depth and deconflict crossings. Jamming parts
edge-to-edge forces vias where none were needed.

### 8. Signal flow, left-to-right or top-to-bottom

Input connector → protection → conditioning → IC → output. Minimises
crossings and makes review straightforward.

### 9. Power and ground hug the connector edge

Put `<ground />` and the power rail on the edge nearest to the connector
feeding them. Short supply traces, fewer via drops.

### 10. Single-layer boards need visible channels

On `layers={1}` boards the router's penalty for single-layer cells is
severe. Reserve empty rows between component clusters so the router has
somewhere to go.

## Checklist

- [ ] Main IC anchored at `(0, 0)`
- [ ] All placements on a single 0.5 mm / 1 mm grid
- [ ] All `pcbRotation` values ∈ {0, 90, 180, 270}
- [ ] Connected pin-pair vectors are axial or 45°
- [ ] Each IC + its decoupling lives in its own `<subcircuit>`
- [ ] Decoupling legs end on the supply's net, not `decouplingFor` / `decouplingTo`; a cited limit is a `decoupling-distance` rule
- [ ] Custom footprints include `<courtyardrect>` or equivalent
- [ ] 1–3 mm elbow room around expected trace paths
- [ ] Power/ground rails near their connector
- [ ] For `layers={1}`: reserved routing channels between clusters

## What the router does *not* need

- Non-orthogonal placement tricks (30° / 60° arrangements). They incur
  misalignment penalties without improving anything.

## When it's still wrong

Query the board via MCP before guessing:

- `mcp__tscircuit__tscircuit_describe_component` — actual courtyard/pad
  geometry for the part you're moving.
- `mcp__tscircuit__tscircuit_describe_region` — what's already at the
  target coordinate.
- `mcp__tscircuit__tscircuit_describe_net` — routed length, unrouted
  pad-pairs.
- `mcp__tscircuit__tscircuit_render_board` with DRC overlay and component
  highlights — visual confirmation.

The placement rule at `.claude/rules/tscircuit-placement.md` is the short
version of this loop.
