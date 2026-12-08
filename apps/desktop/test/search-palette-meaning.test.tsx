// @vitest-environment jsdom
/**
 * The palette shows the words' answer at once and merges meaning in when it arrives (Phase 2, Head of Development).
 * The meaning source is a fake whose answers the test releases by hand.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { MeaningPages, MeaningScope, MeaningScopeState, MeaningSearch, MeaningSettings, MeaningSimilar } from "@thoth/platform";
import { cleanup, openApp, screen, waitFor, within, type Harness } from "./support/render.tsx";
import { createNodePlatform, tempDirs } from "./support/node-platform.ts";
import { seed } from "./support/fixtures.ts";

interface Ask {
  query: string;
  answer(pages: MeaningPages | null): void;
  fail(): void;
}

/** A meaning search that answers `pages` only when the test says so. */
class SlowMeaning implements MeaningSearch {
  asks: Ask[] = [];
  async status(): Promise<MeaningSettings | null> {
    return { floor: 0.3, sure: 0.56, k: 60 };
  }
  async similar(): Promise<MeaningSimilar | null> {
    return null;
  }
  async fill() {}
  async scope(): Promise<MeaningScopeState> {
    return { scope: "all", building: null };
  }
  async setScope(scope: MeaningScope) {
    return scope;
  }
  pages(query: string): Promise<MeaningPages | null> {
    return new Promise((resolve, reject) => this.asks.push({ query, answer: resolve, fail: () => reject(new Error("embed down")) }));
  }
}

const near = (path: string, similarity = 0.9): MeaningPages["hits"][number] => ({ path, similarity, snippet: `about ${path}` });
const pages = (...hits: MeaningPages["hits"]): MeaningPages => ({ hits, floor: 0.3, sure: 0.56, k: 60 });

const dirs = tempDirs();
let root: string;
let meaning: SlowMeaning;

beforeEach(async () => {
  root = await dirs.dir();
  await seed(root, {
    "Stripe one.md": "# Stripe one\n\nstripe stripe stripe\n",
    "Stripe two.md": "# Stripe two\n\nstripe\n",
    "Horses.md": "# Horses\n\nanimals that gallop\n",
  });
  meaning = new SlowMeaning();
});
afterEach(async () => {
  cleanup();
  await dirs.cleanup();
});

async function openPalette(): Promise<{ app: Harness; dialog: HTMLElement; input: HTMLElement }> {
  const app = await openApp(root, {}, createNodePlatform({ vault: root, meaning }));
  await screen.findByRole("tree");
  await app.user.keyboard("{Meta>}k{/Meta}");
  const dialog = await screen.findByRole("dialog", { name: "Search" });
  return { app, dialog, input: within(dialog).getByRole("combobox") };
}

const titles = (dialog: HTMLElement) => within(dialog).queryAllByRole("option").map((o) => o.querySelector("b")?.textContent);
const selected = (dialog: HTMLElement) => within(dialog).queryAllByRole("option").find((o) => o.getAttribute("aria-selected") === "true")?.querySelector("b")?.textContent;
/** The meaning ask for `query`, once the palette has made it. */
const askFor = async (query: string): Promise<Ask> => {
  await waitFor(() => expect(meaning.asks.some((a) => a.query === query)).toBe(true));
  return meaning.asks.find((a) => a.query === query)!;
};

describe("palette: words at once, then meaning", () => {
  it("shows the words' hits before meaning has answered", async () => {
    const { app, dialog, input } = await openPalette();
    await app.user.type(input, "stripe");
    await askFor("stripe"); // meaning is asked, and still has not answered
    expect(titles(dialog).sort()).toEqual(["Stripe one", "Stripe two"]);
  });

  it("before any arrow key, the merge reorders as fused and the highlight follows its path", async () => {
    const { app, dialog, input } = await openPalette();
    await app.user.type(input, "stripe");
    await askFor("stripe");
    const before = titles(dialog);
    expect(selected(dialog)).toBe(before[0]);
    const last = before[1]!;
    // Meaning's best is the page the words ranked second; "Horses" is found by meaning alone.
    (await askFor("stripe")).answer(pages(near(`${last}.md`), near("Horses.md")));
    await waitFor(() => expect(titles(dialog)).toContain("Horses"));
    expect(titles(dialog)[0]).toBe(last); // reordered as fused
    expect(titles(dialog)).toHaveLength(3);
    // Nothing was moved by the user: the highlight was on the old first row, which now sits lower, and stays on it.
    expect(selected(dialog)).toBe(before[0]);
    expect(titles(dialog).indexOf(before[0]!)).toBeGreaterThan(0);
  });

  it("after an arrow key, nothing is reordered: meaning-only hits are appended and the same item stays highlighted", async () => {
    const { app, dialog, input } = await openPalette();
    await app.user.type(input, "stripe");
    await askFor("stripe");
    const before = titles(dialog);
    await app.user.keyboard("{ArrowDown}");
    expect(selected(dialog)).toBe(before[1]);
    (await askFor("stripe")).answer(pages(near(`${before[1]}.md`), near("Horses.md")));
    await waitFor(() => expect(titles(dialog)).toContain("Horses"));
    expect(titles(dialog)).toEqual([...before, "Horses"]);
    expect(selected(dialog)).toBe(before[1]);
  });

  it("Enter during the merge opens the item highlighted on screen", async () => {
    const { app, dialog, input } = await openPalette();
    await app.user.type(input, "stripe");
    await askFor("stripe");
    const before = titles(dialog);
    // The merge lands with no arrow key pressed: the highlight follows its page, and Enter opens that one.
    (await askFor("stripe")).answer(pages(near(`${before[1]}.md`), near("Horses.md")));
    await waitFor(() => expect(titles(dialog)).toContain("Horses"));
    const onScreen = selected(dialog);
    expect(onScreen).toBe(before[0]);
    await app.user.keyboard("{Enter}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Search" })).toBeNull());
    expect((await screen.findByRole("tab", { name: new RegExp(onScreen!) })).getAttribute("aria-selected")).toBe("true");
  });

  it("an answer for an older query is dropped", async () => {
    const { app, dialog, input } = await openPalette();
    await app.user.type(input, "stripe");
    const old = await askFor("stripe");
    await app.user.type(input, " "); // "stripe ": a new query with the same words; the old ask is still out
    await askFor("stripe ");
    await waitFor(() => expect(titles(dialog).length).toBeGreaterThan(0));
    const before = titles(dialog);
    old.answer(pages(near("Horses.md")));
    await new Promise((r) => setTimeout(r, 50));
    expect(titles(dialog)).toEqual(before);
    expect(titles(dialog)).not.toContain("Horses");
  });

  it("when meaning fails or has nothing, the word hits stay and no error shows", async () => {
    const { app, dialog, input } = await openPalette();
    await app.user.type(input, "stripe");
    await waitFor(() => expect(titles(dialog)).toHaveLength(2));
    const before = titles(dialog);
    (await askFor("stripe")).fail();
    await new Promise((r) => setTimeout(r, 50));
    expect(titles(dialog)).toEqual(before);
    expect(within(dialog).queryByRole("alert")).toBeNull();
    await app.user.type(input, " ");
    (await askFor("stripe ")).answer(null);
    await new Promise((r) => setTimeout(r, 50));
    expect(within(dialog).queryByRole("alert")).toBeNull();
  });
});
