# Bench-configuration prediction, 5 Oct 2026

`solutions/benchnum14/out/pred_response.json` is the predicted response of the v2-lite card and of the original card in the bench configuration, the file the bench plan names. It is the one file published from three working folders that sat outside git, which hold the scripts and runs behind it; those folders and the bench plan are not published.

The scripts sweep the frozen deck in `../final-v14/`. The original card's curve comes from two of those working folders, not from that deck. A re-run on 25 Nov 2026 against the deck as then committed in the working repository, whose history is not published, reproduced the file byte for byte (sha256 `c1f69d28fc815f6ac2aa13ba1eee7e6749920468ca7e7156138211e4df3dbca5`). The file was committed after the measurements of 25 Oct; the scripts' file times are 5 Oct.
