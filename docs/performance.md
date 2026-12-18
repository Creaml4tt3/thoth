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

- `t0` is taken right before `pickSpace(page)`, so it covers the whole path from the welcome screen: the folder look,
  the 500 ms guard before the button works, the click and the open. It is not only the click.
- `first_open_visible`: from `t0` to the first tree row (`treeitem`) on screen. This is when the user can see something.
- `first_open_ready`: from the same `t0` until a palette search finds the newest page (the index is done). The bench
  probes after each 1 s scroll slice, so it has about 1 s resolution, and it is not tied to the scroll.
- `scroll_max_frame`: while indexing, up to five 1 s slices of mouse-wheel scrolling over the tree, a probe after each;
  the longest frame (`requestAnimationFrame` delta) inside the slices. 16 ms is smooth, 100 ms and more is a visible stall.
- `scroll_during_indexing`: `true` when the index was still unfinished when the first scroll slice began, so
  `scroll_max_frame` really measured scrolling during indexing. `false` means the index was ready before any scroll
  (`scroll_max_frame` is 0 and says nothing about smoothness). The baseline is `false` everywhere: nothing shows before
  the index is done.
- `search_median`: five palette searches, input to first result.
- `later_open`: closing and opening the same space again (the index is reused), to the first tree row. It is measured
  through the "New Private Space" button path (the app lists recent spaces and does not reopen by itself), so it is
  not comparable with `later_open` values from before 0.19.0, which waited for the tree itself.

The `thoth_id` values have the `newStableId` shape (UUIDv7), so the host adopts them. With the old random v4 ids the
host ignored them and a first open was far faster, so numbers from before this change are not comparable either.

## Machine

Apple M4, 16 GB RAM, macOS 15.8.3 (24H241). Release host binary. Commit 0e1cb9ca (0.18.0 code) with the bench changes
of this file's commit. Date 2026-12-18.

## 10,000 pages

| run | first_open_visible | first_open_ready | search_median | scroll_max_frame | later_open |
| --- | --- | --- | --- | --- | --- |
| baseline (0.18.0), valid `thoth_id`s | 491,693 ms | 494,062 ms | 318 ms | 33 ms (`scroll_during_indexing` true) | 5,353 ms |

## 50,000 pages

| run | first_open_visible | first_open_ready | search_median | scroll_max_frame | later_open |
| --- | --- | --- | --- | --- | --- |
| baseline (0.18.0), old v4 `thoth_id`s | 204,455 ms | 212,496 ms | 171 ms | 650 ms | 21,264 ms |

The 50k row was measured before the ids got the UUIDv7 shape and with the old scroll clock (one 5 s window), so it is not
comparable with the 10k row; it is to be re-run (about 1 h or more with valid ids at the 10k rate, which grows faster than
linearly) before 0.19.0 is compared at 50k. The 10k row took 8.8 min.

The baseline shows nothing until the index is nearly done (visible is close to ready), and the tree stalls while it
builds. 0.19.0 is measured against these rows.
