* id: chassis-mesh-boost
* title: final-v12 M12029 tone mesh, Cancel released, Bass at full boost (wiper at the pin-5 end: RV4aM 1 ohm, a modelling
*      stub, not zero), Treble and Balance at centre (LH channel), on the amp card's A5 to A7. The like-for-like
*      thump view: scored against the original at full boost (thump_original_ref.txt).
* Chassis parts, not the card. Plain element lines: valid as a SPICE .include (transient decks, in place of final-v11's
*      chassis_mesh.inc) and as a harness bench.py patch joined after card_c47.patch (AC).
* final-v12's filter-board upgrades, both channels (George, 28 Sep 2026; a2-final): R3M / R4M = R3 / R4 (R10 / R11 on
*      the right) 5.62 k 0.1 %, Yageo RC55Y-5K62BI (Farnell 9502483), were 5.6 k 5 % carbon; C5balM = C5 (C6) 470 uF
*      25 V Panasonic EEU-FR1E471 (Farnell 2508126), was 100 uF. Other values the supplement's, as final-v11's
*      chassis_mesh.inc (sha256 276954de7313...) where shared; element lines as a2-final's
*      designs/A2F_<view>/final-v11/chassis_mesh.inc, value text verbatim (0.00047 = 470 uF, 5620 = 5.62 k).
* respin: no
R3M p5 nb1M 5620
RV4aM nb1M p6 1
RV4bM p6 nb2M 47000
C3M nb1M p6 3.3e-08
C4M p6 nb2M 3.3e-08
R4M nb2M p7 5620
C1M p5 nt1M 3.3e-08
R5M nt1M nt2M 10k
RV3aM nt2M ntwM 5000
RV3bM ntwM nt1M 5000
C2M nt2M p7 3.3e-08
R7M nt2M p6 1meg
R6M ntwM p6 560
R8M p7 bl1M 100
C5balM bl1M bl2M 0.00047
RV5M bl2M 0 500
