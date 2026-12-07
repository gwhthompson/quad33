import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

export const BOARD_NAMES = ["amplifier", "preamplifier", "power-supply", "tape-adapter", "disc-adapter"] as const
export type BoardName = (typeof BOARD_NAMES)[number]

export const FAB_ARTEFACTS = [...BOARD_NAMES, "panel"] as const
export type FabArtefact = (typeof FAB_ARTEFACTS)[number]

export const boardSourcePath = (board: BoardName) => `boards/tscircuit/${board}.circuit.tsx`

const OPENING_TITLE = /^\/\*\*\n \* (\S.*? M\d{5}),/

export const boardTitle = (board: BoardName): string => {
  const source = readFileSync(fileURLToPath(new URL(`../../${boardSourcePath(board)}`, import.meta.url)), "utf8")
  const title = source.match(OPENING_TITLE)?.[1]
  if (!title) throw new Error(`${boardSourcePath(board)} must open with "/**\\n * <Name> M<drawing number>,"`)
  return title
}
