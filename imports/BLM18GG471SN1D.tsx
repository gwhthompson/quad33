import type { ChipProps } from "tscircuit"

// Murata BLM18GG471SN1D — 470 Ω at 100 MHz high-GHz chip ferrite bead, 0603 (1608 metric),
// JLC C88977 (extended; live 2,928 in stock 2026-10-06). Amp card v2-lite FB1, in series with
// finger A6 (final-v15). `tsci import` failed in this install on 8 Oct 2026 (missing @jscad/modeling), and
// EasyEDA's land (0.80 × 0.864 mm pads at ±0.70 mm) is not Murata's, so the land is
// hand-built from Murata's reference specification JENF243A_0022P-01 p.7 §12.1, the recommended
// reflow land: a 0.7 (gap between lands), b 2.0 (overall), c 0.7 (land width), so each land
// is 0.65 × 0.7 mm centred ±0.675 mm. The courtyard is the board's 0603 courtyard
// (2.96 × 1.46 mm), the one the FB1 room check used (SOL/final-v15/rf-place/report.txt).
// Non-polar: pin 1 and pin 2 only name the two ends (pin 1 = finger side on the amp card).
const pinLabels = {
  pin1: ["pin1"],
  pin2: ["pin2"],
} as const

export const BLM18GG471SN1D = (props: ChipProps<typeof pinLabels>) => {
  return (
    <chip
      pinLabels={pinLabels}
      pinAttributes={{
        pin1: { isPassive: true, requiresGround: false },
        pin2: { isPassive: true, requiresGround: false },
      }}
      supplierPartNumbers={{ jlcpcb: ["C88977"] }}
      manufacturerPartNumber="BLM18GG471SN1D"
      footprint={<footprint>
        <smtpad portHints={["pin1"]} pcbX="-0.675mm" pcbY="0mm" width="0.65mm" height="0.7mm" shape="rect" />
        <smtpad portHints={["pin2"]} pcbX="0.675mm" pcbY="0mm" width="0.65mm" height="0.7mm" shape="rect" />
        <silkscreentext text="{NAME}" pcbX="0mm" pcbY="1.2mm" anchorAlignment="center" fontSize="1mm" />
        <courtyardrect pcbX="0mm" pcbY="0mm" width="2.96mm" height="1.46mm" />
      </footprint>}
      /* EasyEDA's 3D body for C88977 (L0603_L1.6-W0.8-H0.5_BEAD, uuid a7f84688…, the same
         model as BLE18PS080SN1D's), with that import's offsets. Visual only. */
      cadModel={{
        objUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C88977.obj?uuid=a7f84688c5004aa68dbcbddc99bd5473",
        stepUrl: "https://modelcdn.tscircuit.com/easyeda_models/assets/C88977.step?uuid=a7f84688c5004aa68dbcbddc99bd5473",
        pcbRotationOffset: 180,
        modelOriginPosition: { x: 0, y: 0, z: -0.25 },
      }}
      {...props}
    />
  )
}
