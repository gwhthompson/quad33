import type { CapacitorProps } from "@tscircuit/props"

export const EEUFR1V102 = (props: Omit<CapacitorProps, "capacitance">) => {
  return (
    <capacitor
      capacitance="1000uF"
      polarized
      supplierPartNumbers={{
  "jlcpcb": [
    "C128518"
  ]
}}
      manufacturerPartNumber="EEUFR1V102"
      footprint={<footprint>
        <platedhole  portHints={["pin1"]} pcbX="-2.499995mm" pcbY="0mm" outerDiameter="2.0999958mm" holeDiameter="1.1999976mm" shape="circle" />
<platedhole  portHints={["pin2"]} pcbX="2.499995mm" pcbY="0mm" outerDiameter="2.0999958mm" holeDiameter="1.1999976mm" shape="circle" />
{/* Polarity "+" as TEXT, not paths (verify-silk 2026-07-28): the CAM clip
    destroys silkscreenpath strokes near via clearance blocks — PSC5's authored
    path "+" shipped as 3 unreadable fragments, leaving the hand-soldered
    1000 µF HT_RAW reservoir with NO polarity disambiguation anywhere. Text is
    only font-clamped by CAM, never clipped (the EEUFR1V101 text "+" survived
    verbatim).
    ANCHOR MOVED (-4.98, 0.2) → (-2.3, 2.2) on 2026-08-03 (JLCDFM round-4
    must-fix): TEXT is exempt from the CAM silk clip, and at C5's -90° board
    rotation the old anchor put the glyph 0.0254 mm from a GND stitch via's
    Ø0.2 barrel (JLC silk-to-hole Danger, floor 0.15) and across its Ø0.55
    annulus. New spot sits 2.02 mm off pin1 (the + terminal), level with it:
    1.077 mm to pin1's drill, 0.627 mm to its pad/mask opening, 2.60 mm to
    the nearest via — guarded fleet-wide by check:fabdfm's silk-to-hole rule
    (class silk-over-via-hole, added same day). */}
<silkscreentext text="+" pcbX="-2.3mm" pcbY="2.2mm" anchorAlignment="center" fontSize="1.5mm" />
<silkscreentext text="{NAME}" pcbX="-0.000127mm" pcbY="7.2484mm" anchorAlignment="center" fontSize="1mm" />
<courtyardoutline outline={[{"x":-6.523926999999986,"y":6.498400000000004},{"x":6.523673000000002,"y":6.498400000000004},{"x":6.523673000000002,"y":-6.523799999999994},{"x":-6.523926999999986,"y":-6.523799999999994},{"x":-6.523926999999986,"y":6.498400000000004}]} />
      </footprint>}
      cadModel={{
        objUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C128518.obj?uuid=1492b678811d4009bce52665832646fc",
        stepUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C128518.step?uuid=1492b678811d4009bce52665832646fc",
        pcbRotationOffset: 0,
        modelOriginPosition: { x: 0.004999999999999893, y: 0, z: -16.510007 },
      }}
      {...props}
    />
  )
}