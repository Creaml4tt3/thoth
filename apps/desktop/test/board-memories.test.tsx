// @vitest-environment jsdom
// The Overview's Memory layer in the Board tab (spec 2026-11-25 §3): the memory folder's pages are memory cards behind a
// Memories toggle (on by default, kept per Space), filters apply to them, and a new memory never lays the pages out again.
import "../../../tests/helpers/jsdom-shims.ts";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openNodeVault } from "@thoth/local-store/node";
import type { Vault } from "@thoth/local-store";
import * as layout from "@thoth/app-ui/board/layout.ts";
import { takeCaretRequest } from "@thoth/app-ui/editor/caret-request.ts";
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

/** The desk's memory cards are the Notes view's: these tests start there (the Sky's are in sky-view and board-tab tests). */
function setup(options: { live?: boolean; sky?: boolean } = {}) {
  apps = options.live ? new FakeConnectedApps() : undefined;
  trashed.length = 0;
  const refresh = vi.fn(async (changed?: readonly string[]) => void (await vault.reconcile(changed ? { changed } : {})));
  // The host's trash: only while the file still has the hash it was given (Undo of a saved memory).
  const trash = async (p: string, o?: { expectedHash?: string }) => {
    const now = await readFile(join(root, p)).then((b) => sha256Hex(new Uint8Array(b)), () => null);
    if (o?.expectedHash !== undefined && now !== o.expectedHash) throw Object.assign(new Error(`"${p}" changed since`), { code: "CONFLICT" });
    await rm(join(root, p));
    trashed.push(p);
  };
  const tabs = { open: vi.fn(), layout: { panes: [{ tabs: [{ id: "t1", target: { kind: "board" } }] }] } };
  const session = (revision: number, changedPaths?: readonly string[]) =>
    ({ platform: apps ? { connectedApps: apps } : {}, vault, connection: { root, trash }, revision, changedPaths, refresh, flushAll: async () => true, registerFlush: () => () => undefined, openPage: vi.fn(), openFolder: vi.fn(), tabs }) as unknown as Session;
  const ui = (revision: number, mounted = true, changed?: readonly string[]) => <SessionContext value={session(revision, changed)}>{mounted && <BoardTab tabId="t1" />}</SessionContext>;
  const view = render(ui(1));
  if (!options.sky) fireEvent.click(screen.getByRole("button", { name: "Notes" }));
  return {
    tabs,
    rerender: (revision: number, changed?: readonly string[]) => view.rerender(ui(revision, true, changed)),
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
    expect(toggle.querySelector("svg")).toBeTruthy(); // on shows a check; off does not
    await user.click(toggle);
    expect(toggle.querySelector("svg")).toBeNull();
    expect(card("Blockers first")).toBeNull();
    expect(plane.querySelector('.board-strings path[data-from="Memory/blockers.md"]')).toBeNull();
    unmount();
    remount();
    await waitFor(() => expect(screen.getByRole("button", { name: "Memories" }).getAttribute("aria-pressed")).toBe("false"));
    expect(card("Blockers first")).toBeNull();
  });

  it("in the Sky memories are marks named by their card, not stars; the Memories toggle hides them there too", async () => {
    const { user, unmount, remount } = setup({ sky: true });
    await waitFor(() => expect(card("Blockers first")).toBeTruthy());
    expect(card("Blockers first")!.classList.contains("board-sky-star")).toBe(true);
    expect(layout.layoutOverviewAsync).not.toHaveBeenCalled(); // the Sky places its marks without the desk's layout
    expect(screen.queryByRole("button", { name: /^Blockers first,/ })).toBeNull(); // not a page star
    expect(screen.getByRole("button", { name: /^Roadmap,/ })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Memories" }));
    await waitFor(() => expect(card("Blockers first")).toBeNull());
    unmount();
    remount();
    await waitFor(() => expect(screen.getByRole("button", { name: "Memories" }).getAttribute("aria-pressed")).toBe("false"));
    expect(card("Blockers first")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Memories" }));
    await waitFor(() => expect(card("Blockers first")).toBeTruthy());
  });

  it("a replaced or an ended memory fades like a stale one, with the word in its name", async () => {
    await put("Memory/old-rule.md", memory("preference", "Old rule", "Blockers last."));
    await put("Memory/new-rule.md", memory("preference", "New rule", "Blockers first.", "replaces: Memory/old-rule.md\n"));
    await put("Memory/trip.md", memory("work", "The trip", "Away in March.", "until: 2025-03-01\n"));
    await vault.reconcile({});
    setup();
    await waitFor(() => expect(card("Old rule")).toBeTruthy());
    const old = card("Old rule")!;
    expect(old.getAttribute("aria-label")).toMatch(/, replaced$/);
    expect(old.hasAttribute("data-stale")).toBe(true);
    expect(old.querySelector(".board-memory-check")?.getAttribute("data-text")).toBe("Replaced");
    const trip = card("The trip")!;
    expect(trip.getAttribute("aria-label")).toMatch(/, ended$/);
    expect(trip.hasAttribute("data-stale")).toBe(true);
    expect(trip.querySelector(".board-memory-check")?.getAttribute("data-text")).toBe("Ended");
    expect(card("New rule")!.hasAttribute("data-stale")).toBe(false);
  });

  it("a revision that changed only memories patches them in without reading the whole graph or every memory again", async () => {
    const view = setup();
    await waitFor(() => expect(card("Blockers first")).toBeTruthy());
    const graph = vi.spyOn(vault, "graph");
    const listing = vi.spyOn(vault, "readSources");
    await put("Memory/new.md", memory("note", "New one", "About the [[Roadmap]]."));
    await vault.reconcile({ changed: ["Memory/new.md"] });
    view.rerender(2, ["Memory/new.md"]);
    await waitFor(() => expect(card("New one")).toBeTruthy());
    expect(document.querySelector('.board-strings path[data-from="Memory/new.md"][data-to="Roadmap.md"]')).toBeTruthy();
    expect(card("Blockers first")).toBeTruthy();
    expect(graph).not.toHaveBeenCalled();
    expect(listing).not.toHaveBeenCalled();
    await rm(join(root, "Memory/new.md"));
    await vault.reconcile({ changed: ["Memory/new.md"] });
    view.rerender(3, ["Memory/new.md"]);
    await waitFor(() => expect(card("New one")).toBeNull());
    expect(graph).not.toHaveBeenCalled();
  });

  it("About me is a card once it has text, and not while it is empty", async () => {
    await put("Memory/About me.md", "---\nkind: profile\ntitle: About me\n---\n");
    await vault.reconcile();
    const view = setup();
    await waitFor(() => expect(card("Blockers first")).toBeTruthy());
    expect(card("About me")).toBeNull();
    await put("Memory/About me.md", "---\nkind: profile\ntitle: About me\n---\nI write in short sentences.\n");
    await vault.reconcile({ changed: ["Memory/About me.md"] });
    view.rerender(2, ["Memory/About me.md"]); // the patch path, as a live update_memory gives it
    await waitFor(() => expect(card("About me")).toBeTruthy());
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
      // The card can go with the board's reload before Undo's own refresh ends and says so.
      await waitFor(() => expect(message()).toContain("Undone: Fresh one is in the Trash."));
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

  describe("Link and Turn into a page", () => {
    it("Link on a dotted string writes the link into the memory's text only, its frontmatter byte for byte", async () => {
      await put("Memory/plain.md", memory("note", "Plain one", "We talked about the Roadmap today."));
      await vault.reconcile();
      const before = await readFile(join(root, "Memory/plain.md"), "utf8");
      const view = setup();
      await waitFor(() => expect(card("Plain one")).toBeTruthy());
      await view.user.click(screen.getByRole("button", { name: "List" }));
      await view.user.click(await screen.findByRole("button", { name: "Link Roadmap" }));
      await waitFor(async () => expect(await readFile(join(root, "Memory/plain.md"), "utf8")).toContain("[[Roadmap]]"));
      const after = await readFile(join(root, "Memory/plain.md"), "utf8");
      expect(after.slice(0, after.indexOf("---", 4) + 3)).toBe(before.slice(0, before.indexOf("---", 4) + 3));
      expect(after.replace("[[Roadmap]]", "Roadmap")).toBe(before);
    });

    it("a memory changed since writes nothing and says so", async () => {
      await put("Memory/plain.md", memory("note", "Plain one", "We talked about the Roadmap today."));
      await vault.reconcile();
      const view = setup();
      await waitFor(() => expect(card("Plain one")).toBeTruthy());
      await view.user.click(screen.getByRole("button", { name: "List" }));
      const link = await screen.findByRole("button", { name: "Link Roadmap" });
      await put("Memory/plain.md", memory("note", "Plain one", "Rewritten without the word."));
      await view.user.click(link);
      await waitFor(() => expect(message()).toBe("That memory no longer mentions it; nothing was written."));
      expect(await readFile(join(root, "Memory/plain.md"), "utf8")).not.toContain("[[");
    });

    const areaMemories = async (area: string) => {
      for (const i of [1, 2, 3, 4, 5]) await put(`Memory/${i}.md`, memory("work", `Point ${i}`, `Note ${i}.`, `topic: ${area}/x\n`));
      await vault.reconcile();
    };

    it("Turn into a page makes <Area>.md with a title, an empty In my words and links to each memory, then <Area> 2.md", async () => {
      await areaMemories("thoth");
      const view = setup();
      await waitFor(() => expect(screen.getAllByRole("button", { name: "Turn into a page: thoth" }).length).toBeGreaterThan(0));
      const memoriesBefore = await Promise.all([1, 2, 3, 4, 5].map((i) => readFile(join(root, `Memory/${i}.md`), "utf8")));
      await view.user.click(screen.getAllByRole("button", { name: "Turn into a page: thoth" })[0]!);
      // The page opens after the refresh that follows the write: wait for the open, not just the file.
      await waitFor(() => expect(view.tabs.open).toHaveBeenCalledWith({ kind: "page", path: "thoth.md" }, { newTab: true }));
      const page = await readFile(join(root, "thoth.md"), "utf8");
      expect(page).toMatch(/^---\nthoth_id: .+\n---\n# thoth\n\n## In my words\n\n\n\n## From memories\n\n/);
      for (const i of [1, 2, 3, 4, 5]) expect(page).toContain(`- [[Memory/${i}|Point ${i}]]`);
      expect(takeCaretRequest("thoth.md")).toEqual({ heading: "In my words" });
      await view.user.click(screen.getAllByRole("button", { name: "Turn into a page: thoth" })[0]!);
      await waitFor(async () => expect(await readFile(join(root, "thoth 2.md"), "utf8").catch(() => "")).not.toBe(""));
      const memoriesAfter = await Promise.all([1, 2, 3, 4, 5].map((i) => readFile(join(root, `Memory/${i}.md`), "utf8")));
      expect(memoriesAfter).toEqual(memoriesBefore);
    });

    it("an area a file name cannot hold still makes one page with a safe name", async () => {
      await areaMemories("a:b*c");
      const view = setup();
      await waitFor(() => expect(screen.getAllByRole("button", { name: "Turn into a page: a:b*c" }).length).toBeGreaterThan(0));
      await view.user.click(screen.getAllByRole("button", { name: "Turn into a page: a:b*c" })[0]!);
      await waitFor(async () => expect(await readFile(join(root, "a-b-c.md"), "utf8").catch(() => "")).toContain("# a:b*c"));
    });
  });
});
