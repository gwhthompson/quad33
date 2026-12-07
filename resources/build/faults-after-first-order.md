# Faults found after the first order

This table lists every fault found in the unit as built, in its streamer's firmware or in its design records between the first board order on 25 Aug 2026 and 7 Dec 2026, with where each came from, what found it and what was done. "Description" means something the design was told about the Quad that was wrong or missing; "Design" means an error in the new cards or in their models; "Build" means fabrication, assembly, a damaged part or the streamer's firmware as flashed, upstream code included.

| Found | Fault | Came from | Found by | What was done |
|---|---|---|---|---|
| 26 Aug | The assembly files gave no polarity mark on eight of the nine parts the factory asked about, so the factory held the assembly to ask. | Design | The factory | I answered the same day, and the second order's amplifier card carries pin-1 dots. |
| 3 Sep | The 470 µF capacitor chosen in August for the preamplifier card stood 20 mm tall, and the chassis leaves 16 mm above that card. | Design | My measurement of the chassis | The order was changed on 4 Sep to a Panasonic part 12.5 mm tall. |
| 4 Sep | The PSU card's mains input header, with its plug mated, stood taller than the space above the PSU board. | Design | Review by the model, against the heights I measured | I left the header off and soldered the mains wires straight to the board. |
| 11 Sep | The streamer played about 11 dB quieter than records, because its level was set by matching digital full scale, a peak, to the cartridge's average level; a review before the order had raised it and then downgraded it. | Design | My ear, in use | Six resistors on the tape card were changed on 15 Sep; every check reading came in within its window and the level improved by ear. |
| 14 Sep | The spare tape adaptor card had a 22 mΩ short from its 15 V input to ground at the buck module U2. | Build | My bench supply, which folded back on first power | The spare is set aside and is not to be powered until its input ferrite is removed or U2 is replaced; the card in service is unaffected. |
| 14 Sep | Spotify showed a track playing but made no sound, because my build of the streamer firmware carried no Spotify client credentials. | Build | My ear, in use | The firmware was rebuilt with my own credentials the same day. |
| 14 Sep | Spotify stopped after about five seconds, because the upstream code that hands audio to the output split a sample when the buffer was nearly full. | Build | My ear, in use | Fixed in the next image and verified the same evening. |
| 15 Sep | Picking the unit in the Spotify app set the app's volume slider to zero every time. | Build | My ear, in use | Fixed in the next image the same day. |
| 15 Sep | The streamer went dead after a Spotify connect until I switched it off and on. The firmware's configuration halts on a crash instead of restarting, which would look like this, but the cause stays open. | Build | Me, in use | The next image restarts on a crash and records why it restarted. |
| 15 Sep | A second Spotify user could not take the player over; the app sat on "connecting". | Build | Another listener, in use | Fixed in the image flashed on 16 Sep, and working in use by 19 Sep. |
| 19 Sep | A Spotify playlist played to its end left AirPlay locked out, because the upstream code had no handler for Spotify's stop. | Build | Me, in use | Fixed in the image flashed on 19 Sep. |
| 19 Sep | A Spotify play during AirPlay was refused while the app showed it playing. | Build | Me, in use | The image flashed the same evening lets the newest deliberate pick take the player. |
| 21 Sep | A design record's distortion figure for the preamplifier was a noise figure at a wrongly stated level. | Design | Review by the model, with ngspice and a separately written analytic model | The record was corrected by an amendment the same day. |
| 25 Sep | Quad's filter board earths its 4.7 k resistors R15 and R16, but [the traced circuit](../../simulation/original/TONE.cir) shows no earth and Quad's drawing shows it on the right channel only, so the new cards were designed for a lighter load and the bass came out 1.94 dB low at 40 Hz. | Description | Phono-bench measurement in the unit | A second amplifier card, designed and checked against the whole chain to the output socket, came within [0.21 dB of the record curve](../../README.md#how-it-is-checked) from 30 Hz to 20 kHz on 25 Oct. |
| 25 Sep | The tape card's 0.47 µF coupling capacitor was sized against its 1 M bias resistor alone, though it drives the 50 k volume control, which added a second bass corner near 14 Hz. | Design | Phono-bench measurement in the unit | The second amplifier card was designed with that capacitor in its model; the capacitor stayed. |
| 25 Sep | The cards thumped at every switch-off, moving the woofer about 1.9 mm. | Design | My recordings and meter at the output socket | The second amplifier card has a solid-state output mute. |
| 25 Sep | The new cards had dropped the original's peaked subsonic filter without comparing warp rejection, so correcting the bass would have left warp rejection 6 to 9 dB worse than the original's. | Design | Simulation | The second amplifier card was designed to beat the original's warp rejection at 5 and 10 Hz by at least 3 dB. |
| 25 Sep | Disc overloaded at 50 mV instead of the 109 mV modelled, because the streamer's DAC output, undriven when idle, clamps the tape card's input; the 15 Sep level change had lowered that onset by 4.9 dB, as its study modelled only a driven DAC. | Design | Phono-bench measurement in the unit, explained by simulation | On 30 Sep the firmware setting that let the DAC sleep was removed, so the DAC stays driven while the streamer switch is on. |
| 30 Sep | The preamplifier card overloaded on Disc at 109 mV against Quad's 120 mV, because the earlier check had judged the first stage alone. | Design | Simulation | The preamplifier's R4 and R54 went from 165 to 196 ohm on 30 Oct, which gives 125.9 mV in the model. |
| 30 Sep | AirPlay put spikes of about 1 V into the audio every 7.98 ms, because the upstream receiver truncated large packets. | Build | The model's unattended measurement at the output socket | Fixed in the image flashed on 30 Sep, with 0 decode errors in seven sessions. |
| 30 Sep | AirPlay leaves an 11 ms silence every 44 to 172 seconds, as the upstream drift corrector jumps the whole timing error at once; on 20 Oct the board's I2S clock was found to run 27.8 ppm fast. | Build | The model's unattended measurement | Open; a fix is planned. |
| 1 Oct | Loud AirPlay music had decode errors, because the decryption buffer sat in external RAM where the AES hardware corrupted it. | Build | The model's unattended measurement | Fixed in the image flashed on 1 Oct, with 0 corrupted frames in two sessions of about 68,000. |
| 1 Oct | On 42 % of boots the streamer joined a Wi-Fi access point 13 to 20 dB weaker than the nearest, and AirPlay then played as silence. | Build | The model's unattended measurement | Fixed in the image flashed on 1 Oct, which joined the strongest access point on 20 of 20 boots. |
| 1 Oct | After a Wi-Fi dropout the streamer stayed in its setup mode until switched off and on. | Build | Review by the model | Fixed in an image built and tested on 2 Oct. |
| 1 Oct | A telnet connection that ended in an error fed memory into the console as typed commands, in test runs only. | Build | The model's unattended measurement | The fix is in upstream's code and in the image flashed on 20 Oct. |
| 2 Oct | A failed connect to Spotify's server after an AirPlay take-over restarted the board, twice in four picks. | Build | The model's unattended measurement | Upstream's retry, in the image flashed on 20 Oct, covers it. |
| 2 Oct | AirPlay resumed after a pause of 6 to 11 seconds loses about 2 seconds of music. | Build | The model's unattended measurement | Open; a fix is planned. |
| 2 Oct | A Spotify play of bare track links restarts the board. | Build | The model's unattended measurement | Open; a fix is planned. Plays from an album or playlist are unaffected. |
| 20 Oct | A lost Spotify login reply or a failed token request restarts the board. | Build | The model's unattended measurement | Open; a fix is planned. |
| 20 Oct | Three kinds of Spotify start leave the output silent or idle: a first track that cannot be opened or loaded, and a seek in the first 1.5 seconds. | Build | The model's unattended measurement | Open; a fix is planned. |
| 20 Oct | A crash in one class of firmware task leaves the board dead for up to about 89 seconds before it restarts. | Build | The model's unattended measurement | Open; a fix is planned. |
| 25 Oct | The second amplifier card's mute photorelay K52 made third-harmonic distortion of 0.048 %, which its model, holding the relay as a linear 60 MΩ when off, did not predict. | Design | Phono-bench measurement in the unit, confirmed by lifting K52 on one card | On 30 Oct K52 was replaced by 2.2 k and 220 ohm on both cards, and H3 fell to [0.00021 / 0.00031 %](measurements/2026-10-30/README.md). |
| 25 Oct | Streamer noise reached the output through the cards' shared 0 V, on Disc through the preamplifier card since September and on every input through the second amplifier card, and the model of the cards had missed both paths. | Design | Phono-bench measurement in the unit | On 30 Oct a 14 ohm and 1000 µF filter went into the tape card's supply, and Disc signal-to-noise on Quad's weighting rose from 72.0 / 76.2 to 85.8 / 82.5 dB. |
| 25 Oct | The noise model held the preamplifier card's virtual-ground reference ideal, though nothing decouples it since a capacitor was deleted from the design. | Design | Simulation, after the measurement | No rework; it waits on a bench test. |
| 28 Oct | The power transformer's field induced hum in the wires behind the Disc socket, directly under the transformer; the route of the Disc wiring was recorded nowhere, and the distance the design used came from a factory illustration. | Description | My coil probe | On 30 Oct a 2 mm mild steel sheet went under the PSU, and the 50 Hz hum fell [4.9 / 7.9 dB](measurements/2026-10-30/README.md) net of a 4.1 dB level change. |
| 29 Oct | The chassis records and the hum model placed the preamplifier on the wrong side of the PSU cage, gave the cage a top, and held the PSU board on bosses in the chassis instead of in the cage's removable floor. | Description | My photographs of the chassis | The chassis record was corrected the same day and the hum model re-scored. |
| 30 Oct | After the preamplifier rework the left Disc channel showed 0.2 to 0.5 % second harmonic from 20 to 100 Hz; the meter showed no fault in that channel and the exact cause is not isolated. | Not established | My measurement in the unit | Refitting the card cleared it. |
| 1 Nov | The streamer stuttered audibly on Spotify. | Build | My ear, in use | Open; a standing capture has run since 16 Nov and a fix for the candidate causes is planned. |
| 13 Nov | Spotify went silent and stayed silent until I switched the unit off and on. | Build | My ear, in use | Open; a standing capture has run since 16 Nov and a fix for the candidate causes is planned. |
| 16 Nov | Any other Spotify device announcing itself as active stops the music and logs the unit out. | Build | The model's reading of the streamer's log | Open; a fix is planned. |
| 16 Nov | A Spotify load with no tracks is dropped with no reply, so the first sound came 47 seconds after the first pick. | Build | The model's reading of the streamer's log | Open; a fix is planned. |

## Counts

By where the fault came from, of 41:

- Description: 3
- Design: 13
- Build: 24
- Not established: 1

By what found it, of 41:

- Me or another listener, in the finished unit: 21 (by ear in use 10, phono-bench 5, other measurement 6)
- The model's unattended measurement, or its reading of the streamer's log: 13
- Simulation: 3
- Review by the model: 3
- The factory: 1
- A design-rule or fabrication gate: 0
