# Open in Claude on Windows, with a stand-in (OR-225, core-windows, 2026-12-29)

In this folder, on Windows: `node setup.mjs`, then `node rig.mjs <core with node_modules> exe dry "kept elsewhere" both` (a fake wt.exe, no window), then the same with `real`: three short Windows Terminal windows. `none` in place of the folder's name is the control.
Read `CLAUDE_CONFIG_DIR` and `conversation_found` in what it prints. claude as a .cmd, after a rig run: `node direct.mjs <core> <settings folder, or none>`, one window.

Port 8971. The windows close by themselves. Say so before a real run: each takes the front. The rig keeps every folder that holds a real claude off the host's PATH; run dry first all the same.
`rig.mjs cmd` does not work: a .cmd stand-in is not run as a desk here, which is why direct.mjs is there.
