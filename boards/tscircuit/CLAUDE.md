# The tscircuit boards

The five new circuit-card designs for George's 1969 Quad 33 control unit, serial 6264, each written in TypeScript with tscircuit. Use the `/boards` skill when changing one.

## Boards

| File | Quad 33 board | Function |
|---|---|---|
| `preamplifier.circuit.tsx` | M12019 | RIAA stage and third-order Sallen-Key subsonic filter (V5.8-THT) on three OPA2210s, the third as the VGND follower |
| `amplifier.circuit.tsx` | M12017 | Amp card v2-lite (final-v16): OPA2210 wiper buffer and Sallen-Key follower, OPA210 tone stage, TLV1822 mute driving one photorelay, permanent 2.2 k output shunt |
| `power-supply.circuit.tsx` | M12032 | Mains to 15 V: toroidal transformer, Schottky bridge, TPS7A4700 ultra-low-noise LDO and the LED driver |
| `tape-adapter.circuit.tsx` | M12027 | Passive 0.47 µF PP coupling and the on-board streamer (ESP32-S3 and TAD5242 DAC) |
| `disc-adapter.circuit.tsx` | M12021 | Passive passthrough and the V5 forward-path RC low-pass filters |

Shared modules: `streamer.tsx` (the tape adaptor's ESP32-S3 and DAC), `outlines.ts` (board geometry), `edge-connector.tsx`, `pour-stackup.tsx`, `stitch-vias.tsx` with the coordinates the build writes to `generated/`, `silk/` and `util/`. `panel-spec.ts` is the production panel and `pin-requirements.ts` holds the pin manifests for `check:pin-connections`.

## Before changing a board

1. Read the ten layout essentials, rules 1 to 10 of `.claude/rules/tscircuit-design.md` (it loads with any board file), before any pour, via, stitch, decoupling or EMI change.
2. When changing a component value, check it against the original topology in `simulation/original/TONE.cir`.

## Build

A board is called clean only at zero DRC warnings. Eleven warnings are accepted by name, each with its reason, in `scripts/lib/gates/drc-gate.ts`, and `check:drc` and the DRC hooks fail on any other warning and on any entry the boards no longer raise. The build commands and the tscircuit MCP are in the root `CLAUDE.md`, "Build and tools", and the gates in `.claude/rules/tscircuit-design.md`.
