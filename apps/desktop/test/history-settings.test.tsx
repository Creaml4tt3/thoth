// @vitest-environment jsdom
// Settings → Private Space → Page history (ADR-0059): how much it keeps, the first copy's progress, a full or broken
// store, and Delete page history after asking.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, confirmsByKey, editorBox, openApp, openSettingsAt, pastGuard, provesConfirmGuard, screen, waitFor, within, type Harness } from "./support/render.tsx";
import { createNodePlatform, tempDirs } from "./support/node-platform.ts";
import { ALPHA, seed } from "./support/fixtures.ts";
import { FakeHistory } from "./support/history.ts";

const dirs = tempDirs();
let root: string;
let history: FakeHistory;

beforeEach(async () => {
  localStorage.clear();
  root = await dirs.dir();
  await seed(root, { "Alpha.md": ALPHA });
  history = new FakeHistory();
  history.record("Alpha.md", ALPHA);
});
afterEach(async () => {
  cleanup();
  localStorage.clear();
  await dirs.cleanup();
});

async function settings(): Promise<{ app: Harness; block: HTMLElement }> {
  const app = await openApp(root, {}, createNodePlatform({ vault: root, history }));
  await editorBox();
  await openSettingsAt(app, "Private Space");
  const heading = await screen.findByRole("heading", { name: "Page history" });
  return { app, block: heading.closest(".set-sub") as HTMLElement };
}

describe("Page history in Settings", () => {
  it("says what it keeps and its size, the first copy's progress, and when it is full or was broken", async () => {
    history.status_ = { ...history.status_, bytes: 3.4 * 1024 * 1024, baseline: { done: 256, total: 1000 }, capped: true, brokenAt: Date.UTC(2026, 10, 30, 12) };
    const { block } = await settings();
    await waitFor(() => expect(block.textContent).toContain("every version for 7 days, then one a day for 90 days. Using 3.4 MB."));
    expect(within(block).getByRole("status").textContent).toBe("Saving a first copy of each page… 256 of 1,000");
    expect(block.textContent).toContain("History is full, so Thoth kept fewer old versions.");
    expect(block.textContent).toContain("Page history stopped working on");
  });

  it("says a workspace's history lives on its server", async () => {
    const { block } = await settings();
    expect(block.textContent).toContain("Pages in a workspace keep their history on its server, not on this computer.");
  });

  it("says it is off where the host keeps none", async () => {
    history.status_ = { ...history.status_, off: true };
    const { block } = await settings();
    await waitFor(() => expect(block.textContent).toContain("Page history is off on this computer"));
  });

  it("asks before deleting page history, then deletes it", async () => {
    const { app, block } = await settings();
    await app.user.click(within(block).getByRole("button", { name: "Delete page history…" }));
    const ask = await screen.findByRole("dialog", { name: "Delete page history?" });
    expect(ask.textContent).toContain("Pages you deleted can't be brought back after this. The pages you have now stay as they are. This can't be undone.");
    expect(ask.textContent).not.toContain("will be gone for good");
    await app.user.click(within(ask).getByRole("button", { name: "Cancel" }));
    expect(history.cleared).toBe(0);
    await app.user.click(within(block).getByRole("button", { name: "Delete page history…" }));
    await pastGuard();
    await app.user.click(within(await screen.findByRole("dialog", { name: "Delete page history?" })).getByRole("button", { name: "Delete page history" }));
    await waitFor(() => expect(history.cleared).toBe(1));
    expect(await within(block).findByText("Page history deleted.")).toBeTruthy();
  });

  it("Delete page history: Cancel has focus, the confirm click waits out the guard, Enter works at once (spec 6.1)", async () => {
    const { app, block } = await settings();
    const question = {
      open: () => app.user.click(within(block).getByRole("button", { name: "Delete page history…" })),
      dialog: "Delete page history?",
      cancel: "Cancel",
      confirm: "Delete page history",
    };
    await provesConfirmGuard(app, { ...question, acted: () => history.cleared === 1 });
    await within(block).findByText("Page history deleted.");
    await confirmsByKey(app, { ...question, acted: () => history.cleared === 2 });
  });

  it("says how many deleted pages go with it", async () => {
    const gone = (n: number) => Array.from({ length: n }, (_, i) => ({ page: i + 10, path: `Gone ${i}.md`, deletedAt: Date.UTC(2026, 11, 1), deletedBy: { kind: "you" as const }, versions: 1, newest: Date.UTC(2026, 11, 1) }));
    history.deletedPages = gone(3);
    const { app, block } = await settings();
    await app.user.click(within(block).getByRole("button", { name: "Delete page history…" }));
    const ask = await screen.findByRole("dialog", { name: "Delete page history?" });
    await waitFor(() => expect(ask.textContent).toContain("3 deleted pages will be gone for good."));
    await app.user.click(within(ask).getByRole("button", { name: "Cancel" }));
    history.deletedPages = gone(500);
    await app.user.click(within(block).getByRole("button", { name: "Delete page history…" }));
    const full = await screen.findByRole("dialog", { name: "Delete page history?" });
    await waitFor(() => expect(full.textContent).toContain("500 or more deleted pages will be gone for good."));
  });

  it("opens Deleted pages", async () => {
    const { app, block } = await settings();
    await app.user.click(within(block).getByRole("button", { name: "Deleted pages…" }));
    expect(await screen.findByRole("dialog", { name: "Deleted pages" })).toBeTruthy();
  });
});
