# Performance

The space bench (`tests/e2e/space-bench.e2e.ts`) opens a big Private Space in the real UI and prints what a user would
feel. Numbers, not a gate: shared CI runners are too noisy.

## Run it

```sh
cargo build --release -p thoth-host --bin thoth-host-stdio
SPACE_BENCH=1 BENCH_PAGES=10000 BENCH_HOST=$PWD/target/release/thoth-host-stdio BENCH_OUT=/tmp/bench.jsonl pnpm e2e space-bench
```

- `BENCH_PAGES` is the page count (up to 50000; a 50k run takes about 5 minutes plus a 2 minute setup).
- `BENCH_OUT` appends one JSON line per run: `pages, date, host, first_open_visible, first_open_ready, search_median,
  scroll_max_frame, later_open` (milliseconds).
- `BENCH_TASKS=1` adds tasks to every fifth page and times the Tasks view.

Pages are realistic: 90% start with a `thoth_id` frontmatter line, every 20th page shows a 2 KB image.

What the lines mean:

- `first_open_visible`: from the click that opens the space to the first tree row (`treeitem`) on screen. This is when
  the user can see something.
- `first_open_ready`: from the same click until search finds the newest page (the index is done). It includes the 5 s
  scroll below, so it can not be lower than about 5 s.
- `scroll_max_frame`: while indexing, the tree is scrolled with the mouse wheel for 5 s; the longest frame
  (`requestAnimationFrame` delta) in that time. 16 ms is smooth, 100 ms and more is a visible stall.
- `search_median`: five palette searches, input to first result.
- `later_open`: closing and opening the same space again (the index is reused).

## Machine

Apple M4, 16 GB RAM, macOS 15.8.3 (24H241). Release host binary. Commit 0e1cb9ca (0.18.0 code) with the bench changes
of this file's commit. Date 2026-12-18.

## 10,000 pages

| run | first_open_visible | first_open_ready | search_median | scroll_max_frame | later_open |
| --- | --- | --- | --- | --- | --- |
| baseline (0.18.0) | 39,042 ms | 44,547 ms | 141 ms | 133 ms | 4,499 ms |

## 50,000 pages

| run | first_open_visible | first_open_ready | search_median | scroll_max_frame | later_open |
| --- | --- | --- | --- | --- | --- |
| baseline (0.18.0) | 204,455 ms | 212,496 ms | 171 ms | 650 ms | 21,264 ms |

The baseline shows nothing until the index is nearly done (visible is close to ready), and the tree stalls while it
builds. 0.19.0 is measured against these rows.
