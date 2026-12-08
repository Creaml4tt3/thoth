# Meaning search spike (Phase 2 plan, Task 3)

Throwaway tooling that picks the meaning model before any module code is written. Not shipped.

```sh
uv run tests/memory-bench/meaning/embed.py e5-small         # writes cache/e5-small.json (cache/ is not committed)
uv run tests/memory-bench/meaning/embed.py gemma-300m
uv run tests/memory-bench/meaning/embed.py gemma2-text
uv run tests/memory-bench/meaning/embed.py qwen3-0.6b
uv run tests/memory-bench/meaning/embed.py gemma-300m --time  # p50/p95 for one question's vector on this computer
THOTH_BENCH_MEANING=1 pnpm vitest run tests/memory-bench/bench.test.ts -t "meaning search spike"
```

The run scores every model in `cache/` on `questions.json`, `holdout.json` and the blind `meaning-holdout.json`,
measures each model's floor on the `none` questions of the first two files only, and writes
`results/<date>-meaning-spike.run.md` with the gate verdict per model (the summary in `<date>-meaning-spike.md` is by hand). Models download from Hugging Face into its own
cache; nothing is sent anywhere else.
