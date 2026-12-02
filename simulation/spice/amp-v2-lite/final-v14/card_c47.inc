* v2lite-v14 final-v14 card_c47.inc (freeze14, 4 Oct 2026): final-v14 is final-v13 with George's 30 Sep and 4 Oct decisions: the Sallen-Key filter retuned for the driven DAC state (refit14's cC: R12 [R_S1] 4.64 k, R13 [R_S2] 3.01 k, R14 [R_S3] 140 k, Yageo RT0603 0.1 % 25 ppm), R4 [R_A4] 1.2 k, C6 [C_A6] 1000 uF from HT to 0 V, and in the mute files a hold on comparator A, C55 [C_MH] 100 nF and R60 [R_MH] 1 M, with R56 [R_MX] at final-v13's 3.3 k (mute wording on this line: freeze14b, 5 Oct 2026). final-v13's file (sha256 8512171e1afa...) follows; where it conflicts, this header and the final-v14 lines below supersede it.
* v2lite-v13 final-v13 card_c47.inc (freeze13, 28 Sep 2026): final-v13 is final-v12 with v12-verify's fixes (George, 28 Sep 2026): C35, 1 nF C0G across R17 (finger A6 to U2's -IN), which removes U2's conditional crossing with Treble at full cut and heavy mesh wiring; R14 126 k 0.1 % named as Vishay TNPW0603126KBEEA, with its fallback recorded; C31's polarity recorded; C33 settled for its DC-bias loss (its line below). final-v12's file (sha256 90e450f0c367...) follows; where it conflicts, this header and the final-v13 notes below supersede it.
* v2lite-v12 final-v12 card_c47.inc (freeze12, 28 Sep 2026): final-v12 is final-v11 with the tone stage A2F (George, 28 Sep 2026): an OPA210 (U2) between U1A and the Sallen-Key that drives the M12029 tone mesh, so Bass, Treble, Balance and Cancel work; R8 (R_GF1) deleted, R9 || R10 (R_GF2 || R_GF3) U1A's whole gain leg; R1 to R3 (R_TM5 to R_TM7) removed; R14 (R_S3) 126 k; C9 to C20 (C_S1) fed from U2's output. The chassis mesh is chassis_mesh_{pressed,flat,boost}.inc, one per view. final-v11's file (sha256 d4f9fbffba60...) follows; where it conflicts, this header and the final-v12 notes below supersede it.
* v2lite-v11 final-v11 card_c47.inc: final-v11 is final-v10 with C2 the Vishay 013 RLC and its leakage modelled (George, 28 Sep 2026), the leakage as R_C2LK in c2_leakage.inc, which every transient deck includes after this file; final-v10's file (sha256 981645010896...) follows.
* v2lite-v10 final-v10 card_c47.inc (George, 28 Sep 2026): final-v10 is final-v9 with C2 a 47 uF aluminium electrolytic
*      (George, 28 Sep 2026): C2 Panasonic EEUFR1E470B 47 uF 25 V, +-20 %, 105 C 5000 h, 5 x 11 mm, leads formed to
*      5 mm (the same part as the board's C6), in place of the KEMET R60DR5220AA40K 22 uF PET; filter and every other
*      value unchanged. final-v9's file (sha256 19310a582dc4...) renamed from card_c22.inc to card_c47.inc. final-v9's
*      header follows; where it conflicts, this header supersedes it.
* v2lite-v9 final-v9 card_c22.inc (tools/derive_v9.py, 26 Sep): final-v8's file (sha256 7615748b86e0...) with C_BIN 47 pF
*      C0G from U1B's +IN pin to 0 V (George's ruling, 26 Sep evening). final-v8's header follows; where it conflicts,
*      this header and the final-v9 note at C_BIN supersede it.
* v2lite-v8 final-v8 card_c22.inc (tools/derive_v8.py, 26 Sep): final-v7's file (sha256 9b1fb8afb7b9...) with R_BIN 1 k at U1B's +IN
*      (George's rulings, 26 Sep evening). final-v7's header follows; where it conflicts, this header and the final-v8
*      notes below supersede it.
* v2lite-merge final-v7 card_c22.inc, transient view (tools/derive_v7.py, 26 Sep): final-v5's file (sha256 3db0fff657ec...)
*      with the filter's six element lines from v2lite-filter-opts vA3 (sha256 435ae3d3094e...) and U1A's gain stage
*      from v2lite-gain final-v6b-g8p76 (sha256 fa16b8bc5fdb...), its R_GF built as R_GF1 1 k + (R_GF2 1 k || R_GF3 3.65 k).
*      Option c22: C2 KEMET R60DR5220AA40K 22 uF, filter-board R15/R16 as fitted. final-v5's header follows; where it names
*      final-v4's title or unity U1A, this header and the notes below supersede it.
* v2lite-final5 final-v5 card_c22.inc: v2lite-final4/final-v4/card_c22.inc (sha256 c988275003e2...,
* itself final-v3's) with one comment corrected (the VGND clamp's part); no element line changes. final-v3's text follows.
* v2lite-final final-v3 card_c22.inc: mute-c/c7/card_c22.inc (sha256 5d40e53f8bad...) with the
* final-v3 part swaps (block at the end; the VGND clamp's model line replaced in place). C2 KEMET R60DR5220AA40K 22 uF PET +-10 %, 63 V DC;
* filter-board R15/R16 at their metered 4.62 / 4.58 k. c7's header follows.
* mute-c card_c22.inc: final-v2 v2lite_c22.inc (sha256 dd8cf0139bf3...) cut at the relay-mute marker;
* the relay and JFET blocks are replaced by option C (mute_*.inc) on nodes xr and x4.
* v2-lite amp card, one channel (both cards identical), final-v2, option c22: transient view.
* Merged from two frozen lanes, both digests checked 25 Sep:
*   signal path  signal-path/v2/card.patch (sha256 7877a2cf...), values and element names kept;
*   mute         mute-relay/v6/mute_relay.inc (sha256 803e995a...) verbatim, and mute_fastjfet.inc (c17e9240...) between the
*                JFET markers, its drain node renamed hz_dma -> vgl (this netlist's VGND node).
* C2 KEMET R60DR5220AA40K 22 uF PET +-10 %, 63 V DC (signal-path v2/card.patch). Filter-board R15/R16 as fitted (4.7 k).
* The AC view of the same card (op-amps as E elements, the relay held in its in-play state) is card_c47.patch; check_views.py
* asserts every shared element carries the same value in both.
* Op-amps: U1A and U1B are the fading follower OPFOL (models_fade.inc; harness bench.py FADE_OPA).
* Interface: ht; amp_in (volume wiper); a1o / a1op (U1A output / SK input: the harness's series injection source V_PREA
* sits between them); aout / aoutp (U1B output / output resistor: V_PRE between them); xm / xr (C2's socket-side plate /
* relay NO contact: V_REC between them); x4 = J1.A4, the output pin; p5, p6, p7 = J1.A5 to A7 (tone mesh).
*
* ---- VGND, passive: 22 k / 22 k from HT, C5 100 uF, a clamp diode from the node to HT: the Nexperia BAT54C,215 (one diode
*      of the common-cathode pair, final-v3 swap 1 below; final-v2 and final-v4's comment here said BAT54KFILM)
R_VG1 ht vgl 22k
R_VG2 vgl 0 22k
C_VG5 vgl 0 100u
D_VGC vgl ht DBAT54
.model DBAT54 D(IS=1e-7 N=1.344 RS=3.2 CJO=10p M=0.33 VJ=0.3 BV=30 IBV=1e-6)
* ---- U1A, wiper buffer: 470 nF PP coupler (TDK B32672P4474J000) into 1 M, 22 pF C0G from +IN to VGND. final-v7: a
*      non-inverting gain of 1 + R_GF / R_GG = 2.7849 (+8.896 dB), the leg AC-coupled to 0 V (v2lite-gain final-v6b-g8p76's
*      circuit): R_GF = R_GF1 1 k + (R_GF2 1 k || R_GF3 3.65 k) = 1,784.95 ohm, Yageo RT0603BRD071KL (JLC C110776) x2 and
*      RT0603BRD073K65L (JLC C705773, R_S2's line); R_GG 1 k RT0603BRD071KL; C_GG 470 uF 16 V Panasonic EEUFR1C471B (FR,
*      8 x 11.5 mm, 3.5 mm pitch, through-hole, Farnell 1800634), + at R_GG, from R_GG to 0 V: 7.5 V DC across it, leakage
*      ceiling 0.01 CV = 75.2 uA (FR datasheet p.1), a DC shift at a1o that C_S1 (C0G) blocks. All thin film 0.1 %.
C_A1 amp_in sp 470n
R_A5 sp vgl 1meg
C_SP sp vgl 22p
X_U1A sp fbn ht 0 a1o OPATRAN
* final-v12: R8 (R_GF1) deleted; R9 (R_GF2) and R10 (R_GF3) now run a1o to fbn, in the final-v12 block at the end
R_GG fbn fbc 1k
C_GG fbc 0 470u
* ---- U1B, unity third-order Sallen-Key high-pass, final-v7: v2lite-filter-opts vA3, final-v5's filter scaled three times
*      down in impedance and re-fitted: C_S1 12, C_S2 3, C_S3 6 x 100 nF C0G 1 % 1206 (Murata GRM31C5C1H104FA01L, JLC
*      C2981728; stock fallback GCM31C5C1H104FA16L, C1864297); R_S1 4.99 k, R_S2 3.65 k, R_S3 127 k, Yageo RT0603 0.1 % thin film.
* final-v12: C_S1 (C9 to C20) is fed from U2's output (tout), in the final-v12 block at the end
C_S2 sa sb 300n
C_S3 sb sq 600n
* final-v14: R12 [R_S1] 4.64 k (was 4.99 k), Yageo RT0603BRD074K64L 0.1 % 25 ppm thin film 0603 (JLC C861444, extended): refit14's cC, the filter re-fitted halfway for the 31.5 Hz worst case at this unit's metered volume tracks (George, 4 Oct 2026)
R_S1 sa vgl 4.64k
* final-v14: R13 [R_S2] 3.01 k (was 3.65 k), Yageo RT0603BRD073K01L 0.1 % 25 ppm thin film 0603 (JLC C705772, extended; a new line: R_GF3 keeps the 3.65 k line C705773): refit14's cC (George, 4 Oct 2026)
R_S2 sb aout 3.01k
* final-v14: R_S3 (R14) is 140 k (final-v12 to final-v13: 126 k), in the final-v12 block at the end
* final-v8: R_BIN 1 k in series with U1B's +IN, between the filter node sq (C_S3 / R_S3) and the pin (sqi): Yageo
*      RT0603BRD071KL 0.1 % thin film (JLC C110776, the 1 k line already on the card; George 26 Sep, on v7-review's
*      suggestion). It caps the current a hard overload can push into the pin (OPA2210 signal inputs 10 mA abs max).
R_BIN sq sqi 1k
* final-v9: C_BIN 47 pF C0G from U1B's +IN pin (sqi) to 0 V: Samsung CL10C470JB8NNNC 0603, +-5 %, 50 V (JLC C1671, basic;
*      George 26 Sep). R_BIN alone cut U1B's phase margin from 71.8 to 42.9 deg against the 60 deg gate (v2lite-v8
*      out/logs/stab_opts.log, none / frozen, 470 pF); v2lite-v8's option run with this capacitor gave 69.6 deg (cg47).
C_BIN sqi 0 47p
X_U1B sqi ht 0 aout OPFOL
* ---- output: R_A4 47 ohm, C2 Vishay BCcomponents 013 RLC MAL201336479E3 47 uF 25 V aluminium electrolytic, +-20 %,
*      85 C, 8.2 x 11 mm, 5.0 mm pitch, leakage limit 2.4 uA (final-v11; the leakage is R_C2LK in c2_leakage.inc), was
*      Panasonic EEUFR1E470B (final-v10) and KEMET R60DR5220AA40K 22 uF PET (final-v9)
* final-v14: R4 [R_A4] 1.2 k (was 47 ohm), Vishay MRS25000C1201FCT00, MRS25 1 % 0.6 W axial (Farnell 9465251), the same family as the 47 ohm it replaces (George, 30 Sep 2026: no make-up gain; claims file, the R4 note). The output block above names R_A4 47 ohm: final-v13's value
R_A4 aoutp apost 1.2k
C_A2 apost xm 47u
* ESD, do not fit: a SOD-323 footprint for a Nexperia PESD12VL1BA (12 V bidirectional TVS, JLC C38558) from J1.A4 (x4)
*      to 0 V. A layout and BOM note (George 26 Sep), not an element of this netlist.
* ---- final-v12: R1 to R3 (R_TM5 to R_TM7, 100 ohm from A5 to A7 to 0 V) removed; A5 to A7 are driven by the tone
*      stage (block at the end). U2, the OPA210 (a2-final's X_U4):
X_U2 tp tinv ht 0 tout OPATRAN
*
*
* ======== final-v3 part swaps and additions (v2lite-final/tools/derive_v3.py) ========
* 1. VGND clamp: Nexperia BAT54C,215, one diode of the common-cathode pair (anode = VGND node, cathode = HT). Model line
*    above replaced by the fit to its datasheet maxima (240 mV at 0.1 mA, 320 mV at 1 mA, 400 mV at 10 mA, 800 mV at
*    100 mA; v2lite-freeze/tools/run_thump.py:89-91), was the BAT54KFILM line.
* 2. TLV1702 decoupling, 100 nF X7R 0603 from HT to 0 V at the package.
C_MDEC ht 0 100n
* 3. Photorelay input-to-output capacitance, split half to each output pin. AQY221N2S Ciso 1.5 pF max (ASCTB156E p.2):
*    LED pins (m_led, m_lm) to load pins (xr, x4). CPC1117N CIO 1 pF typ, no maximum (DS-CPC1117N-R09 p.2), taken as
*    1.5 pF: LED pins (m_lm, m_li) to load pins (xr, 0 V).
C_IOA1 m_led xr 0.75p
C_IOA2 m_lm x4 0.75p
C_IOB1 m_lm xr 0.75p
C_IOB2 m_li 0 0.75p
* ======== final-v12: the tone stage (A2F, a2-final tools/cand2.py; George, 28 Sep 2026) ========
* U2 is an inverting stage between U1A and the Sallen-Key that drives the M12029 tone mesh on fingers A5 to A7 and
*      restores Bass, Treble, Balance and Cancel: A5 is fed from U1A's output through R16 and C31; A6 is the summing node
*      into U2's -IN through R17, with C32 from OUT to -IN; A7 is fed from OUT through R18; R19 and R20 (A7 to A6, A5 to
*      A6) keep a DC path round U2 and a defined A5 when the mesh or a Cancel contact is open (a2-review); U2's +IN sits on
*      its own VGND reference tp (R21 from the passive VGND node vgl, C33 to 0 V), so the Sallen-Key's current into vgl is
*      not amplified; C34 decouples U2 at the package. U1A keeps 1 + 784.95 / 1 k = 1.78495 (R9 || R10, R8 deleted); U2
*      carries the rest of the card's gain and inverts (x -1.56 at Cancel pressed).
* U2: TI OPA210IDR, SOIC-8 single (JLC C2859316; a2-parts: no leadless single meets the noise bar). Model as a2-final
*      scored it: transient view OPATRAN (models_fade.inc, the fading integrator U1A uses); AC, noise and stability views
*      the harness's E4, mapped to TI's OPA2210 macromodel (simulation/spice/models/OPA2210_pspice_ngspice.lib, subckt
*      OPAx210): OPA210 and OPA2210 are one die and one data sheet (SBOS924H, OPAx210; IQ 2.5 mA max per amplifier).
* Refdes: new parts continue from the card's next free numbers (R16, C31, U2); a2-final's element names in brackets.
R_GF2 a1o fbn 1k
R_GF3 a1o fbn 3.65k
* R16 [R_TN5] 200 ohm 1 %, U1A's output to the A5 feed
R_A16 a1op p5x 200
* C31 [C_BK5] 47 uF aluminium electrolytic, 20 %, in series at finger A5 (a2-review's fix); + terminal to finger A5 (node p5, silk '+'; v12-verify), the line's node order is not its polarity
C_A31 p5x p5 47u
* C32 [C_TNC] 100 pF C0G 5 %, U2 OUT to -IN
C_A32 tout tinv 100p
* R18 [R_TN7] 330 ohm 1 %, U2 OUT to finger A7
R_A18 tout p7 330
* R17 [R_TN6] 330 ohm 1 %, finger A6 to U2 -IN (a2-final's 'at least 86 deg to 2.2 nF' did not hold with Treble at full cut: a conditional crossing from about 0.8 nF per finger, oscillation from about 2.1 nF; v12-verify. C35 closes it)
R_A17 p6 tinv 330
* C35 1 nF C0G 5 % 50 V 0603, Samsung CL10C102JB8NNNC (JLC C163508, extended), across R17: a lead at U2's -IN that removes the conditional crossing (v12-verify stab/op/fix17.log; George, 28 Sep 2026)
C_A35 p6 tinv 1n
* R21 [R_TNP] 100 k 1 %, +IN reference from the passive VGND
R_A21 vgl tp 100k
* C33 [C_TNP] 1 uF X7R 10 % 50 V 1206, Samsung CL31B105KBHNNNE (JLC C1848, basic), +IN reference to 0 V. It sits at about 7.5 V, where Samsung's DC-bias characteristic for this part gives +0.7 % (1.007 uF), so 1 uF holds in circuit. final-v12's part, the 0603 25 V CL10B105KA8NNNC (C29936), gives -31.2 % there (0.69 uF), which cost the 31.5 Hz end-of-life worst case 0.005 dB and hum at U2's +IN 3.2 dB (weblib.samsungsem.com DC-bias data, 28 Sep 2026; freeze13, README).
C_A33 tp 0 1u
* C34 [C_DEC4] 100 nF X7R, U2's HT decoupler at the package
C_A34 ht 0 100n
* Sallen-Key input from U2's output; R14 retuned for the tone stage's low-frequency shape
C_S1 tout sa 1.2u
* final-v14: R14 [R_S3] 140 k 0.1 % 25 ppm thin film 0603, Yageo RT0603BRD07140KL (JLC C861125, extended): refit14's cC (George, 4 Oct 2026). It retires final-v13's Vishay 126 k TNPW0603126KBEEA (C4196692) and its fallback pair (Yageo 124 k C861097 plus 2.00 k C728588)
R_S3 sq vgl 140k
* R19 [R_X] 470 k 1 %, finger A7 to A6 (a2-review's fix)
R_A19 p7 p6 470k
* R20 [R_Y] 470 k 1 %, finger A5 to A6
R_A20 p5 p6 470k
* final-v14: C6 [C_A6], the card's HT bulk capacitor, 1000 uF 25 V +-20 % Panasonic FR EEUFR1E102 (Farnell 2508117; 10 x 20 mm, 5 mm pitch, under the 26 mm card limit) in place of the 47 uF EEUFR1E470B (George, 4 Oct 2026, from the switch-off current study SOL/switchoff-2026-10-04). final-v13's views did not carry C6; it now sits here once, so a deck that adds its own C6 (events14's sysdeck, refit14's psrr14.py) must take this line out or replace it by name
C_A6 ht 0 1000u
