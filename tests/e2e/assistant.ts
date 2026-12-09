/**
 * Driving the Thoth assistant in the real desktop UI: the sidebar footer's Assistant button (Thoth's home), the mascot
 * out on the page, its prompt bubble, the review tab and Settings → Thoth assistant. Shared by agent-hub.e2e.ts and
 * mascot.e2e.ts.
 */
import { AxeBuilder } from "@axe-core/playwright";
import { expect, type Locator, type Page } from "@playwright/test";
import { settled } from "./settled.ts";

/** The mascot out on the page (after an Ask; at home it is the footer button). */
export const mascot = (page: Page): Locator => page.getByRole("button", { name: /^Thoth assistant/ });
/** The Assistant button in the sidebar footer: always there where agents can run; its name says the state. */
export const assistantButton = (page: Page): Locator => page.getByRole("button", { name: /^Assistant, / });
export const bubble = (page: Page): Locator => page.getByRole("dialog", { name: "Ask Thoth" });
export const layer = (page: Page): Locator => page.getByTestId("mascot");

/** Opens the bubble (if it is not open) and waits until the chosen agent is detected as ready. */
export async function openBubble(page: Page, agent: "claude" | "codex" = "claude"): Promise<Locator> {
  if (!(await bubble(page).isVisible())) await ((await mascot(page).isVisible()) ? mascot(page) : assistantButton(page)).click();
  await expect(bubble(page)).toBeVisible();
  // The picker shows the chosen agent as "<name> · Ready, <version>" once it is detected; another agent is picked
  // from its option, which reads the same way once ready.
  const select = bubble(page).getByRole("combobox", { name: "Agent" });
  if (agent === "claude") await expect(select).toHaveText(/^Claude Code · Ready, /, { timeout: 15_000 });
  else await expect(select).toHaveText(/ · (Ready|Checking)/, { timeout: 15_000 });
  return bubble(page);
}

/** Brings Thoth out onto the page from the footer, and closes its Ask box again (it stays out until it dozes). */
export async function bringOut(page: Page): Promise<void> {
  await assistantButton(page).click();
  await expect(bubble(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(bubble(page)).toBeHidden();
  await expect(mascot(page)).toBeVisible();
  // The first Ask of a session flies (at most 360 ms): wait for it to land before looking at the corner.
  await expect(layer(page)).not.toHaveAttribute("data-flying", "");
}

/** The context picker inside the bubble ("+"). */
export async function picker(page: Page): Promise<Locator> {
  const group = page.getByRole("group", { name: "Pages for the agent" });
  if (!(await group.isVisible())) await bubble(page).getByRole("button", { name: "Add context" }).click();
  await expect(group).toBeVisible();
  return group;
}

/** Only these pages: the current page the bubble adds by default is cleared first. */
export async function pickOnly(page: Page, pages: string[]): Promise<void> {
  const group = await picker(page);
  const clear = group.getByRole("button", { name: "Clear" });
  if (await clear.isVisible()) await clear.click();
  for (const name of pages) await group.getByRole("checkbox", { name, exact: true }).check();
}

export async function writeAndStart(page: Page, prompt: string): Promise<void> {
  await bubble(page).getByRole("textbox", { name: "Task" }).fill(prompt);
  await bubble(page).getByRole("button", { name: "Start" }).click();
}

/** Waits for the run to reach review and opens the review tab from the bubble. */
export async function openReview(page: Page): Promise<Locator> {
  await bubble(page).getByRole("button", { name: "Review the changes" }).click({ timeout: 15_000 });
  const review = page.getByRole("region", { name: "Review the changes" });
  await expect(review).toBeVisible();
  return review;
}

/** Settings → Thoth assistant. */
export async function openAssistantSettings(page: Page): Promise<Locator> {
  if (await bubble(page).isVisible()) await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tablist", { name: "Settings sections" }).getByRole("tab", { name: "Thoth assistant" }).click();
  const section = page.getByTestId("assistant-settings");
  await expect(section).toBeVisible();
  return section;
}

/** No serious or critical axe findings inside `selector`. */
export async function axe(page: Page, selector: string | string[]): Promise<void> {
  // A hovered primary button is drawn at 88% opacity, which axe reads as low contrast: park the pointer first.
  await page.mouse.move(0, 0);
  await settled(page);
  let builder = new AxeBuilder({ page });
  for (const s of Array.isArray(selector) ? selector : [selector]) builder = builder.include(s);
  const bad = (await builder.withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze()).violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}
