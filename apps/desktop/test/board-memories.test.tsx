// @vitest-environment jsdom
// The Overview's Memory layer in the Board tab (spec 2026-11-25 §3): the memory folder's pages are memory cards behind a
// Memories toggle (on by default, kept per Space), filters apply to them, and a new memory never lays the pages out again.
import "../../../tests/helpers/jsdom-shims.ts";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openNodeVault } from "@thoth/local-store/node";
import type { Vault } from "@thoth/local-store";
import * as layout from "@thoth/app-ui/board/layout.ts";
import { sha256Hex } from "@thoth/domain";
import { SessionContext, type Session } from "../src/app/context.ts";
import { FakeConnectedApps } from "./support/connected-apps.ts";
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

let apps: FakeConnectedApps | undefined;
const trashed: string[] = [];

function setup(options: { live?: boolean } = {}) {
  apps = options.live ? new FakeConnectedApps() : undefined;
  trashed.length = 0;
  const refresh = vi.fn(async (changed?: readonly string[]) => void (await vault.reconcile(changed ? { changed } : {})));
  // The host's trash: only while the file still has the hash it was given (Undo of a saved memory).
  const trash = async (p: string, o?: { expectedHash?: string }) => {
    const now = await readFile(join(root, p)).then((b) => sha256Hex(new Uint8Array(b)), () => null);
    if (o?.expectedHash !== undefined && now !== o.expectedHash) throw Object.assign(new Error(`"${p}" changed since`), { code: "CONFLICT" });
    trashed.push(p);
    await rm(join(root, p));
  };
  const tabs = { open: vi.fn(), layout: { panes: [{ tabs: [{ id: "t1", target: { kind: "board" } }] }] } };
  const session = (revision: number) =>
    ({ platform: apps ? { connectedApps: apps } : {}, vault, connection: { root, trash }, revision, refresh, flushAll: async () => true, registerFlush: () => () => undefined, openPage: vi.fn(), openFolder: vi.fn(), tabs }) as unknown as Session;
  const ui = (revision: number, mounted = true) => <SessionContext value={session(revision)}>{mounted && <BoardTab tabId="t1" />}</SessionContext>;
  const view = render(ui(1));
  return {
    rerender: (revision: number) => view.rerender(ui(revision)),
    unmount: () => view.rerender(ui(1, false)),
    remount: () => view.rerender(ui(1)),
    user: userEvent.setup({ delay: null }),
  };
}

/** The Board tab's own status line (the Board view has another). */
const message = () => document.querySelector(".board-message")?.textContent ?? "";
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

  describe("live", () => {
    /** An agent saves a memory through the host: the file, the history entry, and the event. */
    async function agentSaves(file: string, title: string, rev: { n: number; rerender(n: number): void }, action: "created" | "forgot" = "created") {
      const path = `Memory/${file}`;
      let afterHash: string | null = null;
      if (action === "created") {
        const text = memory("note", title, `About the Roadmap, by ${title}.`);
        await put(path, text);
        afterHash = sha256Hex(new TextEncoder().encode(text));
      } else await rm(join(root, path));
      await vault.reconcile({ changed: [path] });
      act(() =>
        apps!.wrote({ id: `c-${file}-${action}`, app: "Codex", action, root, space: "Notes", path, pageId: "", title, beforeHash: null, afterHash, at: "2026-11-29T00:00:00Z", before: null, after: null } as never),
      );
      rev.rerender(++rev.n);
    }

    it("a memory an agent saves flies in, the status names it, and Undo moves it to the Trash", async () => {
      const view = setup({ live: true });
      const rev = { n: 1, rerender: view.rerender };
      await waitFor(() => expect(card("Blockers first")).toBeTruthy());
      await agentSaves("fresh.md", "Fresh one", rev);
      await waitFor(() => expect(card("Fresh one")?.getAttribute("data-fresh")).toBe("fly"));
      expect(message()).toContain("Codex saved a memory: Fresh one");
      await view.user.click(await screen.findByRole("button", { name: "Undo" }));
      await waitFor(() => expect(trashed).toEqual(["Memory/fresh.md"]));
      rev.rerender(++rev.n);
      await waitFor(() => expect(card("Fresh one")).toBeNull());
      expect(message()).toContain("Undone: Fresh one is in the Trash.");
    });

    it("Undo never trashes a memory edited after it was saved", async () => {
      const view = setup({ live: true });
      const rev = { n: 1, rerender: view.rerender };
      await waitFor(() => expect(card("Blockers first")).toBeTruthy());
      await agentSaves("fresh.md", "Fresh one", rev);
      const undo = await screen.findByRole("button", { name: "Undo" });
      await put("Memory/fresh.md", memory("note", "Fresh one", "Edited by hand."));
      await view.user.click(undo);
      await waitFor(() => expect(message()).toMatch(/^Could not undo:/));
      expect(trashed).toEqual([]);
      expect(await readFile(join(root, "Memory/fresh.md"), "utf8")).toContain("Edited by hand.");
    });

    it("more than 3 at once: 3 fly, the rest are highlighted still", async () => {
      const view = setup({ live: true });
      const rev = { n: 1, rerender: view.rerender };
      await waitFor(() => expect(card("Blockers first")).toBeTruthy());
      for (const i of [1, 2, 3, 4, 5]) await agentSaves(`n${i}.md`, `New ${i}`, rev);
      // Cards off screen are not drawn: fit everything first.
      await view.user.click(screen.getByRole("button", { name: "Zoom to fit" }));
      await waitFor(() => expect(document.querySelectorAll(".board-memory[data-fresh], .board-squares rect[data-kind]").length).toBeGreaterThanOrEqual(5));
      const fresh = [...document.querySelectorAll(".board-memory[data-fresh]")].map((e) => e.getAttribute("data-fresh"));
      expect(fresh.filter((f) => f === "fly").length).toBeLessThanOrEqual(3);
      expect(message()).toContain("Agents saved 5 memories");
    });

    it("a forgotten memory fades, and focus on it moves on", async () => {
      const view = setup({ live: true });
      const rev = { n: 1, rerender: view.rerender };
      await waitFor(() => expect(card("Blockers first")).toBeTruthy());
      card("Blockers first")!.focus();
      await agentSaves("blockers.md", "Blockers first", rev, "forgot");
      await waitFor(() => expect(message()).toContain("Codex forgot a memory: Blockers first"));
      expect(document.activeElement?.getAttribute("aria-label") ?? "").not.toMatch(/Blockers first/);
      await waitFor(() => expect(card("Blockers first")).toBeNull());
    });

    it("an event for another Private Space is ignored", async () => {
      const view = setup({ live: true });
      await waitFor(() => expect(card("Blockers first")).toBeTruthy());
      act(() => apps!.wrote({ id: "x", app: "Codex", action: "created", root: "/elsewhere", space: "Other", path: "Memory/x.md", title: "Elsewhere", beforeHash: null, afterHash: "h", at: "", before: null, after: null } as never));
      view.rerender(2);
      await new Promise((r) => setTimeout(r, 500));
      expect(message()).toBe("");
    });
  });
});
