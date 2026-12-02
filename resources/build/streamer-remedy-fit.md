# Quad 33 modifications: fit sheet

Six jobs, in this order. The level falls about 4 dB overall. The jobs were fitted on 30 Oct 2026 (`resources/build/measurements/2026-10-30/README.md`).

| Job | Part out | Part in | Farnell |
|---|---|---|---|
| Tape card | FB1 | 14 ohm ERJPA3F14R0V, same pads | 2561796 |
| Tape card | Nothing | 1000 uF 25 V EEEFT1E102UP at N1 | 2766970 |
| Under the PSU | Nothing | 2 mm mild steel sheet | Your own |
| Each amp card | K52 | 2.2 k RT1206BRD072K2L | 3496767 |
| Each amp card | K52 | 220 ohm RC1206FR-07220RL | 9240900 |
| Preamp | R4, R54 (165 ohm) | 196 ohm RN73C2A196RBTDF | 2688208 |
| Preamp | C1, C51 (330 nF) | 470 nF GRM31C5C1E474JE01L | 4128559 |

## Every time

- Switch off at the Tapo plug, pull the mains lead and wait 2 minutes.
- Earth yourself on the chassis before you lift a card.
- Move SW1 only with the Quad off.
- Keep each joint under 3 s and use no hot air.
- The capture is run once the Quad is back together.

## 1. Goods-in

Meter every part before fitting it. The 14 ohm must read 13.8 to 14.2 ohm, with REL zeroed. The 1000 uF must read 800 to 1200 uF, discharged, with the meter on autorange. The 14 ohm parts carry no marking, so keep them on their tape until you fit one.

## 2. Test B, one amp card

1. Lift K52's pin 4, marked in the amp-card figure in job 5.
2. Refit the card for the distortion capture. Leave the pin lifted.

## 3. Tape-card filter

**Polarity: only this capacitor is polarised.** The black band on top marks -, and the two cut corners on the base mark +. Fit + towards SW1.

![Tape card, component side. Red shows FB1's pads and the + wire, blue the capacitor, orange the scraped patch.](streamer-remedy-fit/tape-card.svg)

**Resistor**

1. Flux FB1 and remove it at 350 to 360 °C.
2. Wick both pads flat at 330 °C and clean them with IPA.
3. Fit the 14 ohm on the same pads at 330 °C.
4. Check that J1 finger 17 to SW1 leg A reads 13.8 to 14.3 ohm.

**Capacitor, off the board**

1. Tin both terminal tips at 350 °C, 3 s or less each.
2. Tin the ends of 8 mm of 0.25 mm enamelled wire, and solder it to the + terminal.

**Capacitor, on the board**

1. Scrape a 2.0 x 1.3 mm patch to bright copper where the - terminal's tip will land, as in the figure.
2. Tin the patch thin and flat with a hot iron, before the capacitor is near it.
3. Cure a thin dot of UV mask where the + terminal will rest, because only the mask separates it from ground copper.
4. Put a small dab of cyanoacrylate gel under the middle of the can, clear of the terminals.
5. Seat the can at N1 with the - tip on the patch, and hold it until it sets.
6. Flux the - tip and solder it to the patch at 350 °C, 3 s or less. If it does not flow, stop and let it cool before trying again.
7. Run the + wire south-west, then west just south of the EH1 tab. Solder it to the south end of leg A's pad at 330 °C.

**Check with the card out**

1. In ohms, with black on leg A and red on EH1, the reading must climb into the megohms. A steady reading under about 100 ohm means stop.
2. Capacitance from leg A to EH1 must read about 1.0 mF.
3. The SW1 knob must still reach ON and back.

**Seal and power on**

1. Coat the wire, both joints and the patch with UV mask and cure it. Keep it off SW1, the can's top and the resistor.
2. Refit the card with the E2x2 at minimum gain and SW1 on. The resistor cannot be metered with the card fitted, so the card is checked from the streamer's network response and a Disc noise capture.

## 4. Steel sheet under the PSU

Use 2 mm mild steel that a magnet sticks to, 94 x 66 or 100 x 66 mm. Never use stainless or aluminium.

1. Mark the three holes on the top face with south towards you, so west is on your left. Measure from the left and bottom edges. The positions are the same on either size of sheet.

   | Hole | Drill | From left | From bottom |
   |---|---|---|---|
   | West 4BA | 4.5 mm | 3.7 mm | 27.25 mm |
   | East 4BA | 4.5 mm | 64 mm | 59 mm |
   | Angle screw, 4BA | 4.5 mm | 82 mm | 34.95 mm |

   Check that the two 4BA centres are 60.3 mm apart left to right and 31.75 mm apart bottom to top, then drill and deburr every edge. Offer the sheet up, and open a hole towards 5 mm only if its screw will not enter.
2. Take the sheet-out capture, with the Disc input shorted.
3. The power supply board carries 230 V mains, so pull the mains lead before you touch it. Undo the two white 4BA screws and lift the board.
4. Undo the angle screw and slide the sheet in, so that the four nylon supports stand on it.
5. Refit the angle screw through its hole, so that it clamps the sheet to the cage floor.
6. Refit the 4BA screws. They reach 2 mm less into the bushes, so check that both still bite.
7. Check that the mains joints clear the sheet by about 8 mm.
8. Capture with the sheet in, then with it out, then fit it for good.

![The sheet seen from above. Dimensions are in mm.](streamer-remedy-fit/steel-sheet.svg)

## 5. Both amp cards

![Amp card, component side. K52 has no silk label.](streamer-remedy-fit/amp-card.svg)

1. Cut K52's legs with sharp flush cutters, close to the body, without twisting. Lift the body away.
2. Flux each stub and take it off with the iron, one at a time. Pads 2 and 3 sit on the ground plane and need 350 to 360 °C.
3. Wick the four pads flat and clean them with IPA.
4. Fit the 2.2 k across pads 3 and 4, and the 220 ohm across pads 1 and 2.
5. Refit the cards for the distortion capture.

## 6. Preamp

All four parts have silk labels. Practise on the second preamp card first, if it is still spare.

1. Change R4 and R54 to 196 ohm. Four RIAA parts sit within 1 mm of one end and must not move. Flood both joints with fresh solder and flux, heat both ends together with two irons or the KU's flat, and slide the resistor towards the clear end. Fit the new one at 330 °C, clear end first.
2. Change C1 and C51 to 470 nF.
3. Refit the card for the overload climb and the phono-bench response.
4. Match stream to vinyl on the tape card's R7 and R10 by ear, if it needs it.
