* id: chassis-mesh-pressed
* title: final-v12 M12029 tone mesh, Cancel pressed, balance RV5 at centre (LH channel), on the amp card's A5 to A7 (p5, p6, p7).
* Cancel pressed: the bass pot and C3 / C4 are out (R3 and R4 meet at pin 6); the treble wiper leg R6 is lifted, its free end
*      tied to 0 V by Rr6openM 1e12 ohm (a DC path for the node, as final-v11; not a part).
* Chassis parts, not the card. Plain element lines: valid as a SPICE .include (transient decks, in place of final-v11's
*      chassis_mesh.inc) and as a harness bench.py patch joined after card_c47.patch (AC).
* final-v12's filter-board upgrades, both channels (George, 28 Sep 2026; a2-final): R3M / R4M = R3 / R4 (R10 / R11 on
*      the right) 5.62 k 0.1 %, Yageo RC55Y-5K62BI (Farnell 9502483), were 5.6 k 5 % carbon; C5balM = C5 (C6) 470 uF
*      25 V Panasonic EEU-FR1E471 (Farnell 2508126), was 100 uF. Other values the supplement's, as final-v11's
*      chassis_mesh.inc (sha256 276954de7313...) where shared; element lines as a2-final's
*      designs/A2F_<view>/final-v11/chassis_mesh.inc, value text verbatim (0.00047 = 470 uF, 5620 = 5.62 k).
* respin: no
R3M p5 p6 5620
R4M p6 p7 5620
C1M p5 nt1M 33n
R5M nt1M nt2M 10k
RV3aM nt2M ntwM 5000
RV3bM ntwM nt1M 5000
C2M nt2M p7 33n
R7M nt2M p6 1meg
R6M ntwM nr6M 560
Rr6openM nr6M 0 1e12
R8M p7 bl1M 100
C5balM bl1M bl2M 0.00047
RV5M bl2M 0 500
