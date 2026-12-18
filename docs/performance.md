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
  A slice counts only when the Getting ready view (its progress bar) shows at both its ends.
- `scroll_during_indexing`: `true` when at least one slice counted, so `scroll_max_frame` really measured scrolling
  while the index was built. `false` means none did (`scroll_max_frame` is 0 and says nothing about smoothness).
- What the scroll measured: the bench spreads its pages over 100 folders (`F0` to `F99`), all closed, so every slice
  scrolled a list of about 100 rows. Scrolling a large open list (a flat Space with thousands of pages at the top, or a
  folder of thousands opened) was not measured, during indexing or after.
- The rows below were measured before the bench counted slices by the view. Then a slice counted once a probe had not
  found the index, and a probe can miss after the Shell is up: so the baseline rows (0.18.0 shows nothing before the
  index is done) measured the ready Shell's tree, not indexing, whatever their `scroll_during_indexing` says. In the
  10k "after task 10" runs the view lasted about 11 s and five slices with probes about 10 s from about 2 s, so the
  last slice may have fallen after it closed. Not re-run.
- `search_median`: five palette searches, input to first result.
- `later_open`: closing and opening the same space again (the index is reused), to the first tree row. It is measured
  through the "New Private Space" button path (the app lists recent spaces and does not reopen by itself), so it is
  not comparable with `later_open` values from before 0.19.0, which waited for the tree itself.

The `thoth_id` values have the `newStableId` shape (UUIDv7), so the host adopts them. With the old random v4 ids the
host ignored them and a first open was far faster, so numbers from before this change are not comparable either.

## Machine

Apple M4, 16 GB RAM, macOS 15.8.3 (24H241). Release host binary. Commit 0e1cb9ca (0.18.0 code) with the bench changes
of this file's commit. Date 2026-12-18.

0.19.0 rows: release host binary, commit e903e99a plus the bench change of the 0.19.0 numbers commit, Apple M4, 2026-12-18.
Before the runs `ps` showed Spotlight's `mds_stores` at about 113% CPU and `mediaanalysisd` at about 30% (not started by
the bench, not stopped); the machine was not otherwise idle, so the "ready" times carry that noise. Each row is the
median of three runs; the three values are in the line below each table.

"0.19.0 after task 10" rows: release host binary, commit 7b9efa80 (task 10: no page-id moves on a first open, search
rows in one run, read-ahead, write-ahead log emptied after a big reconcile), Apple M4, 2026-12-19, runs under
`caffeinate -i`. `ps` before each run: 10k run 1 `contactsd` 59% and `AddressBookManager` 57%; runs 2 and 3
`fseventsd` 126% and 120% (the bench had just written 10,000 files); the 50k run idle (nothing over 12%). An earlier set of
10k runs was dropped: the Mac went to sleep for 169 s inside one of them (`pmset -g log`), which read as a 189 s open.

## 10,000 pages

| run | first_open_visible | first_open_ready | search_median | scroll_max_frame | later_open |
| --- | --- | --- | --- | --- | --- |
| baseline (0.18.0), valid `thoth_id`s | 491,693 ms | 494,062 ms | 318 ms | 33 ms (the ready Shell, see above) | 5,353 ms |
| 0.19.0 (median of 3) | 874 ms | 46,187 ms | 176 ms | 33 ms (`scroll_during_indexing` true) | 5,672 ms |
| 0.19.0 after task 10 (median of 3) | 896 ms | 11,634 ms | 130 ms | 50 ms (`scroll_during_indexing` true) | 1,042 ms |
| 0.19.0 after the final-review fixes (median of 3) | 876 ms | 14,634 ms | 125 ms | 33 ms | 1,032 ms |

0.19.0 runs: visible 872 / 874 / 909 ms; ready 48,970 / 46,187 / 37,612 ms; search 166 / 218 / 176 ms; later open
5,753 / 5,672 / 4,223 ms. Page-id matching no longer rescans the search index per page (task 5): the 10k first open
went from about 490 s to about 30 s when measured alone; in these runs, with Spotlight busy, it took 38 to 49 s.

After task 10: visible 896 / 873 / 901 ms; ready 11,634 / 13,630 / 11,620 ms; search 120 / 137 / 130 ms; scroll
50 / 33 / 117 ms; later open 1,048 / 1,030 / 1,042 ms. The 117 ms frame was in the third run, with `fseventsd` at 120%. A
fourth run on an idle machine (nothing over 15% before it), commit 582febff: scroll 50 ms, ready 11,739 ms, later
open 1,026 ms; the 117 ms frame did not repeat.

After the final-review fixes (07bfd777): visible 876 / 866 / 896 ms; ready 14,752 / 14,634 / 13,785 ms; search 152 /
124 / 125 ms; scroll 33 ms each; later open 1,048 / 1,026 / 1,032 ms. The first run had a review running beside it. A
first open now ends with one ordinary reconcile, so files changed while it indexed are in the index: about 3 s at 10k,
more than a later open's 1 s, not profiled yet (backlog). It was not measured at 50k.

## 50,000 pages

| run | first_open_visible | first_open_ready | search_median | scroll_max_frame | later_open |
| --- | --- | --- | --- | --- | --- |
| baseline (0.18.0), old v4 `thoth_id`s | 204,455 ms | 212,496 ms | 171 ms | 650 ms | 21,264 ms |
| 0.19.0 (median of 3), valid `thoth_id`s | 1,539 ms | 348,151 ms | 306 ms | 33 ms (`scroll_during_indexing` true) | 34,150 ms |
| 0.19.0 after task 10 (one run) | 1,551 ms | 68,243 ms | 154 ms | 33 ms (`scroll_during_indexing` true) | 4,063 ms |

0.19.0 runs: visible 1,519 / 1,539 / 1,557 ms; ready 278,698 / 348,151 / 376,646 ms; search 306 / 328 / 279 ms; later
open 34,235 / 34,150 / 7,966 ms (the last run is much lower; the later open at 50k is not steady, see below). Each run
took 6 to 7.5 min in all. After task 10 the 50k run took 1.6 min in all; the write-ahead log was 0 bytes before the
later open (1.1 GB without task 10's checkpoint).

The baseline row of the 50k table is not comparable (invalid ids, old scroll clock); a valid-id 0.18.0 run at 50k would
have taken over an hour. The 0.19.0 50k row is the first with valid ids.

The baseline shows nothing until the index is nearly done (visible is close to ready). Its 10k scroll (33 ms) was the
ready Shell, and the 50k 650 ms frame is from a run that is not comparable, so these rows say nothing about stalls while
an index builds. 0.19.0 is measured against these rows.

## Targets (plan, release build, cold first open)

| target | result | met? |
| --- | --- | --- |
| 10k: pages visible within 3 s | 0.87 s | yes |
| 10k: index ready within 15 s | 14.6 s (13.8 to 14.8 s) after the final-review fixes; 11.6 s after task 10; 46 s before | yes, barely |
| 50k: pages visible within 8 s | 1.6 s | yes |
| 50k: index ready finishes | 68 s after task 10; 348 s (about 5.8 min) before | yes |
| Tree scrolling during indexing: no frame over 50 ms | 50 ms median at 10k (one run of three 117 ms, `fseventsd` busy), 33 ms at 50k; 100 closed folders only, large open lists not measured | borderline |
| Search median within 100 ms at 10k | 125 ms after the final-review fixes; 130 ms after task 10; 176 ms before | no |
| Search median within 150 ms at 50k | 154 ms (306 ms before task 10) | no |

Missed targets go to `docs/backlog.md`.

## Where a 10k first open goes (task 10)

Measured with temporary timing logs in `Vault.open` and `reconcileFiles` (browser side, through the bench's bridge) and
per host call in the bridge, release host, one 10k run each. CPU noise differs from run to run (shown), so compare the
shape more than single numbers.

| phase | before task 10 (e92da411; Spotlight 104%) | after the first three changes (8d614101; idle) |
| --- | --- | --- |
| scan, known rows, stat | 0.1 s | 0.1 s |
| read pages (`fs.readMany`, 42 calls) | 2.6 s | 0.02 s waited (read while the previous chunk parses) |
| parse in 4 workers (micromark) | 7.5 s | 3.1 s (6.0 s in a busier run) |
| page rows and search rows (`sql.batch`) | 21.9 s | 8.9 s (page rows 1.7 s, search rows 7.2 s) |
| `settleClaims` | 15.3 s (of it 10.1 s rewriting search rows, 3.2 s other rows, 1.8 s finding them) | 0.2 s |
| `resolveAllReferences` (20,502 links) | 0.9 s | 0.4 s |
| attachments | 0.2 s | 0.2 s |
| COMMIT | 3.0 s | 1.2 s |
| `Vault.open` in all | 51.6 s | 14.1 s |
| bench `first_open_ready` | 54.6 s | 15.9 s (11.6 s median in the runs above) |

What task 10 changed, biggest first:

1. Every page with a `thoth_id` went in under its provisional id, and `settleClaims` then moved it to its claimed id,
   rewriting both of its search rows (an FTS5 update re-tokenizes the body). Pages now go in under the id they end
   with when no other row holds it; on a first open nothing moves. 15.3 s to 0.2 s.
2. FTS5 keeps new rows in memory and writes them out as a segment whenever another statement of the transaction opens a
   savepoint (a multi-row INSERT does). Search rows went in between each page's other rows, so each page made its own
   segment in both tables. They now go in after all other rows, in one run: page and search writes 22 s to 8 s (host
   `sql.batch` 17 s to 5 s).
3. The host reads the next chunk while the workers parse this one (2.1 to 2.6 s of reads hidden).

What is left is the parse (micromark's tokenizer, about 1.6 ms per 3 KB page on one core, no local hot spot) and the
search-row writes (FTS5 tokenizing about 30 MB twice, plus sending each body twice). They run one after the other: the
proposal in `docs/backlog.md` overlaps them.

The 50k first open (one instrumented run, before the checkpoint change): `Vault.open` 91.7 s, of it parse 32.6 s, page
rows 8.4 s, search rows 28.3 s, COMMIT 7.1 s, `resolveAllReferences` 2.5 s, `settleClaims` 2.1 s.

Parsing is linear for prose (a 300 KB note like the bench's Long.md: 143 ms; 3 KB: 1.7 ms, Node) and mildly
superlinear for pages full of tasks and links (the parity test's 347 KB page with 4,000 tasks: 1.0 s; 33 KB: 45 ms).
It does not matter for the bench's pages.

Other numbers:

- Later open at 50k was 34 s in two of three runs and 8 s in the third before task 10; 4.1 s after. Cause: after a
  first open the index's write-ahead log was as big as the index (1.1 GB at 50k). The bench's host exits without closing
  the index, so the log stayed, and the next open's first write (the schema check) recovered it and copied it again:
  15.4 s of a 21.4 s later open in an instrumented run. Likely why it was bimodal (not proven): when the page typed into
  before the close was saved first, that write restarted the log and recovery stopped early. A reconcile that changes
  256 pages or more now ends with `PRAGMA wal_checkpoint(TRUNCATE)`. At 10k the later open went from 4 to 6 s to 1.0 s.
  The checkpoint runs with no busy timeout (final review): when another window's reader holds an older snapshot it
  copies what it can and leaves the log, rather than holding the write lock for 5 s; alone on the index it empties the
  log as measured here.
- Later open after 5,000 of 10,000 files changed: 62 s before task 5b, 8.8 s after (measured then, not part of the bench).
- `resolveAllReferences` (re-resolves every link when the file set changes) at 50,000 pages with 4 links each, after
  adding one page and reconciling (Node SQLite driver, not the desktop host): 1,375 ms of a 3,440 ms reconcile. The first
  full reconcile of the same Space took 66 s. Every added or removed page pays that second.
- Meaning search reads at most 20,000 pages per build (`MAX_PAGES` in `crates/thoth-host/src/page_meaning.rs`), so in a
  50k Space the meaning index covers 40% of the pages. The bench does not build it.
- Search gap at 50k: in 2 of the 3 recorded runs the exact title "Page 25000" was missing from the palette's results
  entirely (not just ranked low); the third run found it. (A first attempt before the bench change, not recorded,
  failed the same way and is not counted.) The bench now only logs `open_page_not_found` for that step. Likely cause: the
  word search's prefix match on "25000" plus the result limit lets other pages fill the list before the exact title.
  Task 4 of `docs/superpowers/plans/2026-12-18-0.19.0-thai-search.md` pins exact titles before the limit; the bench step
  should go back to failing once that lands.
