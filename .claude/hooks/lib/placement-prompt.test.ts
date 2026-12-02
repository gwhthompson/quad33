import { describe, expect, test } from "bun:test"
import { isTypedPlacementPrompt } from "./placement-prompt"

const subagentReport = `## Report

Verdict: the preamp board passes. I moved the review notes into the record, checked each cap against the board, and the pins on U3 match the datasheet. ${"Detail line about the board and its pins. ".repeat(20)}`

describe("isTypedPlacementPrompt", () => {
  test("a typed request to move a capacitor fires", () => {
    expect(isTypedPlacementPrompt({ prompt: "Move C12 closer to U1 on the preamp" })).toBe(true)
    expect(isTypedPlacementPrompt({ prompt: "can you move the decoupling capacitor next to the op-amp?" })).toBe(true)
    expect(isTypedPlacementPrompt({ prompt: "set pcbX for R5 to 12" })).toBe(true)
  })

  test("a board named in either spelling of adaptor fires", () => {
    expect(isTypedPlacementPrompt({ prompt: "rotate the switch on the tape adaptor board" })).toBe(true)
    expect(isTypedPlacementPrompt({ prompt: "rotate the switch on the disc-adapter board" })).toBe(true)
  })

  test("a long report handed back by a subagent does not fire", () => {
    expect(isTypedPlacementPrompt({ prompt: subagentReport })).toBe(false)
  })

  test("a prompt that opens with a tag, as automated notices and marked pastes do, does not fire", () => {
    expect(isTypedPlacementPrompt({ prompt: "<task-notification>moved C12 on the preamp board</task-notification>" })).toBe(false)
  })

  test("a prompt inside a subagent does not fire", () => {
    expect(isTypedPlacementPrompt({ prompt: "Move C12 closer to U1", agent_id: "a1b2" })).toBe(false)
  })

  test("common words alone do not fire", () => {
    expect(isTypedPlacementPrompt({ prompt: "move on to the board review and check the cap pins" })).toBe(false)
    expect(isTypedPlacementPrompt({ prompt: "what does the layout look like?" })).toBe(false)
  })
})
