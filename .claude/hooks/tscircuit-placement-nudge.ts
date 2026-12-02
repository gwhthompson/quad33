#!/usr/bin/env bun
import { isHooksDisabled, writeAdditionalContext } from "./lib/output"
import { type UserPromptSubmitInput, isTypedPlacementPrompt } from "./lib/placement-prompt"

if (isHooksDisabled()) process.exit(0)

const input = (await Bun.stdin.json()) as UserPromptSubmitInput
if (!isTypedPlacementPrompt(input)) process.exit(0)

await writeAdditionalContext(
  "UserPromptSubmit",
  "This prompt reads as a board placement task. mcp__tscircuit__tscircuit_describe_component returns a placed part's courtyard and pad positions, which bound its pcbX/pcbY; for a part not yet imported, mcp__tscircuit__tscircuit_jlc_get_part says only whether EasyEDA has its footprint. The placement rules are in .claude/rules/tscircuit-placement.md.",
)
