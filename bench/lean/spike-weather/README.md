# Weather spike: how small the lean script gets by hand

Working files of a spike, kept for reference; nothing here is built or tested by the repository. The findings are in
`docs/proposals/redesign-notes/lean-direct.md`, section 8za.

The spike started from the built weather page script of commit e745166 (blocking head, 9,849 B gzip -9) and edited
it by hand, one step per checkpoint, running the benchmark's 22 Playwright tests and the behaviour probes after each.
Names and shapes are those of that build, older than the wired table and the later switches.

- `c0.js` … `c15.js`: the script after each step, formatted. `c15.js` is the smallest with every behaviour kept
  (7,594 B minified and gzipped). `c13` was a step that did not pay and was dropped. `*-live.js`: the same for a copy
  of the page whose list stays rendered during loads (for the list-move probes).
- `w-*.js`: `c15.js` with one behaviour dropped each; `w-all.js` with all of them dropped (5,672 B, still passes the
  22 tests).
- `results.txt`: size and test result per checkpoint. `notes.txt`: the dropped step.
- `probe.mjs`, `probe2.mjs`: the behaviour probes (now `test/vite/weather-behaviour.test.ts`); `probe*.txt` their
  output per checkpoint.
- `min.mjs` minifies a checkpoint; `check.sh`, `live.sh`, `e2e-prebuilt.sh` build a dist around a script and run the
  benchmark's suite on it; `attr.py`, `whatif.py` attribute bytes. They hold paths of the container they ran in.
- `parts/`: the base script split into runtime, app code and page tables.

What each step did (gzip bytes saved): c1 path finder by child index (186), c2 static wiring (566), c3 list written
for the page's one list (241), c4 branch without else, nodes as an array (89), c5 resource loader (255), c6 scope
fields and request wrappers (178), c7 events, hold and model (307), c8 computeds emitted once (17), c9 root lookup
without the id map (76), c10 state roots and handler scope (39), c11 `$meta`/`$r` as plain objects (72), c12 empty
marker ranges (132), c14 smaller folds (92), c15 (5).
