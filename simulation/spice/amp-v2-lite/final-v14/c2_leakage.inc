* v2lite-v11 final-v11 c2_leakage.inc (George, 28 Sep 2026): C2's DC leakage at its datasheet limit, as a resistor across
*      C2's plates (C_A2 apost xm, card_c47.inc). C2 is the Vishay BCcomponents 013 RLC MAL201336479E3, 47 uF 25 V: IL2
*      2.4 uA, the maximum leakage after 2 min at UR 25 V and 20 C (document 28313, Table 1: rev 03-Jul-2024 p.2, rev
*      13-Mar-08 p.115; 0.002 CR x UR, rev 03-Jul-2024 p.3), taken at C2's steady 7.5 V: 7.5 V / 2.4 uA = 3.125 Mohm. The
*      limit, not the shelf-life clause's 2 x for unbiased storage (rev 03-Jul-2024 p.5): stored parts are re-formed at
*      goods-in.
* A model of the part, not a board part: it sits in its own file because scripts/check-v2lite-netlist.ts reads only the
*      netlist files board-map.yaml lists and needs a board part for every element it finds there. Every transient deck
*      includes this file after card_c47.inc. The AC view (card_c47.patch) leaves it out: at 5 Hz it looks like 0.15 ohm in
*      series with C2's 677 ohm, and freeze11's nominal AC run with it joined moved the response by at most 0.5 mdB at 5 Hz,
*      0.13 mdB at 10 Hz and 0.014 mdB at 31.5 Hz.
R_C2LK apost xm 3.125meg
