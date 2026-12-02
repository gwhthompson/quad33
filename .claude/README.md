# The agent setup

This folder holds the hooks, rules and skills I used with Claude Code to design and check the replacement boards. Claude Code does not load this file. It is here for anyone reading the tree. Paths that start `hooks/`, `rules/` or `skills/` are in this folder, and the rest are from the repository root.

## Setting it up

- Run `bun install` at the repository root. The hooks import `@tscircuit/core`, `@tscircuit/checks` and React from the root `node_modules`, and until `bun install` has run there, the session-start hook and the two Stop hooks exit without doing anything.
- Run `bun install` in `tools/board-query/` for the board query server. It has its own `package.json` and `bun.lock`.
- `settings.json` registers the five hooks below, enables the board query server from `.mcp.json`, asks before a push, a pull request, comment or merge, a new issue, a release, any `gh api` call or an npm publish, and keeps the `CLAUDE.md` copies under `dist/` out of context.
- In an interactive session the hooks and the server wait until you accept the workspace trust dialog for the folder. Under `claude -p` the folder counts as trusted, so the hooks run at once. Read them before scripting `-p` over a clone.
- `TSCIRCUIT_DRC_HOOKS=0` turns the tscircuit hooks off.

## Hooks

| Hook | Event | What it does | Why it is there |
|---|---|---|---|
| `hooks/tscircuit-drc-session-start.ts` | SessionStart | Renders every board at the netlist tier and puts into context each issue that `check:drc` fails on: any error or warning except those accepted by name in `scripts/lib/gates/drc-gate.ts`, and any entry there that a board no longer raises. It renders again only when a board, an import, the lockfile or the check code has changed, and otherwise reports the last result. | A session starts from what the gate would fail, not from notes. |
| `hooks/tscircuit-placement-nudge.ts` | UserPromptSubmit | On a short typed prompt about placing or moving parts on a board, says that the board query server's `tscircuit_describe_component` returns a placed part's courtyard and pad positions, which bound its `pcbX` and `pcbY`, and points to the placement rule. It stays quiet on a prompt longer than 600 characters, one that opens with a tag (a background task's report, a marked paste) and one inside a subagent. | Guessed footprint sizes and clearances caused DRC churn (`rules/tscircuit-placement.md`). |
| `hooks/tscircuit-downplay-nudge.ts` | UserPromptSubmit | If the last reply waved a warning away as a tool limitation while saying the fab would be fine, states what the reply said, where the recorded false positives are listed, and when this project counts a warning as benign. | A reply once called a DRC split "a known QA-model limitation" and said the fab would work. |
| `hooks/tscircuit-drc-stop.ts` | Stop | Runs placement DRC on the boards that changed since the last commit, screened by the same accepted-warning list as `check:drc`, counting a board as changed when any file it imports from `boards/tscircuit/` or `imports/` changed. It blocks the end of the turn once for each set of issues that differs from the last one it reported, then lets the turn end even if those issues remain. | Zero warnings are required before a board is called clean (`skills/drc/SKILL.md`). |
| `hooks/tscircuit-drc-routing.ts` | Stop, in the background | Runs the routing tier on the same changed boards and wakes the session with what it finds, which can repeat the placement issues. | Every board sets `routingDisabled`, which switches the routing tier off at build. This hook and the `check:routing` gate are the only places it runs, as the header comment of `scripts/check-fab.ts` says. |
| `hooks/lib/` | shared | `cache.ts` finds the changed boards through each board's import graph, caches results by file time and fingerprints issue sets. `placement-prompt.ts` decides whether a prompt is a typed placement request. `drc.ts` renders a board at a tier through `@tscircuit/core` and `@tscircuit/checks`. `output.ts` writes hook output within Claude Code's size limits and holds the off switch. | |

## Rules

Each rule loads only when a matching file is read or edited.

| Rule | Loads for | What it holds |
|---|---|---|
| `rules/tscircuit-design.md` | `boards/tscircuit/**`, `imports/**` | The ten layout essentials with their sources, part notes, and the build and check commands. |
| `rules/tscircuit-placement.md` | the board `.circuit.tsx` files | Query the board query server before placing anything, and my layout bar. |
| `rules/spice-references.md` | the SPICE decks and the SPICE gate scripts | Grep the local ngspice and LTspice manuals before writing syntax, and the known gotchas. |
| `rules/tscircuit-contributing.md` | `package.json` | Where the version pins are recorded, that the project carries no package patch, and that nothing is pushed or filed upstream without my approval. |

## Skills

| Skill | What it does |
|---|---|
| `skills/boards/` | The project's tscircuit skill: how these boards are placed, routed by hand and checked, how to read a built board through the board query server and search JLC parts, and where tscircuit's props and CLI are documented. It pre-approves `bun run build:board`, the `bun run check` gates and the ten board query tools. |
| `skills/simulation/` | Running and checking the ngspice decks, with the mistakes that kept coming back (the BC109 model, C103 and C104, R403, the R300 wire link). |
| `skills/drc/` | `/drc <board>` runs the full DRC ladder by hand and reports what it finds. Its only pre-approved command is the one it runs. |

## The board query server

The `boards` skill's guidance assumes this server is registered, and the placement rule requires its calls before any part moves. The server is `tools/board-query/server.ts`. It answers questions about a built board: placement, nets, pours, regions and renders, plus JLC part lookups. A board whose source is newer than its build is rebuilt first, which writes under `dist/` and can regenerate the board's stitch-via file. `.mcp.json` at the repository root registers it:

```json
{
  "mcpServers": {
    "tscircuit": {
      "command": "bun",
      "args": ["run", "tools/board-query/server.ts"]
    }
  }
}
```

A clone cannot approve its own server. The `enabledMcpjsonServers` entry in `settings.json` is ignored until the folder is trusted, and until then the server waits for approval.

## From a hook to a gate

One path through the files, from editing a board to the check before an order:

1. A board file under `boards/tscircuit/` changes, and the turn ends.
2. `hooks/tscircuit-drc-stop.ts` renders that board at the placement tier through `hooks/lib/drc.ts` and blocks the end of the turn once for each set of issues that differs from the last one it reported.
3. `hooks/tscircuit-drc-routing.ts` runs the routing tier through `runRoutingAndPlacementChecks` in `scripts/lib/gates/routing-tier.ts`.
4. `scripts/check-routing.ts`, the `check:routing` gate, runs the same module, so the hook and the gate cannot drift apart.
5. `bun run check:fab` runs `check:routing` with the other gates before any fabrication order.

## What is not here

- User-level configuration, which lives outside the repository.
- Claude Code's auto memory.
- The per-task plans and briefs.
- Hooks that only make sense on my machine, and my local settings file.
