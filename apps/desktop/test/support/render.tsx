import "../../../../tests/helpers/jsdom-shims.ts";
import { cleanup, configure, render, screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { expect, vi } from "vitest";
import { mkdir, readFile, stat, utimes, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { App, DEFAULT_OPTIONS } from "../../src/app/App.tsx";
import type { AppOptions } from "../../src/app/context.ts";
import { createNodePlatform, type NodePlatform } from "./node-platform.ts";
import { GUARD_MS } from "@thoth/app-ui/ui/guards.ts";

export interface Harness {
  platform: NodePlatform;
  root: string;
  user: ReturnType<typeof userEvent.setup>;
  read(path: string): Promise<string>;
  /** Writes a file the way an external editor would, with a fresh mtime. */
  external(path: string, text: string): Promise<void>;
  mtime(path: string): Promise<number>;
}

/** Test-friendly options: no autosave unless asked, a short debounce. */
// Opening a vault indexes it first; under a full parallel `pnpm test` that can exceed the 1 s default.
configure({ asyncUtilTimeout: 5000 });

// No starter server: tests that want one pass it, so no test depends on the real demo address.
// The picker at launch: a test that wants the last Private Space reopened says so (reopenLast: true).
export const TEST_OPTIONS: Partial<AppOptions> = { autosaveMs: 0, reconcileDebounceMs: 15, starterServer: null, reopenLast: false };

/** `connect`: stay on "Connect your AI apps", which a first Private Space with connected apps shows; else Not now goes past it. */
export async function openApp(root: string, options: Partial<AppOptions> = {}, platform = createNodePlatform({ vault: root }), { connect = false }: { connect?: boolean } = {}): Promise<Harness> {
  const user = userEvent.setup();
  render(<App platform={platform} options={{ ...DEFAULT_OPTIONS, ...TEST_OPTIONS, ...options }} />);
  // English or Thai, whichever the test set up; Where to next? when the platform lists recent Private Spaces.
  await user.click(await screen.findByRole("button", { name: /^(start a new private space|new private space|เริ่ม Private Space ใหม่|Private Space ใหม่)$/i }));
  if (!connect && platform.connectedApps && (await platform.recentVaults()).length === 0) {
    // By class: its label goes from Not now to Finish later or Done once the apps are read.
    const goOn = () => document.querySelector<HTMLElement>(".connect-go");
    await waitFor(() => expect(goOn() ?? screen.queryByRole("tree") ?? screen.queryByRole("heading", { name: /^(Ready|พร้อมแล้ว)$/ })).toBeTruthy());
    if (goOn()) await user.click(goOn()!);
  }
  return {
    platform,
    root,
    user,
    read: (path) => readFile(join(root, path), "utf8"),
    async external(path, text) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), text);
      const later = new Date(Date.now() + 5000 + Math.floor(Math.random() * 1000));
      await utimes(join(root, path), later, later);
    },
    mtime: async (path) => (await stat(join(root, path))).mtimeMs,
  };
}

/**
 * A confirm button that just appeared (the folder note's Open, the tour's buttons) takes a pointer click only after
 * GUARD_MS and once the pointer has left where it was last pressed (ui/guards.ts `armAfter`). user-event never moves
 * the pointer, so this moves it away and waits the guard out.
 */
export async function pastGuard(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, GUARD_MS + 50));
  // Last: on a busy machine the button starts to watch the pointer a little after it is drawn.
  window.dispatchEvent(new MouseEvent("pointermove", { clientX: 4000, clientY: 4000 }));
}

/**
 * Proves a risky question's guards (spec 6.1) with the clock held still: `open` asks it by a pointer click; Cancel has
 * focus; a pointer click on `confirm` 400 ms in does nothing, nor 600 ms in with the pointer still where the opener was
 * pressed; once the pointer has moved away, the click works and `acted` turns true.
 */
export async function provesConfirmGuard(app: Harness, question: { open(): Promise<void>; dialog: string | RegExp; cancel: string; confirm: string; acted(): boolean }): Promise<void> {
  const t0 = Date.now();
  let now = t0;
  const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
  try {
    await question.open();
    const ask = await screen.findByRole("dialog", { name: question.dialog });
    expect(document.activeElement).toBe(within(ask).getByRole("button", { name: question.cancel }));
    const confirm = within(ask).getByRole("button", { name: question.confirm });
    now = t0 + 400;
    await app.user.click(confirm);
    expect(question.acted(), "a click at 400 ms").toBe(false);
    now = t0 + 600;
    await app.user.click(confirm);
    expect(question.acted(), "a click at 600 ms on the opener's spot").toBe(false);
    expect(screen.getByRole("dialog", { name: question.dialog })).toBe(ask);
    window.dispatchEvent(new MouseEvent("pointermove", { clientX: 4000, clientY: 4000 }));
    await app.user.click(confirm);
  } finally {
    clock.mockRestore();
  }
  await waitFor(() => expect(question.acted()).toBe(true));
}

/** Enter on the confirm button, reached by Tab from Cancel, acts at once (no pointer guard for keys). */
export async function confirmsByKey(app: Harness, question: { open(): Promise<void>; dialog: string | RegExp; confirm: string; acted(): boolean }): Promise<void> {
  await question.open();
  const ask = await screen.findByRole("dialog", { name: question.dialog });
  await app.user.tab();
  expect(document.activeElement).toBe(within(ask).getByRole("button", { name: question.confirm }));
  await app.user.keyboard("{Enter}");
  await waitFor(() => expect(question.acted()).toBe(true));
}

export const editorBox = () => screen.findByRole("textbox", { name: /page content/i });
export { cleanup, screen, waitFor, within };

/** Puts the caret at the end of the text in `block` (jsdom cannot hit-test a mouse click). */
export function caretAtEnd(block: Element): void {
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  let last: Text | null = null;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) last = n as Text;
  const selection = document.getSelection()!;
  const range = document.createRange();
  if (last) range.setStart(last, last.length);
  else range.setStart(block, 0);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
  document.dispatchEvent(new Event("selectionchange"));
}

export const paragraph = (box: HTMLElement, text: string): HTMLElement => {
  const found = [...box.querySelectorAll("p")].find((p) => p.textContent === text);
  if (!found) throw new Error(`No paragraph "${text}"`);
  return found;
};

/** Opens Settings (the sidebar's button) at the section whose tab is `section`: Settings shows one section at a time. */
export async function openSettingsAt(app: Harness, section: string | RegExp, button: string | RegExp = "Settings"): Promise<void> {
  await app.user.click(screen.getAllByRole("button", { name: button })[0]!);
  await chooseSettingsSection(app, section);
}

/** Chooses a section of the open Settings by its tab, once it is listed (some sections load their state first). */
export async function chooseSettingsSection(app: Harness, section: string | RegExp): Promise<void> {
  const list = await screen.findByRole("tablist", { name: /settings sections|หัวข้อการตั้งค่า/i });
  await app.user.click(await within(list).findByRole("tab", { name: section }));
}
