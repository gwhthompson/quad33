# DAC wake after a cold switch-on, E2x2 recording (30 Sep 2026)

This recording times the streamer DAC's wake after a cold mains switch-on. It is the input to final-v14's mute length (R_MT 5.1 M, a 6.0 s mute), whose pass line is every wake under about 4.5 s.

**Result:** the DAC wakes 2.82 to 2.83 s after the switch-on thump in all 40 takes: before the change 2.821 to 2.834 s (median 2.825), after it 2.820 to 2.828 s (median 2.821). No take comes near 4.5 s, so the 6.0 s mute has about 3.2 s in hand. Each take has exactly one event after the thump settles, about 0.9 V peak, identical on L and R, and its shape matches the DAC-only event in `../c30-change/c30_apply_softreboot`. All 10 before takes have two sharp edges, 24 ms apart; all 30 after takes have a third, about 52 ms after the first: `-C 30` let the I2S driver's install start the clocks briefly (Espressif: `i2s_driver_install` starts I2S) before squeezelite stopped them (`output_i2s.c:417`), so the DAC also woke at boot, and again at the first stream. Method: `scripts/measure/events.py` (hum removal by 50 Hz phase median, 300 Hz zero-phase low-pass, 15 mV detection, onset walked back to 1 mV, timed from the thump's first sample; 23 tests). Its onsets read about 3 ms early, because the low-pass rings ahead of the step; an independent re-derivation (one-cycle comb, no low-pass) gives 2.824 to 2.837 s before and 2.823 to 2.831 s after, and finds no other event above 10 mV in any take. A contact burst 79 to 83 ms before the thump shows in 24 of the 40 takes and is not the reference; in six takes the harness's rough `thump_L_s` column caught that burst instead.

**Conditions:**
- As-built V5 cards. Fosi unplugged. Lid on.
- Quad on Radio 2 with its socket empty, Cancel pressed, volume fully up; the Disc socket empty; streamer digital switch on.
- Output socket L into E2x2 input 1 and R into input 2, through the DIN-to-RCA lead and TS adaptors. Gain knobs at minimum (0 dBFS = 12.37 V rms), no buttons pressed, 96 kHz, 32-bit float.
- Every event switched at the wall by a Tapo P110M smart plug, driven by `scripts/measure/switch_takes.py`: plug off, the capture starts 10 s later, the plug switches on 10 s into the 40 s capture. Cuts at least 60 s apart.
- Every capture opens with an E2x2 stream-start transient of up to 34 mV that is gone by 0.5 s, so baselines start at 1 s.

| File | Event |
|---|---|
| before_01 to before_10 | cold switch-on, streamer `autoexec1` with `-C 30`, 14:33 to 14:43 |
| after_01 to after_30 | cold switch-on, `-C 30` removed (`../c30-change/`), 14:46 to 15:16 |
| takes.csv | per take: status, the plug's timing marks (host clock, approximate), where the thump landed (rough), peaks, and the streamer's reset reason and reboot counter; every take reads power-on, counter 0 |
| streamer_messages.jsonl | the streamer's `/messages.json` read after each take |
| cuts.log | the time of every mains cut, 40 in all |

**Storage:** each `.wav` has a lossless WavPack copy (`.wv`) beside it; only the `.wv` files are in git. `ffmpeg -i take.wv -c:a pcm_f32le take.wav` restores a take with bit-identical samples.

Only this README and `takes.csv` are published. The audio takes, `streamer_messages.jsonl`, `cuts.log`, the `../c30-change/` recordings and the `scripts/measure/` tools are not.
