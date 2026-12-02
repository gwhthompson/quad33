#!/usr/bin/env bun
/**
 * Detects a tscircuit warning waved away as a tool limitation in Claude's most
 * recent reply and adds a factual note on the next UserPromptSubmit. Advisory
 * only: legitimate false-positive classifications exist, so it never blocks.
 */
import { existsSync } from "node:fs"
import { join } from "node:path"
import { isHooksDisabled, writeAdditionalContext } from "./lib/output"

const FALSE_POSITIVE_RECORD = "resources/design-rationale/V5_LAYOUT_VALIDATION_AMP_2026-05-03.md"
const INITIAL_TAIL_BYTES = 64 * 1024
const MAX_TAIL_BYTES = 4 * 1024 * 1024

const RATIONALISATION_RE = /\b(known|cosmetic|rendering|visualization|visualisation|qa[-\s]?(?:tool|model)?|tool|analyzer|analyser|false[-\s]positive)\s+(bug|artefact|artifact|issue|limitation|quirk)/i
const FAB_OK_RE = /\b(fab|manufactur(?:e|ing|ed)?|will\s+work|will\s+be\s+fine|won['’]?t\s+matter|electrically\s+(?:fine|ok|correct)|drill[-\s]wall|plated[-\s]through)/i

interface TranscriptRow {
  readonly type?: unknown
  readonly message?: { readonly content?: unknown }
}

interface TextBlock {
  readonly type: "text"
  readonly text: string
}

function isTextBlock(block: unknown): block is TextBlock {
  return typeof block === "object" && block !== null &&
    (block as Partial<TextBlock>).type === "text" && typeof (block as Partial<TextBlock>).text === "string"
}

function assistantTextOf(line: string): string | null {
  let row: TranscriptRow
  try {
    row = JSON.parse(line) as TranscriptRow
  } catch {
    return null
  }
  if (row.type !== "assistant" || !Array.isArray(row.message?.content)) return null
  const texts = row.message.content.filter(isTextBlock).map(block => block.text)
  return texts.length > 0 ? texts.join("\n") : null
}

async function lastAssistantText(transcriptPath: string): Promise<string | null> {
  const transcript = Bun.file(transcriptPath)
  for (let tailBytes = INITIAL_TAIL_BYTES; ; tailBytes *= 2) {
    const readsWholeFile = tailBytes >= transcript.size
    const lines = (await transcript.slice(readsWholeFile ? 0 : transcript.size - tailBytes).text()).split("\n")
    if (!readsWholeFile) lines.shift()
    for (const line of lines.reverse()) {
      const text = line.trim() ? assistantTextOf(line) : null
      if (text !== null) return text
    }
    if (readsWholeFile || tailBytes >= MAX_TAIL_BYTES) return null
  }
}

function excerptAround(text: string, pattern: RegExp): string {
  const match = text.match(pattern)
  const index = match?.index ?? 0
  const start = Math.max(0, index - 60)
  const end = Math.min(text.length, index + (match?.[0].length ?? 0) + 80)
  return text.slice(start, end).replace(/\s+/g, " ").trim()
}

if (isHooksDisabled()) process.exit(0)

const input = (await Bun.stdin.json()) as { transcript_path?: unknown }
const transcriptPath = typeof input.transcript_path === "string" ? input.transcript_path : null
if (!transcriptPath || !existsSync(transcriptPath)) process.exit(0)

const replyText = await lastAssistantText(transcriptPath)
if (!replyText || !RATIONALISATION_RE.test(replyText) || !FAB_OK_RE.test(replyText)) process.exit(0)

await writeAdditionalContext(
  "UserPromptSubmit",
  [
    `The previous reply describes a warning as a known, tool or rendering issue and says the board will be fine to fabricate: "...${excerptAround(replyText, RATIONALISATION_RE)}..."`,
    ...(existsSync(join(process.env.CLAUDE_PROJECT_DIR ?? process.cwd(), FALSE_POSITIVE_RECORD))
      ? [`The tscircuit warnings this project has recorded as false positives are listed in ${FALSE_POSITIVE_RECORD}, sections 8 and 11.`]
      : []),
    "In this project a warning counts as benign only when an ADR, a design-rationale record or a GitHub issue records that warning class as a false positive, or when a second check such as the gerber export, a SPICE result or another tool confirms it in this case. Otherwise it is treated as a real warning, because a real fault on a fabricated board means discarding the board.",
  ].join("\n"),
)
