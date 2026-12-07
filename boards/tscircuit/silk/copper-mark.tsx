/**
 * `<CopperMark>` — board identity etched in COPPER, not silk.
 *
 * Styled after the serial-6264 originals (the disc and tape adaptors): the
 * drawing number is copper-POSITIVE lettering —
 * the letters themselves are metal — and the QUAD 33 badge is a KNOCKOUT PLATE,
 * a solid slab with the wordmark etched out of it. Both are ordinary smtpads,
 * so they are mask-opened by default and ENIG plates them gold against the
 * green field of the pour window (§5, `copper-mark-windows.ts`).
 *
 * Issue text is OUR OWN GT series restarting at 1 — "M12021 GT ISS.1 2026" —
 * never the originals' issue numbers (the originals' final issues are
 * unknowable, so continuing them would be false provenance).
 *
 * ── Electrical model ──────────────────────────
 * ONE PORT PER RING, one `internallyConnectedPins` group per PHYSICAL piece of
 * copper. Both halves are load-bearing:
 *   • one pad per port, or core emits `source_ambiguous_port_reference` and
 *     suppresses every pcb_port on the component;
 *   • one port per pad, or `checkPadPadClearance` (@tscircuit/checks — exempts a
 *     pair ONLY through `connMap.areIdsConnected`) reads the 0 mm seam between
 *     two decomposition slices of one glyph as a hard clearance error. Measured
 *     on this prototype: 14 errors with un-hinted artwork pads, 0 with this.
 *
 * SLAB* pins   the knockout-plate body — ONE contiguous piece carrying the mark's
 *              own capped GND vias, so it is genuinely on the plane and says so
 *              (`connections` net.GND). The boards allow via-in-pad, and the
 *              order's filled and capped vias are plated over, so they vanish
 *              under ENIG.
 * LTR* pins    the positive drawing-number glyphs. NETLESS and deliberately
 *              floating: a lettering stem is 130/770 of the cap, far too narrow at any
 *              fleet cap to host 0.55 mm of annulus plus 2 × 0.2 mm of clearance,
 *              so nothing bonds them and nothing claims to.
 * ISL* pins    the wordmark's counters (Q/A/D bowls) stranded inside the etched
 *              letters. NETLESS, faithful to the originals.
 *
 * Never declare a net on copper that no via or trace bonds: `check:copper`'s open
 * rule is netlist-derived, so it would believe the declaration and miss the open. The floating art copper is the
 * artwork, not a defect: Quad's original card floats all of it on phenolic. It is
 * manifested as must-float in `pin-requirements.ts` (fail-closed) and recorded in
 * the note in `resources/dfm/waivers.yaml`, never exempted silently.
 *
 * Component NAME must start with "MARK" — that prefix is the single key three
 * integration gates use to exempt artwork from assembly data (no paste, no BOM
 * row, no CPL row; `scripts/lib/normalize-paste.ts`, `scripts/export-assembly.ts`).
 *
 * ── Use it from a board like this ─────────────────────────────────────────
 *
 *   import { CopperMark } from "./silk/copper-mark"
 *   import { COPPER_MARK_PLACEMENTS } from "./silk/copper-mark-windows"
 *   …
 *   {COPPER_MARK_PLACEMENTS["disc-adapter"]!.map((m) => <CopperMark key={m.name} {...m} />)}
 *
 * Spread the placement rather than re-typing the strings: the CAM pass derives
 * each mark's pour window from that same record, and it HARD-FAILS the export
 * if the copper and the window disagree. `layer="bottom"` is accepted by the
 * component but the window carve is top-only, so a bottom mark trips that gate
 * until §5 grows a bottom path.
 */
import { Fragment } from "react"
import { buildCopperMark, type CopperMarkSpec } from "./copper-mark-geometry"

export interface CopperMarkProps extends CopperMarkSpec {
  /** Reference designator. MUST start with "MARK" (integration-gate key). */
  name?: string
}

/** The prefix the paste / BOM / CPL exemptions key on. Keep in sync with
 *  `MARK_NAME_PREFIX` in scripts/lib/normalize-paste.ts. */
export const COPPER_MARK_PREFIX = "MARK"

export const CopperMark = (props: CopperMarkProps) => {
  const name = props.name ?? "MARK1"
  if (!name.startsWith(COPPER_MARK_PREFIX))
    throw new Error(
      `CopperMark: name "${name}" must start with "${COPPER_MARK_PREFIX}" — that prefix is what keeps the ` +
        `artwork out of paste synthesis, the BOM and the CPL (scripts/lib/normalize-paste.ts, export-assembly.ts).`,
    )
  const layer = props.layer ?? "top"
  const geom = buildCopperMark(props)
  /* One ICP group per contiguous piece (singletons carry no group — there is
     nothing to internally connect). GND is DECLARED, not routed: the board is
     routingDisabled and the physical bond is the via array below, exactly as
     every pour-bonded pad on the fleet is declared here and bonded in copper by
     a stitch via. Only via-bearing pieces get the declaration. */
  const icp = geom.groups.filter((g) => g.ports.length > 1).map((g) => g.ports)
  const ringXs = geom.polygons.flatMap((p) => p.ring.map(([x]) => x - props.pcbX))
  const ringYs = geom.polygons.flatMap((p) => p.ring.map(([, y]) => y - props.pcbY))
  const copperLeft = Math.min(...ringXs)
  const copperRight = Math.max(...ringXs)
  const copperBottom = Math.min(...ringYs)
  const copperTop = Math.max(...ringYs)
  const gndPorts: string[] = []
  const pinAttributes: Record<
    string,
    { mustBeConnected?: true; requiresGround?: true; isPassive?: true; doNotConnect?: true }
  > = {}
  for (const g of geom.groups)
    for (const p of g.ports) {
      if (g.gndBonded) gndPorts.push(p)
      pinAttributes[p] = g.gndBonded
        ? { mustBeConnected: true, requiresGround: true, isPassive: true }
        : { doNotConnect: true }
    }
  return (
    <>
      <chip
        name={name}
        doNotPlace
        isSmt={false}
        /* No symbol on the sheet: this is artwork, not a part. Honoured by core
           (Chip.doInitialSchematicComponentRender early-returns on the flag). */
        noSchematicRepresentation
        /* Fail-closed pin classes, mirroring the fleet's NC idiom
           (edge-connector.tsx:168) and the manifest in pin-requirements.ts. */
        pinAttributes={pinAttributes}
        internallyConnectedPins={icp}
        pcbX={props.pcbX}
        pcbY={props.pcbY}
        footprint={
          <footprint>
            {geom.polygons.map((p, i) => (
              <smtpad
                // @ts-expect-error tscircuit's SmtPadProps omits React.Attributes; `key` is a React intrinsic, extracted by createElement before the prop type-check (same idiom as stitch-vias.tsx).
                key={`${p.role}${i}`}
                shape="polygon"
                layer={layer}
                /* Exactly one hint per pad and one pad per hint — see
                   CopperMarkPolygon.port for why both directions are hard
                   requirements. */
                portHints={[p.port]}
                /* Footprint-local coordinates: the geometry is built in board mm
                   around (pcbX, pcbY), so subtract the anchor back out. */
                points={p.ring.map(([x, y]) => ({ x: x - props.pcbX, y: y - props.pcbY }))}
              />
            ))}
            <courtyardrect
              layer={layer}
              pcbX={(copperLeft + copperRight) / 2}
              pcbY={(copperBottom + copperTop) / 2}
              width={copperRight - copperLeft}
              height={copperTop - copperBottom}
            />
          </footprint>
        }
      />
      {/* GND declared one NAMED trace per slab pin rather than a `connections`
          map: `connections` mints anonymous source_traces, and eleven more
          `source_unnamed_trace_warning`s on a board the zero-warning policy
          watches. No pcbPath — like every pour-bonded pad on the fleet, the
          copper bond is the via array below, not a route. */}
      {gndPorts.map((p) => (
        /* The list key rides a Fragment, not the <trace>: on @tscircuit/core 0.0.2491
           a keyed trace logs React's "`key` is not a prop" warning, and a keyless list
           logs React's missing-key warning. Wrapping emits neither. */
        <Fragment key={`gt${p}`}>
          <trace name={`${name}.${p}--GND`} from={`.${name} > .${p}`} to="net.GND" />
        </Fragment>
      ))}
      {geom.vias.map((v, i) => (
        <via
          // @ts-expect-error see the smtpad note above — ViaProps omits React.Attributes.
          key={`mv${i}`}
          fromLayer="top"
          toLayer="bottom"
          connectsTo="net.GND"
          pcbX={v.x}
          pcbY={v.y}
          outerDiameter={`${props.viaPad ?? 0.55}mm`}
          holeDiameter={`${props.viaHole ?? 0.2}mm`}
        />
      ))}
    </>
  )
}
