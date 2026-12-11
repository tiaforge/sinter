# Compile-time reactivity prototype (js-framework-benchmark page)

The lean runtime without proxies. Plain state; each handler marks the paths in its compiler write list (`w`) as dirty
bits; the flush re-runs only the bindings whose deps (`d`) meet them. A `$m(row, …)` mark queues one row for a patch.
The selection index (`s`) keeps a Map from id to row. Rows come from the template's make plan, with no effect per binding.

- `rt.js`: the shared part (batching, delegated events, keyed list with LIS)
- `page.js`: hand-written to stand for what the generator would emit from the page's IR

  node build.mjs /tmp/out && cp -r /tmp/out bench/js-framework-benchmark/dist-ct
  CHROME=… node self.mjs dist dist-lean dist-ct --loads 4 --reps 10    (from bench/js-framework-benchmark)

Medians, script / total ms (4 loads × 10 reps):

| op | main | lean (proxies) | prototype |
| --- | ---: | ---: | ---: |
| create 1k | 3.8 / 36.0 | 8.6 / 39.7 | 3.9 / 34.8 |
| replace 1k | 6.8 / 32.9 | 15.3 / 43.4 | 7.0 / 34.1 |
| update 10th | 1.2 / 10.3 | 1.1 / 9.7 | 0.4 / 10.5 |
| select row | 0.6 / 0.6 | 1.7 / 1.7 | 0.2 / 0.3 |
| swap rows | 0.4 / 4.5 | 0.9 / 4.5 | 0.4 / 5.7 |
| remove row | 0.6 / 3.8 | 1.7 / 4.8 | 0.5 / 3.6 |
| append 1k | 3.1 / 36.2 | 14.0 / 47.0 | 2.9 / 37.3 |
| clear 1k | 3.9 / 4.0 | 5.6 / 5.8 | 4.0 / 4.1 |
| create 10k | 34.4 / 385 | 105.9 / 465 | 34.6 / 384 |
| MB with 1k rows | 2.38 | 4.00 | 2.20 |
| JS loaded, gzip | 11.1 KB | 5.0 KB | 1.8 KB |
