import type { CapacitorProps } from "@tscircuit/props"

// Panasonic EEE-FT series 100 µF / 25 V polar SMD aluminium electrolytic
// (D6.3 × L5.8 mm V-chip can, LCSC C178590). Same FT family + tscircuit
// importer as the board's C6 (EEEFT1E470AR, 47 µF/25 V) — imported footprint
// numbers pin1 = anode on the local −x side (chamfered-corner side of the
// silk), identical to the verified EEEFT1E470AR land, and C6 is wired
// pin1 → HT (positive) on this shipped board. Registers as
// ftype=simple_capacitor with `polarized: true` so DRC knows pin1 is the
// anode (positive terminal) and the CPL/silk polarity markers resolve
// correctly. Footprint geometry is the raw `tsci import --jlcpcb C178590`
// output (pads at ±2.670048 mm, 3.5 × 1.2 mm rect; can body ⌀6.3).
type EEEFT1E101APProps = Omit<CapacitorProps, "capacitance" | "manufacturerPartNumber" | "footprint" | "supplierPartNumbers" | "cadModel" | "polarized">

export const EEEFT1E101AP = (props: EEEFT1E101APProps) => {
  return (
    <capacitor
      capacitance="100uF"
      polarized
      manufacturerPartNumber="EEEFT1E101AP"
      supplierPartNumbers={{ jlcpcb: ["C178590"] }}
      footprint={<footprint>
        <smtpad portHints={["pin1"]} pcbX="-2.670048mm" pcbY="0mm" width="3.499993mm" height="1.1999976mm" shape="rect" />
<smtpad portHints={["pin2"]} pcbX="2.670048mm" pcbY="0mm" width="3.499993mm" height="1.1999976mm" shape="rect" />
<silkscreenpath route={[{"x":3.3556194000000232,"y":-0.7392669999999271},{"x":3.3756599999999253,"y":-3.3756599999999253},{"x":-1.981200000000058,"y":-3.3756599999999253},{"x":-3.375660000000039,"y":-1.981200000000058},{"x":-3.3622996000000285,"y":-0.6857999999998583}]} />
<silkscreenpath route={[{"x":3.369487799999888,"y":0.7076948000001266},{"x":3.376168000000007,"y":3.376168000000007},{"x":-1.9800316000000748,"y":3.376168000000007},{"x":-3.376168000000007,"y":1.9800315999999611},{"x":-3.376168000000007,"y":0.685799999999972}]} />
<silkscreentext text="{NAME}" pcbX="0mm" pcbY="4.3782mm" anchorAlignment="center" fontSize="1mm" />
<courtyardoutline outline={[{"x":-4.669599999999946,"y":3.6282000000001062},{"x":4.6696000000000595,"y":3.6282000000001062},{"x":4.6696000000000595,"y":-3.6281999999999925},{"x":-4.669599999999946,"y":-3.6281999999999925},{"x":-4.669599999999946,"y":3.6282000000001062}]} />
      </footprint>}
      cadModel={{
        objUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C178590.obj?uuid=6cb1ec5759f6404189e20b90556867d6",
        stepUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C178590.step?uuid=6cb1ec5759f6404189e20b90556867d6",
        pcbRotationOffset: 180,
        modelOriginPosition: { x: 0, y: -0.000012700000070253736, z: -0.05 },
      }}
      {...props}
    />
  )
}
