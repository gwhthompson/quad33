# Original unit readings, 3 April 2026

The Quad 33, serial 6264, was unmodified when these readings were taken: every card and part was as it left the factory. The unit ran from 230 V AC mains, and every reading was taken with a UNI-T UT210D meter.

| Point | Reading |
|---|---|
| Mains | 230 V AC |
| Across C502 | 17.04 V DC |
| Across MR500, the HT zener | 11.36 V DC |
| Across C500 | 11.46 V DC |
| C500 to earth, the HT rail | 11.40 V DC |
| SK6 pin 4, the DC switching output | 6.93 V DC |

The HT current follows from the readings: 17.04 V less 11.40 V leaves 5.64 V across the 240 Ω filter, R500 and R501 in series, which gives 23.5 mA.

R15 and R16 on the filter board M12029, which run to earth in this unit, were metered later at 4.620 kΩ and 4.580 kΩ.

`simulation/original/disc-path.cir` is checked against the HT rail, the MR500 and the HT current figures.
