# K52 test B, 30 Oct 2026

Only this README and `tape-card-disc/score-disc-sw1on.json` are published. The other folders, files and scripts it names are not.

K52's pin 4 lifted on the left amp card, right card untouched. Radio 2, plain lead, volume maximum, Cancel pressed, SW1 on with nothing playing, E2x2 with IN1 at minimum, MONITOR maximum. Same script and drives as `2026-10-25/quad-radio2-thd-sw1-on/`. Case off.

| Drive (dBFS) | H3 left, lifted (%) | H3 right, untouched (%) | H5 left (%) | H5 right (%) |
|---|---|---|---|---|
| -30 | 0.00286 | 0.10055 | 0.00213 | 0.03492 |
| -24 | 0.00143 | 0.06825 | 0.00091 | 0.0344 |
| -18 | 0.00033 | 0.03769 | 0.00045 | 0.0213 |
| -12 | 0.00020 | 0.02064 | 0.00021 | 0.01217 |

The right channel repeats the 25 Oct baseline, so K52 makes the H3 and H5. H2 is alike in both channels, 0.0013 to 0.0046 %.

## The fix fitted, both cards

K52 out, 2.2 k across pads 3 and 4, 220 ohm across pads 1 and 2, same setup. Folders `k52-rank1-left/` and `k52-rank1-right/`.

| Drive (dBFS) | H3 left (%) | H3 right (%) | H5 left (%) | H5 right (%) | H2 left (%) | H2 right (%) |
|---|---|---|---|---|---|---|
| -30 | 0.00322 | 0.00324 | 0.00129 | 0.00148 | 0.00329 | 0.00351 |
| -24 | 0.00110 | 0.00145 | 0.00089 | 0.00087 | 0.00212 | 0.00218 |
| -18 | 0.00092 | 0.00074 | 0.00035 | 0.00030 | 0.00239 | 0.00293 |
| -12 | 0.00021 | 0.00031 | 0.00018 | 0.00020 | 0.00407 | 0.00470 |

Level against the same drive before the fit: left -2.66 dB, right -2.65 dB, predicted 2.6 to 2.9 dB. Left minus right -0.21 dB.

## Preamp job fitted (R4, R54 196 ohm; C1, C51 470 nF)

Disc, plain lead, volume maximum, Cancel pressed, SW1 on with nothing playing, E2x2 IN1 at minimum, tape-card filter and steel sheet not yet fitted. Script and data in `preamp-check/`. The left channel started 60 s after switch-on; the right followed about 10 minutes later.

| Check | Left | Right | Predicted |
|---|---|---|---|
| Gain at 1 kHz, 25 Oct walk less the level change (dB) | 31.0 | 31.2 | 31.0 / 31.2 |
| H3 at 5.6 mV, 1 kHz (%) | 0.0048 | 0.0042 | Well under 0.05 |
| Response against 25 Oct, worst, 1 kHz reference (dB) | -0.105 at 63 Hz | -0.104 at 20 Hz | About -0.02 at 31.75 Hz |
| 1 % THD at 20 Hz / 1 kHz / 5 kHz (mV) | 7.6 / 71 / 185 | 7.4 / 69.5 / 181 | About 8 / 68 to 72 / 176 to 189 |

L minus R is -0.20 dB. **Open:** H2 at 2.8 mV is 0.39 / 0.41 / 0.31 / 0.20 % on the left at 20 / 32 / 63 / 100 Hz, against 0.06 / 0.08 / 0.05 / 0.05 % on the right.

Left re-run warmed up, more than 10 minutes after switch-on (`preamp-check/lf-recheck-left-warm.json`): H2 at 2.8 mV 0.48 / 0.47 / 0.36 / 0.22 % at 20 / 32 / 63 / 100 Hz, and at 5.6 mV 0.54 / 0.51 / 0.41 / 0.26 %. Warm-up does not explain it.

Left through Radio 2 at the same output levels, -24 and -18 dBFS rms (`preamp-check/radio2-lf-left.json`): H2 0.003 to 0.011 % from 32 Hz to 1 kHz, and at 20 Hz 0.005 % at -24 dBFS and 0.09 % at -18 dBFS. The left amp card does not make the low-frequency H2 seen on Disc. The source is the left half of the preamp or the left Disc path before the amp card.

Meter checks on the reworked preamp, card out (UT161E). R4 195.82, R54 195.86 ohm. Finger A4 to A5 46.76 k, A6 to A5 46.88 k. C3 0.5324 mF, C53 0.5296 mF. C1 203.79 nF, C51 208.76 nF, read in circuit with about 46.8 k from one side to ground, so they compare with each other but are not absolute values. R3 and R53 read in circuit with each lead direction after discharging C3 and C53, at 30 s: R3 0.990 M and 197 k, R53 0.582 M and 0.967 M; these depend on the op-amp's input diodes and the charge state, so they do not identify a fault. Joints looked fine. The meter shows no left-channel fault. On this meter RANGE and REL did not work as expected in capacitance mode; re-check with REL off before changing the notes.

The second preamp card has no through-hole parts, so it cannot stand in without building it up. The reworked card goes back in; the left Disc H2 stays open, for a re-measure after the tape card and steel sheet.

The 25 Oct walk's climbs bound the H2 then: at 5.6 mV, 20 Hz, THD+N 0.124 % L and 0.147 % R (`2026-10-25/phono-bench-v2lite-walk/overload-L-20.json`, `overload-R-20.json`). Its 0.28 % response figure at 20 Hz sits on its floor (`response-L.json`, bound "under"). So the left channel's 0.54 % at the same drive is new since 25 Oct or belongs to today's arrangement. Against Quad's 0.1 % line (30 Hz to 10 kHz, `resources/quad_33_specifications.md`) the left channel is about five times over at 32 to 63 Hz; the right is under it. Next: padded lead on each channel (`padded_check.py`), then both SK6 legs together, then one probe on C9's R8-side through-hole, after proving the probe on SK6.

**Resolved by refitting the card.** After the card had been out, metered and refitted: padded lead H2 0.077 / 0.035 / 0.024 % at 32 / 63 / 100 Hz, 5.6 mV (`preamp-check/padded-left.json`); plain lead again 0.070 / 0.025 / 0.017 %, and at 2.8 mV 0.070 / 0.079 / 0.041 / 0.031 % at 20 / 32 / 63 / 100 Hz (`preamp-check/lf-recheck-left-plain-after-reseat.json`). The lead was not the cause. The left response now agrees with the right: against 25 Oct, 1 kHz reference, -0.094 / -0.066 / -0.032 dB at 20 / 32 / 63 Hz left and -0.104 / -0.064 / -0.022 dB right. No part was changed or reflowed, and the card was not cleaned. The exact cause is not isolated: the card was reseated, metered and its capacitors discharged. Re-check H2 at the tape-card and steel-sheet captures.

## Steel sheet fitted

2 mm mild steel under the PSU, Disc shorted through the bench adaptor, volume maximum, Balance centred, SW1 on, lid off, E2x2 both inputs at maximum (`sheet-in/`, read with `hum-tests/hum.py`). No sheet-out capture was taken. The comparison is `hum-tests/work/baseline/hum-sw1on-moved.json`, 26 Oct, lid on, before the amp and preamp reworks, whose level change is about 4.1 dB.

| Line | Now L / R (uV) | 26 Oct L / R (uV) | Change net of 4.1 dB, L / R (dB) |
|---|---|---|---|
| 50 Hz | 43.2 / 90.0 | 121.3 / 358.9 | -4.9 / -7.9 |
| 150 Hz | 28.3 / 53.5 | 82.6 / 236.0 | -5.2 / -8.8 |
| 250 Hz | 6.7 / 12.4 | 13.0 / 42.2 | -1.6 / -6.6 |
| 350 Hz | 8.9 / 15.4 | 24.9 / 72.3 | -4.8 / -9.4 |

## Tape-card filter fitted (14 ohm, 1000 uF)

Streamer boots and advertises Quad33 on the network with the filter fitted. Both captures SW1 on, nothing playing, shorting plugs in the bench adaptor, lid off, E2x2 both inputs at maximum. The resistor cannot be metered with the card fitted. The P30 and A figures stop at 12 kHz (the capture is decimated to 24 kHz).

| Disc, volume maximum, re 5.6 mV (`tape-card-disc/`) | Left | Right |
|---|---|---|
| Quad's weighting, before the filter | 72.0 dB | 76.2 dB |
| Quad's weighting, now | 85.8 dB | 82.5 dB |
| A-weighted, now | 84.8 dB | 80.8 dB |
| Unweighted, now | 70.4 dB | 65.6 dB |
| 50 Hz | 42.2 uV | 85.7 uV |

| Radio 2, volume minimum (`tape-card-radio2/`) | Left | Right | Interface floor | Predicted (10 ohm + 1 mF) |
|---|---|---|---|---|
| Broadband A (dBFS) | -74.0 | -73.7 | -73.4 / -73.1 | -72.2 / -73.0 |
| Density at 1 kHz (dBFS/rtHz) | -115.2 | -115.5 | | -112.3 / -115.2 |

## Disc distortion at 0.5 V, tape card and sheet fitted

Plain lead, volume maximum, Cancel pressed, SW1 on, E2x2 IN1 at minimum (`preamp-check/half-volt-left.json`, `half-volt-right.json`; the 5 and 10 kHz left figures re-read with H2 at 10 kHz included). THD, H2 to H5 below 21 kHz, against Quad's 0.02 %.

| Hz | 32 | 63 | 100 | 200 | 500 | 1k | 2k | 5k | 10k |
|---|---|---|---|---|---|---|---|---|---|
| Left (%) | 0.068 | 0.042 | 0.022 | 0.020 | 0.011 | 0.009 | 0.005 | 0.005 | 0.005 |
| Right (%) | 0.058 | 0.040 | 0.044 | 0.028 | 0.022 | 0.015 | 0.008 | 0.004 | 0.004 |

Nearly all H2. Quad's 0.1 % line is met at these points. Source not located; Radio 2 at a higher output reads 0.003 to 0.011 % on the left, so the amp card and the interface's input are not the source.

## Streamer silence, cleared 31 Oct

AirPlay connected but played silently through the Fosi with Radio 2 selected and shorting plugs in the bench adaptor. Taking the shorting plug out cured it (George). The stream joins the selected source path, so Radio 2 has to be left empty for streaming. A short across it silences the stream. The streamer and the tape-card filter play with the filter fitted.

Hum heard through the Fosi with the turntable connected has not been measured. Every figure above has Disc shorted at the bench adaptor.

Listening split, 31 Oct (George, by ear): with Disc shorted at the adaptor the hum is still present but less extreme than with the turntable connected. Not yet captured.

## Disc hum through the Fosi, by ear, 31 Oct

Shorting plug in Disc, Fosi and speakers connected (George). Left speaker: hum first audible at 6 of 10 on the volume. Full volume: audible from the other side of the room. Radio 2 with its socket empty: no hum at any volume. Shorted against the turntable connected: little change, worse on the right.

The Disc figures above were captured with SK6 feeding the E2x2 and no Fosi connected. Scaled through the Fosi (+26 dB) and the Diamond IV (86 dB/W/m), no line up to 750 Hz reaches the ISO 226 hearing threshold at 1 m: nearest are R 150 Hz (17.5 dB SPL against about 19) and R 350 Hz (6.9 against about 7.5). Open question: what the connected Fosi adds on Disc. First test: a croc bond from the Fosi's RCA shell to a Quad rear-panel chassis screw.

Moving the shorting plug changes the hum in jumps, position matters, and twisting it makes the hum worse (George, 31 Oct, by ear). This is a contact in the shorted Disc connection: the plug, the adaptor or the Disc socket. Earlier captures through the same adaptor may carry it. Next: clean those contacts, listen again, then a DIN plug wired as a short (spare NYS322G, pins 3 and 5 to pin 2) if the jumps remain, which takes the adaptor and RCA contacts out.

All cards and the relevant sockets cleaned (George, 31 Oct): possibly a little better by ear, steady hum remains. The Fosi pre-out is a 3.5 mm jack. The bench adaptor and its shorting plugs are not in the listening path, where the Thorens lead's 5-pin DIN goes straight into Disc (`listening-chain.md` section 10.4), so jumps seen on the plug may belong to the adaptor alone. Next capture: the Thorens lead in Disc, E2x2 on the pre-out through a 3.5 mm stereo to 2 x RCA lead and the two PSG08644 adaptors.
