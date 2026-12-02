* mute-c c7: c4's switch block with Form A the AQY221N2S (lines marked c7). c4 text follows.
* mute-c option C switches (behavioural), one card. Toshiba TLP170AM Form A in series from C2's socket-side plate (xr) to
* J1.A4 (x4); IXYS CPC1117N Form B from xr to 0 V. Both LEDs carry the LED-line current i(v_li).
*
* Datasheet figures (mute-c/datasheets):
*  TLP170AM, Rev.2.0.A: p.4 t_OFF 0.4 typ / 1 ms max and t_ON 3 typ / 6 ms max (IF 2 mA, RL 200 ohm, VDD 20 V); RON 0.15 typ /
*    0.30 ohm max (IF 2 mA); IFT 0.1 typ / 1 mA max; IFC (return) 0.01 mA min / 0.1 typ; p.3 COFF 100 pF typ at 0 V (no
*    maximum), IOFF 1 uA max at 60 V; p.6 Fig. 12.1.11 COFF / COFF(0 V) 0.93 at 2 V, 0.87 at 5 V, 0.80 from 10 V.
*  CPC1117N, DS-CPC1117N-R09 (2014; LCSC's copy for JLC C150424): p.2 ton (output closes after the LED goes dark) 0.316 typ /
*    10 ms max, toff (opens after the LED lights) 1.55 typ / 10 ms max (IF 2 mA, VL 10 V); RON 5 typ / 16 ohm max; IF to
*    open 0.16 typ / 1 mA max; IF to close 0.1 mA min / 0.14 typ; ILEAK 1 uA max at 60 V; p.4 output capacitance 36 pF at
*    0 V, 17 pF at 10 V, about 9.5 pF at 60 V (IF 0.5 mA). The obsolete Clare R01 (2004) gave 1 / 2 ms maxima; R09 does not.
*
* LED conditions: Form A sees its LED lit above IA_TH, Form B above IB_TH (harness: typical 0.1 / 0.15 mA; the pessimistic
* unit is IA_TH = 0.01 mA, Toshiba's IFC minimum, so any LED current above 10 uA may close Form A).
B_MONA m_ona 0 V = 0.5*(1+tanh((i(v_li)-{IA_TH})/(0.1*{IA_TH})))
R_MONA m_ona 0 1e9
B_MONB m_onb 0 V = 0.5*(1+tanh((i(v_li)-{IB_TH})/(0.1*{IB_TH})))
R_MONB m_onb 0 1e9
* four timers, each charging to 1 over its time while its LED condition holds and reset in 10 us otherwise (mute-score a2):
* QAO Form A opens TAO after its LED goes dark, QAC closes TAC after it lights, QBC Form B closes TBC after dark, QBO opens
* TBO after lit. Two latches: m_sa (1 = Form A closed), m_sb (1 = Form B closed), each flipping in about 15 us.
B_QAO 0 m_qao I = (1u/{TAO})*(1-v(m_ona))*0.5*(1-tanh((v(m_qao)-1.1)/0.01)) - 100m*v(m_qao)*v(m_ona)
C_QAO m_qao 0 1u
R_QAO m_qao 0 1e9
B_QAC 0 m_qac I = (1u/{TAC})*v(m_ona)*0.5*(1-tanh((v(m_qac)-1.1)/0.01)) - 100m*v(m_qac)*(1-v(m_ona))
C_QAC m_qac 0 1u
R_QAC m_qac 0 1e9
B_QBC 0 m_qbc I = (1u/{TBC})*(1-v(m_onb))*0.5*(1-tanh((v(m_qbc)-1.1)/0.01)) - 100m*v(m_qbc)*v(m_onb)
C_QBC m_qbc 0 1u
R_QBC m_qbc 0 1e9
B_QBO 0 m_qbo I = (1u/{TBO})*v(m_onb)*0.5*(1-tanh((v(m_qbo)-1.1)/0.01)) - 100m*v(m_qbo)*(1-v(m_onb))
C_QBO m_qbo 0 1u
R_QBO m_qbo 0 1e9
B_MSA 0 m_sa I = 10m*(0.5*(1+tanh((v(m_qac)-1)/0.02))*(1-v(m_sa)) - 0.5*(1+tanh((v(m_qao)-1)/0.02))*v(m_sa)) + 10u*((v(m_sa) > 0.5) ? (1-v(m_sa)) : (0-v(m_sa)))
C_MSA m_sa 0 0.1u
R_MSA m_sa 0 1e9
B_MSB 0 m_sb I = 10m*(0.5*(1+tanh((v(m_qbc)-1)/0.02))*(1-v(m_sb)) - 0.5*(1+tanh((v(m_qbo)-1)/0.02))*v(m_sb)) + 10u*((v(m_sb) > 0.5) ? (1-v(m_sb)) : (0-v(m_sb)))
C_MSB m_sb 0 0.1u
R_MSB m_sb 0 1e9
* ---- Form A (c7: Panasonic AQY221N2S, ASCTB156E 2017-03 p.2, C x R10 C type, 40 V 120 mA): RON 9.5 typ / 12.5 ohm max (IF
*      5 mA); output capacitance 1.0 typ / 1.5 pF max (IF 0, 0 V, 1 MHz; no C(V) curve read, so 1.5 pF flat); turn-on 0.03 typ /
*      0.5 ms max, turn-off 0.03 typ / 0.2 ms max (IF 5 mA, 10 V, 125 ohm); LED operate current 0.9 typ / 3.0 mA max, turn-off
*      current 0.2 mA min / 0.85 typ; off-state leakage 10 nA max (kept as c4's 60 Mohm, a bound)
S_MFA xr x4 m_sa 0 SWA
C_MFA xr x4 1.5p
R_MFAL xr x4 60meg
.model SWA SW(VT=0.5 VH=0.02 RON={RONA} ROFF=1e12)
* ---- Form B (CPC1117N): xr to 0 V; open-state C(V) from p.4 as mute-score's fit, C0 / (1 + |V| / 1.3)^0.35 with C0 36 pF
*      (the same curve IXYS prints for the CPC2317N), leakage 1 uA at 60 V as 60 Mohm
S_MFB xr 0 m_sb 0 SWB
C_MCFB xr 0 Q='72p*sgn(v(xr))*(pwr(1+abs(v(xr))/1.3, 0.65)-1)'
R_MFBL xr 0 60meg
.model SWB SW(VT=0.5 VH=0.02 RON={RONB} ROFF=1e12)
