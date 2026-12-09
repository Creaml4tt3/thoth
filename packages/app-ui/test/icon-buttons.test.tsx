// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HintContext } from "../src/keyboard/hints.ts";
import { shortcutHint } from "../src/keyboard/shortcuts.ts";
import { TabBar } from "../src/tabs/TabBar.tsx";
import { IconButton } from "../src/ui/IconButton.tsx";
import { Modal } from "../src/ui/Modal.tsx";

afterEach(cleanup);
const css = (name: string) => readFileSync(fileURLToPath(import.meta.url).replace(/test[\\/][^\\/]+$/, `src/${name}`), "utf8");
const rule = (source: string, selector: string) => new RegExp(`(?:^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\{([^}]*)\\}`).exec(source)![1]!;

describe("shortcut hints", () => {
  it("write the first key combination for the platform and the client", () => {
    expect(shortcutHint("page.new", "desktop", "mac")).toEqual({ keys: "⌘N", aria: "Meta+N" });
    expect(shortcutHint("page.new", "desktop", "other")).toEqual({ keys: "Ctrl+N", aria: "Control+N" });
    expect(shortcutHint("folder.new", "desktop", "mac")?.keys).toBe("⇧⌘N");
    expect(shortcutHint("folder.new", "desktop", "other")?.keys).toBe("Ctrl+Shift+N");
    expect(shortcutHint("settings.open", "desktop", "mac")?.keys).toBe("⌘,");
    // The browser keeps Cmd/Ctrl+N and T, so the web client has its own keys (the table says so).
    expect(shortcutHint("page.new", "web", "mac")).toEqual({ keys: "⌥N", aria: "Alt+N" });
    expect(shortcutHint("tab.new", "web", "other")?.keys).toBe("Alt+T");
    expect(shortcutHint("tab.close", "desktop", "other")?.keys).toBe("Ctrl+W");
    expect(shortcutHint("dialog.close", "desktop", "mac")?.keys).toBe("Esc");
  });
});

describe("IconButton", () => {
  it("is a button named by aria-label, with the tooltip text and shortcut as data the tooltip layer reads", () => {
    render(
      <HintContext value={{ client: "desktop", platform: "mac" }}>
        <IconButton icon="page-plus" label="New page" shortcut="page.new" onClick={() => undefined} />
        <IconButton icon="gear" label="Other" />
      </HintContext>,
    );
    const button = screen.getByRole("button", { name: "New page" });
    expect(button.getAttribute("type")).toBe("button");
    expect(button.getAttribute("data-tip")).toBe("New page");
    expect(button.getAttribute("data-tip-keys")).toBe("⌘N");
    expect(button.getAttribute("aria-keyshortcuts")).toBe("Meta+N");
    expect(button.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    expect(button.textContent).toBe(""); // the icon is the only content: the name is not read twice
    expect(screen.getByRole("button", { name: "Other" }).hasAttribute("data-tip-keys")).toBe(false);
  });

  it("uses the web client's keys on the web, and Ctrl on other platforms", () => {
    render(
      <HintContext value={{ client: "web", platform: "other" }}>
        <IconButton icon="page-plus" label="New page" shortcut="page.new" />
      </HintContext>,
    );
    expect(screen.getByRole("button", { name: "New page" }).getAttribute("data-tip-keys")).toBe("Alt+N");
  });

  it("is 28px square, rings on keyboard focus, and has no text label", () => {
    const base = rule(css("ui.css"), ".icon-btn");
    expect(base).toMatch(/width: var\(--thoth-row\)/);
    expect(base).toMatch(/height: var\(--thoth-row\)/);
    expect(css("ui.css")).toMatch(/\.icon-btn:focus-visible \{ outline: 2px solid var\(--thoth-accent\)/);
  });
});

describe("the shared controls", () => {
  const tokens = css("../../ui/src/tokens.css");
  /** A size in px from a rule in ui.css, through the size token it names. */
  const size = (selector: string, prop: string) => {
    const value = new RegExp(`[ ;]${prop}: ([^;]+);`).exec(rule(css("ui.css"), selector))![1]!;
    const token = /^var\((--thoth-[\w-]+)\)$/.exec(value)?.[1];
    return parseFloat(token ? new RegExp(`${token}: (\\d+)px;`).exec(tokens)![1]! : value);
  };

  it("keep every target 28 to 32px: buttons and inputs 32, icon buttons, small buttons and segments 28", () => {
    const sizes = Object.fromEntries(
      [
        [".btn", "min-height"],
        [".input", "min-height"],
        [".btn-sm", "min-height"],
        [".icon-btn", "width"],
        [".icon-btn", "height"],
        [".segment > span", "height"],
      ].map(([selector, prop]) => [`${selector} ${prop}`, size(selector!, prop!)]),
    );
    expect(sizes).toEqual({ ".btn min-height": 32, ".input min-height": 32, ".btn-sm min-height": 28, ".icon-btn width": 28, ".icon-btn height": 28, ".segment > span height": 28 });
    for (const [name, px] of Object.entries(sizes)) {
      expect(px, name).toBeGreaterThanOrEqual(28);
      expect(px, name).toBeLessThanOrEqual(32);
    }
  });

  it("shrink on a pointer press only: every :active rule leaves out a control that rings for the keyboard", () => {
    const active = [...css("ui.css").matchAll(/^([^{}\n]*:active[^{}]*)\{/gm)].map((m) => m[1]!);
    expect(active.length).toBeGreaterThan(0);
    for (const selector of active) for (const part of selector.split(/,(?![^(]*\))/)) expect(part.trim()).toMatch(/:active:not\([^)]*:focus-visible/);
  });

  it("use no pointing-hand cursor, except on links", () => {
    for (const name of ["ui.css", "shell.css", "editor.css"]) {
      const pointers = [...css(name).matchAll(/^([^{}\n]+)\{[^}]*cursor: pointer/gm)].map((m) => m[1]!.trim());
      expect(pointers.filter((selector) => !/link|wikilink|page-image-remote/.test(selector)), name).toEqual([]);
    }
  });
});

describe("the tab bar and dialogs", () => {
  const tabs = [
    { id: "a", label: "Alpha" },
    { id: "b", label: "A very long title", title: "Docs/A very long title.md" },
  ];

  it("names its icon buttons, gives the tab text a truncation tooltip, and closes with a tooltip", () => {
    render(
      <HintContext value={{ client: "desktop", platform: "other" }}>
        <TabBar tabs={tabs} active="a" onActivate={() => undefined} onClose={() => undefined} onNew={() => undefined} />
      </HintContext>,
    );
    const add = screen.getByRole("button", { name: "New tab" });
    expect(add.getAttribute("data-tip-keys")).toBe("Ctrl+T");
    const tab = screen.getByRole("tab", { name: "A very long title" });
    expect(tab.getAttribute("data-tip")).toBe("A very long title");
    expect(tab.hasAttribute("data-tip-fit")).toBe(true); // shown only when the title is cut off
    expect(tab.getAttribute("title")).toBe("Docs/A very long title.md"); // the path stays a hint on the tab
    const close = tab.parentElement!.querySelector(".tab-close")!;
    expect(close.getAttribute("data-tip")).toBe("Close tab");
    expect(close.getAttribute("data-tip-keys")).toBe("Ctrl+W");
  });

  it("sizes each tab to its title, at most 190px, and lets many shrink to their title or 96px, all from tokens (spec 5.3)", () => {
    const tokens = readFileSync(fileURLToPath(import.meta.url).replace(/app-ui[\\/]test[\\/][^\\/]+$/, "ui/src/tokens.css"), "utf8");
    expect(tokens).toMatch(/--thoth-tab-max-width: 190px;/);
    expect(tokens).toMatch(/--thoth-tab-min-width: 96px;/);
    expect(css("shell.css")).not.toMatch(/--thoth-tab-width/);
    const tab = rule(css("shell.css"), ".tab");
    expect(tab).toMatch(/flex: 0 1 auto/);
    expect(tab).toMatch(/max-width: var\(--thoth-tab-max-width\)/);
    // The narrowest a tab gets is its title or the minimum, whichever is less: a hidden copy of the title capped at it.
    expect(rule(css("shell.css"), ".tab[data-label]:not([data-pinned])::before")).toMatch(/max-width: var\(--thoth-tab-min-width\)/);
    // The enter and leave animations open to, and close from, a tab's width.
    expect(css("shell.css")).toMatch(/@keyframes thoth-tab-in \{[^\n]*max-width: var\(--thoth-tab-max-width\)/);
    expect(css("shell.css")).toMatch(/@keyframes thoth-tab-out \{[^\n]*max-width: var\(--tab-from, var\(--thoth-tab-max-width\)\)/);
    // The close button: 20px to see over the tab's end, 28px to hit, and no pointer while it is hidden.
    const close = rule(css("shell.css"), ".tab-close");
    expect(close).toMatch(/position: absolute/);
    expect(close).toMatch(/width: calc\(var\(--thoth-row\) - var\(--thoth-space-2\)\)/);
    expect(close).toMatch(/opacity: 0; pointer-events: none/);
    expect(rule(css("shell.css"), ".tab-close::after")).toMatch(/inset: calc\(-1 \* var\(--thoth-space-1\)\)/);
    expect(rule(css("shell.css"), ".tab:hover .tab-close, .tab[data-selected] .tab-close")).toMatch(/pointer-events: auto/);
  });

  it("a dialog's Close is an icon button with the Escape key in its tooltip", () => {
    render(
      <HintContext value={{ client: "desktop", platform: "mac" }}>
        <Modal title="Hello" onClose={() => undefined}>
          <p>Body</p>
        </Modal>
      </HintContext>,
    );
    const close = screen.getByRole("button", { name: "Close" });
    expect(close.getAttribute("data-tip")).toBe("Close");
    expect(close.getAttribute("data-tip-keys")).toBe("Esc");
  });

  it("a confirm button marked data-guard ignores the pointer for 500ms and until it leaves the opener's spot, and an Enter right after focus jumps to it", () => {
    vi.useFakeTimers();
    try {
      window.dispatchEvent(new MouseEvent("pointerdown", { clientX: 50, clientY: 50 })); // the press on the opener
      const confirm = vi.fn();
      render(
        <Modal title="Delete it?" onClose={() => undefined}>
          <button type="button" data-guard data-autofocus onClick={confirm}>
            Delete
          </button>
        </Modal>,
      );
      const button = screen.getByRole("button", { name: "Delete" });
      expect(document.activeElement).toBe(button); // data-autofocus first, as before
      expect(fireEvent.keyDown(button, { key: "Enter" })).toBe(false); // the second Enter is held back
      fireEvent.click(button, { detail: 1 });
      vi.advanceTimersByTime(501);
      fireEvent.click(button, { detail: 1 }); // still on the opener's spot
      expect(confirm).not.toHaveBeenCalled();
      window.dispatchEvent(new MouseEvent("pointermove", { clientX: 200, clientY: 50 }));
      fireEvent.click(button, { detail: 1 });
      expect(confirm).toHaveBeenCalledTimes(1);
      expect(fireEvent.keyDown(button, { key: "Enter" })).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a button without data-guard takes a pointer click at once", () => {
    const act = vi.fn();
    render(
      <Modal title="Hello" onClose={() => undefined}>
        <button type="button" onClick={act}>
          OK
        </button>
      </Modal>,
    );
    fireEvent.click(screen.getByRole("button", { name: "OK" }), { detail: 1 });
    expect(act).toHaveBeenCalledTimes(1);
  });
});
