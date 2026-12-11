/** Walking the import wizard's five steps in UI tests. */
import { expect } from "vitest";
import { screen, type Harness } from "./render.tsx";

/**
 * A step's buttons ignore a pointer click for 500 ms after the step appears, and until the pointer has left (the wizard's
 * repeat guard). user-event never moves the pointer, so steps are taken with the keyboard, which acts at once.
 */
export async function press(app: Harness, button: HTMLElement): Promise<void> {
  button.focus();
  await app.user.keyboard("{Enter}");
}

/** Source → Scan: chooses the source and picks it (the test platform's `pickedSource`). */
export async function toScan(app: Harness, options: { system?: RegExp; pick?: RegExp } = {}): Promise<void> {
  await app.user.click(await screen.findByRole("radio", { name: options.system ?? /obsidian/i }));
  await press(app, screen.getByRole("button", { name: options.pick ?? /choose folder/i }));
  await screen.findByRole("group", { name: "Import contents" }, { timeout: 15000 });
}

/** Scan → Where. */
export async function toWhere(app: Harness): Promise<void> {
  await press(app, screen.getByRole("button", { name: "Continue" }));
  await screen.findByRole("heading", { name: "Where should it go?" });
}

/** The Import button, once it names the final folder. */
export const importButton = () => screen.findByRole("button", { name: /^Import into “/ });

/** Where → Import: presses the button once it names the final folder; returns that name. */
export async function startImport(app: Harness): Promise<string> {
  const button = await importButton();
  const name = button.textContent!.replace(/^Import into “|”$/g, "");
  await press(app, button);
  return name;
}

/** The step line's names, and which one is current. */
export function stepLine(): { names: string[]; current: string | null } {
  const items = [...screen.getByRole("list", { name: "Steps" }).querySelectorAll("li")];
  return { names: items.map((li) => li.textContent!), current: items.find((li) => li.getAttribute("aria-current") === "step")?.textContent ?? null };
}

/** Waits for Done; the report. */
export async function done(): Promise<HTMLElement> {
  const report = await screen.findByTestId("import-report", {}, { timeout: 15000 });
  expect(stepLine().current).toBe("Done");
  return report;
}
