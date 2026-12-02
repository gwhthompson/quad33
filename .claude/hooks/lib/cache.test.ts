import { afterEach, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, dirname, join } from "node:path"
import { changedBoards } from "./cache"

const projects: string[] = []

function writeSource(root: string, rel: string, body: string): void {
  mkdirSync(dirname(join(root, rel)), { recursive: true })
  writeFileSync(join(root, rel), body)
}

function git(root: string, ...args: string[]): void {
  const result = Bun.spawnSync(["git", "-c", "user.name=test", "-c", "user.email=test@example.com", ...args], { cwd: root })
  if (result.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr.toString()}`)
}

function makeCommittedProject(): string {
  const root = mkdtempSync(join(tmpdir(), "hook-boards-"))
  projects.push(root)
  writeSource(root, "boards/tscircuit/shared.ts", "export const pitch = 2.54\n")
  writeSource(root, "boards/tscircuit/alpha.circuit.tsx", 'import { pitch } from "./shared"\nexport default pitch\n')
  writeSource(root, "boards/tscircuit/beta.circuit.tsx", 'import Part from "../../imports/Part"\nexport default Part\n')
  writeSource(root, "imports/Part.tsx", "export default 1\n")
  writeSource(root, "boards/tscircuit/CLAUDE.md", "# Boards\n")
  git(root, "init", "-q")
  git(root, "add", ".")
  git(root, "commit", "-q", "-m", "boards")
  return root
}

async function changedBoardNames(root: string): Promise<string[]> {
  return (await changedBoards(root)).map(board => basename(board)).sort()
}

afterEach(() => {
  for (const root of projects.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe("changedBoards", () => {
  test("a clean tree touches no board", async () => {
    expect(await changedBoardNames(makeCommittedProject())).toEqual([])
  })

  test("an edit to a board entry touches that board", async () => {
    const root = makeCommittedProject()
    writeSource(root, "boards/tscircuit/beta.circuit.tsx", 'import Part from "../../imports/Part"\nexport default Part + 1\n')
    expect(await changedBoardNames(root)).toEqual(["beta.circuit.tsx"])
  })

  test("an edit to a shared board module touches the boards that import it", async () => {
    const root = makeCommittedProject()
    writeSource(root, "boards/tscircuit/shared.ts", "export const pitch = 5.08\n")
    expect(await changedBoardNames(root)).toEqual(["alpha.circuit.tsx"])
  })

  test("an edit to an imported part touches the boards that import it", async () => {
    const root = makeCommittedProject()
    writeSource(root, "imports/Part.tsx", "export default 2\n")
    expect(await changedBoardNames(root)).toEqual(["beta.circuit.tsx"])
  })

  test("a new untracked module imported by a board touches that board", async () => {
    const root = makeCommittedProject()
    writeSource(root, "boards/tscircuit/silk/mark.ts", "export const mark = 1\n")
    writeSource(root, "boards/tscircuit/shared.ts", 'export { mark as pitch } from "./silk/mark"\n')
    git(root, "add", "boards/tscircuit/shared.ts")
    git(root, "commit", "-q", "-m", "shared imports mark")
    expect(await changedBoardNames(root)).toEqual(["alpha.circuit.tsx"])
  })

  test("deleting an imported module touches the board whose import no longer resolves", async () => {
    const root = makeCommittedProject()
    unlinkSync(join(root, "boards/tscircuit/shared.ts"))
    expect(await changedBoardNames(root)).toEqual(["alpha.circuit.tsx"])
  })

  test("a file no board imports touches no board", async () => {
    const root = makeCommittedProject()
    writeSource(root, "boards/tscircuit/CLAUDE.md", "# Boards, edited\n")
    expect(await changedBoardNames(root)).toEqual([])
  })
})
