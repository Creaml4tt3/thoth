// @vitest-environment jsdom
/**
 * The waiting card (spec 5.8, DECISIONS.md "Agent cards"): it never takes focus or moves the caret; ⌘↩ works only on
 * the card, opens Review and never allows; away from its space it offers only Review; after an answer the next card
 * ignores clicks for 600 ms; Later folds it to a pill and back; "2 of 2" paging; the page keeps room for it; an app's
 * card shows the app's tile and "App", Thoth's own shows Thoth's face. In the app against a fake host where it matters
 * (the editor), the card on its own elsewhere.
 */
import "../../../tests/helpers/jsdom-shims.ts";
import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { act, render } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dismissAllToasts } from "@thoth/app-ui/ui/toast.ts";
import { WaitingCard } from "../src/features/shell/WaitingCard.tsx";
import { useWaitingSource, type WaitingItem } from "../src/features/shell/waiting.ts";
import { caretAtEnd, cleanup, editorBox, openApp, paragraph, screen, waitFor, within } from "./support/render.tsx";
import { createNodePlatform, tempDirs } from "./support/node-platform.ts";
import { FakeConnectedApps } from "./support/connected-apps.ts";

// The card on its own has no Agent service: the assistant's source is tested with the agents.
vi.mock("../src/features/agents/waiting.ts", () => ({ useRunWaiting: () => undefined }));

afterEach(() => {
  cleanup();
  dismissAllToasts();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------------------------------------------------
// The card on its own, with a test source.

let setItems: (items: WaitingItem[]) => void = () => undefined;

function Source({ initial }: { initial: WaitingItem[] }) {
  const [items, set] = useState(initial);
  setItems = (next) => act(() => set(next));
  useWaitingSource("test", items);
  return null;
}

function show(items: WaitingItem[], here = "/spaces/Notes") {
  const user = userEvent.setup();
  render(
    <div className="main">
      <input aria-label="Somewhere else" />
      <Source initial={items} />
      <div className="panel-stack" data-panel-stack="">
        <WaitingCard here={here} />
      </div>
    </div>,
  );
  return user;
}

const changes = (id: string, extra: Partial<Extract<WaitingItem, { kind: "changes" }>> = {}): Extract<WaitingItem, { kind: "changes" }> => ({
  kind: "changes",
  id,
  who: { app: "Claude Desktop" },
  title: `${id} proposes changes`,
  files: [{ path: "Weekend plans.md", added: 2, removed: 1 }],
  space: { key: "/spaces/Notes", name: "Notes" },
  review: vi.fn(),
  applyAll: vi.fn(),
  decline: vi.fn(),
  ...extra,
});

const permission = (id: string, extra: Partial<Extract<WaitingItem, { kind: "permission" }>> = {}): Extract<WaitingItem, { kind: "permission" }> => ({
  kind: "permission",
  id,
  who: { app: "Claude Desktop" },
  title: `May ${id} propose changes?`,
  body: ["Nothing is written until you apply it."],
  allow: vi.fn(),
  deny: vi.fn(),
  ...extra,
});

const card = (title: string) => within(screen.getByRole("group", { name: title }));

describe("The waiting card", () => {
  it("arrives without taking focus", async () => {
    const user = show([]);
    const field = screen.getByRole("textbox", { name: "Somewhere else" });
    await user.click(field);
    setItems([changes("Claude")]);
    expect(await screen.findByRole("group", { name: "Claude proposes changes" })).toBeTruthy();
    expect(document.activeElement).toBe(field);
  });

  it("⌘↩ and Ctrl+Enter on the card open Review; elsewhere they do nothing", async () => {
    const item = changes("Claude");
    const user = show([item]);
    await user.click(screen.getByRole("textbox", { name: "Somewhere else" }));
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    expect(item.review).not.toHaveBeenCalled();
    card("Claude proposes changes").getByRole("button", { name: "Decline" }).focus();
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    expect(item.review).toHaveBeenCalledTimes(1);
    expect(item.decline).not.toHaveBeenCalled();
    // Review folded the card; open it again and use Ctrl+Enter.
    await user.click(screen.getByRole("button", { name: /1 thing waits for you/ }));
    card("Claude proposes changes").getByRole("button", { name: "Decline" }).focus();
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(item.review).toHaveBeenCalledTimes(2);
  });

  it("⌘↩ on a permission card never allows", async () => {
    const item = permission("Claude");
    const user = show([item]);
    card("May Claude propose changes?").getByRole("button", { name: "Allow" }).focus();
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    await user.keyboard("{Control>}{Enter}{/Control}");
    expect(item.allow).not.toHaveBeenCalled();
    expect(item.deny).not.toHaveBeenCalled();
  });

  it("names its space, and away from it offers only Review", () => {
    show([changes("Claude")], "server\nworkspace");
    const away = card("Claude proposes changes");
    expect(away.getByText("In Notes")).toBeTruthy();
    expect(away.getAllByRole("button").map((b) => b.textContent)).toEqual(["Review changes", ""]);
    expect(away.getByRole("button", { name: "Later" })).toBeTruthy();
  });

  it("in its space offers Review changes, Apply all and Decline, with the keys in the tooltips", () => {
    show([changes("Claude")]);
    const here = card("Claude proposes changes");
    expect(["Review changes", "Apply all", "Decline"].map((name) => here.getByRole("button", { name }).textContent)).toEqual(["Review changes", "Apply all", "Decline"]);
    expect(here.getByRole("button", { name: "Review changes" }).getAttribute("data-tip-keys")).toMatch(/⌘↩|Ctrl\+Enter/);
    expect(here.getByRole("button", { name: "Later" }).getAttribute("data-tip-keys")).toBe("Esc");
  });

  it("after an answer, the next card ignores clicks for 600 ms, then takes them", async () => {
    const first = permission("One", { allow: vi.fn(() => setItems([second])) });
    const second = permission("Two");
    const user = show([first, second]);
    // A double click answers once: the second click lands on the next card while it waits.
    await user.dblClick(card("May One propose changes?").getByRole("button", { name: "Allow" }));
    expect(first.allow).toHaveBeenCalledTimes(1);
    const next = await screen.findByRole("group", { name: "May Two propose changes?" });
    const actions = next.querySelector(".wait-actions")!;
    expect(actions.hasAttribute("inert")).toBe(true);
    await user.click(within(next).getByRole("button", { name: "Allow" }));
    expect(second.allow).not.toHaveBeenCalled();
    await waitFor(() => expect(actions.hasAttribute("inert")).toBe(false));
    await user.click(within(next).getByRole("button", { name: "Allow" }));
    expect(second.allow).toHaveBeenCalledTimes(1);
  });

  it("Later folds it to a pill, Esc on the card too, and the pill brings it back", async () => {
    const user = show([changes("Claude")]);
    await user.click(card("Claude proposes changes").getByRole("button", { name: "Later" }));
    const pill = screen.getByRole("button", { name: /1 thing waits for you/ });
    expect(screen.queryByRole("group")).toBeNull();
    expect(document.activeElement).toBe(pill);
    await user.click(pill);
    const back = card("Claude proposes changes");
    // Focus goes to the safe button the person reached for, never to Apply all.
    expect(document.activeElement).toBe(back.getByRole("button", { name: "Review changes" }));
    await user.keyboard("{Escape}");
    expect(screen.getByRole("button", { name: /1 thing waits for you/ })).toBeTruthy();
  });

  it("pages through several: 1 of 2, then 2 of 2", async () => {
    const user = show([changes("One"), changes("Two")]);
    const one = card("One proposes changes");
    expect(one.getByText("1 of 2")).toBeTruthy();
    await user.click(one.getByRole("button", { name: "Next" }));
    expect(card("Two proposes changes").getByText("2 of 2")).toBeTruthy();
    await user.click(card("Two proposes changes").getByRole("button", { name: "Previous" }));
    expect(card("One proposes changes")).toBeTruthy();
  });

  it("keeps the one on screen when another arrives", async () => {
    show([changes("One")]);
    setItems([changes("One"), changes("Two")]);
    expect(await screen.findByText("1 of 2")).toBeTruthy();
    expect(card("One proposes changes")).toBeTruthy();
  });

  it("makes room under the writing: the page's bottom padding is the card's height and 16 px", async () => {
    // As in a browser while the card arrives: its box is still scaled down, its layout height is not.
    const real = Element.prototype.getBoundingClientRect;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      return this.classList.contains("wait") ? new DOMRect(0, 0, 529, 117.6) : real.call(this);
    });
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("wait") ? 120 : 0;
    });
    show([changes("Claude")]);
    const main = document.querySelector<HTMLElement>(".main")!;
    await waitFor(() => expect(main.hasAttribute("data-waiting")).toBe(true));
    expect(main.style.getPropertyValue("--thoth-card-height")).toBe("120px");
    const css = readFileSync(join(import.meta.dirname, "../../../packages/app-ui/src/shell.css"), "utf8");
    expect(css).toContain(".main[data-waiting] .page-scroll, .main[data-waiting] .home { padding-bottom: calc(var(--thoth-card-height, 0px) + var(--thoth-space-4)); }");
    setItems([]);
    await waitFor(() => expect(main.hasAttribute("data-waiting")).toBe(false));
    expect(main.style.getPropertyValue("--thoth-card-height")).toBe("");
  });

  it("shows an app's tile with its initials and App, and Thoth's face only for Thoth's own", async () => {
    show([changes("Claude")]);
    const app = screen.getByRole("group", { name: "Claude proposes changes" });
    expect(app.querySelector(".wait-app")?.textContent).toBe("CDApp");
    expect(app.querySelector(".wait-face")).toBeNull();
    setItems([changes("Thoth", { who: { thoth: true }, title: "Weekend plans" })]);
    const thoth = await screen.findByRole("group", { name: "Weekend plans" });
    expect(thoth.querySelector(".wait-face")).toBeTruthy();
    expect(thoth.querySelector(".wait-app")).toBeNull();
  });

  it("arrives once, over the arrival duration, which reduced motion makes 0", () => {
    const shell = readFileSync(join(import.meta.dirname, "../../../packages/app-ui/src/shell.css"), "utf8");
    expect(shell).toMatch(/\.wait \{[^}]*animation: thoth-card-in var\(--thoth-dur-arrive\) var\(--thoth-ease-out\) both;/);
    const tokens = readFileSync(join(import.meta.dirname, "../../../packages/ui/src/tokens.css"), "utf8");
    const reduced = tokens.slice(tokens.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reduced).toMatch(/--thoth-dur-arrive: 0ms;/);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// In the app: the editor keeps focus and its caret.

describe("The waiting card in the app", () => {
  const dirs = tempDirs();
  let root: string;
  let apps: FakeConnectedApps;

  beforeEach(async () => {
    localStorage.clear();
    root = await dirs.dir();
    apps = new FakeConnectedApps();
    apps.state = { ...apps.state, enabled: true, listening: true, spaces: [root] };
    await writeFile(join(root, "Plan.md"), "# Plan\n\nFirst paragraph stays exactly.\n");
  });
  afterEach(() => dirs.cleanup());

  it("leaves focus and the caret in the editor when a card arrives, and ⌘↩ in the editor answers nothing", async () => {
    const app = await openApp(root, {}, createNodePlatform({ vault: root, connectedApps: apps }));
    await app.user.click(await screen.findByRole("treeitem", { name: "Plan" }));
    const box = await editorBox();
    await waitFor(() => expect(box.textContent).toContain("First paragraph stays exactly."));
    box.focus();
    caretAtEnd(paragraph(box, "First paragraph stays exactly."));
    const range = document.getSelection()!.getRangeAt(0);
    const at = { node: range.startContainer, offset: range.startOffset };

    apps.connect("Claude Desktop");
    expect(await screen.findByRole("group", { name: "Let “Claude Desktop” read your notes?" })).toBeTruthy();
    expect(document.activeElement).toBe(box);
    const now = document.getSelection()!.getRangeAt(0);
    expect({ node: now.startContainer, offset: now.startOffset }).toEqual(at);

    await app.user.keyboard("{Meta>}{Enter}{/Meta}");
    await app.user.keyboard("{Control>}{Enter}{/Control}");
    expect(apps.calls.some((c) => c[0] === "decide")).toBe(false);
    expect(screen.getByRole("group", { name: "Let “Claude Desktop” read your notes?" })).toBeTruthy();
  });
});
