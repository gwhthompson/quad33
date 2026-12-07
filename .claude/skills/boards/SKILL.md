---
name: boards
description: The project's tscircuit skill. How the five Quad 33 boards in `boards/tscircuit/` are placed, routed by hand, checked and read back, through the board query server (the `tscircuit` MCP), the JLCPCB parts search and the build-then-query loop, with layout references for pcbPack, constraints and selectors, and where the authority for tscircuit's props and CLI lives.
when_to_use: Use for any tscircuit work in this repository, even when tscircuit is not named. That covers a board in `boards/tscircuit/`, a part in `imports/`, a `.circuit.tsx` file or a `tsci` command, and includes moving, rotating or wiring a part, a hand-routed trace, a placement or overlap question ("why does C12 overlap U3", "what is at (12, 30)"), a DRC warning or a failing gate, an element prop or CLI flag, and a JLCPCB part search or stock question.
allowed-tools:
  - Bash(bun run build:board *)
  - Bash(bun run check*)
  - mcp__tscircuit__tscircuit_describe_board
  - mcp__tscircuit__tscircuit_describe_component
  - mcp__tscircuit__tscircuit_describe_group
  - mcp__tscircuit__tscircuit_describe_net
  - mcp__tscircuit__tscircuit_describe_pour
  - mcp__tscircuit__tscircuit_describe_region
  - mcp__tscircuit__tscircuit_render_board
  - mcp__tscircuit__tscircuit_jlc_search_help
  - mcp__tscircuit__tscircuit_jlc_search
  - mcp__tscircuit__tscircuit_jlc_get_part
---

# Boards

This is the project's tscircuit skill: how the boards in `boards/tscircuit/` and the parts in `imports/` are placed, routed by hand, checked and read back. Two rules load on their own whenever a board file is edited: `.claude/rules/tscircuit-design.md` (the layout rules and the one list of finalisation gates) and `.claude/rules/tscircuit-placement.md` (the lookups before any part moves, the pcbPack trap and the layout bar).

## Props, syntax and the CLI

The installed toolchain at its pinned version is the authority. Each element's props are in `node_modules/@tscircuit/props/lib/components/<element>.ts`, all of them typed in `node_modules/@tscircuit/props/dist/index.d.ts`; core's types are in `node_modules/@tscircuit/core/dist/index.d.ts`; the CLI answers `tsci --help` and `tsci <command> --help`. For explanation and examples, `https://docs.tscircuit.com/llms.txt` packs every documentation page with its path, and `https://docs.tscircuit.com/<path>.md` serves one page whole as Markdown, such as `https://docs.tscircuit.com/elements/trace.md`.

## The boards are routed by hand

Every board sets board-level `routingDisabled` and draws every connection as an explicit `<trace>` with `pcbPath` (the amplifier builds them through its `Run` helper). No autorouter runs. What follows from that:

- tscircuit's autorouting features do not apply here: bus lanes, saved fanout paths, `<fanout>` and `<breakout>`, `routeRemaining`, `routingPhaseIndex`, a net's `nominalTraceWidth` and the `--autorouter-debug` flags. A trace's width is its own `thickness`.
- `pcbPath` points are in the frame of the component that owns the `from` port, turned with its `pcbRotation`.
- `routingDisabled` also turns off the routing checks inside the build (core 0.0.2491), so a build's error count says nothing about trace overlaps, via clearances or disconnected endpoints. `bun run check:routing` runs those checks over the built `circuit.json`, with the project's suppression list in `scripts/lib/gates/routing-tier.ts`.
- No decoupling capacitor is wired port to port from a supply pin to ground, so core's automatic 1 mm trace limit never applies; the pattern and the reason are `PLACEMENT.md` rule 5.

## Constraints first

For a new board, a redesign, or any placement where "why is this part here?" matters, extract the numerical limits before writing a `pcbX` or `pcbY`:

1. Read the datasheet layout section (section 10 on TI parts, its equivalent elsewhere) for every active part: decoupling distance, thermal-pad bonding, input-trace length, segregation and the package courtyard. The cited figures live in `resources/datasheets/requirements/*.yaml`.
2. Read the rules that load for the path, and the board's design records.
3. Build a constraint table with a file and line citation for each limit. Every position you write should answer to a row in it.
4. Read each part's courtyard with `tscircuit_describe_component` on the built board. For a part not yet imported, `tscircuit_jlc_get_part` says only whether EasyEDA has its footprint: import it and read its pads with `tsci inspect footprint imports/<Part>.tsx` before placing it. The courtyard is the collision envelope and is usually much larger than the body.

## Read the built board, not the source

The board query server is registered in `.mcp.json` as `tscircuit` and starts with the session. Its source is `tools/board-query/server.ts`. It is the authoritative way to inspect a built board: prefer it to reading coordinates off a `.tsx` file, to `tsci snapshot`, and to parsing SVGs.

- Placement, dimension and overlap questions: `tscircuit_describe_component` for pad-exact positions, the courtyard and `source_coords`, or `tscircuit_describe_region` for what sits at a coordinate.
- Visual review: `tscircuit_render_board`, not `tsci snapshot`.
- Source edits: use the `source_coords` that `describe_component` and `describe_group` return, not the rendered world position. `pcbPack` and `pcbFlex` move parts, and the source frame is anchored to the parent group.
- Placement for straight routes: aim for pin-to-pin offsets with Δx = 0, Δy = 0 or |Δx| = |Δy|, measured with `describe_component`, never estimated (`LAYOUT.md`).

The loop:

```
bun run build:board <board>                              # writes dist/boards/tscircuit/<board>/circuit.json
tscircuit_describe_board <board>                         # orient: size, groups, components, nets, DRC
tscircuit_describe_component / _region / _net / _group   # drill into one issue
tscircuit_render_board <board> region:{x, y, radius}     # look
# edit the .tsx from the measured numbers, then build again
```

The server rebuilds a stale board itself on the first call after an edit (the design rule's "MCP freshness" note has the timings). Before a board is called done, run the finalisation gates in the design rule. The Gerbers and assembly files come from `bun run export:gerbers` and `bun run export:assembly`, not from `tsci export`.

## Board query tools

Every tool reads `dist/boards/tscircuit/<board>/circuit.json`. `board` is the bare name (`amplifier`) or a path to a `circuit.json`. Selectors take parsel syntax (`.R1`, `.U*`) or bare names (`R_OUT`, `U1`); pin-level selectors such as `.U1 > .pin3` are not supported, so query the component and read its pads.

- `tscircuit_describe_board(board)`: dimensions, the group tree with bounding boxes, the component table, a net summary with power and ground rails named, and DRC issues with coordinates. Call it first on a new board.
- `tscircuit_describe_component(board, selectors[])`: body, courtyard, pads and holes, each pad's routed-trace status, connectivity, anchor, the `source_coords` line for `.tsx` edits, and DRC errors touching the part.
- `tscircuit_describe_group(board, selectors[])`: the group's anchor, bounding box and parent chain, its child groups, its direct children as offsets from the anchor, and the nets that cross its boundary.
- `tscircuit_describe_net(board, selectors[])`: member pads, routed segments (widths, layers, vias, approximate length), pour coverage per layer, and connectivity counting both wires and pours.
- `tscircuit_describe_pour(board, selectors[], layer?)`: a net's pour islands per layer, largest first, with bounding box, vertex count and areas, and how many member pads and vias sit inside a same-net island. The count is taken before thermal relief, so a pad inside a keepout ring reads as outside even when spokes connect it.
- `tscircuit_describe_region(board, x, y, radius, layer?)`: DRC errors, trace segments, vias, pours, components, pads and the board edge around a point. Feed it coordinates from another tool's output.
- `tscircuit_render_board(board, layer?, region?, highlight?)`: an annotated PNG at most 2000 px on its longer side, with a 1 mm and 5 mm grid, millimetre labels every 5 mm and numbered DRC badges listed in the reply. `region: {x, y, radius}` zooms; `highlight.nets` draws those nets' traces in lime; `highlight.components` names parts in the title and reply but draws nothing on them.

## Parts

The server also carries a JLCPCB parametric search over a local cache: `tscircuit_jlc_search_help` for the exact categories and attribute names, then `tscircuit_jlc_search`, then `tscircuit_jlc_get_part` for the full row and whether EasyEDA has the footprint. Use it in place of `tsci search --jlcpcb` when you need structured filters, then `tsci import <LCSC>`. Its stock figures come from the cache, so live stock is read only from jlcpcb.com (the root `CLAUDE.md`, "Part swaps", which also lists the gate inputs every swap must follow). The cache is built by `tools/board-query/jlc/refresh.ts`; `tools/board-query/jlc/README.md` explains it.

## Packages

Every tscircuit-family package is pinned exactly and upgraded as a set (the root `CLAUDE.md`, "tscircuit version").
Never edit a file under `node_modules/`: Bun hard-links it from its global cache, so the edit leaks into every other project's copy of that package until `bun install --force`.

## References in this skill

- `LAYOUT.md`: placement for octilinear routing and how to measure it, `pcbPack`, `pcbFlex` and `pcbGrid`, `<constraint>`, `calc()`, edge anchors, and the pcbPack gotchas (rules 2 and 7 before any group that mixes `pcbPack` with anchored children).
- `PLACEMENT.md`: the placement strategy and its checklist, including the decoupling pattern (rule 5).
- `SELECTORS.md`: port selectors, the `sel` helper and subcircuit boundaries.
- `elements/autoroutingphase.md`: routing order on an autorouted board, kept for the day a board autoroutes again.
- `templates/`: two layout examples, a `pcbGrid` array with board-level constraints and a power filter.
