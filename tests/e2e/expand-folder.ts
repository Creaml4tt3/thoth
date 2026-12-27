import { expect, type Locator } from "@playwright/test";

/** Opens a folder's row in the page tree (a no-op when it is open). */
export async function expandFolder(row: Locator): Promise<void> {
  await expect(row).toBeVisible();
  // A click flips the folder, and the app may open it itself at the same moment (the first page at start, an import's
  // folder), so check again after each click instead of trusting the state read before it.
  await expect(async () => {
    if ((await row.getAttribute("aria-expanded")) !== "true") await row.click();
    await expect(row).toHaveAttribute("aria-expanded", "true", { timeout: 1_000 });
  }).toPass({ timeout: 10_000 });
}
