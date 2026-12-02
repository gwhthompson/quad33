# Chassis loom buzz-out — Quad 33 card-cage sockets (serial 6264)

> **Note, 2 December 2026.** This record was written for the first cards, whose amplifier card
> terminated A5, A6 and A7 on the card, so the amplifier flags in §6 and the inert Bass, Treble and
> Balance describe those cards, as do the `amplifier.circuit.tsx` line numbers it cites. The second
> amplifier cards drive the tone controls' network again: U1A's output goes out on A5 into the
> chassis Bass, Treble and Balance network, comes back on A6 to the inverting tone stage U2, and
> U2's feedback returns on A7. The loom readings are of the chassis alone, with every card out, so
> they stand for both. The power-on procedure, the PSU loom installation notes, Quad's service
> documents and the ADRs it cites are not published.

**Purpose.** Verify the 57-year-old chassis wiring against `TONE.cir` **before** any V5 card is
inserted. This is the step named in `power-on-procedure.md` §1d — the only step in the project that
validates the traced deck against the physical chassis. Every other check downstream assumes the
loom matches the trace.

**Scope.** All 46 edge fingers of the four card-cage socket types: preamplifier (M12019, 8),
amplifier (M12017, 7 — two identical sockets), tape adapter (M12027, 17), disc adapter (M12021, 14).
Counting one amplifier socket: 8 + 7 + 17 + 14 = 46. Run the amplifier table **twice**, once per bay.

**Result of the desk work: 43 of the 46 fingers have a destination and an expected reading fixed
from the sources; 3 are UNRESOLVED (§7); 16 are FLAGGED because the V5 board's net differs from the
original pin function (§6).** Read §6 and §7 before you start, or you will chase four correct
readings as faults.

---

> **Verification (Claude, 2026-09-06, against `TONE.cir` directly):** preamp↔disc pin map (X6/X4 instance
> lines 253–256) — all eight preamp pins confirmed; **Note P1 confirmed**: the original disc card's
> `R_SHORT1 1 2` (TONE.cir:3) is the only path from the HT bus (`_net30`) to preamp pin 8 (`_net51`), and
> the V5 disc card reproduces it (measured 0.1 Ω A1↔A2 on 2026-09-06). Amp bass triangle values confirmed
> (R3/R4 5.6 k, RV4 47 k, wiper = pin 6: TONE.cir:199,218,205). Tape chassis-0 V set (pins 2/5/10/12/15)
> and pin 7 unconnected confirmed (TONE.cir:251–252); U4's chassis 1 MΩ basis confirmed (R1/R2, lines
> 242/247). Caveat: the "A6 ↔ treble wiper 560 Ω" row depends on the Cancel switch position the export
> captured (`X_CANCEL2 … pos=1`, TONE.cir:213) — treat it as optional, not pass/fail.

> **RUN 2026-09-06 (George, lid off, all cards out, original readings in the session log) — LOOM PASSES.**
> All 46 pins reached the traced destination; every isolation pair open; channel identity consistent
> end-to-end (front bay → Output "L" pin, rear bay → "R"; Disc DIN A6→"L"/A11→"R"; Tape Record A16→"L"/
> A1→"R"; Tape Replay A9→"L"/A8→"R" — the rear-panel sockets carry printed L/R labels, which settles
> **U1 and U3** without pin numbers). No loom fault found. **Corrections to the expectations below,
> learned from the readings:**
> - Amp A1 ↔ tape A13/A4 at full volume reads **~20 Ω** (pot end resistance + Tape + Stereo contacts), not ≈0.
> - "OL to the other bay's A1" is WRONG: both wipers sit at their track tops and both track bottoms are
>   0 V, so left-A1 ↔ right-A1 (and A1 ↔ the other channel's tape pin) reads **~110 kΩ** (2 × 50 k ±20 %).
> - Amp A3↔A4 reads the filter board's **4.6 kΩ shunt** (R15/R16 to 0 V), not OL; A4↔A5 reads **~3 MΩ**
>   through the tone network's megohm resistors, not OL. Symmetry between bays (±5 %) is the criterion.
> - A4 → Output pin, Cancel pressed: **0.5–0.8 Ω**. Filter engaged: the tapped-coil winding resistance
>   at the three frequency positions, **~250 / ~160 / ~100 Ω**, left and right matched within 4 %.
>   (A first reading of 8.7 Ω vs 0.4 Ω between channels was a dirty filter-button contact that
>   cleared on cycling — DeoxIT the pushbuttons.) The slope pot is a shunt and never shows at DC.
> - A5↔A7 = **60.0 / 60.4 kΩ** (47 k pot at +5 %). (A5↔A6)+(A6↔A7) exceeds A5↔A7 by 2 × the wiper
>   contact resistance (1–2 kΩ on these pots) — normal; not "must equal".
> - **U4 must be read with Tape PRESSED** (Tape released puts the 50 k volume track from A13/A4 to 0 V
>   and masks the 1 MΩ). Result: **not recorded this run** — still open.
> - Output "P" pin ↔ chassis: OL (recorded).

## 0. Method

**State the rig must be in before the first probe touches anything:**

1. **Mains lead unplugged at the wall.** The rear "Mains Out" tags and the switched mains wiring
   are at 230 V whenever it is plugged in, and the reservoir capacitors hold their charge after it
   is unplugged until they are discharged (step 3).
2. **Lid off. ALL FIVE plug-in cards OUT** — preamp, both amplifiers, tape adapter, disc adapter.
   Every reading below is a property of the **chassis alone**. With a card in, the card's own copper
   creates paths that will make a good loom look faulty and a faulty loom look good.
3. **Discharge the original PSU board if it is still fitted.** C500/C501 are 640 µF and C502 is
   400 µF (supplement, M.12032 list). They store charge. Bleed them across a resistor and confirm
   < 1 V before probing. The V5 board has no such reservoir on the chassis side, but the V5 board is
   not in the unit yet at this stage.
4. **Disconnect the HT loom wire from the original PSU board (old tag 4)** before buzzing the HT
   bus. Left connected, the meter charges ~1.7 mF through the bus and you get a rising ramp, not a
   clean 0 Ω. Tag 3 = 0 V, tag 4 = HT, tag 5 = the DC-switching output to the Output socket pin 4
   (`TONE.cir:274-275`; `psu-loom-install.md` §1a reading 1, §4).
5. **Meter on ohms, not diode/beep alone.** You need the *value*, not just a tone: several rows
   below expect kΩ, and the tone range on most meters latches under ~50 Ω and will call a 5.6 kΩ
   tone-network path "open" and a 30 Ω coil "short".
6. **Clean the sockets first** (`power-on-procedure.md` §1d): contact cleaner, a few insertion
   cycles with a scrap card. A dirty dual-wipe socket reads open and wastes an afternoon.

**Control positions.** Several rows are switch- and knob-dependent. Unless a row says otherwise:

| Control | Position for the sweep |
|---|---|
| Input selector | **Disc** |
| Stereo / ←Mon / Mon→ | **Stereo** pressed |
| Tape | **released** |
| Cancel | **released** (tone + filter in circuit) |
| Volume | **fully clockwise** (maximum) |
| Bass / Treble / Balance / Slope | centred, and note where they are |

Rows that need a different position say so in their own cell.

**How to count fingers.** Count from the keying slit, not from an end — the slit is the only
unambiguous landmark and it is not centred on three of the four sockets
(`boards/tscircuit/outlines.ts:12-15`):

| Socket | Pins | Keying slit sits between |
|---|---|---|
| Preamplifier M12019 | 8 | **A4 and A5** (4 pins each side) |
| Amplifier M12017 | 7 | **A4 and A5** (4 left, 3 right) |
| Tape adapter M12027 | 17 | **A8 and A9** (8 left, 9 right) |
| Disc adapter M12021 | 14 | **A7 and A8** (7 each side) |

**Channel identity.** The service documents settle it without a meter: *"Throughout the unit the
left-hand channel components are those nearest the front panel except for the filter coils where
the order is reversed."* (supplement p. 3; service manual p. 2). So the amplifier bay **nearest the
front panel is the left channel**. The tape-socket rows below give an independent electrical
confirmation of the same thing — run both and require them to agree.

---

## 0a. Chassis reference points used in the "probe the other end at" column

| Name used below | What it physically is | Source |
|---|---|---|
| **chassis 0 V** | `TONE.cir` node `0`. Original PSU board **tag 3** is the distribution point; every `0` pin on drawing M.12065 carries its own chassis-earth glyph, so any chassis solder tag works | `TONE.cir:274-275`; `psu-loom-install.md` §1a reading 1; `tape-adapter.circuit.tsx:337-341` |
| **HT bus** | The single node `_net30`: original PSU **tag 4** wire, both amp sockets' A2, tape A17, disc A2 | `TONE.cir:224,226,252,254,275` |
| **SK1** | Disc input DIN, rear panel | `TONE.cir:254` |
| **SK3** | Radio 2 input DIN, rear panel | `TONE.cir:262,267` |
| **SK4** | **Tape Record** DIN — pins 1 and 4 are the record feeds | supplement p. 3; `TONE.cir:252` |
| **SK5** | **Tape Replay** DIN — its pins 3 and 5 are wired in parallel with SK4's pins 3 and 5 | supplement p. 3 ("wired in parallel … for convenience when a single record/replay lead is used") |
| **SK6** | Output DIN, 4-pin: pins **1 and 3 live**, pin 2 earth, **pin 4** the DC switching supply | manual p. 4 ("touch the live pins (1 and 3)"), manual p. 2 (pin 4 DC supply) |
| **RV1/RV2** | Volume, dual **50 k + 50 k** (Plessey EC2S) | supplement, "Quad 33 General, Fig. 3" |
| **RV3/RV6** | Treble, dual **10 k + 10 k** | same |
| **RV4/RV7** | Bass, dual **47 k + 47 k** | same |
| **RV5** | Balance, **1 k**, wiper grounded | same; `TONE.cir:204` |
| **RV8/RV9** | Filter slope, dual **25 k + 25 k** | same (`TONE.cir` models them as 22 k — see UNRESOLVED U6) |
| **Filter board M12029** | Fixed (non-plug-in) board carrying the Baxandall network and the filter coils. It stays in the chassis during this sweep, so its components are part of "the chassis" here | supplement contents list ("five in the control unit are plug-in modules"); `power-on-procedure.md` §1f |

DIN pin convention used throughout: **pin 2 = earth, pin 3 = left, pin 5 = right** (post serial
1225; supplement p. 9 Modifications item 1, read as the negative — 6264 > 1225). See **U1** for the
one place `TONE.cir` disagrees with this.

---

## 1. Preamplifier socket — M12019, 8 pins

**The single most useful fact about this socket: seven of its eight fingers go to the disc-adapter
socket and nowhere else, and the eighth goes to chassis 0 V.** No preamp finger touches the HT bus,
the volume pots, the tape socket or any rear DIN socket. Verified by exhaustive fan-out of
`TONE.cir` (`X6` at line 256; every net two-terminal against `X4` at line 254).

| Pin | V5 board net | Original function (M12019) | Probe the other end at | Expect | Isolation notes | Source |
|---|---|---|---|---|---|---|
| A1 | `CH2_OUT` | pin 1 — channel-2 output through C306 .33 µF | **Disc socket A13** | **0 Ω** | OL to A2 and to every other preamp pin, to chassis 0 V and to the HT bus | `TONE.cir:253-256` (`_net58`); `preamplifier.circuit.tsx:1512` |
| A2 | `CH1_OUT` | pin 2 — channel-1 output through C305 .33 µF | **Disc socket A4** | **0 Ω** | OL to A1 and A3 | `TONE.cir:253-256` (`_net53`); `preamplifier.circuit.tsx:1512` |
| A3 | **NC** | pin 3 — channel-1 feedback shunt-arm return, C301 100 µF. The disc card's plug-in network set the gain through this leg | **Disc socket A8** | **0 Ω** | OL to A2 and A4 | `TONE.cir:253-256` (`_net55`); `preamplifier.circuit.tsx:1503-1509` |
| A4 | `CH1_IN` | pin 4 — channel-1 input | **Disc socket A7** | **0 Ω** | OL to A3 and A5 | `TONE.cir:253-256` (`_net54`); `preamplifier.circuit.tsx:1513` |
| A5 | `GND` | pin 5 — 0 V (the card's only ground finger) | **chassis 0 V** | **0 Ω** | OL to A4 and A6 | `TONE.cir:256`; `outlines.ts:14`; `psu-loom-install.md` §4b |
| A6 | `CH2_IN` | pin 6 — channel-2 input | **Disc socket A10** | **0 Ω** | OL to A5 and A7 | `TONE.cir:253-256` (`_net57`); `preamplifier.circuit.tsx:1514` |
| A7 | **NC** | pin 7 — channel-2 feedback shunt-arm return, C302 100 µF | **Disc socket A9** | **0 Ω** | OL to A6 and A8 | `TONE.cir:253-256` (`_net56`) |
| A8 | `HT` | pin 8 — preamp HT **fed through the disc card**, not from the bus (see note P1) | **Disc socket A1** | **0 Ω**; and **OL to the HT bus** | OL to A7 | `TONE.cir:253-256` (`_net51`); `disc-adapter.circuit.tsx:242-243` |

**Note P1 — the preamp HT trap.** The preamp's HT does **not** come off the chassis HT bus. It
arrives at disc socket A2 (bus), crosses the disc card on its A1↔A2 link, leaves at disc socket A1,
and only then reaches preamp A8. With the disc card out, **preamp A8 must read OL to the HT bus** —
that is correct, not a fault. It also means `power-on-procedure.md` §1e's HT-reaches-only-the-HT-
finger sweep is only meaningful with the disc card seated. Flag this in that procedure when you run it.

**Legitimately linked neighbours on this socket: none.** Every adjacent pair must read OL.

---

## 2. Amplifier sockets — M12017, 7 pins — **run this table twice, once per bay**

The two amplifier boards are identical and interchangeable (supplement p. 3), and so are their
sockets. Identify the bays first: **front-panel-nearest = left channel** (supplement p. 3). Write
"L" and "R" on a piece of tape and stick it on the cage before you start.

⚠ **A5, A6 and A7 are the biggest divergence in the whole loom.** On the original they are the three
Baxandall tone-network terminals running out to the filter board and the front-panel bass/treble
pots. On the V5 board they are **terminated in 100 Ω to VGND** (`amplifier.circuit.tsx:399-427`,
ADR-008). The chassis wires still land on them. See **FLAG A1** below.

| Pin | V5 board net | Original function (M12017) | Probe the other end at | Expect | Isolation notes | Source |
|---|---|---|---|---|---|---|
| A1 | `C1.pin1` (input coupling) | pin 1 — signal in from the volume-pot wiper, through C400 .068 µF | **Volume pot RV1/RV2 wiper tag** of this channel's section | **0 Ω** | OL to A2; **~110 kΩ** to the other bay's A1 (two volume tracks via 0 V — corrected 2026-09-06) | `TONE.cir:223-226,241,246` (`_net29`/`_net31` = pot wipers); `amplifier.circuit.tsx:328` |
| A2 | `HT` | pin 2 — HT | **HT bus** (old PSU tag 4) | **0 Ω**; also 0 Ω to the other bay's A2, tape A17, disc A2 | OL to A1 and A3 | `TONE.cir:224,226` (`_net30`); `psu-loom-install.md` §4b |
| A3 | `GND` | pin 3 — 0 V | **chassis 0 V** | **0 Ω** | OL to A2 and A4 | `TONE.cir:224,226`; `psu-loom-install.md` §4b |
| A4 | `C2.pin2` (output coupling) | pin 4 — board output through C407 2.2 µF, on through the filter board to the Output socket | **SK6 pin 1 or pin 3** (this channel's live pin) | ≈ **0 Ω** with **Cancel pressed** — see note A2 | OL to A3; OL to A5 | `TONE.cir:223-226` (`SK6_1`/`SK6_3`); manual p. 5 |
| A5 | `R1.pin1` → 100 Ω → VGND | pin 5 — tone network: filter-board R3/R10 **5.6 kΩ** to one end of the bass pot; also C1/C9 33 nF to the treble pot (DC-blocked) | **Bass pot RV4/RV7 outer tag** — the one that is *not* A7's | **5.6 kΩ ±5 %** | **NOT OL to A6 or A7** — see note A1 | `TONE.cir:218` (R3); supplement, Filter Board M.12029 list (R3/R4 5·6K) |
| A6 | `R2.pin1` → 100 Ω → VGND | pin 6 — bass pot **wiper**; also the treble wiper through R6/R14 **560 Ω** and the Cancel contact; R7/R12 1 MΩ to the treble pot end | **Bass pot RV4/RV7 wiper tag** | **0 Ω** | not OL to A5 or A7 | `TONE.cir:199` (`X_RV4` wiper `_net5`); supplement Filter Board list |
| A7 | `R3.pin1` → 100 Ω → VGND | pin 7 — tone drive from the on-card R411 1.8 k / R412 470 divider: filter-board R4/R11 **5.6 kΩ** to the bass pot's other end, and R8/R9 **100 Ω** into the balance pot through C5/C6 100 µF | **Bass pot RV4/RV7 other outer tag** | **5.6 kΩ ±5 %** | not OL to A5 or A6 | `TONE.cir:201-202` (R4, R8); supplement Filter Board list (R8/R9 = **100 Ω**, see U5) |

**Note A1 — the tone-network triangle (do this with Cancel RELEASED).** A5, A6 and A7 are the three
terminals of one Baxandall bass arm, so they are *deliberately* not isolated from one another:

| Measurement | Expected | Why |
|---|---|---|
| A5 ↔ A7 | **≈ 58.2 kΩ**, and it must **not change** as the bass knob turns | R3 5.6 k + full 47 k track + R4 5.6 k |
| A5 ↔ A6 | 5.6 kΩ … 52.6 kΩ, varying with the bass knob | R3 + the upper part of the track |
| A6 ↔ A7 | 52.6 kΩ … 5.6 kΩ, varying the **opposite** way | R4 + the lower part of the track |
| (A5↔A6) + (A6↔A7) | must equal A5↔A7 at every knob position | one track, one wiper |
| A6 ↔ treble pot wiper | **560 Ω** | filter-board R6/R14 through the Cancel contact |

Pressing **Cancel** is expected to change these — it lifts the bass/treble/filter network
(supplement p. 3, manual p. 3). The exact post-Cancel values are **not derivable**: `TONE.cir`'s
Cancel switches (`X_CANCEL1`…`X_CANCEL6`) have dead throw nodes, one of the known export artefacts.
Record what you see; do not treat a change as a fault.

**Note A2 — A4 to the Output socket is partly UNRESOLVED (U2).** The slope filter on chassis board
M12029 sits **in series in the output path** between the amplifier cards and SK6, and unlike the
tone mesh it **stays fully live under V5** with Cancel as its own chassis-side hard bypass
(ADR-037 Context + Decision 2). Its topology is destroyed in `TONE.cir` — L1/L2, C13/C14 and
RV8/RV9 all export as self-loops on `SK6_1`/`SK6_3`, the tapped-inductor artefact named in
`CLAUDE.md`, and L1/L2 are unvalued on paper — so the exact ohms are not derivable. Measure it in
both states:
- **Cancel PRESSED** (filter bypassed): expect ≈ **0 Ω** A4 → SK6. This is the clean pass/fail.
- **Cancel RELEASED**: expect a low but non-zero reading through the coil's DC winding resistance,
  and possibly a low resistance from A4 to chassis 0 V as well. Neither is a fault by itself.
- **The real test is symmetry:** take all four readings on *both* bays and require each pair to
  match within ~10 %. A mismatch is a filter-board or loom fault; a matched odd value is the design.
  This doubles as the pre-power check that both filter coils are intact — there is no other one.

**Legitimately linked neighbours on this socket: A5/A6/A7 only** (through the bass pot, note A1).
A1↔A2 and A2↔A3 read OL; A3↔A4 reads the 4.6 kΩ filter shunt and A4↔A5 ~3 MΩ through the tone network (corrected 2026-09-06 — bays must match).

---

## 3. Tape adapter socket — M12027, 17 pins

This is the socket where the V5 board diverges most often from the original: the V5 ground set is
`{A1, A2, A5, A7, A8, A9, A15, A16}` while the original's is `{2, 5, 10, 12, 15}`
(`tape-adapter.circuit.tsx:361-363, 382-424`). Five fingers are grounded by the V5 card that the
chassis does **not** ground, and two chassis ground wires now land on V5 no-connects. All of that is
recorded and accepted; none of it changes what the *chassis* must read with the cards out.

| Pin | V5 board net | Original function (M12027) | Probe the other end at | Expect | Isolation notes | Source |
|---|---|---|---|---|---|---|
| A1 | `GND` **(flag)** | `SK4_4` — right-channel **record** output to the Tape Record socket | **SK4 pin 4** | **0 Ω** | **must be OL to chassis 0 V** with cards out; OL to A2 | `TONE.cir:251-252`; supplement p. 3 ("pins 1 and 4 of the Tape Record socket") |
| A2 | `GND` | 0 V | **chassis 0 V** | **0 Ω** | 0 Ω to A5/A10/A12/A15 (same chassis net); OL to A1 and A3 | `TONE.cir:251-252` |
| A3 | `CH2_IN` | right-channel **source input** from the input-selector matrix | **Disc socket A14** (Disc + Stereo selected) | **0 Ω** — see note T2 | OL to A2 and A4 | `TONE.cir:251-252,267` (`_net48` → `X_RADIO2_4`) |
| A4 | `CH2_OUT` | right output to the volume pot, Tape **released** | **right-bay amp socket A1**, volume fully clockwise | **0 Ω** — see note T1 | OL to A3 and A5 | `TONE.cir:248,251-252` (`_net44` → `X_RH_TAPE`) |
| A5 | `GND` | 0 V | **chassis 0 V** | **0 Ω** | same net as A2/A10/A12/A15; OL to A4 and A6 | `TONE.cir:251-252` |
| A6 | `CH2_OUT` strap | right **tape-replay** output at the H/M/L preset level → volume pot, Tape **pressed** | **right-bay amp socket A1**, Tape **pressed**, volume max | **0 Ω** | OL to A5 and A7 | `TONE.cir:248,251-252` (`_net46`); supplement p. 3 (replay level screws) |
| A7 | `GND` **(flag)** | **nothing.** Pin 7 has no on-card connection on M12027 and no chassis wire is traced to it | — | **OL to everything** | OL to A6 and A8 | `tape-adapter.cir` (pin 7 absent from every element); `TONE.cir:251` `_net49` is a one-terminal net |
| A8 | `GND` **(flag)** | `SK5_5` — right **tape-replay input** | **SK5 pin 5**; also **SK4 pin 5** | **0 Ω to both** | **must be OL to chassis 0 V** with cards out; OL to A7 and A9 | `TONE.cir:251-252`; supplement p. 3 (SK4/SK5 pins 3+5 paralleled) |
| A9 | `GND` **(flag)** | `SK5_3` — left tape-replay input | **SK5 pin 3**; also **SK4 pin 3** | **0 Ω to both** | must be OL to chassis 0 V; OL to A8 and A10; **OL to A8** (L vs R) | `TONE.cir:251-252` |
| A10 | **NC** (flag) | 0 V | **chassis 0 V** | **0 Ω** | same net as A2/A5/A12/A15; OL to A9 and A11 | `TONE.cir:251-252`; `tape-adapter.circuit.tsx:424-427` |
| A11 | `CH1_OUT` strap | left **tape-replay** output → volume pot, Tape **pressed** | **left-bay amp socket A1**, Tape **pressed**, volume max | **0 Ω** | OL to A10 and A12 | `TONE.cir:243,251-252` (`_net41` → `X_LH_TAPE`) |
| A12 | **NC** (flag) | 0 V | **chassis 0 V** | **0 Ω** | same net as A2/A5/A10/A15; OL to A11 and A13 | `TONE.cir:251-252` |
| A13 | `CH1_OUT` | left output to the volume pot, Tape **released** | **left-bay amp socket A1**, volume fully clockwise | **0 Ω** — see note T1 | OL to A12 and A14; to 0 V see **U4** | `TONE.cir:242-243,251-252` (`_net39`) |
| A14 | `CH1_IN` | left **source input** from the input-selector matrix | **Disc socket A3** (Disc + Stereo selected) | **0 Ω** — see note T2 | OL to A13 and A15 | `TONE.cir:251-252,262` (`_net50` → `X_RADIO2_1`) |
| A15 | `GND` | 0 V | **chassis 0 V** | **0 Ω** | same net as A2/A5/A10/A12; OL to A14 and A16 | `TONE.cir:251-252` |
| A16 | `GND` **(flag)** | `SK4_1` — left-channel **record** output | **SK4 pin 1** | **0 Ω** | must be OL to chassis 0 V with cards out; OL to A15 and A17 | `TONE.cir:251-252`; supplement p. 3 |
| A17 | `HT` | HT | **HT bus**; also both amp A2 and disc A2 | **0 Ω** | OL to A16 and to every other tape finger | `TONE.cir:251-252` (`_net30`) |

**Note T1 — this is how you prove which amplifier bay is which channel.** With Stereo pressed, Tape
released and the volume fully clockwise, the volume-pot wiper sits at the signal end of its track,
so tape **A13 → left-bay amp A1** and tape **A4 → right-bay amp A1** both read ≈ 0 Ω, and each reads
OL to the *other* bay. This must agree with the front-panel rule (nearest the front = left). **If
the two disagree, stop** — do not resolve it by preference; record both readings as a finding.
At mid-volume expect part of the 50 k track instead of 0 Ω; wiper-to-chassis-0 V is the complement
(≈ 50 kΩ at full volume). `TONE.cir:241-250` (`X_RV1`/`X_RV2`, `X_LH_TAPE`/`X_RH_TAPE`,
`X_LH_STEREO`/`X_RH_STEREO`); supplement "Quad 33 General, Fig. 3" for the 50 k + 50 k value.

**Note T2 — the source-input rows depend on the pushbuttons and on a partly broken trace.** With
Disc **not** selected these lines are shorted to 0 V by the switching: *"Note that inputs not in use
are shorted"* (supplement p. 3), which `TONE.cir` reproduces (`X_DISK_1`…`X_DISK_4`, lines 270-273,
ground both disc output nets in one switch state). Select **Disc + Stereo** for the continuity
reading, and separately confirm that **deselecting Disc grounds tape A14 and A3** — that shorting
behaviour is itself a working-switch check. The `X_MON_L`/`X_MON_R` nodes in `TONE.cir:263-264` are
among the known broken switching-section nodes (`CLAUDE.md` source hierarchy item 1), so treat this
row as *verify*, never *assume*.

**Legitimately linked fingers on this socket: A2, A5, A10, A12, A15** (all chassis 0 V). Every other
adjacent pair must read OL — including **A8↔A9** (right vs left replay) and **A1↔A2** and
**A15↔A16**, where the V5 card will later tie the two together but the chassis must not.

---

## 4. Disc adapter socket — M12021, 14 pins

The disc socket is the hub: it carries the preamp's entire wiring harness (7 wires), the HT feed the
preamp depends on, the cartridge inputs, and the two outputs into the selector matrix. The original
card is a rotatable square; the V5 board reproduces the **M2** edge, which is the orientation
`TONE.cir` traced (`disc-adapter.circuit.tsx:15-25`).

| Pin | V5 board net | Original function (M12021, M2 edge) | Probe the other end at | Expect | Isolation notes | Source |
|---|---|---|---|---|---|---|
| A1 | `HT_DISC` | pin 1 — HT **out to the preamp card** | **Preamp socket A8** | **0 Ω** | **OL to A2 with the cards out** — the 1↔2 link is on the card, not the chassis | `TONE.cir:253-256` (`_net51`); `disc-adapter.circuit.tsx:242-243` |
| A2 | `HT_DISC` | pin 2 — system HT in | **HT bus**; also both amp A2 and tape A17 | **0 Ω** | OL to A1 and A3 | `TONE.cir:253-254` (`_net30`); `psu-loom-install.md` §4b |
| A3 | `L_PREAMP_DA3` | pin 3 — **left** preamp output on to the input-selector matrix (chassis pad DA3) | **Tape socket A14**, Disc + Stereo selected. With Disc **deselected**: **chassis 0 V** | **0 Ω** either way — see note T2 | OL to A2 and A4 | `TONE.cir:253-254,263-273` (`_net52`); `disc-adapter.circuit.tsx:252` |
| A4 | `L_PREAMP_PAD` | pin 4 — receives the preamp's left output (chassis pad PA2) | **Preamp socket A2** | **0 Ω** | OL to A3 and A5 | `TONE.cir:253-256` (`_net53`) |
| A5 | `GND` | pin 5 — 0 V | **chassis 0 V** | **0 Ω** | 0 Ω to A12 (same net); OL to A4 and A6 | `TONE.cir:253-254` |
| A6 | `L_CART` | pin 6 — **left cartridge input** from the Disc DIN | **SK1 pin 3** (left) — see **U1** | **0 Ω** | **OL to A7 with the card out** — the 6↔7 link is on the card | `TONE.cir:253-254` (`SK1_1`); `disc-adapter.circuit.tsx:245-246` |
| A7 | `L_CART` | pin 7 — left on to the preamp input; carries the original R103 68 kΩ cartridge load **on the card** | **Preamp socket A4** | **0 Ω** | OL to A6 and A8 | `TONE.cir:253-256` (`_net54`); supplement M.12021 list (R101-R104 68 K) |
| A8 | **NC** (flag) | pin 8 — left sensitivity/feedback return to preamp pin 3 | **Preamp socket A3** | **0 Ω** | OL to A7 and A9 | `TONE.cir:253-256` (`_net55`); `disc-adapter.circuit.tsx:256-262` |
| A9 | **NC** (flag) | pin 9 — right sensitivity/feedback return to preamp pin 7 | **Preamp socket A7** | **0 Ω** | OL to A8 and A10 | `TONE.cir:253-256` (`_net56`) |
| A10 | `R_CART` | pin 10 — right on to the preamp input | **Preamp socket A6** | **0 Ω** | OL to A9; **OL to A11 with the card out** | `TONE.cir:253-256` (`_net57`) |
| A11 | `R_CART` | pin 11 — **right cartridge input** | **SK1 pin 5** (right) — see **U1** | **0 Ω** | OL to A10 and A12 | `TONE.cir:253-254` (`SK1_3`) |
| A12 | `GND` | pin 12 — 0 V | **chassis 0 V** | **0 Ω** | 0 Ω to A5; OL to A11 and A13 | `TONE.cir:253-254` |
| A13 | `R_PREAMP_PAD` | pin 13 — receives the preamp's right output (chassis pad PA1) | **Preamp socket A1** | **0 Ω** | OL to A12 and A14 | `TONE.cir:253-256` (`_net58`) |
| A14 | `R_PREAMP_DA14` | pin 14 — **right** preamp output on to the matrix (chassis pad DA14) | **Tape socket A3**, Disc + Stereo. Disc deselected: **chassis 0 V** | **0 Ω** either way — note T2 | OL to A13 | `TONE.cir:253-254,263-273` (`_net59`); `disc-adapter.circuit.tsx:254` |

**Legitimately linked fingers on this socket: A5 and A12 only** (chassis 0 V). Every other adjacent
pair must read OL — *including* **A1↔A2**, **A6↔A7** and **A10↔A11**, which the card links but the
chassis must not. If any of those three reads 0 Ω with the card out, a chassis wire is wrong.

---

## 5. Cross-socket bus checks (do these once, not per pin)

**5.1 The HT bus.** Exactly four card-cage fingers plus the PSU wire are on it, and nothing else:

| Member | Check |
|---|---|
| Left amp socket **A2** | 0 Ω to all other members |
| Right amp socket **A2** | 0 Ω |
| Tape socket **A17** | 0 Ω |
| Disc socket **A2** | 0 Ω |
| Old PSU **tag 4** wire / new **J2 pin 2** | 0 Ω |

**Preamp A8 is NOT a member** (note P1). The bus must read **OL to chassis 0 V** and OL to every
signal finger on all four sockets. Source: `TONE.cir:224,226,251-254,275` (`_net30`);
`psu-loom-install.md` §4b.

**5.2 The chassis 0 V net.** Members: preamp **A5**; both amp **A3**; tape **A2, A5, A10, A12,
A15**; disc **A5, A12**; old PSU **tag 3**. All 0 Ω to each other and to bare chassis metal. Every
other finger on every socket must read OL to it — **notably tape A1, A8, A9 and A16**, which the V5
card grounds but the chassis must not.

**5.3 Card-linked vs chassis-linked — read this before you call anything a fault.** Some finger
pairs are joined *by the card* and must read **open** with the cards out:

| Pair | Joined by | Reads with cards out |
|---|---|---|
| Disc A1 ↔ A2 (HT continuity link) | the card | **OL** |
| Disc A6 ↔ A7 (left cartridge → preamp) | the card | **OL** |
| Disc A10 ↔ A11 (right cartridge → preamp) | the card | **OL** |
| Tape A1/A2/A5/A7/A8/A9/A15/A16 (V5 ground set) | the **V5** card only | **only A2/A5/A15 read 0 Ω**; A1, A7, A8, A9, A16 must be **OL** to 0 V |
| Amp A5/A6/A7 (V5 100 Ω → VGND) | the **V5** card | not applicable — the chassis links them through the bass pot instead (note A1) |

**5.4 The Output socket and the deleted DC line.** SK6 pin 4 carried the ~7 V DC switching supply
from original PSU tag 5 (`TONE.cir:274-275`; manual p. 2). V5 deletes it and caps that loom wire at
ground on **J2 pin 1** (`psu-loom-install.md` §4). Before the PSU swap, expect SK6 pin 4 → PSU tag 5
= 0 Ω; after, SK6 pin 4 → chassis 0 V = 0 Ω. Neither is a card-socket reading; note it while the
meter is out.

---

## 6. FLAGGED pins — the V5 net differs from the original pin function

These are exactly what the buzz-out exists to catch: a chassis wire built for one function now lands
on a finger the V5 card uses for another. **All sixteen are known, recorded and accepted** — none is
a defect. They are listed so that a reading which looks wrong against the board source can be
recognised as right against the chassis.

| Socket | Pin | Original | V5 | Disposition |
|---|---|---|---|---|
| Preamp | A3 | ch-1 feedback shunt return → disc A8 | **NC** | Both ends NC in V5; the net has no driver. `preamplifier.circuit.tsx:1503-1509` |
| Preamp | A7 | ch-2 feedback shunt return → disc A9 | **NC** | as above |
| Amplifier | A5 | tone network, 5.6 kΩ to the bass pot | **100 Ω → VGND** | ADR-008; `amplifier.circuit.tsx:399-427,484-488` |
| Amplifier | A6 | bass pot wiper | **100 Ω → VGND** | as above — **the front-panel Bass/Treble/Filter controls do not act on the V5 signal path** |
| Amplifier | A7 | tone drive, 5.6 kΩ + 100 Ω to balance | **100 Ω → VGND** | as above |
| Tape | A1 | `SK4_4` right record out | **GND** | deliberate: kills the dead chassis stub. `tape-adapter.circuit.tsx:404-408` |
| Tape | A6 | right replay out (H/M/L) → pot | **`CH2_OUT` strap** | Tape button becomes a no-op instead of a mute. `tape-adapter.circuit.tsx:413-424` |
| Tape | A7 | *unconnected on M12027* | **GND** | harmless; the chassis has no wire here |
| Tape | A8 | `SK5_5` right replay in | **GND** | accepted 2026-08-06; grounds SK5 **and** SK4 pin 5 (they are paralleled) |
| Tape | A9 | `SK5_3` left replay in | **GND** | as above, pin 3 |
| Tape | A10 | 0 V | **NC** | a chassis 0 V wire lands on a V5 no-connect. Harmless |
| Tape | A11 | left replay out → pot | **`CH1_OUT` strap** | pair of A6 |
| Tape | A12 | 0 V | **NC** | pair of A10 |
| Tape | A16 | `SK4_1` left record out | **GND** | pair of A1 |
| Disc | A8 | left sensitivity return → preamp A3 | **NC** | pair of preamp A3. `disc-adapter.circuit.tsx:256-262` |
| Disc | A9 | right sensitivity return → preamp A7 | **NC** | pair of preamp A7 |

**Consequence worth stating plainly before power-on (ADR-037, accepted 2026-08-08/09).** With amp
A5/A6/A7 terminated on the card, **Bass, Treble and Balance are inert** — flat-only operation is
confirmed and deliberate — and the **Tape button is a verified no-op**. **The slope Filter and its
Cancel button remain fully live**: they are a passive LC network on chassis board M12029, in series
in the output path, galvanically separate from the tone mesh. Volume and the input selector work
normally. If any of this is a surprise at the listening session it is a design decision already
taken, not a loom fault.

---

## 7. UNRESOLVED — record the reading, do not guess

**U1 — Disc socket A6 / A11: which DIN pins on SK1?** (2 pins)
`TONE.cir:253-254` names them `SK1_1` and `SK1_3`, i.e. the **pre-serial-1225 3-pin** convention
(pin 1 = left, 3 = right, 2 = earth). Serial 6264 is well past 1225, where the supplement puts left
on **pin 3** and right on **pin 5** (supplement p. 9 Modifications item 1; `CLAUDE.md` serial-6264
specifics). Both cannot be true. **Measure it:** buzz disc A6 and A11 against SK1 pins 1, 3 and 5
and write down which pins actually respond. Either outcome is fine electrically — the V5 disc card
passes the cartridge through unchanged — but the result decides which physical DIN pin is "left",
and therefore whether the L/R channel assignment through the whole chain is what the boards assume.
Note `TONE.cir`'s Radio-1 socket exports as `SK2_1/2/4/5` with no pin 3, which is itself evidence
that its `SK*_n` indices are symbol positions rather than DIN pin numbers.

**U2 — Amplifier A4 → SK6 expected value.** (1 pin per socket) See note A2. Destination is certain;
the ohms are not derivable because the M12029 filter exports as self-loops and L1/L2 are unvalued.
Closure is the Cancel-pressed ≈0 Ω reading plus L/R symmetry.

**U3 CLOSED 2026-09-19 (George): SK6 pin 1 = LEFT, pin 2 = earth, pin 3 = RIGHT, pin 4 = trigger (retired).**
~~U3 — Which SK6 pin is left?~~ SK6 pins 1 and 3 are both live (manual p. 4). `TONE.cir` sends its
`X_LHAMPLIFIER` to `SK6_1`, but that instance's LH/RH labels are not independently verified and the
same file's LH/RH tape and volume chains cross over (`TONE.cir:241-250`). **Identify at the chassis:**
having fixed the bays with note T1, buzz each bay's A4 to SK6 pins 1 and 3 with Cancel pressed.

**U4 — Are the two 1 MΩ resistors on the tape card or in the chassis?** *(Read with Tape PRESSED — released, the volume track masks it. Not recorded on the 2026-09-06 run; still open.)* `TONE.cir:242,247` puts R1
and R2 (1 MΩ) at chassis level, from tape pin 13 and pin 4 to 0 V. The supplement's M.12027 list has
**four** 1 MΩ parts (R218-R221) but the traced card uses only two (R218 pin14→15, R219 pin3→2), so
R220/R221 are unaccounted for and would sit exactly where `TONE.cir` draws R1/R2. **The measurement
settles it:** with all cards out, tape A13 → chassis 0 V and tape A4 → chassis 0 V. **1 MΩ** means
chassis-mounted (`TONE.cir` right); **OL** means they are R220/R221 on the card (supplement right).
Benign either way — record it as a correction to whichever source loses.

**U5 — Filter board R8/R9 value (documentation only).** Supplement M.12029 list: **100 Ω**, and
`TONE.cir:201,206` agrees. The later service manual's filter-board table reads `R10K0J1 … R 8/9`
(10 kΩ) — an OCR-mangled row in a table that also mis-pairs several other references. Use **100 Ω**
(supplement wins for 6264 per `CLAUDE.md`; two independent sources agree).

**U6 — Filter slope pot value (documentation only).** Supplement: RV8-9 = **25 k + 25 k**;
`TONE.cir:229,236` models 22 k. Does not affect any card-socket reading.

---

## 8. Scoreboard

| | Count | Where |
|---|---|---|
| Fingers in scope (one amplifier socket counted once) | **46** | §1–§4 |
| Destination **and** expected reading fully determined and cited | **43** | §1–§4 |
| **UNRESOLVED** — reading or destination not derivable from the sources | **3** — disc A6, disc A11 (U1); amplifier A4 (U2) | §7 |
| **FLAGGED** — V5 net differs from the original pin function | **16** | §6 |

Flagged pins are a subset of the resolved ones: their chassis destination is certain, it is the
*board* end that changed. Running both amplifier bays makes it 53 readings, 49 determined, 4
unresolved (amplifier A4 twice), 19 flagged (amplifier A5/A6/A7 twice).

## 9. Sources

Every row cites its own source. The load-bearing ones:

- **`TONE.cir`** — George's own iCircuit tracing of serial 6264; primary for inter-board wiring.
  Card-socket instance lines: amplifiers `:223-226`, tape `:251-252`, disc `:253-254`, preamp
  `:255-256`, PSU `:274-275`. Every net above was derived by exhaustive fan-out of those five
  instances, not by reading the netlist by eye. Known export artefacts that bear on this document:
  tapped-inductor self-loops (L1/L2, C13/C14, RV8/RV9 on `SK6_1`/`SK6_3`), dead throw nodes on the
  Cancel and Mon switches (`X_CANCEL1`…`X_CANCEL6`, `X_MON_L`/`X_MON_R` `:263-264`), and `SK*_n`
  indices that look like symbol positions rather than DIN pin numbers (see U1).
- **`SWITCHING.cir`** — cross-referenced for the selector matrix. Its `DA14`/`DA3` map to
  `TONE.cir`'s `_net50`/`_net48`, i.e. **tape socket pins 14 and 3**, not disc-adapter pins.
- **`tape-adapter.cir`** — used to prove tape pin 7 has no on-card connection (it appears in no
  element in the subcircuit).
- **`resources/quad_33_service_supplement.md`** — primary for serial 6264 values: Filter Board
  M.12029 list (R3/R4/R10/R11 5·6K, R5/R13 10K, R6/R14 560, R7/R12 1M, R8/R9 100, R15/R16 4·7K),
  "Quad 33 General" pot values, p. 3 circuit description, p. 9 modifications.
- **`resources/quad_33_service_manual.md`** — p. 2 circuit description and DC-supply note, p. 4
  "live pins (1 and 3)", p. 5 output attenuation / filter-board wire links, p. 5 modifications list.
- **Board sources** — `preamplifier.circuit.tsx:1487-1516`, `amplifier.circuit.tsx:274-338,399-427`,
  `tape-adapter.circuit.tsx:346-427`, `disc-adapter.circuit.tsx:120-133,237-262`,
  `outlines.ts:12-15`.
- **`resources/build/psu-loom-install.md`** §1, §1a, §4, §4b; **`power-on-procedure.md`** §1d, §1e,
  §1f; **ADR-008**, **ADR-030**, **ADR-037**.

`resources/quad_33_early_switching.md` was consulted and is **unusable as text** — its PDF is
image-only and the conversion yielded only the title. `resources/board_drawings/` was **not**
needed: every pin function above resolved from text sources.

**Not verified here.** Radio 1 / Radio 2 socket wiring (SK2/SK3) beyond the two tape-socket source
inputs, and the interior of the pushbutton selector matrix. `TONE.cir`'s switching section carries
known broken nodes and this document deliberately stops at the card sockets.
