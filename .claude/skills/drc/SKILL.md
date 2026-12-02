---
name: drc
description: Run the full tscircuit DRC ladder (netlist, placement, routing difficulty, then the full build) on a board file through the CLI. A manual trigger for the authoritative pre-commit or pre-fab check; it takes minutes on dense boards.
disable-model-invocation: true
argument-hint: "[board-file]"
allowed-tools: Bash(bun run check:drc *)
---

Run the full DRC ladder on $ARGUMENTS. Its output is below. Summarise every
warning and error in it. A board is clean only with zero warnings.

```!
bun run check:drc --report --build "$ARGUMENTS"
```

If any stage failed, stop and report it. Do not try to fix it unless I ask.
Routing-stage issues usually mean the placement needs rework (tighter
grouping, fewer crossing traces) rather than a change to the routing
configuration.
