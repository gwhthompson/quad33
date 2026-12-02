# Simulation

The SPICE decks that check the new boards. `bun run check:spice-acceptance` runs each deck in `spice/` with ngspice, applies the limits in `spice/acceptance.yaml`, and hands six of them to post-processors in `scripts/`. Each deck's header says what it checks, against which figure, and how to run it alone. `spice/deck-board-map.yaml` maps the decks' parts to the boards', and `bun run check:deck-values` compares their values.

| Deck | Card | What it checks |
|---|---|---|
| `preamplifier-riaa-response.cir` | Preamplifier | Gain at 1 kHz, and the response against the RIAA network's exact model |
| `preamplifier-noise.cir` | Preamplifier | A-weighted signal-to-noise ratio and input noise |
| `preamplifier-distortion-4mv.cir` | Preamplifier | Distortion at 1 kHz with the cartridge's 4 mV |
| `preamplifier-distortion-40mv.cir` | Preamplifier | Distortion at 1 kHz with 40 mV, a warped record's peaks |
| `preamplifier-phase-margin.cir` | Preamplifier | Phase margin of the RIAA stage's loop |
| `preamplifier-dc-offset.cir` | Preamplifier | DC offset at the outputs with worst-case op-amp errors |
| `preamplifier-channel-balance.cir` | Preamplifier | Gain balance between the channels from the part tolerances |
| `preamplifier-supply-rejection.cir` | Preamplifier | Ripple from HT to the output through the VGND generator |
| `preamplifier-op-amp-supply-rejection.cir` | Preamplifier | Ripple from HT to the output through the op-amps' supply pins |
| `preamplifier-transformer-hum.cir` | Preamplifier | Hum from the supply's transformer in the input loop |
| `preamplifier-vgnd-layout-comparison.cir` | Preamplifier | VGND run as star traces against a poured plane |
| `preamplifier-input-filter-comparison.cir` | Preamplifier | Why the input has no RF filter |
| `amplifier-supply-rejection.cir` | Amplifier cards | Ripple from HT to the output |
| `power-supply-regulator-headroom.cir` | Power supply | The regulator's input headroom at low mains and full load |
| `power-supply-regulator-ripple.cir` | Power supply | The regulator's ripple rejection, run by `spice/power-supply-regulator-ripple.sh` |
| `power-supply-rectifier.cir` | Power supply | That the rectifier of an earlier form of the supply works |
| `power-supply-switch-on.cir` | Power supply | The pop at the power amplifier's input at switch-on |
| `power-supply-switch-off.cir` | Power supply | The cone's movement at switch-off, against the original unit |
| `power-supply-pop-breakdown.cir` | Power supply | Where the switching pop comes from |
| `tape-adapter-streamer-response.cir` | Tape adaptor | The streamer's response through the card |

`spice/power-supply-transformer-sizing.cir` is the study that chose the transformer; it is not in the gate.

`original/` holds my tracing of Quad's circuit, `TONE.cir`, and `disc-path.cir`, a deck of the unmodified unit's Disc path that reproduces its HT readings.

`spice/amp-v2-lite/` holds frozen records of the second amplifier cards' design, which are never edited; each `final-v` folder carries its own `SHA256SUMS`:

| Folder | What it is |
|---|---|
| `final-v14/` | The second amplifier cards as predicted on 5 October 2026 |
| `bench-prediction-2026-10-05/` | The predicted bench response that the page plots against the readings |

TI's OPA2210 and TPS7A4700 models are not published with the decks: they go in `spice/models/`, and the repository's README says where to download them and how `spice/models/apply_noisy0.sh` patches the OPA2210 for ngspice. `original/disc-path.cir` needs nothing extra, because it carries the tracing's simple transistor models.
