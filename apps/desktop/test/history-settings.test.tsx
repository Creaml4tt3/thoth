// @vitest-environment jsdom
// Settings → Private Space → Page history (ADR-0059): how much it keeps, the first copy's progress, a full or broken
// store, and Delete page history after asking.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, editorBox, openApp, openSettingsAt, screen, waitFor, within, type Harness } from "./support/render.tsx";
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

  it("says it is off where the host keeps none", async () => {
    history.status_ = { ...history.status_, off: true };
    const { block } = await settings();
    await waitFor(() => expect(block.textContent).toContain("Page history is off on this computer"));
  });

  it("asks before deleting page history, then deletes it", async () => {
    const { app, block } = await settings();
    await app.user.click(within(block).getByRole("button", { name: "Delete page history…" }));
    const ask = await screen.findByRole("dialog", { name: "Delete page history?" });
    expect(ask.textContent).toContain("Your pages stay as they are. This can't be undone.");
    await app.user.click(within(ask).getByRole("button", { name: "Cancel" }));
    expect(history.cleared).toBe(0);
    await app.user.click(within(block).getByRole("button", { name: "Delete page history…" }));
    await app.user.click(within(await screen.findByRole("dialog", { name: "Delete page history?" })).getByRole("button", { name: "Delete page history" }));
    await waitFor(() => expect(history.cleared).toBe(1));
    expect(await within(block).findByText("Page history deleted.")).toBeTruthy();
  });

  it("opens Deleted pages", async () => {
    const { app, block } = await settings();
    await app.user.click(within(block).getByRole("button", { name: "Deleted pages…" }));
    expect(await screen.findByRole("dialog", { name: "Deleted pages" })).toBeTruthy();
  });
});
