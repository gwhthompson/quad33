# PCB layout

> **After any layout change, verify geometry via the `tscircuit` MCP tools** rather than eyeballing coordinates from the `.tsx` source — `pcbPack`/`pcbFlex` can move components in ways the source doesn't express. Call `tscircuit_describe_board` first for orientation, `tscircuit_describe_component` for pad-exact details, `tscircuit_describe_group` when editing a subcircuit, `tscircuit_describe_net` for routing topology, `tscircuit_describe_region` to investigate DRC errors, and `tscircuit_render_board` for an annotated PNG view (with optional region zoom and component/net highlighting). See SKILL.md for the full tool reference.

## Placement for octilinear routing

This project's traces are **axis-aligned or 45°** only (`check:octilinear`). The autorouter does not hold to that: on `@tscircuit/capacity-autorouter` 0.0.1165 it drew free-angle segments (134 of 488 on the preamplifier, 20 of 42 on the disc adaptor). A good placement is not merely "DRC-clean" but "router-friendly": every connection should reduce to a straight run or a single bend.

**The rule.** For any two pads that must connect, choose positions so the vector between them is *octilinear* — one of the 8 compass directions:

- **Axis-aligned**: Δx = 0 (pure N/S) or Δy = 0 (pure E/W)
- **Diagonal**: |Δx| ≈ |Δy| (pure NE/NW/SE/SW, 45°)

A pad-pair on an octilinear vector routes as a single segment with at most one bend. Any other angle forces the router into a stairstep that costs mesh cells, elbow room, and often a via. The router will happily spend a layer transition on a jog you could have avoided by shifting a 0402 by 0.1 mm.

**Also keep component `pcbRotation` in {0, 90, 180, 270}.** Non-orthogonal rotations break the JLCPCB CPL pick-and-place and don't buy anything — octilinear traces can still leave a 0°-rotated part at any of the 8 angles.

### Measurement-first placement workflow

Don't eyeball offsets from the `.tsx` source. The MCP gives pad-exact coordinates; use them:

```
Before placing part B next to part A:
1. tscircuit_describe_component A      → A's connecting pad world position
2. tscircuit_describe_component B      → B's current centre and pad offsets
3. Δ = B_target_pad − A_connecting_pad
4. Snap Δ so Δx=0, Δy=0, or |Δx|=|Δy|
5. Convert to B's source_coords frame (subtract the parent group anchor
   returned by tscircuit_describe_group)
6. Edit .tsx; `bun run build:board <board>`; `tscircuit_render_board region:{x,y,radius}`
   — confirm the connecting pads line up on an octilinear vector
   (Δx=0, Δy=0, or |Δx|≈|Δy| within one trace width)
```

Compute placement from measured numbers, don't iterate by rebuild.

### Achieving octilinear placement in practice

1. **Compute offsets from pad + courtyard geometry, not body size.** pcbPack keeps parts apart by their courtyards (see pcbPack gotchas below); the router leaves from pad centres. The two differ by `(courtyard − pad_bbox) / 2` per side, which is the minimum clearance you need before the next pad can land on the same axis. Factor in trace width + clearance (JLCPCB basic: 0.15 mm / 0.15 mm) when choosing offsets.

2. **Stagger adjacent courtyards to line up pads.** If a 0402 pad sits 0.3 mm off the target IC pin's axis, the router must jog. Shift the 0402 (or swap its rotation so pin1/pin2 exchange) until centres share an axis — the trace collapses to one straight segment. This is how you pack into dense pitches without vias.

3. **Rotate a part so another signal can pass through it at a right angle.** A 2-pin passive rotated perpendicular to a neighbouring trace gives the router clean same-layer crossover space. Especially useful for decoupling caps between an IC and an orthogonal power rail.

4. **Let pcbPack do the work for dense clusters.** `connections`-driven pcbPack naturally produces short pad-to-pad vectors for connected components. Reach for explicit coordinates only when pack's choice conflicts with an octilinear objective the packer can't see (e.g. aligning two subcircuits' input/output pads along one board axis).

5. **Convert user nudges from absolute to group-relative.** "Move R1 to (20, 15)" or "shift it 2 mm right" is usually stated in board/world coordinates, but `pcbX`/`pcbY` on a child is relative to the group anchor. Before editing:
   - `tscircuit_describe_group` returns the group's world anchor
   - `tscircuit_describe_component` returns `source_coords` (the correct frame for the `.tsx` edit) alongside the current world position
   - `child_local = world_target − group_anchor`. Always edit in the source's frame.

   If the intent is board-relative ("2 mm from the left edge"), prefer `pcbLeftEdgeX="calc(board.minX + 2mm)"` over a hard number — it survives group reorganisation.

### Autorouter controls

These props sit on `<board>` / `<subcircuit>` / `<group>`. They are typed in `@tscircuit/props` (`lib/components/group.ts`), and tscircuit's board page documents `autorouterVersion` and `autorouterEffortLevel` (`https://docs.tscircuit.com/elements/board.md`). Set explicitly for reproducible builds.

- `autorouter`: preset name. Canonical underscore form: `"auto"`, `"auto_local"` (default local), `"auto_cloud"`, `"auto_jumper"` (inserts jumpers on single-layer boards), `"sequential_trace"`, `"subcircuit"`, `"freerouting"`, `"laser_prefab"`. Hyphenated aliases (`"auto-local"` etc.) are deprecated; prefer underscores. `"sequential_trace"` is itself deprecated, and core 0.0.2491 reports an error for it unless the platform sets `allowLegacyAutorouters`.
- `autorouterVersion`: props 0.0.746 accepts `"beta_pipeline1"`, `"beta_pipeline3"`, `"beta_pipeline4"`, `"beta_pipeline5"`, `"beta_pipeline7"`, `"beta_pipeline9"` or `"latest"`, and warns and falls back to `"latest"` on anything else; set it explicitly if you want reproducible routes.
- `autorouterEffortLevel`: `"1x"` | `"1.5x"` | `"2x"` | `"5x"` | `"10x"` | `"100x"`. Trade solve time for route quality when the default packer struggles.
- `<capacitor>` props `decouplingFor="U1.VCC"`, `decouplingTo="net.GND"`, `maxDecouplingTraceLength={2}` (from `@tscircuit/props` `lib/components/capacitor.ts`) exist upstream. No board here uses `maxDecouplingTraceLength`: decoupling distance is a cited `decoupling-distance` rule graded by `check:layout` (`PLACEMENT.md` rule 5).

### Standard passive sizes (body W×H · pad pitch / W×H · courtyard W×H, mm)

From `@tscircuit/footprinter/src/helpers/passive-fn.ts`. Use these for mental math without an MCP round-trip:

| Package | Body W×H | Pad p / pw×ph | Courtyard W×H |
|:-:|:-:|:-:|:-:|
| 01005 | 0.58×0.21 | 0.5 / 0.4×0.3 | 1.2×0.6 |
| 0201 | 0.9×0.3 | 0.66 / 0.46×0.4 | 1.4×0.7 |
| 0402 | 1.56×0.64 | 1.02 / 0.54×0.64 | 1.86×0.94 |
| 0603 | 2.45×0.95 | 1.65 / 0.8×0.95 | 2.96×1.46 |
| 0805 | 2.85×1.4 | 1.825 / 1.025×1.4 | 3.36×1.9 |
| 1206 | 4.05×1.75 | 2.925 / 1.125×1.75 | 4.56×2.26 |
| 1210 | 4.05×2.65 | 2.925 / 1.125×2.65 | 4.56×3.16 |
| 1812 | 5.4×3.4 | 4.275 / 1.125×3.4 | 5.9×3.9 |
| 2010 | 5.85×2.65 | 4.625 / 1.225×2.65 | 6.36×3.16 |
| 2512 | 7.15×3.35 | 5.925 / 1.225×3.35 | 7.66×3.86 |

### 2-pin diode / rectifier packages

| Package | Body W×H | Courtyard W×H |
|:-:|:-:|:-:|
| SOD123W | 4.4×1.7 | 4.5×2.2 |
| SOD323FL | 3.2×1.65 | 3.7×2.15 |
| SMBF | 6.5×3.0 | 7.0×3.5 |

Many other footprints have predictable dimensions. When in doubt, `tscircuit_describe_component` or the `@tscircuit/footprinter` source is authoritative.

## Layout mode selection

tscircuit resolves layout mode per `<group />` / `<board />` in priority order:

1. `pcbLayout` object prop (`pcbLayout={{ pack: true }}`, `flex`, `grid`)
2. Shorthand boolean props (`pcbPack`, `pcbFlex`, `pcbGrid`)
3. **Auto-detection**: if 2+ direct children lack explicit coordinates AND no `manualEdits` → `pcbPack` is applied automatically

Most boards get **pcbPack by default** without any explicit prop.

```tsx
// pcbPack activates automatically — R1 and R2 have no pcbX/pcbY
export default () => (
  <board width="10mm" height="10mm">
    <resistor name="R1" resistance="1k" footprint="0402" />
    <resistor name="R2" resistance="2.2k" footprint="0402" />
  </board>
)
```

## connections prop

Syntactic sugar for `<trace />`. Available on nearly every component. **Directly drives pcbPack placement** — components sharing more connections are placed closer together.

```tsx
<chip name="U1" footprint="soic8"
  connections={{
    pin1: "net.VCC",
    pin4: "net.GND",
    pin3: ["R1.pin1", "C1.pin1"],  // array = multiple traces
  }}
/>
// Equivalent to:
// <trace from=".U1 > .pin1" to="net.VCC" />
// <trace from=".U1 > .pin4" to="net.GND" />
// <trace from=".U1 > .pin3" to=".R1 > .pin1" />
// <trace from=".U1 > .pin3" to=".C1 > .pin1" />
```

| Target format | Example |
|---|---|
| Component.pin | `"U1.pin3"` |
| Selector syntax | `".R1 > .pin2"` |
| Net | `"net.GND"` |
| sel helper (unquoted) | `sel.U1.VCC`, `sel.net.HT` |
| Cross-component ref | `".C407A > .pin1"` (daisy-chain) |
| Array (multi-target) | `["R1.pin1", "C1.pin1"]` |

`connections` is part of `CommonComponentProps` — available on `<chip>`, `<resistor>`, `<capacitor>`, etc. Custom wrapper components must explicitly include it in their props if they want to pass it through.

## pcbPack layout

Connection-aware auto-placement. Largest footprint placed first, then remaining components placed along the outline of already-placed parts, minimizing sum of squared pad-to-pad distances on shared nets. Components may be rotated (0/90/180/270) for best fit.

```tsx
<board width="40mm" height="40mm" pcbPack pcbPackGap="1.5mm">
  <chip name="U1" footprint="soic8"
    connections={{ pin1: "net.VCC", pin4: "net.GND", pin3: "R1.pin1" }}
  />
  <resistor name="R1" resistance="10k" footprint="0402"
    connections={{ pin2: "net.GND" }}
  />
  <capacitor name="C1" capacitance="100nF" footprint="0402"
    connections={{ pin1: "net.VCC", pin2: "net.GND" }}
  />
</board>
```

| Prop | Type | Default | Description |
|---|---|---|---|
| `pcbPack` | boolean | auto | Enable pack layout |
| `pcbPackGap` / `pcbGap` | string\|number | `"1mm"` | Minimum gap between components |
| `width` / `height` | string\|number | auto | Container bounds |
| `pcbMarginTop` | string\|number | 0 | Per-component top margin |
| `pcbMarginBottom` | string\|number | 0 | Per-component bottom margin |
| `pcbMarginLeft` | string\|number | 0 | Per-component left margin |
| `pcbMarginRight` | string\|number | 0 | Per-component right margin |
| `pcbMarginX` | string\|number | 0 | Left + right margin shorthand |
| `pcbMarginY` | string\|number | 0 | Top + bottom margin shorthand |

**Static obstacles**: components with explicit positions (`pcbX`, `pcbY`, `pcbLeftEdgeX`, etc.) become fixed obstacles — they stay put, other components pack around them.

### pcbPack gotchas (read before trusting autoplacement)

On core 0.0.2491 with `calculate-packing` 0.0.90 the packer reads each part's courtyard (`pcb_courtyard_rect`, `_polygon`, `_outline` or `_circle`, as a bounding box) and keeps parts apart by it (`getComponentCollisionBoxes`). A part with no courtyard collides by its pad boxes instead, so give every custom footprint a courtyard (`PLACEMENT.md` rule 6).

1. **`pcbMarginX/Y` only counts for a part with no courtyard.** Margin is added to every pad of the component; a courtyard replaces the pads as the collision box. Pass it on each child, not on the group.

2. **Anchor components (`pcbX`/`pcbY` set) stay put as fixed parts** and collide by their courtyards like the rest. This project still keeps to one of two layouts per group:
   - Drop `pcbX/pcbY` so the anchor is itself packed (largest-first ordering usually places it centrally) — this is what you want for decoupling clusters where exact IC position doesn't matter.
   - Keep it anchored and lay out everything else in that group manually.

3. **`pcbMargin` is board-axis aligned, not rotation-aware.** Pad sizes come post-rotation; margin X adds to board-X regardless of the part's rotation. Safe pattern: set `pcbMarginX ≈ pcbMarginY` so the effective bbox covers the courtyard in any orientation the packer chooses.

4. **pcbPackGap is edge-to-edge clearance on top of margins.** Pick it to match your fab trace clearance (e.g. `0.2-0.3mm` for JLCPCB basic). With correctly-sized margins you rarely need more.

5. **Board-boundary check.** `calculate-packing` 0.0.90 requires every pad centre and the four corners of the part's bounds (pads, margins and courtyard) inside the outline. It keeps the courtyard on the board, not a clearance from the edge: for groups near a board edge, set the group's `width`/`height` to an inset rectangle when the edge needs a margin.

6. **Largest-to-smallest ordering + "minimum_sum_squared_distance_to_network" placement** means the IC should usually be the largest component in the pcbPack group for clean clustering. If an inductor or bulk cap is bigger than the IC, it goes first and the IC packs around it — useful to know when debugging odd placements.

7. **The first packed component's start position**, as seen on `calculate-packing` 0.0.71 with core 0.0.1165 in April 2026 (`packFirstComponent`, line numbers of that release): the first unanchored component's initial position is `getPolygonCentroid(boundaryOutline)`, where `boundaryOutline` is read from `pcbBoard.outline` in **world** coordinates. The pack solver itself runs in **group-local** coordinates (via `applyPackOutput`'s `group._computePcbGlobalTransformBeforeLayout()`). So "board centroid (0,0) world" is interpreted as "local (0,0)" — i.e. **the group centre**. If your group has an anchored obstacle sitting at that centre (e.g. a big cap with `pcbX={0} pcbY={0}`), the first packed component attempts to land exactly on top of it.

    For a **small** obstacle the fallback solver easily escapes, but for an **elongated** obstacle (e.g. a 17×2mm PP cap that fills most of the group's X extent), the fallback often gets stuck and the component is silently placed at the initial position (`calculate-packing:2830`) — inside the obstacle.

    **Fix — use constraints instead of `pcbX`/`pcbY`.** If an "axis" component needs a specific position relative to other children (e.g. connector-aligned caps), DROP the anchor and use `<constraint pcb sameY for={[...]} />` + `<constraint pcb xDist="11mm" centerToCenter left=".A" right=".B" />`. The constrained cluster becomes a rigid unit the packer places at the group centre, with no anchored part in its way. The group's own `pcbX`/`pcbY` still places the cluster on the board.

    **Constraint syntax**: `xDist` / `yDist` take the VALUE (e.g. `xDist="11mm"`), and `centerToCenter` or `edgeToEdge` is a separate **boolean flag** (`z.literal(true)` in props 0.0.746), so `centerToCenter="11mm"` is rejected as a type error.

Object syntax alternative:

```tsx
<group pcbLayout={{
  pack: true,
  packOrderStrategy: "largest_to_smallest",
  packPlacementStrategy: "shortest_connection_along_outline",
}}>
```

## pcbFlex layout

Spaces components along a single axis, like CSS flexbox.

```tsx
<group pcbFlex pcbFlexDirection="row" pcbGap="2mm"
       pcbAlignItems="center" pcbJustifyContent="space-between"
       width="30mm">
  <resistor name="R1" resistance="1k" footprint="0402" />
  <resistor name="R2" resistance="2.2k" footprint="0402" />
  <resistor name="R3" resistance="4.7k" footprint="0402" />
</group>
```

| Prop | Type | Default | Description |
|---|---|---|---|
| `pcbFlex` | boolean\|string | — | Enable flex layout |
| `pcbFlexDirection` | `"row"` \| `"column"` | `"row"` | Main axis |
| `pcbFlexGap` / `pcbGap` | string\|number | — | Gap between children |
| `pcbAlignItems` | `"start"` \| `"center"` \| `"end"` \| `"stretch"` | `"center"` | Cross-axis alignment |
| `pcbJustifyContent` | `"start"` \| `"center"` \| `"end"` \| `"space-between"` \| `"space-around"` \| `"space-evenly"` | `"space-between"` | Main-axis distribution |
| `pcbFlexRow` | boolean | — | Shorthand for direction="row" |
| `pcbFlexColumn` | boolean | — | Shorthand for direction="column" |
| `width` / `height` | string\|number | auto-sized | Container bounds |

> **GOTCHA**: On core 0.0.2491, if ANY child has explicit `pcbX`/`pcbY`, flex layout is **skipped entirely** for that group, with no warning (`Group_doInitialPcbLayoutFlex`). This differs from pcbPack, which keeps positioned children as fixed parts. Remove all explicit coordinates from children for flex to run.

## pcbGrid layout

CSS Grid conventions for regular arrays of components.

```tsx
<group pcbGrid pcbGridCols={4} pcbGridGap="1.5mm">
  {Array.from({ length: 8 }, (_, i) => (
    <led key={`D${i+1}`} name={`D${i+1}`} footprint="0603" />
  ))}
</group>
{/* 4 cols x 2 rows (auto: ceil(8/4) = 2) */}
```

| Prop | Type | Default | Description |
|---|---|---|---|
| `pcbGrid` | boolean | — | Enable grid layout |
| `pcbGridCols` | number\|string | auto | Column count |
| `pcbGridRows` | number\|string | auto | Row count |
| `pcbGridTemplateColumns` | string | — | CSS grid syntax (e.g. `"repeat(4, 5mm)"`) |
| `pcbGridTemplateRows` | string | — | CSS grid syntax |
| `pcbGridGap` | string\|number | `"1mm"` | Uniform gap |
| `pcbGridRowGap` | string\|number | — | Row-only gap |
| `pcbGridColumnGap` | string\|number | — | Column-only gap |

Auto-sizing: only cols → rows = ceil(children/cols). Only rows → cols = ceil(children/rows). Neither → cols = ceil(sqrt(n)).

## Constraints

Enforce geometric relationships between components at board level. Add the `pcb` prop when used outside a `<footprint />`.

```tsx
<board width="40mm" height="20mm">
  <resistor name="R1" resistance="1k" footprint="0402" />
  <resistor name="R2" resistance="1k" footprint="0402" />
  <resistor name="R3" resistance="1k" footprint="0402" />
  <constraint pcb sameY for={[".R1", ".R2", ".R3"]} />
  <constraint pcb edgeToEdge xDist="2mm" left=".R1" right=".R2" />
  <constraint pcb edgeToEdge xDist="2mm" left=".R2" right=".R3" />
</board>
```

| Constraint | Props | Description |
|---|---|---|
| Horizontal align | `sameX for={[...]}` | Align on vertical axis |
| Vertical align | `sameY for={[...]}` | Align on horizontal axis |
| Horizontal distance | `xDist="2mm" left=".R1" right=".R2"` | Spacing between two components |
| Vertical distance | `yDist="1mm" top=".U1" bottom=".C1"` | Spacing between two components |

**Required**: `xDist`/`yDist` must specify `edgeToEdge` or `centerToCenter`.

Edge specifiers: `".R1 leftedge"`, `".R1 rightedge"`, `".R1 topedge"`, `".R1 bottomedge"`, `".R1 center"`.

Constraints integrate with pcbPack: constrained components form a cluster, solved as a unit, then packed as a single block.

## calc() expressions

Position components relative to other components or board bounds.

```tsx
<board width="40mm" height="30mm">
  <chip name="U1" footprint="soic8" pcbX={0} pcbY={0} />
  <capacitor name="C1" capacitance="100nF" footprint="0402"
    pcbX="calc(U1.maxX + 2mm)" pcbY="calc(U1.y)"
  />
  <resistor name="R1" resistance="10k" footprint="0402"
    pcbX="calc(board.maxX - 3mm)" pcbY="calc(board.minY + 3mm)"
  />
</board>
```

| Reference | Examples |
|---|---|
| Component center | `R1.x`, `R1.y` |
| Component bounds | `R1.maxX`, `R1.minX`, `R1.maxY`, `R1.minY` |
| Pin/pad position | `U1.pin1.x`, `R1.pin2.maxX` |
| Board bounds | `board.minX`, `board.maxX`, `board.minY`, `board.maxY` |

Spacing chains: `R2.pcbX="calc(R1.maxX + 1.5mm)"`, then `R3.pcbX="calc(R2.maxX + 1.5mm)"`.

## Edge anchor props

Position a component by a specific edge rather than its center. Ideal for connectors, mounting holes, fiducials, and test points at board edges.

```tsx
<board width="50mm" height="30mm">
  <connector name="J1" footprint="pinrow4"
    pcbLeftEdgeX="calc(board.minX + 1mm)" pcbY={0}
  />
  <fiducial name="FID1"
    pcbRightEdgeX="calc(board.maxX - 2mm)"
    pcbTopEdgeY="calc(board.maxY - 2mm)"
  />
</board>
```

| Prop | Description |
|---|---|
| `pcbLeftEdgeX` | Left edge of component at this X |
| `pcbRightEdgeX` | Right edge of component at this X |
| `pcbTopEdgeY` | Top edge of component at this Y |
| `pcbBottomEdgeY` | Bottom edge of component at this Y |

All accept numbers (mm) or `calc()` expressions.

## pcbPositionAnchor

Override which point of the component `pcbX`/`pcbY` refers to. Default is center.

```tsx
<chip name="U1" footprint="soic8"
  pcbX={0} pcbY={0} pcbPositionAnchor="pin1"
/>
{/* U1.pin1 is now at (0,0), not U1's center */}
```

| Anchor type | Values |
|---|---|
| Pin anchors | `"pin1"`, `"pin2"`, etc. |
| Boundary anchors | `"top_left"`, `"top_center"`, `"top_right"`, `"center_left"`, `"center"`, `"center_right"`, `"bottom_left"`, `"bottom_center"`, `"bottom_right"` |

## Group padding

Add clearance inside a group boundary, pushing children inward.

```tsx
<group pcbPack pcbPadding="2mm">
  <resistor name="R1" resistance="1k" footprint="0402" />
  <capacitor name="C1" capacitance="100nF" footprint="0402" />
</group>
```

| Prop | Description |
|---|---|
| `pcbPadding` | Uniform on all sides |
| `pcbPaddingLeft` / `pcbPaddingRight` | Horizontal sides |
| `pcbPaddingTop` / `pcbPaddingBottom` | Vertical sides |

## Composing layout modes

Each `<group />` independently selects its layout mode. Groups participate as single items in their parent's layout.

```tsx
<board width="60mm" height="40mm" pcbFlex pcbFlexDirection="column" pcbGap="3mm">
  <group pcbGrid pcbGridCols={4} pcbGridGap="1mm">
    {Array.from({ length: 8 }, (_, i) => (
      <led key={`D${i+1}`} name={`D${i+1}`} footprint="0603" />
    ))}
  </group>
  <group pcbPack pcbPackGap="1mm">
    <chip name="U1" footprint="soic8"
      connections={{ pin1: "net.VCC", pin4: "net.GND" }}
    />
    <capacitor name="C1" capacitance="100nF" footprint="0402"
      connections={{ pin1: "net.VCC", pin2: "net.GND" }}
    />
  </group>
</board>
```

| Parent mode | Child mode | Behavior |
|---|---|---|
| pcbPack | pcbFlex | Inner flex'd, then packed as one block |
| pcbFlex | pcbGrid | Inner gridded, flex'd alongside siblings |
| pcbGrid | pcbPack | Each grid cell contains a packed group |
| Manual (pcbX/pcbY) | pcbPack | Group manually positioned, children auto-packed |
