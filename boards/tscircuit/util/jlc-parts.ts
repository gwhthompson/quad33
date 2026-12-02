/**
 * Shared JLCPCB part numbers used across several boards.
 *
 * Each entry is verified in the JLCPCB catalogue and matches the per-board
 * supplierPartNumbers metadata. Move a PN here when it's referenced from 2+
 * boards; keep board-specific PNs in the board's local `const JLC = { ... }`
 * table.
 *
 * `bun run check:bom` checks the live stock of every part on the boards.
 */

// Resistors — all 1% E96 unless noted
export const JLC_R100_0603 = "C22775"          // 100 Ω 0603 (amp, preamp, disc)
export const JLC_R10K_0402 = "C843837"         // 10 kΩ 0402 Vishay CRCW040210K0FKEE (tape, streamer) — basic C25744 unsourceable at JLC SMT 2026-07-09
export const JLC_R22K_0402 = "C25768"          // 22 kΩ 0402 (amp, preamp)
export const JLC_R1M_0402  = "C26083"          // 1 MΩ 0402 (preamp R_BIAS, tape R200-R203) — Uni-Royal 0402WGF1004TCE

// Capacitors — ceramic / C0G unless noted
export const JLC_C100N_0402 = "C307331"        // 100 nF X7R 0402 — universal MLCC decoupling (preamp, tape, streamer)
export const JLC_C1U_0402   = "C52923"         // 1 µF 25V X5R 0402 (PSU, streamer)
export const JLC_C1U_0805   = "C28323"         // 1 µF 0805 (amp, preamp)
export const JLC_C1N_0603   = "C913702"        // 1 nF C0G 0603 ±1% — Murata GRM1885C1H102FA01D (disc)

// Audio op-amp
export const JLC_OPA2210IDRGR = "C2866278"     // TI OPA2210IDRGR WSON-8 (amp, preamp)
