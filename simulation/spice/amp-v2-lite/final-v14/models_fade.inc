.model DAW D(IS=1e-12 N=1 RS=0.1)
.model DSTEER D(IS=1e-14 N=1 RS=5)
.subckt OPOUT tgt vcc vee out
B_A a 0 V = min(1, max(0, (v(vcc)-v(vee)-2.0)/1.8))
R_A a 0 1e9
B_T tt 0 V = max(v(vee), min(v(vcc), v(tgt)))
R_T tt 0 1e9
B_SRC vcc out I = min(40m*v(a), max(0, v(a)*(v(tt)-v(out))/2))
B_SNK out vee I = min(40m*v(a), max(0, v(a)*(v(out)-v(tt))/2))
D_OP out vcc DSTEER
D_ON vee out DSTEER
R_LK out vee 1e9
C_O out vee 1n
.ends
.subckt OPFOL inp vcc vee out
X_O inp vcc vee out OPOUT
D_IP inp vcc DSTEER
D_IN vee inp DSTEER
.ends
.subckt OPATRAN inp inn vcc vee out
G_a 0 x inp inn 0.1
R_a x 0 1meg
V_XH xh vcc DC 0.3
D_XH x xh DAW
V_XL xl vee DC -0.3
D_XL xl x DAW
C_a x 0 15.9n
X_O x vcc vee out OPOUT
D_IPP inp vcc DSTEER
D_IPN vee inp DSTEER
D_INP inn vcc DSTEER
D_INN vee inn DSTEER
.ends
