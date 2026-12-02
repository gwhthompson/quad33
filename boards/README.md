# Boards

These are the new circuit cards for the Quad 33, one TypeScript file each in [`tscircuit/`](tscircuit/). tscircuit draws each card's schematic, copper and 3D model from its file, and the factory's files come from the same code.

- Amplifier M12017, fitted twice: [`amplifier.circuit.tsx`](tscircuit/amplifier.circuit.tsx)
- Preamplifier M12019: [`preamplifier.circuit.tsx`](tscircuit/preamplifier.circuit.tsx)
- Disc adaptor M12021: [`disc-adapter.circuit.tsx`](tscircuit/disc-adapter.circuit.tsx)
- Tape adaptor M12027: [`tape-adapter.circuit.tsx`](tscircuit/tape-adapter.circuit.tsx), with the Wi-Fi streamer it carries in [`streamer.tsx`](tscircuit/streamer.tsx)
- Power supply M12032: [`power-supply.circuit.tsx`](tscircuit/power-supply.circuit.tsx)

[`panel-spec.ts`](tscircuit/panel-spec.ts) lays out the production panel that holds all six cards. Open [`amplifier.circuit.tsx`](tscircuit/amplifier.circuit.tsx) first: its opening comment walks the card in signal order. `bun run build:board amplifier` builds it.
