/**
 * Datasheet-derived pin-connection requirements for every active part.
 *
 * Netlist DRC only checks that declared connections are routed. A pin with no
 * declared connection is legal to it, so a floating pin that the datasheet
 * requires connected would pass every other gate.
 *
 * Consumed by scripts/check-pin-connections.ts (wired into check:fab):
 *  - every pin of a manifested part must match exactly one rule;
 *  - "required": the pin must appear in some source_trace (fail if floating);
 *  - "float-ok": either way is fine (NC pins, optional straps);
 *  - "must-float": the pin must not be connected (fail if connected);
 *  - a pin not matched by any rule on a manifested part = hard fail
 *    (fail-closed: extending an import forces a manifest decision);
 *  - any component with ≥ MIN_PINS_REQUIRING_MANIFEST pins whose MPN has
 *    no manifest and no AUDIT_EXEMPT entry = hard fail.
 *
 * Pin names must match the import's pinLabels (= source_port names in the
 * built circuit.json); `pin<N>` numeric aliases also match.
 *
 * Cite format: datasheet doc §section, page.
 */

export type PinRule = "required" | "float-ok" | "must-float"

export interface PinRequirement {
  pins: string[]
  rule: PinRule
  /** What the pin should tie to (documentation; not machine-checked yet) */
  expect?: string
  cite: string
  note?: string
}

export interface PartPinManifest {
  part: string
  requirements: PinRequirement[]
}

/** Manifest key for `<CopperMark>` identity marks — see the entry at the end of
 *  PIN_MANIFESTS. Exported so check-pin-connections.ts can bind marks by name
 *  prefix (they carry no MPN) without re-spelling the string. */
export const COPPER_MARK_PART = "GT-COPPER-MARK"

/** Components with ≥3 pins that deliberately have no per-pin manifest. */
export const AUDIT_EXEMPT: Record<string, string> = {
  M20_9990546:
    "5-pin chassis-loom header; every pin is declared in `connections` and netlist-gated; no datasheet constraints beyond connectivity.",
  "70013K":
    "Talema transformer; all 8 pins hand-routed per catalog p.23 winding diagram (series primary 5-4 jumper, parallel secondaries 14-12/13-11); netlist-gated.",
}

export const PIN_MANIFESTS: PartPinManifest[] = [
  {
    // TI SBVS204F.
    part: "TPS7A4700RGWR",
    requirements: [
      {
        pins: ["OUT1", "OUT2"],
        rule: "required",
        expect: "HT2 output rail (both OUT pins carry the output)",
        cite: "SBVS204F §5 Pin Functions p.4 (OUT = pins 1, 20)",
      },
      {
        pins: ["pin3"],
        rule: "required",
        expect: "tied to OUT at the point of load",
        cite: "SBVS204F §5 p.4: \"This is the SENSE pin of the device and must be connected to OUT\"",
        note: "Floating SENSE = broken regulation loop. Was floating until 2026-07-06.",
      },
      {
        pins: ["GND"],
        rule: "required",
        expect: "GND plane",
        cite: "SBVS204F §5 p.4 pin 7 + §10.2 Fig 28 layout example",
        note: "EP is also internally GND, but pin 7 is the device ground reference and Fig 28 grounds it. Was floating until 2026-07-06.",
      },
      {
        pins: ["EP"],
        rule: "required",
        expect: "large GND copper area",
        cite: "SBVS204F §5 p.4 Thermal Pad + §9.1 Power Dissipation p.20",
      },
      {
        pins: ["IN1", "IN2"],
        rule: "required",
        expect: "HT_RAW input rail with C_IN ≥ 1 µF",
        cite: "SBVS204F §5 p.4 (IN = pins 15, 16)",
      },
      {
        pins: ["EN"],
        rule: "required",
        expect: "tied to IN (always-on)",
        cite: "SBVS204F §5 p.4 pin 13: tie to IN if always-on",
      },
      {
        pins: ["NR"],
        rule: "required",
        expect: "C_NR to GND (1 µF for best AC performance)",
        cite: "SBVS204F §5 p.4 pin 14",
      },
      {
        // 15 V target: 1.4 + 6.4 + 6.4 + 0.8 → ground 6P4V1, 6P4V2, 0P8V
        pins: ["6P4V1", "6P4V2", "0P8V"],
        rule: "required",
        expect: "GND (ANY-OUT program: active)",
        cite: "SBVS204F §7.5.1 + Table 1 p.13; requirements md \"Our 15 V target\"",
      },
      {
        pins: ["3P2V", "1P6V", "0P4V", "0P2V", "0P1V"],
        rule: "must-float",
        expect: "open (ANY-OUT program: inactive)",
        cite: "SBVS204F §7.5.1 p.13: unused program pins left open/floating",
        note: "Grounding any of these raises V_OUT above 15 V.",
      },
      {
        pins: ["NC1", "NC2", "NC3", "NC4"],
        rule: "float-ok",
        cite: "SBVS204F §5 p.4: NC pins, no internal connection",
      },
    ],
  },
  {
    // TI SBOS924H.
    part: "OPA2210IDRGR",
    requirements: [
      {
        pins: ["V_POS"],
        rule: "required",
        expect: "HT (15 V) with 100 nF bypass",
        cite: "SBOS924H §5 p.3 pin 8 + §10.1 p.23 bypass rule",
      },
      {
        pins: ["V_NEG"],
        rule: "required",
        expect: "GND (single-supply)",
        cite: "SBOS924H §5 p.3 pin 4",
      },
      {
        pins: ["EP"],
        rule: "required",
        expect: "GND (primary thermal path)",
        cite: "SBOS924H §10.1 + §6.5: R_θJC(bot) = 9.0 °C/W",
      },
      {
        // Both channels must be closed-loop: an op-amp with floating
        // output/inputs rails or oscillates. Unused channels are wired as
        // followers to a mid-rail (TI SLOA067 / standard practice) — which
        // still satisfies "all six signal pins connected".
        pins: ["OUTA", "IN1_NEG", "IN1_POS", "IN2_POS", "IN2_NEG", "OUTB"],
        rule: "required",
        expect: "closed-loop per channel function (unused channel: follower to VGND)",
        cite: "SBOS924H §5 p.3; TI SLOA067 (unused channels as followers)",
      },
    ],
  },
  {
    // JLC C168688-class 16P USB-C receptacle. Pin labels are the
    // footprint's A/B-row names (see imports/TYPE_C_16P_LTH6_8).
    part: "TYPE_C_16P_LTH6_8",
    requirements: [
      {
        pins: ["EH1", "EH2", "EH3", "EH4", "B1", "A1", "A12", "B12"],
        rule: "required",
        expect: "GND (shell tabs + GND pins)",
        cite: "USB Type-C spec §3.2 receptacle interface; streamer.tsx usb group",
      },
      {
        pins: ["A5", "B5"],
        rule: "required",
        expect: "5.1 kΩ Rd to GND (R_CC1/R_CC2 — UFP sink advertisement)",
        cite: "USB Type-C spec §4.5.1.2.3 (Rd = 5.1 kΩ)",
        note: "Without Rd a C-to-C cable never presents VBUS/enumeration.",
      },
      {
        pins: ["A6", "B6", "A7", "B7"],
        rule: "required",
        expect: "USB 2.0 D+/D− to ESP32 native USB (IO19/IO20)",
        cite: "ESP32-S3 datasheet USB-OTG pins; streamer.tsx usb group",
      },
      {
        pins: ["A4", "A9", "B4", "B9"],
        rule: "float-ok",
        expect: "VBUS deliberately unused (board is HT/buck-powered)",
        cite: "streamer.tsx usb group: VBUS pins declared noConnect on J2",
      },
      {
        pins: ["A8", "B8"],
        rule: "float-ok",
        expect: "SBU1/SBU2 unused in USB 2.0 role",
        cite: "USB Type-C spec §3.2 (SBU: no function without alt modes)",
      },
    ],
  },
  {
    // Nexperia PMEG6030EVP-QX — 2-pin Schottky; listed so diodes aren't
    // exempt-listed one by one (netlist gates cover 2-pin parts anyway).
    // (Was PMEG6030EVPX until 2026-08-03 — C489223 stock-out; EVP-QX is the
    // same die, AEC-Q101-qualified. ADR-033 amendment pre-clears EP,115 too.)
    part: "PMEG6030EVP-QX",
    requirements: [
      {
        pins: ["A", "K"],
        rule: "required",
        expect: "bridge node / rail per position",
        cite: "Nexperia PMEG6030EVP/EVP-Q ds §Pinning",
      },
    ],
  },
  {
    // Espressif ESP32-S3-WROOM-1 datasheet v1.8.
    part: "ESP32_S3_WROOM_1_N16R8",
    requirements: [
      {
        pins: ["3V3"],
        rule: "required",
        expect: "3V3 supply (_str_3v3d) + 10 µF bulk + 100 nF bypass near pin",
        cite: "ESP32-S3-WROOM-1 ds §1.1 p.2 (3.0–3.6 V); §2 Pin Definitions",
      },
      {
        pins: ["GND1", "GND2", "GND3", "GND4", "GND5", "GND6", "GND7", "GND8", "GND9", "GND10", "GND11"],
        rule: "required",
        expect: "GND plane",
        cite: "ESP32-S3-WROOM-1 ds §2 Pin Definitions; §11.1 Fig 11-1 p.45",
      },
      {
        pins: ["EN"],
        rule: "required",
        expect: "10 kΩ pull-up to 3V3 + 1 µF to GND (RC power-on delay)",
        cite: "ESP32-S3-WROOM-1 ds §4.5 t_STBL p.16",
      },
      {
        pins: ["IO0"],
        rule: "required",
        expect: "10 kΩ pull-up to 3V3 + TP_IO0 recovery test point",
        cite: "ESP32-S3-WROOM-1 ds §4 Boot Configurations Table 4-3 p.14",
      },
      {
        pins: ["IO5", "IO6", "IO7"],
        rule: "required",
        expect: "I²S to TAD5242 (BCLK / LRCLK / DIN)",
        cite: "ESP32-S3-WROOM-1 ds §2 Pin Definitions (GPIO matrix); streamer design",
      },
      {
        pins: ["IO19", "IO20"],
        rule: "required",
        expect: "native USB D−/D+ to J2",
        cite: "ESP32-S3-WROOM-1 ds §2 Pin Definitions (USB_D− / USB_D+)",
      },
      {
        pins: ["IO45", "IO46"],
        rule: "float-ok",
        cite: "ESP32-S3-WROOM-1 ds §4 Table 4-4 p.15",
        note: "VDD_SPI strap: default pull-down = 3.3 V VDD_SPI on N16R8 — leave floating.",
      },
      {
        pins: ["IO3"],
        rule: "float-ok",
        cite: "ESP32-S3-WROOM-1 ds §4 Table 4-5 p.16",
        note: "JTAG-source strap: floating enables USB-Serial/JTAG (matches USB-C debug port).",
      },
      {
        pins: [
          "IO4", "IO15", "IO16", "IO17", "IO18", "IO8", "IO9", "IO10", "IO11", "IO12", "IO13", "IO14",
          "IO21", "IO47", "IO48", "IO35", "IO36", "IO37", "IO38", "IO39", "IO40", "IO41", "IO42",
          "IO2", "IO1", "RXD0", "TXD0",
        ],
        rule: "float-ok",
        cite: "ESP32-S3 Hardware Design Guidelines (unused GPIOs may be left unconnected)",
        note: "ROM UART (RXD0/TXD0) unused — debug is over USB-CDC.",
      },
    ],
  },
  {
    // TI SLVSGJ4C.
    part: "TPSM82913RDUR",
    requirements: [
      {
        pins: [
          "PGND1", "PGND2", "PGND3", "PGND4", "PGND5", "PGND6", "PGND7", "PGND8", "PGND9",
          "PGND10", "PGND11", "PGND12", "PGND13",
        ],
        rule: "required",
        expect: "GND (C_IN/C_OUT return directly to PGND, no vias in hot loop)",
        cite: "SLVSGJ4C §5 Table 5-1 p.3; §8.4.1 p.27",
      },
      {
        pins: ["VOUT1", "VOUT2", "VOUT3", "VOUT4", "VOUT5", "VOUT6", "VOUT7"],
        rule: "required",
        expect: "3V3 output rail (_str_3v3d) + 3× 22 µF to GND",
        cite: "SLVSGJ4C §5 Table 5-1; §8.2.2.2 Table 8-2 p.21",
      },
      {
        pins: ["VIN"],
        rule: "required",
        expect: "filtered input (_str_vin_filt, after R58 and C67) + C_IN directly VIN to PGND",
        cite: "SLVSGJ4C §5 Table 5-1; §8.4.1 p.27",
      },
      {
        pins: ["EN_SYNC"],
        rule: "required",
        expect: "SW1 common (pin 2): VIN_FILT = run / GND = shutdown (digital-disable switch, 2026-07-06)",
        cite: "SLVSGJ4C §6.5 p.5 (EN high → switching; internal 330-500 kΩ pull-down disconnects after start-up, hence SPDT changeover not SPST)",
      },
      {
        pins: ["PSNS"],
        rule: "required",
        expect: "direct tie to system GND plane via a via",
        cite: "SLVSGJ4C §8.4.1 p.27",
      },
      {
        pins: ["FB"],
        rule: "required",
        expect: "divider midpoint: 15.8 k to VOUT / 5.11 k to GND (ADR-028)",
        cite: "SLVSGJ4C §8.2.2.5 Eq.6 p.24 (R2 ≤ 5 kΩ… board uses 5.11 k per ADR-028)",
      },
      {
        pins: ["SCONF"],
        rule: "required",
        expect: "7.5 kΩ to GND → 2.2 MHz + random spread-spectrum",
        cite: "SLVSGJ4C §7.3.1 Table 7-1 p.16",
      },
      {
        pins: ["NR_SS"],
        rule: "required",
        expect: "220 nF (C58) to GND — soft-start / noise reduction",
        cite: "SLVSGJ4C §8.2.2.6 p.24",
      },
      {
        pins: ["PG"],
        rule: "float-ok",
        cite: "SLVSGJ4C §5 Table 5-1 p.3",
        note: "Open-drain power-good, unused; parked on dummy net _str_pg_nc (no copper).",
      },
      {
        pins: ["SW"],
        rule: "must-float",
        cite: "SLVSGJ4C §8.4.1 p.27: \"The SW pin must not be connected and must be left floating\"",
        note: "Declared noConnect on U2: no trace, no net, no copper, which is the compliant state.",
      },
    ],
  },
  {
    // Diptronics MSS3-V-T/R SPDT slide switch (C495932) — digital-disable
    // switch on the TPSM82913 EN/SYNC pin (streamer.tsx SW1).
    // Replaced the ALPS SSSF012100 2026-07-07 (compact right-angle SMD).
    // MSS(3)(4) datasheet CIRCUIT diagram: B = COMMON; knob toward the
    // A end closes A–B, toward the C end closes B–C. Import pin1=A,
    // pin2=B, pin3=C — index mapping matches the old ALPS part.
    part: "MSS3_V_T_R",
    requirements: [
      {
        pins: ["pin1"],
        rule: "required",
        expect: "VIN_FILT (A = ON throw — restores the always-on EN tie)",
        cite: "Diptronics MSS(3)(4) ds CIRCUIT (25 mA / 24 V DC); SLVSGJ4C §6.5 EN high → switching",
      },
      {
        pins: ["pin2"],
        rule: "required",
        expect: "TPSM82913 EN/SYNC (B = common)",
        cite: "Diptronics MSS(3)(4) ds CIRCUIT (COM marked at B)",
      },
      {
        pins: ["pin3"],
        rule: "required",
        expect: "GND (C = OFF throw — buck shutdown, I_SD 0.3 µA typ)",
        cite: "SLVSGJ4C §6.5 (EN low → shutdown)",
      },
      {
        pins: ["pin4", "pin5", "pin6", "pin7"],
        rule: "required",
        expect: "GND (mounting tabs EH1-4 — mechanical anchor + frame ground)",
        cite: "Diptronics MSS(3)(4) ds P.C.B. LAYOUT (corner tabs); standard practice",
      },
    ],
  },
  {
    // TI SLASF31A. OUTxM float-ok verified against the datasheet's Fig 6-9.
    part: "TAD5242IRGER",
    requirements: [
      {
        pins: ["AVDD"],
        rule: "required",
        expect: "analog 3V3 (_str_3v3a, post-ferrite) + 0.1µ/1µ/10µ decoupling",
        cite: "SLASF31A §5.3 p.5; §7.2.1 Fig 7-1 p.33",
      },
      {
        pins: ["IOVDD"],
        rule: "required",
        expect: "digital 3V3 (_str_3v3d, pre-ferrite)",
        cite: "SLASF31A §5.3 p.5; §4 Pin Functions p.3",
      },
      {
        pins: ["VSSA1", "VSSA2", "VSSA3", "VSSA4", "VSSA5"],
        rule: "required",
        expect: "GND (single analog plane)",
        cite: "SLASF31A §4 p.3 (\"Short directly to board ground plane\")",
      },
      {
        pins: ["EP"],
        rule: "required",
        expect: "GND (thermal pad, stitch vias to plane)",
        cite: "SLASF31A §7.4.1 p.35; §5.1 note (1) p.5",
      },
      {
        pins: ["A1", "A2", "A3", "A4"],
        rule: "required",
        expect: "GND (corner anchor pads are typed VSS)",
        cite: "SLASF31A §4 p.3 (VSS) + §5.1 note (1) p.5 (all grounds within 0.2 V)",
        note: "Were floating until the 2026-07-06 pin audit (die grounded via EP/VSSA, but datasheet mandates the tie).",
      },
      {
        pins: ["DREG"],
        rule: "required",
        expect: "local bypass to GND only (C_DREG 1 µF) — internal regulator output, never load or drive it",
        cite: "SLASF31A §4 p.3; §7.2.1 Fig 7-1 p.33",
      },
      {
        pins: ["VREF"],
        rule: "required",
        expect: "≥1 µF to VSS (C_VREF), no external load, cap return top-layer direct to VSS",
        cite: "SLASF31A §6.3.5 p.22; §7.4.1 p.35",
      },
      {
        pins: ["BCLK", "FSYNC", "DIN"],
        rule: "required",
        expect: "I²S from ESP32-S3 (target mode)",
        cite: "SLASF31A §4 p.3",
      },
      {
        pins: ["MD0", "MD1", "MD2", "MD3", "MD4", "MD6"],
        rule: "required",
        expect: "GND (strap config: target I²S, 3.3 V AVDD, WL=32, linear-phase, SE line-out, stereo)",
        cite: "SLASF31A §6.3.1–6.3.4 Tables 6-2/6-3/6-9/6-10 pp.15-22",
      },
      {
        pins: ["MD5"],
        rule: "required",
        expect: "IOVDD / High (_str_3v3d) — the ONE strap tied high (SE line-out with MD4=Low)",
        cite: "SLASF31A §6.3.4 Table 6-9 p.21",
      },
      {
        pins: ["OUT1P", "OUT2P"],
        rule: "required",
        expect: "SE outputs via 22 µF coupling to attenuator",
        cite: "SLASF31A §6.3.4 Fig 6-9 p.21",
      },
      {
        pins: ["OUT1M", "OUT2M"],
        rule: "float-ok",
        cite: "SLASF31A §6.3.4 Fig 6-9 p.21 (OUTxM drawn unconnected in SE mode; verified in PDF — OCR dropped the figure)",
      },
      {
        pins: ["GPO"],
        rule: "float-ok",
        cite: "SLASF31A §4 p.3",
        note: "Latched clock-error interrupt output, unused; declared noConnect on U3.",
      },
    ],
  },
  // ---- amp card v2-lite (final-v16): keys are each import's manufacturerPartNumber.
  {
    // TI SNOSDC8E.
    part: "TLV1822DGKR",
    requirements: [
      {
        pins: ["V_POS"],
        rule: "required",
        expect: "HT (15 V) with 100 nF bypass to V- at the package (C54)",
        cite: "SNOSDC8E §4 Table 4-2 p.4 pin 8 + §8.3 p.27 bypass rule",
      },
      {
        pins: ["V_NEG"],
        rule: "required",
        expect: "GND (single supply)",
        cite: "SNOSDC8E §4 Table 4-2 p.4 pin 4 + §8.3 p.27 (single supply: GND on V-)",
      },
      {
        // Both comparators are used: A (droop detector) on channel 2, B (play / mute) on
        // channel 1. An unused channel's inputs must still be tied to defined voltages
        // 50 mV apart, never left open or tied together, so the inputs are required
        // whichever way the halves are assigned.
        pins: ["IN1_NEG", "IN1_POS", "IN2_POS", "IN2_NEG"],
        rule: "required",
        expect: "A: IN2+ fast tap M_TA, IN2- slow tap M_SL; B: IN1+ lower tap M_TB, IN1- hold node M_P",
        cite: "SNOSDC8E §4 Table 4-2 p.4 pins 2, 3, 5, 6 + §7.4.1.3 p.14 (unused inputs)",
      },
      {
        pins: ["OUT1", "OUT2"],
        rule: "required",
        expect: "open drain with pull-up to HT: OUT2 = M_P (R56 3.3 k, R55 5.1 M), OUT1 = M_BO (R58 100 k, R57 47 k, Q51 base)",
        cite: "SNOSDC8E §4 Table 4-2 p.4 pins 1, 7 + §7.4.2.2 p.14 (open-drain output, external pull-up)",
        note: "§7.4.2.2 lets an UNUSED open-drain output float; both are used here.",
      },
    ],
  },
  {
    // Panasonic ASCTB156E 202206 (printed page numbers).
    part: "AQY221N2S",
    requirements: [
      {
        pins: ["LED_A", "LED_K"],
        rule: "required",
        expect: "LED string: LED_A from R59 2.2 k (M_LED), LED_K through R62 220 ohm to GND (M_LM); I_F 5 to 30 mA",
        cite: "ASCTB156E 202206 Schematic and wiring diagrams p.5 (pin 1 LED anode, pin 2 cathode) + recommended I_F p.3",
      },
      {
        pins: ["LOAD_A", "LOAD_B"],
        rule: "required",
        expect: "series switch, Form A, AC/DC either way round: XR (C2's socket-side plate) and AMP_OUT (J1.A4)",
        cite: "ASCTB156E 202206 Schematic and wiring diagrams p.5 (pins 3, 4 MOSFET output, load type AC/DC)",
      },
    ],
  },
  {
    // JCST SS8550 SOT-23, issue A (April 2011).
    part: "SS8550",
    requirements: [
      {
        pins: ["E"],
        rule: "required",
        expect: "HT (high-side PNP switch of the mute's LED string)",
        cite: "JCST SS8550 issue A p.1 (SOT-23: 1 base, 2 emitter, 3 collector)",
      },
      {
        pins: ["B"],
        rule: "required",
        expect: "M_LB: R57 47 k to HT (emitter), R58 100 k to U51 OUT1",
        cite: "JCST SS8550 issue A p.1 pin 1",
        note: "R57 holds V_EB at 0 V when U51 OUT1 releases (V_EBO -5 V, p.1); a floating base leaves the string's off state undefined.",
      },
      {
        pins: ["C"],
        rule: "required",
        expect: "M_LC: R59 2.2 k into the photorelay LED string",
        cite: "JCST SS8550 issue A p.1 pin 3",
      },
    ],
  },
  {
    // Nexperia BAT54C v.6 (1 July 2022).
    // Key is the import's MPN, "BAT54C,215" (imports/BAT54C.tsx), not the type number.
    part: "BAT54C,215",
    requirements: [
      {
        pins: ["A1"],
        rule: "required",
        expect: "VGND (anode of the clamp, D_VGC in final-v15 card_c47.inc:47)",
        cite: "BAT54C v.6 §5 Table 2 p.1 (pin 1 A1, anode diode 1)",
      },
      {
        pins: ["K"],
        rule: "required",
        expect: "HT (common cathode): VGND held at or below HT + V_F",
        cite: "BAT54C v.6 §5 Table 2 p.1 (pin 3 K1, K2, common cathode)",
      },
      {
        pins: ["A2"],
        rule: "must-float",
        expect: "open (diode 2 unused)",
        cite: "BAT54C v.6 §5 Table 2 p.1 (pin 2 A2, anode diode 2); final-v15 card_c47.inc:47 models one diode; board-map.yaml D1 no_connect [A2]",
        note:
          "A design rule, not a datasheet one: the datasheet is silent on an unused anode. Tied to any net, A2 adds a " +
          "second clamp to HT that the netlist does not model; tied to VGND it doubles the clamp's reverse leakage " +
          "(Fig 2 p.3: about 30 to 35 µA typical at 7.5 V, 85 °C, per diode).",
      },
    ],
  },
  {
    // TI SBOS924H.
    part: "OPA210IDR",
    requirements: [
      {
        pins: ["V_POS"],
        rule: "required",
        expect: "HT (15 V) with 100 nF bypass to GND at the package (C34, via to plane)",
        cite: "SBOS924H §5 Table 5-1 p.3 pin 7 + §10.1 p.23 bypass rule",
      },
      {
        pins: ["V_NEG"],
        rule: "required",
        expect: "GND (single supply)",
        cite: "SBOS924H §5 Table 5-1 p.3 pin 4",
      },
      {
        pins: ["IN_NEG", "IN_POS", "OUT"],
        rule: "required",
        expect: "inverting tone stage: -IN = TINV (R17 / C35 / C32), +IN = TP (R21 100 k from VGND, C33 to GND), OUT = TOUT",
        cite: "SBOS924H §5 Table 5-1 p.3 pins 2, 3, 6",
      },
      {
        pins: ["NC1", "NC2", "NC3"],
        rule: "float-ok",
        expect: "open on this card (board-map.yaml U2 no_connect)",
        cite: "SBOS924H §5 Table 5-1 p.3: NC, pins 1, 5, 8, \"No internal connection\"",
        note: "The datasheet sets no rule either way; the netlist proof's no_connect, not this gate, keeps them open.",
      },
    ],
  },
  {
    // NOT a datasheet part. `<CopperMark>` (boards/tscircuit/silk/copper-mark.tsx)
    // ships the board's drawing number and the QUAD 33 knockout plate as POLYGON
    // SMTPADS on a chip named MARK<n> — etch artwork, mask-opened so ENIG plates
    // it gold.
    //
    // Manifested rather than AUDIT_EXEMPT'd because its two pin classes have
    // OPPOSITE correct states, and only a per-pin rule can say so. A blanket
    // waiver would bless either one silently.
    //
    // Binding: matched on manufacturer_part_number, and additionally on the
    // MARK name prefix (check-pin-connections.ts) — a mark is not a purchasable
    // part, so it carries no MPN by default and an MPN-only key could never
    // reach it. Add a rule here if the footprint grows a third pin class; an
    // unclassified pin is a hard fail, which is the point.
    part: COPPER_MARK_PART,
    requirements: [
      {
        pins: ["SLAB*"],
        rule: "required",
        expect: "GND — the knockout-plate slab, one contiguous piece carrying the mark's own capped vias",
        cite: "boards/tscircuit/silk/copper-mark.tsx electrical model: GND tie, 0.55/0.2 mm fleet pcbStyle; silk/copper-mark-geometry.ts: 2 vias in the slab end caps",
        note:
          "Wildcard because the pin COUNT is data-dependent: one pin per decomposition ring, so it changes " +
          "with the drawing number the mark spells AND with whether the board carries the QUAD 33 plate. " +
          "Fleet census 2026-08-11 (from the geometry oracle, not counted by hand): disc-adapter " +
          "11 SLAB / 21 LTR / 3 ISL, amplifier 11 / 21 / 3, preamplifier 11 / 23 / 3, tape-adapter " +
          "0 / 21 / 0, power-supply 0 / 21 / 0. Every SLAB pin declares net.GND and " +
          "the declaration is TRUE — the slab is one etched piece and the vias land in it. Fleet rule " +
          "ADR-021/022: no unreferenced copper on an outer layer; a ~10 mm slab left floating over the inner " +
          "GND plane is a coupled plate, not decoration. " +
          "THE TWO ZEROS ARE CORRECT, NOT A BINDING FAILURE: the tape adaptor and power supply carry a " +
          "PLATE-LESS mark (plateText: \"\") because the knockout slab is 7.5052 × plateCap wide, 18.012 mm " +
          "even at the reduced plateCap 2.4 the preamplifier uses — and neither site can take that; see " +
          "copper-mark-windows.ts for the per-board proof. A plate-less mark is all floating art copper: " +
          "no slab, no via, no trace, and this rule " +
          "matches no port on it, which the gate treats as an unused rule (check-pin-connections.ts:156-170 " +
          "iterates PORTS looking for rules, never rules looking for ports). Fail-closed is unaffected — an " +
          "unmatched PIN is still a hard fail.",
      },
      {
        pins: ["LTR*", "ISL*"],
        rule: "must-float",
        expect:
          "open — the positive drawing-number glyphs (LTR*) and the counters stranded inside the knocked-out wordmark (ISL*)",
        cite: "boards/tscircuit/silk/copper-mark.tsx electrical model (the serial-6264 originals float all their art copper on phenolic)",
        note:
          "Geometry-forced, not a preference: a lettering stem is 130/770 of the cap, 0.371 mm at the fleet's " +
          "capNumber 2.2, down to 0.236 mm on the power supply's 1.4, and a 0.55/0.2 via with 0.2 mm " +
          "clearance needs 0.95 mm, so no glyph can host a via below cap 5.6 mm. Measured inscribed radii " +
          "across the fleet run 0.118-0.317 mm against the 0.475 mm one via needs, i.e. every slice on " +
          "every board is short by at least 33 %. " +
          "Declaring GND on them anyway would be the F-A class (PSU C5.pin1) self-inflicted — check:copper's " +
          "open rule is netlist-derived and would believe it. Slices of ONE glyph are internallyConnectedPins- " +
          "grouped (that is what exempts their 0 mm seam from checkPadPadClearance); ICP creates no source_trace, " +
          "so this gate still reads them floating, which is the physical truth. The note on floating art copper " +
          "in resources/dfm/waivers.yaml records this in place of a fix. If the spec's fallback is " +
          "ever taken (a capped GND via per piece), the bond is a bare <via> this gate cannot see, so the rule " +
          "would become float-ok WITH that via cited — never a silent pass.",
      },
    ],
  },
]

// TPSM82912RDUR — the 2 A sibling SHIPPED since 2026-08-23 (ADR-028 Amendment 1;
// TPSM82913RDUR C5987117 at zero JLC stock). Same datasheet (SLVSGJ4C), package,
// pinout and land pattern, so the manifest is the 82913 entry by reference —
// one source of truth, and the MPN-keyed lookup in check-pin-connections.ts
// fail-closes the moment either PN is on a board without it (caught live
// 2026-08-23 on the first post-swap check:fab, 22/23).
PIN_MANIFESTS.push({
  part: "TPSM82912RDUR",
  requirements: PIN_MANIFESTS.find((m) => m.part === "TPSM82913RDUR")!.requirements,
})

interface ManifestPinAttributes {
  mustBeConnected?: true
  doNotConnect?: true
  requiresPower?: true
  requiresGround?: true
}

export const pinAttributesFromManifest = (
  part: string,
  supplyRoles: Readonly<Record<string, "power" | "ground">>,
): Record<string, ManifestPinAttributes> => {
  const manifest = PIN_MANIFESTS.find((m) => m.part === part)
  if (!manifest) throw new Error(`no pin manifest for ${part}`)
  const attributes: Record<string, ManifestPinAttributes> = {}
  for (const { pins, rule } of manifest.requirements)
    for (const pin of pins) {
      if (rule === "required") attributes[pin] = { mustBeConnected: true }
      if (rule === "must-float") attributes[pin] = { doNotConnect: true }
    }
  for (const [pin, role] of Object.entries(supplyRoles))
    attributes[pin] = { ...attributes[pin], ...(role === "power" ? { requiresPower: true } : { requiresGround: true }) }
  return attributes
}
