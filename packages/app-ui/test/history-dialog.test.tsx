// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { axeViolations } from "../../../tests/helpers/axe.ts";
import { HistoryDialog } from "../src/history/HistoryDialog.tsx";
import type { HistoryEntry, HistoryPage, HistorySource, RestoreResult } from "../src/history/model.ts";

afterEach(() => cleanup());

const NOW = new Date(2026, 11, 1, 12, 0);
const at = (h: number, m = 0) => new Date(2026, 11, 1, h, m).getTime();

/** A page's versions in memory: a restore writes a new Current, as a page session would. */
/** `flushed`: the page has unsaved edits, which a restore saves first as a version of their own (a page session's flush). */
function fake(texts: string[], options: { restore?: RestoreResult | "restored"; tooLarge?: boolean; broken?: boolean; pages?: number; flushed?: string } = {}) {
  const versions = texts.map((text, i) => ({ id: String(i + 1), text, at: at(9 + i), hash: `h:${text}` }));
  const restored: { id: string; text: string }[] = [];
  const undos: boolean[] = [];
  const source: HistorySource = {
    async list(cursor) {
      if (options.broken) throw new Error("broken");
      const all: HistoryEntry[] = [...versions].reverse().map((v, i) => ({ id: v.id, at: v.at, label: i === 1 ? "Codex (proposal you applied)" : "You", size: v.text.length, hash: v.hash, current: i === 0 }));
      const size = options.pages ?? all.length;
      const from = cursor ? Number(cursor) : 0;
      const page: HistoryPage = { entries: all.slice(from, from + size), next: from + size < all.length ? String(from + size) : null, ...(options.tooLarge ? { tooLarge: true } : {}) };
      return page;
    },
    async read(id) {
      return versions.find((v) => v.id === id)!.text;
    },
    async restore(entry, text, given) {
      restored.push({ id: entry.id, text });
      undos.push(given?.undo === true);
      const outcome = options.restore ?? "restored";
      if (outcome !== "restored") return outcome;
      const add = (t: string) => versions.push({ id: String(versions.length + 1), text: t, at: at(9 + versions.length), hash: `h:${t}` });
      if (options.flushed !== undefined) add(options.flushed);
      const replaced = versions[versions.length - 1]!.text;
      add(text);
      delete options.flushed;
      return { replaced };
    },
  };
  return { source, restored, versions, undos };
}

function open(source: HistorySource, extra: Partial<Parameters<typeof HistoryDialog>[0]> = {}) {
  const onClose = vi.fn();
  render(<HistoryDialog title="Roadmap" source={source} canRestore onClose={onClose} now={() => NOW} {...extra} />);
  return { onClose };
}

const options = () => within(screen.getByRole("listbox", { name: "Versions" })).getAllByRole("option") as [HTMLElement, ...HTMLElement[]];

describe("HistoryDialog", () => {
  it("opens on the version before Current, compared with the page now, with +/− in the text", async () => {
    open(fake(["# Plan\n\nShip in March\n", "# Plan\n\nShip in April\n"]).source);
    await waitFor(() => expect(options()[1]!.getAttribute("aria-selected")).toBe("true"));
    expect(options()[0].textContent).toContain("Current");
    const region = await screen.findByRole("region", { name: "Changes from this version to the page now" });
    expect(region.textContent).toContain("−Removed: Ship in March");
    expect(region.textContent).toContain("+Added: Ship in April");
    expect(screen.getByText("1 line added, 1 removed").getAttribute("aria-live")).toBe("polite");
  });

  it("moves with ↑ and ↓, and the compare side follows", async () => {
    const user = userEvent.setup();
    open(fake(["one\n", "two\n", "three\n"]).source);
    await screen.findByText("1 line added, 1 removed");
    screen.getByRole("listbox").focus();
    await user.keyboard("{ArrowDown}");
    await waitFor(() => expect(options()[2]!.getAttribute("aria-selected")).toBe("true"));
    await waitFor(() => expect(screen.getByRole("region").textContent).toContain("Removed: one"));
    await user.keyboard("{ArrowUp}{ArrowUp}");
    await waitFor(() => expect(screen.getByText("This is the page as it is now.")).toBeTruthy());
    expect((screen.getByRole("button", { name: "Restore this version" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("has no Restore for someone who cannot change the page", async () => {
    open(fake(["one\n", "two\n"]).source, { canRestore: false });
    await screen.findByText("1 line added, 1 removed");
    expect(screen.queryByRole("button", { name: "Restore this version" })).toBeNull();
    expect((screen.getByRole("button", { name: "Copy text" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("restores, says so, and Undo puts back the version that was Current", async () => {
    const user = userEvent.setup();
    const onRestored = vi.fn();
    const f = fake(["one\n", "two\n"]);
    open(f.source, { onRestored });
    await screen.findByText("1 line added, 1 removed");
    // What Restore will do, before the click.
    expect(screen.getByText(/^The page gets the text from .+\. The text it has now is saved as a version first\.$/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Restore this version" }));
    const status = await screen.findByRole("status");
    expect(status.textContent).toMatch(/^Restored the version from /);
    expect(f.restored).toEqual([{ id: "1", text: "one\n" }]);
    expect(onRestored).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(options()).toHaveLength(3));
    // The restore has the same text as the first version.
    expect(options()[0].textContent).toContain("Same text as");
    await user.click(within(status).getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(f.restored).toEqual([{ id: "1", text: "one\n" }, { id: "2", text: "two\n" }]));
    // Only the Undo says it is one (the host keeps the edits since as "You, before Undo").
    expect(f.undos).toEqual([false, true]);
  });

  it("Undo puts back the edits a restore saved first, not the older Current the list showed", async () => {
    const user = userEvent.setup();
    const f = fake(["one\n", "two\n"], { flushed: "two, and typed on\n" });
    open(f.source);
    await screen.findByText("1 line added, 1 removed");
    await user.click(screen.getByRole("button", { name: "Restore this version" }));
    const status = await screen.findByRole("status");
    await waitFor(() => expect(options()).toHaveLength(4));
    await user.click(within(status).getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(f.restored).toEqual([{ id: "1", text: "one\n" }, { id: "3", text: "two, and typed on\n" }]));
    expect(f.versions.at(-1)!.text).toBe("two, and typed on\n");
  });

  it("writes nothing on a conflict, says so, and reloads the list", async () => {
    const user = userEvent.setup();
    const f = fake(["one\n", "two\n"], { restore: "conflict" });
    const list = vi.spyOn(f.source, "list");
    open(f.source);
    await screen.findByText("1 line added, 1 removed");
    await user.click(screen.getByRole("button", { name: "Restore this version" }));
    expect((await screen.findByRole("status")).textContent).toContain("The page changed while restoring, so nothing was restored.");
    expect(list).toHaveBeenCalledTimes(2);
    expect(f.versions).toHaveLength(2);
  });

  it("says why a version cannot replace the page", async () => {
    const user = userEvent.setup();
    open(fake(["one\n", "two\n"], { restore: { refused: "This version was a folder, so it can't replace a page." } }).source);
    await screen.findByText("1 line added, 1 removed");
    await user.click(screen.getByRole("button", { name: "Restore this version" }));
    expect((await screen.findByRole("status")).textContent).toContain("This version was a folder");
  });

  it("shows the empty, too large and broken messages", async () => {
    open(fake(["only\n"]).source);
    expect(await screen.findByText("No earlier versions yet. Thoth keeps one each time the page is saved.")).toBeTruthy();
    cleanup();
    open(fake(["a\n", "b\n"], { tooLarge: true }).source);
    expect(await screen.findByText("This page is larger than 2 MB, so Thoth doesn't keep its history.")).toBeTruthy();
    cleanup();
    const settings = vi.fn();
    open(fake(["a\n"], { broken: true }).source, { onOpenSettings: settings });
    expect((await screen.findByRole("alert")).textContent).toContain("Page history isn't working right now. Your page is safe.");
    await userEvent.setup().click(screen.getByRole("button", { name: "Open Settings" }));
    expect(settings).toHaveBeenCalled();
  });

  it("shows this version's text, and pages with Show older", async () => {
    const user = userEvent.setup();
    open(fake(["one\n", "two\n", "three\n"], { pages: 2 }).source);
    await screen.findByText("1 line added, 1 removed");
    await user.click(screen.getByRole("button", { name: "This version" }));
    expect(screen.getByRole("region", { name: "The text of this version" }).textContent).toContain("two");
    await user.click(screen.getByRole("button", { name: "Show older" }));
    await waitFor(() => expect(options()).toHaveLength(3));
    expect(screen.queryByRole("button", { name: "Show older" })).toBeNull();
  });

  it("does not offer Restore while the keyboard highlight is ahead of the compare side, then restores the highlighted version", async () => {
    const user = userEvent.setup();
    const f = fake(["one\n", "two\n", "three\n"]);
    open(f.source);
    await screen.findByText("1 line added, 1 removed");
    const restore = () => screen.getByRole("button", { name: "Restore this version" }) as HTMLButtonElement;
    expect(restore().disabled).toBe(false);
    screen.getByRole("listbox").focus();
    await user.keyboard("{ArrowDown}");
    // The highlight is on "one" at once; the compare side still shows "two" until it settles.
    expect(options()[2]!.getAttribute("aria-selected")).toBe("true");
    expect(restore().disabled).toBe(true);
    await waitFor(() => expect(screen.getByRole("region").textContent).toContain("Removed: one"));
    await waitFor(() => expect(restore().disabled).toBe(false));
    await user.click(restore());
    await waitFor(() => expect(f.restored).toEqual([{ id: "1", text: "one\n" }]));
  });

  it("a click on the shown version right after an arrow key brings Restore back", async () => {
    const user = userEvent.setup();
    const f = fake(["one\n", "two\n", "three\n"]);
    open(f.source);
    await screen.findByText("1 line added, 1 removed");
    const restore = () => screen.getByRole("button", { name: "Restore this version" }) as HTMLButtonElement;
    screen.getByRole("listbox").focus();
    await user.keyboard("{ArrowDown}");
    // Back to the version shown, by click, before the arrow key's move settled.
    await user.click(options()[1]!);
    expect(options()[1]!.getAttribute("aria-selected")).toBe("true");
    await waitFor(() => expect(restore().disabled).toBe(false));
    await user.click(restore());
    await waitFor(() => expect(f.restored).toEqual([{ id: "2", text: "two\n" }]));
  });

  it("does not offer Restore while the chosen version's text is loading", async () => {
    const user = userEvent.setup();
    const f = fake(["one\n", "two\n", "three\n"]);
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    const read = f.source.read.bind(f.source);
    f.source.read = async (id) => {
      if (id === "1") await held;
      return read(id);
    };
    open(f.source);
    await screen.findByText("1 line added, 1 removed");
    await user.click(options()[2]!);
    const restore = () => screen.getByRole("button", { name: "Restore this version" }) as HTMLButtonElement;
    expect(restore().disabled).toBe(true);
    await act(async () => release());
    await waitFor(() => expect(restore().disabled).toBe(false));
    await user.click(restore());
    await waitFor(() => expect(f.restored).toEqual([{ id: "1", text: "one\n" }]));
  });

  it("closes on Esc and passes axe", async () => {
    const user = userEvent.setup();
    const { onClose } = open(fake(["one\n", "two\n"]).source);
    await screen.findByText("1 line added, 1 removed");
    expect(await axeViolations(document.body)).toEqual([]);
    await act(async () => user.keyboard("{Escape}"));
    expect(onClose).toHaveBeenCalled();
  });
});
