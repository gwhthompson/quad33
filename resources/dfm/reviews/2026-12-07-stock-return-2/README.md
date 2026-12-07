# Stock return 2: one change and its reviews, 7 December 2026

The change stops two hand-drawn traces from drilling two vias at one point, so the export's via merge became an assertion that fails the export; the shipped geometry is unchanged. Read the files in this order:

1. `vias.md`: the change as made and tested on its branch, with the gate figures.
2. `plan-refute.md`: the refute of the plan to merge and finish it, run against the branch. Its findings became step 2 of the build.
3. `build-review.md`: the review of the build, with four findings and two cuts.
4. `build.md`: the build record. It gives the commit for each plan step, the fix pass for the review's findings (`cce4bd29`), the check of that fix pass by a fresh reviewer, the gate figures and the watch list.

Some files they cite are working files and are not published, among them the plan (`.claude/plans/stock-return-vias-2026-12.md`), the upstream tracker (`upstream/README.md`), the project record (`resources/project-state.md`) and the manufacturing audit (`resources/dfm/DFM_AUDIT.md`).
