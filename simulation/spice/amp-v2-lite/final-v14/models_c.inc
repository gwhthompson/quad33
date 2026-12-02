* mute-c option C models: comparators, photorelay LEDs. Datasheets in mute-c/datasheets/.
* c3: each comparator output carries 10 pF (pin, trace and LED-string foot; my read, the datasheets test into 15 pF).
*     c2's LED-string foot had no capacitance of its own and ngspice's step collapsed when comparator B let go.
*
* ---- TLV1702 section (TI SBOS589D, 7.6 and 7.7), behavioural, open drain. Output sinks when v(inp) + vos < v(inn).
*      VOS +-2.5 mV max at 25 C (VS 36 V), +-3.5 mV at VS 2.2 V, +-5.5 mV over -40 to 125 C; IB 15 nA max (20 nA over
*      temperature); VCM rail to rail; VOL within 900 mV of the rail at IO <= 4 mA (VS 36 V); ISC 20 mA typ (no minimum);
*      IQ 55 uA typ, 75 uA max per channel; tpHL 460 ns. Specified from 2.2 V: dead below vdead (2.0 V here, my read).
*      isnk / vk: typical 20 mA / 0.15 V; the guaranteed-only unit is 4.2 mA / 0.35 V (4.15 mA at 0.9 V, never more than
*      4.2 mA at any output voltage: my read of the 4 mA row as the only sink the part promises).
.subckt CMP1702 inp inn vcc out params: vos=0 isnk=20m vk=0.15 vdead=2.0
B_D d 0 V = 0.25*(1+tanh((v(vcc)-{vdead})/0.05))*(1+tanh((v(inn)-v(inp)-{vos})/0.2m))
R_D d dd 1k
C_D dd 0 0.46n
B_O out 0 I = (0.5*(1+tanh((v(dd)-0.5)*40))*{isnk} + 70n)*tanh(v(out)/{vk})
B_Q vcc 0 I = 55u*min(1, max(0, v(vcc)/2))
C_O out 0 10p
.ends
*
* ---- LM393 section (onsemi LM393/D Rev. 34, p.3), behavioural, open collector. Output sinks when v(inp) + vos < v(inn).
*      VIO +-5 mV max at 25 C (+-9 mV over 0 to 70 C); IIB 250 nA max (400 over temperature), flowing out of the pins
*      (PNP inputs, note 5); IIO +-50 nA max (+-150 over temperature); VICR 0 to VCC - 1.5 V, proper output while the
*      other input stays in range (note 8); response 1.3 us; ISink 6.0 mA min at VO <= 1.5 V; VOL 400 mV max at 4 mA
*      (700 over temperature); both comparators 0.4 mA typ, 1.0 mA max at 5 V, 2.5 mA max at 30 V. Dead below 2.0 V.
*      isnk / vk: typical 16 mA / 0.15 V; guaranteed-only unit 6.5 mA / 0.95 V (4 mA at 0.7 V, 5.9 mA at 1.5 V).
.subckt CMP393 inp inn vcc out params: vos=0 isnk=16m vk=0.15 vdead=2.0 ib=20n
B_D d 0 V = 0.25*(1+tanh((v(vcc)-{vdead})/0.05))*(1+tanh((v(inn)-v(inp)-{vos})/0.2m))
R_D d dd 1k
C_D dd 0 1.3n
B_O out 0 I = (0.5*(1+tanh((v(dd)-0.5)*40))*{isnk} + 2n)*tanh(v(out)/{vk})
I_BP 0 inp {ib}
I_BN 0 inn {ib}
B_Q vcc 0 I = 0.2m*min(1, max(0, v(vcc)/2))
C_O out 0 10p
.ends
*
* ---- photorelay LEDs, in series in the LED line
* TLP170AM (Toshiba Rev.2.0.A p.5 Fig. 12.1.3, 25 C): 0.1 mA at 1.08 V, 1 mA at 1.16 V, 10 mA at 1.28 V; p.3 VF 1.1 to
* 1.4 V at 10 mA. Fit: N 1.35, IS 3.7e-18, RS 4 (1.19 V at 2 mA, 1.00 V at 10 uA).
.model DLTLP D(IS=3.7e-18 N=1.35 RS=4 CJO=30p)
* CPC1117N (IXYS DS-CPC1117N-R09 p.2: VF 0.9 / 1.2 / 1.4 V at 5 mA; p.3 VF against temperature at 25 C: about 1.19 V at
* 2 mA, 1.23 V at 5 mA). Fit: N 1.6, IS 6.4e-16, RS 3 (1.24 V at 5 mA, 0.97 V at 10 uA).
.model DLCPC D(IS=6.4e-16 N=1.6 RS=3 CJO=20p)
* c7: Panasonic AQY221N2S LED (ASCTB156E 2017-03 p.2: VF 1.14 V typ at 5 mA, 1.25 V typ / 1.5 V max at 50 mA). Fit N 1.5,
* IS 8.5e-16, RS 0.47 (1.14 V at 5 mA, 1.25 V at 50 mA, 0.95 V at 10 uA).
.model DLAQY D(IS=8.5e-16 N=1.5 RS=0.47 CJO=20p)
