/**
 * Stitch vias for bonding pads to a same-net pour on another layer.
 * tscircuit's autorouter does not generate stitch vias automatically;
 * per https://docs.tscircuit.com/elements/copperpour these explicit
 * vias are the documented mechanism for bonding a pour across layers.
 *
 * These are through vias (`fromLayer="top" toLayer="bottom"`, drill L1-L4).
 * A via that stops on an inner layer makes `circuit-json-to-gerber` write a
 * buried or blind drill file (`drill-L1-L2`, `drill-L1-L3`), which JLC's
 * standard 4-layer process cannot make. Core lists every layer a through via
 * crosses in `pcb_via.layers`, so the stock copper-pour solver bonds it to a
 * same-net plane and clears an antipad around it in any other net's plane.
 *
 * `connectsTo={net}` puts the via on that net (`pcb_via.source_net_id`), and
 * the pour solver matches it to each plane by the net's connectivity key.
 *
 * Each entry's `near` field is a free-form annotation (typically the pad name
 * it bridges) so future moves are easy to audit — drop the name into a
 * `tscircuit_describe_component` query to confirm the pad is still where the
 * via expects it to be.
 *
 * Re-check positions after any pcbPack reshuffle: vias do not support
 * `pcbPositionAnchor`, so they keep their absolute coordinates even when
 * neighbouring components move.
 */

export interface StitchPoint {
  x: number
  y: number
  /** Pad / component name this via bonds. Documentation only. */
  near: string
  /** Per-via outer diameter (mm). Overrides the board pcbStyle default
   *  (0.55). The generator emits 0.5 for vias inside fine-pitch pad columns
   *  where a 0.55 annulus leaves <0.1mm copper to the neighboring pad
   *  (JLCDFM pad-spacing DANGER, 2026-07-07: 43× tape / 7× preamp / 2× amp).
   *  0.5/0.2 = 0.15mm annular = JLC's published floor. */
  pad?: number
  /** Per-via hole diameter (mm). Defaults to the board pcbStyle 0.2. */
  hole?: number
}

export interface StitchViasProps {
  /** e.g. "net.GND" */
  net: string
  points: StitchPoint[]
}

export const StitchVias = ({ net, points }: StitchViasProps) => (
  <>
    {(points ?? []).map((p, i) => (
      <via
        // @ts-expect-error tscircuit's ViaProps omits React.Attributes; `key` is a React intrinsic, not a runtime prop, and React.createElement extracts it before hitting the via type-check.
        key={`${net}-${i}-${p.x.toFixed(3)},${p.y.toFixed(3)}`}
        fromLayer="top"
        toLayer="bottom"
        connectsTo={net}
        pcbX={p.x}
        pcbY={p.y}
        {...(p.pad != null ? { outerDiameter: `${p.pad}mm` } : {})}
        {...(p.hole != null ? { holeDiameter: `${p.hole}mm` } : {})}
      />
    ))}
  </>
)
