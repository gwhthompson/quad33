const LONGEST_TYPED_PROMPT = 600
const TAGGED_OPENING_RE = /^\s*</
const PLACEMENT_VERB_RE = /\b(place|position|move|reposition|rearrange|rotate|lay\s+out)\b/i
const PART_TERM_RE = /\b(pcb|footprint|courtyard|silkscreen|capacitor|resistor|inductor|diode|transistor|op-?amp|connector)\b|\.circuit\.tsx|\b(amplifier|amp|preamp(lifier)?|psu|power[-\s]supply|tape[-\s]adapt[eo]r|disc[-\s]adapt[eo]r|streamer)\s+(card|pcb|board)\b/i
const REFDES_RE = /\b(R|C|U|J|Q|D|L|FB|TP|SW|F|Y|K)\d{1,3}\b/
const PCB_COORDINATE_RE = /\bpcb[xy]\b/i
const ADD_TO_BOARD_RE = /\badd\b[^.\n]{0,60}\bto\b[^.\n]{0,30}\b(circuit|board)\b/i

export interface UserPromptSubmitInput {
  readonly prompt?: unknown
  readonly agent_id?: unknown
}

function isShortUntaggedPrompt(prompt: string): boolean {
  return prompt.length <= LONGEST_TYPED_PROMPT && !TAGGED_OPENING_RE.test(prompt)
}

function asksForPlacement(prompt: string): boolean {
  return PCB_COORDINATE_RE.test(prompt) ||
    ADD_TO_BOARD_RE.test(prompt) ||
    (PLACEMENT_VERB_RE.test(prompt) && (PART_TERM_RE.test(prompt) || REFDES_RE.test(prompt)))
}

export function isTypedPlacementPrompt(input: UserPromptSubmitInput): boolean {
  const firesInsideSubagent = input.agent_id !== undefined
  if (firesInsideSubagent || typeof input.prompt !== "string") return false
  return isShortUntaggedPrompt(input.prompt) && asksForPlacement(input.prompt)
}
