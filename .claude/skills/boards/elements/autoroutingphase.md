# `<autoroutingphase />`

Controls **routing ORDER**: split the board's connections into ordered phases so the
autorouter lays chosen copper *first*, then routes everything else *around it* (earlier
copper becomes obstacles for later phases). This is the "route the critical/congested net
first" lever.

> Empirically characterised + source-verified 2026-06-02 against `@tscircuit/core` 0.0.1282,
> `@tscircuit/props` 0.0.542, `@tscircuit/capacity-autorouter` 0.0.529 (patched), and
> written because the `connections=` form takes port selectors, not net names (see below).
>
> State on 30 Nov 2026: the `index.js` line numbers below are from core 0.0.1282, the
> autorouter patch named above has been retired, and no board in this repository autoroutes.
> On 2 Dec 2026 tscircuit's documentation has its own page for the element
> (`https://docs.tscircuit.com/elements/autoroutingphase.md`): port selectors in `connections`,
> `routingPhaseIndex` on `<trace />` and `<net />`, and `autorouter="bus_lanes"` phases.

## The one thing to get right

There are **two** ways to assign a connection to a phase, and they resolve through
**different** code paths:

| You want to phase… | Use | Resolves by |
|---|---|---|
| a **net** (by name) | `routingPhaseIndex={N}` **on the `<net>` element** | `connection.name === net.source_net_id` (core `connectionIsInRoutingPhase`, index.js:19114) |
| an explicit **`<trace>`** | `routingPhaseIndex={N}` on the `<trace>`, **or** `<autoroutingphase connections={[…]}>` whose strings are **port/endpoint selectors** | `traceHasEndpointMatchingConnectionSelector` over `<trace>` port-path selectors (index.js:18844) |

**`<autoroutingphase connections={["MY_NET"]}>` does not phase a net.** As tscircuit's element
page documents, the `connections` strings are port selectors matched against **explicit `<trace>`
endpoints** via `convertPortSelectorToEndpointKey`, and `getTracePortPathSelectors()` leaves out
any selector containing `net.` (index.js:5205-5208). On a **pure net-membership board (no
`<trace>` elements)** a connection-targeted phase therefore matches nothing, its filtered
SimpleRouteJson has 0 connections, the phase is skipped (index.js:20223) and the unphased (null)
plan routes everything, so the output is the same as with no phasing. To phase a net, use the
net-name path below.

## Phasing a net — the form that actually works on connection-wired boards

```tsx
<board autorouter="auto_local">
  {/* tag the congested net; everything else stays in the default (later) phase */}
  <net name="VGND" isPowerNet routingPhaseIndex={0} />
  <net name="AMP_OUT" />
  {/* … components wired via connections={{ … sel.net.VGND }} … */}
</board>
```

`getNetRoutingPhaseIndex(net)` reads `net.props.routingPhaseIndex ?? null` (index.js:18817); the
tagged net lands in a non-null plan, untagged nets land in the null plan, and
`Group_hasPhasedAutorouting` then returns true (index.js:19120) so the phased branch runs. Phase 0
copper is laid, then becomes obstacles for the null phase.

## `<autoroutingphase>` props (verified `autoroutingPhaseProps`, props dist)

- `phaseIndex` (number) — phase ordering key.
- `connection` (string) / `connections` (string[]) — **port/endpoint selectors over explicit
  `<trace>`s**, not net names.
- `reroute` (boolean) — re-route already-laid copper in this phase (runs *after* earlier phases, operates on their result instead of from scratch).
- `region` (`{shape?: "rect", minX, maxX, minY, maxY}`) — scope a reroute phase to a rectangle; only connections intersecting the rect are redone, the rest of the board is left untouched.
- `autorouter` — **per-phase autorouter config override, including a custom `algorithmFn`** (`(simpleRouteJson) => traces[]`). This is the escape hatch: you can hand a single phase/region its own routing algorithm (deterministic, route-around, or hand-coded) while the default router does the rest of the board.
- plus routing-tolerance fields.

### `reroute` + `region` — the spatial re-route pass (demo-sourced, not yet locally tested)

From `tscircuit/autorouting-phase-demo` and `tscircuit/arduino-uno-with-re-routing-demo` (verbatim):

```tsx
// minimal form (arduino re-routing demo) — redo everything inside the rect with the stock router:
<autoroutingphase reroute region={{ shape: "rect", minX, maxX, minY, maxY }} />

// full form (autorouting-phase-demo) — ordered phases, each with its OWN algorithm:
<autoroutingphase phaseIndex={0}
  autorouter={{ local: true, groupMode: "subcircuit", algorithmFn: straightThroughAutorouter }} />
<autoroutingphase phaseIndex={1} reroute region={REROUTE_REGION}
  autorouter={{ local: true, groupMode: "subcircuit", algorithmFn: createRerouteRegionAutorouter(REROUTE_REGION) }} />
<trace from=".A > .pin1" to=".B > .pin1" routingPhaseIndex={1} />
```

**Honest caveat:** in the full demo the reroute phase converges *because it is handed a custom `algorithmFn`* — the demos do **not** prove the stock capacity-autorouter newly converges on a previously-non-converging cluster just by adding `reroute`+`region`. So treat `reroute`+`region` as: (a) a way to **shrink the working set** to one congested rectangle (smaller problem → more likely to converge / faster), and (b) a carrier for a **custom/region `algorithmFn`** — a cleaner, in-time, on-the-flat-mesh, DRC-checked alternative to `routingDisabled`+`pcbPath`. It needs existing copper to redo, so it only helps once the board converges-with-DRCs, not from total non-convergence.

## Order is a CONVERGENCE lever, not a cleanliness lever

Empirically (amp board, pure-net base, route-points = jaggedness proxy):

| Lever | route-pts | DRC | note |
|---|---|---|---|
| **placement** (move one R 0.5 mm into the clean basin) | **78** | **0** | dominant + cleanest |
| no phasing (committed placement) | 79 | 4 | baseline (has a short) |
| `routingPhaseIndex` net path — **one** net first (`VGND@0`) | 114 | **0** | clears the short; +44% pts |
| net path — **many** nets first (`{AMP_OUT,OUT_POST_R,VGND}@0`) | 242 | 1 | routing many early just inflates detours |
| net path — plane nets (`{GND,HT}@0`) | 79 | 4 | **inert** (planes route via pour regardless) |
| order **+** good placement | 106 | 0 | does **not** stack — worse than placement alone |
| order on a placement *error* (overlapping courtyards) | 0 routed | FAIL | order **cannot** fix a placement error |

Takeaways, all empirically grounded:

1. **Placement is the dominant and cleanest lever.** Order can match it on DRC but never beats it on
   jaggedness. Use order only when placement alone won't converge (dense clusters you can't easily
   re-place).
2. **Phase exactly ONE critical/congested net early.** Many-early inflates detours.
3. **Don't phase plane/pour nets** (GND/HT/large rails) — they're served by copper pour, so phasing
   them is inert.
4. **Don't stack order on already-clean placement** — it adds route-points for no DRC gain.
5. **Order can't rescue a geometric placement error** (courtyard overlap, parts too close) — fix the
   placement.

## Related order levers (and their traps)

- **`subcircuit`** (`<group subcircuit>` / `<subcircuit>`) runs the autorouter once per subcircuit on
  an **isolated mesh** of that subcircuit + its *descendants only* (`getDescendantSubcircuitIds`
  walks children, never siblings — index.js:13047). There is **no global router** — even the board is
  a subcircuit that routes *last*, with each child's copper re-injected as obstacles (`descendantTraces`,
  index.js:14475). A crossing net therefore completes **only if its `<trace>`/`<net>` is declared at
  the *parent* (board) scope** — then the board pass routes it with child copper as obstacle
  (synthetic test: two sibling subcircuits + a board-scope `<trace>` → routes, 0 DRC). A crossing net
  declared **inside** a child *fails*: a shared-net crossing → the child's isolated mesh excludes the
  sibling pad → "QL ran out of iterations" (this killed the amp's `active`-as-subcircuit attempt: J1 is
  a sibling); a direct cross-subcircuit *selector* can't even resolve (`source_trace_not_connected_error`
  — css-select skips subcircuit boundaries, index.js:19963). **But subcircuit isolation is usually the
  wrong tool** (see next): the idiomatic way to isolate a hard cluster's routing is phasing, in one flat
  mesh, not a subcircuit. Reserve `subcircuit` for namespace/refdes isolation or a per-block autorouter
  override; if you do isolate a cluster, hoist every crossing `<trace>` to board scope.
- **Isolate a hard cluster the idiomatic way — phasing, NOT a subcircuit.** Real boards
  (`tscircuit/motor-controller-pd-stepper`, which has an MPM3612 DC-DC block) use plain positioned
  `<group>` (placement only — a non-subcircuit group is **not** a routing boundary) + shared named nets,
  and route as **one flat mesh**, with `routingPhaseIndex`/`<autoroutingphase>` to order the hard nets
  first. Phasing isolates in *time*, not *mesh*, so there's no boundary to cross. This is the documented
  "tricky section with special requirements" pattern (core tests `phased-autorouting-*`).
- **`routingDisabled` + `pcbPath` manual route** — viable as a last resort, but the disabled cluster
  must be a **`<group subcircuit routingDisabled>`** (not a plain group): only a *descendant subcircuit's*
  hand-routed copper is re-imported as an obstacle for the board pass (`descendantTraces` requires
  `subcircuit_id !== parent`, index.js:14475). On core 0.0.1282 a plain `routingDisabled` group's pcbPath copper
  was **not** an obstacle, so the main router could run copper over it. Two caveats: you must `pcbPath` *every* internal
  net (a disabled scope autoroutes nothing), and `routingDisabled` also turns off routing-DRC
  for that scope (core 0.0.2491 index.js:169187, :169201), so the build does not clearance-check
  hand routes.
- **`groupMode: "sequential-trace"`** (`autorouter={{ local: true, groupMode: "sequential-trace" }}`)
  routes explicit/synthesized traces one-at-a-time in **document order**. **Two limits:** (a) on
  core 0.0.2491 it is a deprecated legacy mode: in either spelling, as a preset or as `groupMode`,
  core reports a `source_invalid_component_property_error` unless the platform sets
  `allowLegacyAutorouters` (index.js:165130-165148, :165349-165356); (b)
  where it ran (core 0.0.1282) it routed each trace independently and **failed plane/island nets** (on the
  amp: 29 traces, 2 DRC "Failed to route net islands for GND/VGND", ~2× wire length). Not useful for
  plane-heavy audio boards.
- **`effort`** (`autorouterEffortLevel="Nx"`, default 1) scales the rip budget — a convergence lever
  that *increases* jaggedness. Maxed at `100x`.

## When to reach for phasing — and what to try first

Placement before order, always. For a dense cluster that won't converge (e.g. a QFN fan-out), the
escalation ladder, in order:

1. **`pcbFlex` co-location (placement).** The real dense-board precedent is `tscircuit/circuit018`
   (autorouting-dataset-01): a 25×25 mm board with **two fine-pitch QFNs on a shared SPI/I²C bus** that
   converges on **placement alone, zero phasing** — each QFN is wrapped in a `<group pcbFlex
   pcbFlexDirection="column">` that auto-stacks the IC *immediately adjacent* to its own decoupling caps
   / pull-ups, the jumper cluster is `<group pcbPack pcbPackGap="0.6mm">`, functional blocks are
   per-function `<subcircuit>`s, and cross-block connectivity is shared named nets + a few parent-scope
   selector traces. The lesson: **co-locate every net's endpoints before the router sees them** — shrink
   the hard region. For a buck (e.g. TPSM82913) that means a `pcbFlex` group binding the IC + its
   input/output caps + feedback divider so the power loops are tiny.
2. **Order** — declare the single worst net `<net … routingPhaseIndex={0} />` so its escape copper is
   laid first. One net, not many. Don't combine with a placement that already routes clean.
3. **`reroute region`** over the cluster's bbox (see the `reroute` section above) — shrinks the working
   set and/or carries a custom `algorithmFn` for that rectangle only.
4. **Last resort:** `<group subcircuit routingDisabled>` + `pcbPath` the internal nets by hand.

## References

- Props: `autoroutingPhaseProps` — `phaseIndex`, `connection`/`connections`, `region`, `reroute`.
- Core: `Group_getRoutingPhasePlans` (index.js:18911), `connectionIsInRoutingPhase` (19104),
  `Group_hasPhasedAutorouting` (19120), `getNetRoutingPhaseIndex` (18817),
  `Group_filterSimpleRouteJsonForPhase` (19090).
