/**
 * The four-layer copper stack-up shared by every board: inner1 a solid GND plane, inner2 a solid
 * power plane, and GND fills on top and bottom that other nets cut through. Explicit stitch vias
 * bond the top-side power and GND pads to the inner planes, because tscircuit adds none of its own.
 *
 * The power net differs by board (HT, HT_RAW, HT_DISC) and is passed as `powerNet`. The stitch-via
 * map's keys must match `groundNet` and `powerNet` exactly; the generated files in
 * `boards/tscircuit/generated/<board>.stitch-vias.ts` key on the bare net name, without `net.`.
 */
import { StitchVias, type StitchPoint } from "./stitch-vias"

interface PourStackUp4LayerProps {
  /** Ground net name without the `net.` prefix. Defaults to "GND". */
  groundNet?: string
  /** Power-plane net name without the `net.` prefix (e.g. "HT", "HT_RAW",
   *  "HT_DISC"). Drives both the inner2 pour and the StitchVias key lookup. */
  powerNet: string
  /** Stitch-via map keyed by bare net name. Typically the auto-generated
   *  `STITCH_VIAS` export from `boards/tscircuit/generated/<board>.stitch-vias.ts`. */
  stitchVias: Record<string, StitchPoint[]>
  /** Pour boardEdgeMargin in mm. Defaults to "0.5mm". */
  boardEdgeMargin?: string
  /** Optional explicit pour boundary polygon (board coords, mm). When given,
   *  ALL FOUR pours are clipped to this ring and `boardEdgeMargin` is ignored
   *  by the solver (bake edge margins into the points). The power supply uses it
   *  to keep every copper layer out of the 230 V primary zone, which a pour
   *  flooding the board at DRC clearance would breach. */
  outline?: { x: number; y: number }[]
  /** Optional PER-LAYER override of `outline`. Any layer named here uses its own
   *  boundary; layers omitted fall back to `outline`. The power supply's chassis-screw
   *  reliefs need it: the top face clears the screw head, the inner planes only the
   *  barrel, and the bottom face the chassis boss, so one shared outline would carve
   *  every layer to the largest radius. */
  outlineByLayer?: Partial<
    Record<"top" | "bottom" | "inner1" | "inner2", { x: number; y: number }[]>
  >
  /** Pour clearance to DIFFERENT-net pads, mm (core default: 0.2). Same-net pads
   *  are never carved, so raising this only ever adds clearance — it never
   *  weakens a pad↔plane bond. Raise it when a board has pad corridors narrow
   *  enough that 2×0.2 leaves a sub-fab-floor copper hair instead of either
   *  proper copper or nothing (preamplifier — see its call site). */
  padMargin?: string
}

export const PourStackUp4Layer = ({
  groundNet = "GND",
  powerNet,
  stitchVias,
  boardEdgeMargin = "0.5mm",
  outline,
  outlineByLayer,
  padMargin,
}: PourStackUp4LayerProps) => {
  const ol = (layer: "top" | "bottom" | "inner1" | "inner2") =>
    outlineByLayer?.[layer] ?? outline
  return (
  <>
    {/* Stack-up top, inner1 GND, inner2 power, bottom, as Ott Fig 16-13. The inner planes are
        `unbroken` (Ott §16.4.2: never carve the return plane); the outer GND fills are not, so
        other nets' traces cut through them. */}
    <copperpour connectsTo={`net.${groundNet}`} layer="inner1" boardEdgeMargin={boardEdgeMargin} outline={ol("inner1")} padMargin={padMargin} unbroken />
    <copperpour connectsTo={`net.${powerNet}`}  layer="inner2" boardEdgeMargin={boardEdgeMargin} outline={ol("inner2")} padMargin={padMargin} unbroken />
    <copperpour connectsTo={`net.${groundNet}`} layer="top"    boardEdgeMargin={boardEdgeMargin} outline={ol("top")} padMargin={padMargin} />
    <copperpour connectsTo={`net.${groundNet}`} layer="bottom" boardEdgeMargin={boardEdgeMargin} outline={ol("bottom")} padMargin={padMargin} />

    {/* Stitch vias bond every top-side power and GND pad to its plane. `bun run build:board`
        derives their positions (scripts/sync-stitch-vias.ts). Each is a through via, drilled
        L1 to L4 (see stitch-vias.tsx), and its net decides where it bonds: a GND via bonds inner1
        and the outer GND fills and clears inner2; a power via bonds inner2 and clears the rest. */}
    <StitchVias net={`net.${groundNet}`} points={stitchVias[groundNet] ?? []} />
    <StitchVias net={`net.${powerNet}`}  points={stitchVias[powerNet]  ?? []} />
  </>
  )
}
