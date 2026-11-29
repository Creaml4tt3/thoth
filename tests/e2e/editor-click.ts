import { expect, type Locator } from "@playwright/test";

/**
 * Clicks the text `text` in the editor `box`, then waits until the editor's cursor is in that block. ProseMirror reads
 * the browser's caret a tick after the click; until then its cursor is still where it was (often the title at the start),
 * and a key pressed at once lands there. Under load (several workers) that tick is long enough to lose the key.
 */
export async function clickInEditor(box: Locator, text: string): Promise<void> {
  await box.getByText(text).click();
  await expect
    .poll(() =>
      box.evaluate((el, wanted) => {
        const { state } = (el as unknown as { editor: { state: { selection: { $from: { parent: { textContent: string } } } } } }).editor;
        return state.selection.$from.parent.textContent.includes(wanted);
      }, text),
    )
    .toBe(true);
}
