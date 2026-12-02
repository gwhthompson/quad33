* v2lite-v8 final-v8 mute_c1702.inc (tools/derive_v8.py, 26 Sep): final-v7's file (sha256 0bf055940945...) with the comparator TI TLV1822DGKR (JLC C22450636) for the TLV1702: comparators A and B on
*      CMP1822 (defined at the end); every other line byte-identical. Where final-v7's notes quote TLV1702 figures (bias
*      15 to 20 nA, VOL, delay, supply), the CMP1822 notes at the end supersede them
*      (George's rulings, 26 Sep evening). final-v7's header follows; where it conflicts, this header and the final-v8
*      notes below supersede it.
* v2lite-final5 final-v5 mute_c1702.inc: v2lite-final4/final-v4/mute_c1702.inc (sha256 05df2453ff16...)
* with the detector's slow-input capacitor replaced (pet; its insulation resistance modelled, R_MSL) and C_T's part
* name corrected (marked lines below). final-v4's text follows.
* v2lite-final4 final-v4 mute_c1702.inc: v2lite-final/final-v3/mute_c1702.inc (sha256 21684802583e...)
* with its LED string replaced by the final-v4 driver (marked block below). final-v3's text follows.
* mute-c option C c7: c4 with Form A the Panasonic AQY221N2S (photorelays_c.inc) instead of the TLP170AM; its LED first in
* the string (DLAQY); R_LED 3.3 k from the harness (3.25 mA at the 1 % / HT 14.63 V corner: the AQY221N2S needs 3.0 mA max
* to operate). c4 text follows:
* TLV1702 core: solid-state output mute for one v2-lite amp card (one channel). Nodes: ht; xr = C2's
* socket-side plate (after the harness's V_REC source); x4 = J1.A4. All mute nodes carry the m_ prefix. Test-condition
* parameters set by the harness: RLED, RT, VOSA, VOSB, ISNK, VK, VDEAD (comparators), and the switch block's (photorelays_c.inc).
* c2 against c1: comparator B now sits at the foot of the LED string and lights it (sinks its current) to play, so a
*   comparator without supply, or not yet awake, leaves the LEDs dark. In c1, B shunted the string's top to mute, and below
*   about 2.2 V of HT a dead comparator let 20 to 40 uA through the LEDs, enough to close a worst-case TLP170AM (IFC 10 uA min).
*
* ---- droop detector, comparator A: one string, taps at 0.5 x HT, window 33 / (33 + 10 k) = 0.329 % (mute-relay v6).
*      Fast input: the upper tap itself, 47 nF on it (its 5 k source: 0.235 ms; v6's 47 k + 4.7 nF was 0.22 ms; the TLV1702's
*      15 nA bias through the unequal 5 k / 47 k sources moves the window by 0.8 mV at most).
* final-v5 (v2lite-final5/tools/derive_v5.py): Slow input: 47 k + 1.5 uF PET film, KEMET R82DC4150Z360J (C_T's part, 63 V 5 %): 70.5 ms. Its insulation
*      floor: 1,000 Mohm.uF initial (666.7 Mohm; F3101_R82 p.4, C > 1.0 uF), at least 50 % of that after damp heat
*      (40 C / 93 % / 56 days) and endurance (105 C, 2,000 h) (p.9): 333 Mohm, 1.06 mV of window offset at most through
*      R_MS; no figure against temperature is published (v2lite-final5/runs/scan_cms_PET_PP.json). final-v4's 10 uF
*      X5R (Samsung CL21A106KAYNNNE, 10 Mohm initial, 1.25 Mohm after the moisture test) put 35 to 280 mV there and
*      made the trip 1.4 to 15 ms late (v2lite-review v1).
*      R_MSL is that insulation resistance, harness parameter RMSL (v2lite-final5/deck/run.py default 3.333e+08 ohm, the
*      floor; 1e15 = none). Its leakage only widens the window (a later trip); the false-trip check takes it as none.
*      A sinks node m_p while fast < slow.
R_MD1 ht m_ta 10k
R_MDD m_ta m_tb 33
R_MD3 m_tb 0 10k
C_MF m_ta 0 47n
R_MS m_tb m_sl 47k
C_MS m_sl 0 1.5u
R_MSL m_sl 0 {RMSL}
X_MCA m_ta m_sl ht m_p CMP1822 vos={VOSA} isnk={ISNK} vk={VK} vdead={VDEAD}
* ---- hold, comparator B: C_T 1.5 uF PET film (KEMET R82DC4150Z360J, 63 V 5 %; final-v4 named a TDK B32522C1155J000 here) charged from HT through R_T 5.1 M (0.693 x
*      7.65 s = 5.3 s); m_p = C_T through R_X 3.3 k. B plays (sinks the LED string) while m_p is above the lower droop tap
*      (0.5 x HT), and lets go within two comparator delays of any trip. A trip also empties C_T through R_X (3.3 k x 1.5 uF =
*      5 ms: under 1 % left after 25 ms, the shortest trip in the event set, a 120 ms dropout; c3's 4.7 uF took 15.5 ms and
*      left 2 V, a 3.9 s hold). A 4 mA sink holds m_p at 15 - 13.2 = 1.8 V, well under the 7.5 V threshold. The TLV1702's
*      20 nA bias through 5.1 M moves the hold by 1.4 % at most.
R_MT ht m_ct 5.1meg
C_MT m_ct 0 1.5u
* final-v14: R56 [R_MX] 3.3 k, final-v13's value and part, UNI-ROYAL 0603WAF3301T5E 1 % 0603 (JLC C22978, basic); the interim final-v14's 680 ohm (C23228) is retired. The hold below closes the chatter sliver at either value; 3.3 k keeps comparator A's sink at 4.2 to 5.8 mA (15 to 21 mA at 680 ohm), and at 680 ohm the TLV1702 fallback's guaranteed-only unit pulls m_p down only 2.9 V, so its short trips would not hold (latch14, 5 Oct 2026)
R_MX m_ct m_p 3.3k
* final-v14: C55 [C_MH] 100 nF C0G 1 % 1206, the ladder's line (order Murata GCM31C5C1H104FA16L, JLC C1864297; the netlist's GRM31C5C1H104FA01L, C2981728, had 246 in stock), from comparator A's output m_p to m_hf. With R_MH it makes comparator A an AC-coupled monostable: a trip steps m_ta down about 73 mV against the 24.7 mV window, decaying over R_MH x C_MH = 100 ms, so A stays tripped for about 30 ms in steady running (at least 10.5 ms from cold) and empties C_T, and every trip holds the full mute. Where the notes above say a short trip does not hold, this supersedes them (freeze14: the sliver blipped open at up to 1.53 mm; George, 4 Oct 2026: fix it before the freeze; latch14 option E, 5 Oct 2026)
C_MH m_p m_hf 100n
* final-v14: R60 [R_MH] 1 M 0.1 % 0603, R_A5's line (Yageo RT0603BRD071ML, JLC C326730), from m_hf to comparator A's fast input m_ta. C_MH blocks DC, so neither the divider nor C_T is loaded at rest (latch14 option E, 5 Oct 2026)
R_MH m_hf m_ta 1meg
X_MCB m_tb m_p ht m_bo CMP1822 vos={VOSB} isnk={ISNK} vk={VK} vdead={VDEAD}
* ======== final-v4 LED driver (v2lite-final4/tools/derive_v4.py), replacing c7's string into comparator B ========
* c7 fed the string from HT through R_LED 3.3 k into comparator B's output: 3.25 mA at its worst corner against the
* AQY221N2S's 3.0 mA maximum operate current at 25 C (ASCTB156E p.2), and the string's top swung about 12.6 V at every play /
* mute edge, onto the socket through the photorelays' 1.5 pF input-to-output capacitance (C_IO* in card_<opt>.inc).
* Now comparator B (open drain) sinks the base of an SS8550 PNP (JCST datasheet A Apr 2011; JLC C8542, basic, hFE rank
* 200 to 350) through R_MLB 100 k; R_MLBE 47 k holds the base at the emitter when B lets go or has no supply, so the string
* is dark (fail-safe as c7). Emitter on HT; collector through R_LED (harness parameter RLED; frozen value 2.2k 1 %, 0805)
* into the AQY221N2S LED, then the CPC1117N LED; the string's foot at 0 V through V_LI (the LED-current probe).
* Lit: base network (HT - VEB - VOL) / 100 k, about 0.13 mA, forced beta about 45 at 5.7 mA (hFE(1) 120 min at 100 mA, p.1);
* the string (HT - VCEsat - VF pair) / R_LED, 5.22 mA minimum at 45 C (tools/led_margin.py). The top of the string (m_led)
* now moves only by the LEDs' own drop, about 2.4 V.
* Q8550: my fit to the datasheet's p.2 curves (VBE about 0.64 V at 10 mA; VCEsat about 15 mV at 5 mA, beta 10; Cib / Cob
* about 60 / 30 pF at low bias) with BF 200 (the H rank's minimum).
Q_MLS m_lc m_lb ht Q8550
R_MLBE m_lb ht 47k
R_MLB m_lb m_bo 100k
R_LED m_lc m_led {RLED}
D_LA m_led m_lm DLAQY
D_LB m_lm m_li DLCPC
V_LI m_li 0 DC 0
.model Q8550 PNP(IS=1.5e-13 BF=200 VAF=100 IKF=0.8 XTB=1.5 BR=4 NE=1.5 ISE=1e-14 RB=10 RC=0.1 RE=0.1 CJE=60p CJC=30p TF=0.5n TR=250n XTF=3 VTF=2 ITF=1)
*
* ======== final-v8: the TLV1822 core (v2lite-v8/tools/derive_v8.py) ========
* TI TLV1822DGKR, SNOSDC8E (Rev. E, July 2025), behavioural, open drain; the TLV1702 core's method (models_c.inc CMP1702:
* a smooth decision, one RC for the delay, a tanh output sink). Output sinks when v(inp) + vos < v(inn).
*   VOS +-3 mV max at 25 C, +-4 mV over -40 to 125 C (p.8, VS 12 V); set per run by the harness (VOSA / VOSB), with the input
*     bias folded in as the TLV1702 lists did: IB +-1.2 nA max over -40 to 125 C (150 fA typ, p.8) through the unequal
*     5 k / 47 k sources is 0.06 mV, so the lists' offsets are 3.1 mV (25 C) and 4.1 mV (-40 to 125 C);
*   no internal hysteresis (p.15, 7.4.4): none modelled, as for the TLV1702;
*   delay: tPD-HL 900 ns typ at 10 mV overdrive, CL 50 pF, VS 12 V (p.9; 450 ns at 100 mV): R_D 1 k, C_D 1.3 nF, which
*     gives the model's own delay at 10 mV overdrive as 0.89 us (CMP1702's C_D = tp / R_D gives 0.7 tp: 0.64 us here);
*   output: VOL 250 mV max at 4 mA sink over -40 to 125 C, short-circuit sink 15 mA min / 30 mA typ (p.8); Fig 6-7 (p.11,
*     12 V, 25 C) is ohmic, about 33 ohm, to about 30 mA. isnk / vk: typical 30 mA / 1.0 V (0.134 V at 4 mA); the
*     guaranteed-only unit 15 mA / 0.915 V (exactly 250 mV at 4 mA, 15 mA at full swing). Off-state leakage 0.1 nA (ILKG typ,
*     p.8; no maximum published);
*   supply: IQ 10 uA max per comparator (output high, -40 to 125 C; 9 at 25 C; output low 8.5 / 7.5, p.8), fading with V+ as
*     CMP1702's;
*   inputs: rail to rail, (V-) - 0.2 to (V+) + 0.2 V (p.6, p.8), no phase inversion within it (p.13, 7.4.1.1). Above V+ each
*     input meets the "upper" ESD soft clamp, a parasitic diode with about 5 k to V+ (p.14, 7.4.1.2: keep its current to
*     1 mA or less; the lower clamp to V- is not modelled, the inputs never go below 0 V): D_UPP / D_UPN with R_UPP / R_UPN;
*   power-on reset: the output is held high impedance below 2.4 V and for up to 200 us after V+ passes 2.4 V (p.15, 7.4.3;
*     PON 200 us typ, p.9): vdead 2.4 V (harness VDEAD) and an enable that rises through 0.5 ton after V+ passes vdead
*     (R_E C_E, 288.5 us) and drops at once below it (B_EF). Within 2.4 V and 200 us, below 2.4 V the TLV1702 core simply died.
.subckt CMP1822 inp inn vcc out params: vos=0 isnk=30m vk=1.0 vdead=2.4 ton=200u
B_D d 0 V = 0.25*(1+tanh((v(vcc)-{vdead})/0.05))*(1+tanh((v(inn)-v(inp)-{vos})/0.2m))
R_D d dd 1k
C_D dd 0 1.3n
B_E e 0 V = 0.5*(1+tanh((v(vcc)-{vdead})/0.05))
R_E e en {ton/0.693147e-9}
C_E en 0 1n
B_EF en 0 I = max(v(en)-v(e), 0)/100
B_O out 0 I = (0.5*(1+tanh((v(dd)-0.5)*40))*0.5*(1+tanh((v(en)-0.5)*40))*{isnk} + 0.1n)*tanh(v(out)/{vk})
B_Q vcc 0 I = 10u*min(1, max(0, v(vcc)/2))
C_O out 0 10p
D_UPP inp upp DUPC
R_UPP upp vcc 5k
D_UPN inn upn DUPC
R_UPN upn vcc 5k
.model DUPC D(IS=1e-14 N=1)
.ends
