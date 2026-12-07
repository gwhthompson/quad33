import { expect, test } from "bun:test"
import { readdirSync } from "node:fs"
import { join } from "node:path"
import { PANEL_INSTANCES } from "../../boards/tscircuit/panel-spec.ts"
import { BOARD_NAMES, boardTitle } from "./boards.ts"

const boardsDir = join(import.meta.dir, "..", "..", "boards", "tscircuit")

test("BOARD_NAMES matches the board files in boards/tscircuit/", () => {
  const onDisk = readdirSync(boardsDir)
    .filter((name) => name.endsWith(".circuit.tsx"))
    .map((name) => name.replace(/\.circuit\.tsx$/, ""))
  expect(new Set<string>(BOARD_NAMES)).toEqual(new Set(onDisk))
})

test("each board's title is the name and drawing number its source opens with", () => {
  expect(BOARD_NAMES.map(boardTitle)).toEqual([
    "Amplifier M12017",
    "Preamplifier M12019",
    "Power supply M12032",
    "Tape adaptor M12027",
    "Disc adaptor M12021",
  ])
})

test("the panel holds every board in BOARD_NAMES and no other", () => {
  const onPanel = new Set(PANEL_INSTANCES.map((instance) => instance.board))
  expect(onPanel).toEqual(new Set<string>(BOARD_NAMES))
})
