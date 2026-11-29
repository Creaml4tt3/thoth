// @vitest-environment jsdom
// The Overview's Memory layer in the Board tab (spec 2026-11-25 §3): the memory folder's pages are memory cards behind a
// Memories toggle (on by default, kept per Space), filters apply to them, and a new memory never lays the pages out again.
import "../../../tests/helpers/jsdom-shims.ts";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openNodeVault } from "@thoth/local-store/node";
import type { Vault } from "@thoth/local-store";
import * as layout from "@thoth/app-ui/board/layout.ts";
import { SessionContext, type Session } from "../src/app/context.ts";
import { chooseOption } from "../../../packages/app-ui/test/support/select.ts";
import { BoardTab } from "../src/features/board/BoardTab.tsx";

vi.mock("@thoth/app-ui/board/layout.ts", async (actual) => {
  const real = await actual<typeof import("@thoth/app-ui/board/layout.ts")>();
  return { ...real, layoutOverviewAsync: vi.fn(real.layoutOverviewAsync) };
});

let root: string;
let vault: Vault;
const put = async (path: string, text: string) => {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), text);
};
const memory = (kind: string, title: string, body: string, extra = "") => `---\nkind: ${kind}\ntitle: ${title}\nsource: Claude Code\n${extra}---\n${body}\n`;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "thoth-board-memories-"));
  await put("Roadmap.md", "# Roadmap\n");
  await put("Research/Deep.md", "# Deep\n");
  await put("Memory/blockers.md", memory("preference", "Blockers first", "Put blockers first in the [[Roadmap]]."));
  await put("Memory/deep.md", memory("work", "Deep dive", "Reading about the Deep page.", "tags: [idea]\n"));
  ({ vault } = await openNodeVault(root));
  vi.mocked(layout.layoutOverviewAsync).mockClear();
});
afterEach(async () => {
  cleanup();
  await vault.close();
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

function setup() {
  const refresh = vi.fn(async () => undefined);
  const tabs = { open: vi.fn(), layout: { panes: [{ tabs: [{ id: "t1", target: { kind: "board" } }] }] } };
  const session = (revision: number) =>
    ({ vault, connection: { root }, revision, refresh, flushAll: async () => true, registerFlush: () => () => undefined, openPage: vi.fn(), openFolder: vi.fn(), tabs }) as unknown as Session;
  const ui = (revision: number, mounted = true) => <SessionContext value={session(revision)}>{mounted && <BoardTab tabId="t1" />}</SessionContext>;
  const view = render(ui(1));
  return {
    rerender: (revision: number) => view.rerender(ui(revision)),
    unmount: () => view.rerender(ui(1, false)),
    remount: () => view.rerender(ui(1)),
    user: userEvent.setup({ delay: null }),
  };
}

const card = (title: string) => screen.queryByRole("button", { name: new RegExp(`memory: ${title},`) });

describe("The Overview's memories", () => {
  it("draws memories as memory cards, not notes; the toggle hides them and is kept for the Space", async () => {
    const { user, unmount, remount } = setup();
    await waitFor(() => expect(card("Blockers first")).toBeTruthy());
    expect(screen.queryByRole("button", { name: /^Blockers first,/ })).toBeNull(); // not a page note
    const plane = document.querySelector(".board-plane")!;
    expect(plane.querySelector('.board-strings path[data-from="Memory/blockers.md"][data-to="Roadmap.md"]')).toBeTruthy();
    const toggle = screen.getByRole("button", { name: "Memories" });
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    await user.click(toggle);
    expect(card("Blockers first")).toBeNull();
    expect(plane.querySelector('.board-strings path[data-from="Memory/blockers.md"]')).toBeNull();
    unmount();
    remount();
    await waitFor(() => expect(screen.getByRole("button", { name: "Memories" }).getAttribute("aria-pressed")).toBe("false"));
    expect(card("Blockers first")).toBeNull();
  });

  it("has no toggle without memories", async () => {
    await rm(join(root, "Memory"), { recursive: true });
    await vault.reconcile();
    setup();
    await waitFor(() => expect(screen.getByRole("button", { name: /^Roadmap,/ })).toBeTruthy());
    expect(screen.queryByRole("button", { name: "Memories" })).toBeNull();
  });

  it("tag and folder filters apply to memories", async () => {
    setup();
    await waitFor(() => expect(card("Deep dive")).toBeTruthy());
    chooseOption(screen.getByRole("combobox", { name: "Tag" }), "#idea");
    await waitFor(() => expect(card("Blockers first")).toBeNull());
    expect(card("Deep dive")).toBeTruthy();
    chooseOption(screen.getByRole("combobox", { name: "Tag" }), "All tags");
    chooseOption(screen.getByRole("combobox", { name: "Folder" }), "Research");
    await waitFor(() => expect(card("Deep dive")).toBeNull());
  });

  it("a new memory gets a place without laying the pages out again", async () => {
    const { rerender } = setup();
    await waitFor(() => expect(card("Blockers first")).toBeTruthy());
    const before = (screen.getByRole("button", { name: /^Roadmap,/ }) as HTMLElement).style.left;
    const runs = vi.mocked(layout.layoutOverviewAsync).mock.calls.length;
    await put("Memory/new.md", memory("note", "Fresh one", "About the Roadmap."));
    await vault.reconcile();
    rerender(2);
    await waitFor(() => expect(card("Fresh one")).toBeTruthy());
    expect(vi.mocked(layout.layoutOverviewAsync).mock.calls.length).toBe(runs);
    expect((screen.getByRole("button", { name: /^Roadmap,/ }) as HTMLElement).style.left).toBe(before);
  });
});
