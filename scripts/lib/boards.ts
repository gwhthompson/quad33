export const BOARD_NAMES = ["amplifier", "preamplifier", "power-supply", "tape-adapter", "disc-adapter"] as const
export type BoardName = (typeof BOARD_NAMES)[number]

export const FAB_ARTEFACTS = [...BOARD_NAMES, "panel"] as const
export type FabArtefact = (typeof FAB_ARTEFACTS)[number]
