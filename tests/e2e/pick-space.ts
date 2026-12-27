import { expect, type Page } from "@playwright/test";
import { GUARD_MS } from "../../packages/app-ui/src/ui/guards.ts";

/** The onboarding's main button (ADR-0051 rule 3); on Where to next? (a host that lists recent spaces) its New Private Space. */
export const START = /^(start a new private space|new private space)$/i;

/**
 * Presses "Start a new Private Space" (by click, or by focus and Enter with `keyboard`) and, when the folder already
 * holds Markdown and was never a Private Space, answers the note that comes first (ADR-0051 rule 4) with Open.
 * After a reload or a restart the app reopens the last Private Space itself (ADR-0029, 2026-11-20): then there is no
 * button to press, and this only waits for the space. "Connect your AI apps", which follows a first folder with notes, is
 * passed with Not now, unless `connect` stays on it.
 */
export async function pickSpace(page: Page, options: { keyboard?: boolean; connect?: boolean } = {}): Promise<void> {
  const start = page.getByRole("button", { name: START });
  const note = page.getByRole("dialog", { name: /open this folder where it is/i });
  const ready = page.getByRole("heading", { name: "Ready", level: 1 });
  const tree = page.getByRole("tree", { name: "Pages in this Private Space" });
  // A space whose sidebar was left hidden opens with its tree hidden too: its "Show sidebar" button is the sign then.
  const hidden = page.getByRole("button", { name: "Show sidebar" });
  const opened = tree.or(hidden);
  // Reopened: the space (or, holding no page yet, its "Ready" screen) without a button to press.
  await expect(start.or(opened).or(ready)).toBeVisible({ timeout: 20_000 });
  if (!(await start.isVisible())) return;
  if (options.keyboard) {
    await start.focus();
    await page.keyboard.press("Enter");
  } else await start.click();
  // Wait for one of the ends: the note, the "Ready" screen of an empty folder, or the space open (its tree). The button
  // going away is not enough: it also hides while the folder is looked at, before the note.
  await expect(note.or(ready).or(opened).or(connectGo(page))).toBeVisible({ timeout: 20_000 });
  if (!(await note.isVisible())) {
    if (!options.connect && !(await ready.isVisible())) await notNow(page, options);
    return;
  }
  const open = note.getByRole("button", { name: "Open", exact: true });
  if (options.keyboard) {
    await open.focus();
    await page.keyboard.press("Enter");
  } else {
    // Open ignores a pointer click in its first 500 ms (ui/guards.ts): it would be the tail of the click on the choice.
    await page.waitForTimeout(GUARD_MS);
    await open.click();
  }
  if (options.connect) return;
  await expect(ready.or(opened).or(connectGo(page))).toBeVisible({ timeout: 20_000 });
  if (!(await ready.isVisible())) await notNow(page, options);
}

/** The way on from "Connect your AI apps" (0.21.0). By class: it says Not now, Finish later or Done, in either language. */
export const connectGo = (page: Page) => page.locator(".connect-go");

/** Goes past "Connect your AI apps", which shows once after the very first Private Space, or finds the space already open. */
export async function notNow(page: Page, options: { keyboard?: boolean } = {}): Promise<void> {
  const go = connectGo(page);
  await expect(go.or(page.locator(".shell"))).toBeVisible({ timeout: 20_000 });
  if (!(await go.isVisible())) return;
  if (options.keyboard) {
    await go.focus();
    await page.keyboard.press("Enter");
  } else await go.click();
}

/** Presses Start writing on an empty Private Space's "Ready" screen, then goes past "Connect your AI apps". */
export async function startWriting(page: Page, options: { keyboard?: boolean } = {}): Promise<void> {
  const start = page.getByRole("button", { name: /start writing/i });
  if (options.keyboard) {
    await start.focus();
    await page.keyboard.press("Enter");
  } else await start.click();
  await notNow(page, options);
}
