# Fixtures

These are fabrication files with real defects in them. They prove that the manufacturing gates still catch what they are there to catch.

Each of 52 folders in [`dfm/`](dfm/) is one class of defect. Its `expect.json` says what the defect is, which check must catch it and the result that check must give. All but one also hold a file with the defect and a clean twin.

[`dfm/live-snapshots/`](dfm/live-snapshots/) is the build of all five boards from 8 July 2026, before the fix for the supply-to-ground shorts. The self-test expects those shorts on every board.

`bun run check:gates-selftest` runs them all, and `check:fab` runs it before any other gate.
