// The Level 3 screens' theme pass (0.15 plan Task 23, spec part 7): modules, backup, updates, feedback, transfer,
// favorites, the opened-file window and the small dialogs take their colours from the tokens, no pointing hand except on
// links, and the raised paper chip for a chosen thing.
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFile(new URL(path, import.meta.url), "utf8");
const RAW_COLOUR = /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/gi;

/** The rules whose selector matches `pattern`, comments left out. */
const rulesOf = (css: string, pattern: RegExp) =>
  css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("}")
    .filter((rule) => pattern.test(rule.split("{")[0] ?? ""));

describe("Level 3 screens", () => {
  it("their own style sheets take colours from the tokens and never use cursor: pointer", async () => {
    for (const file of ["../src/features/updates/updates.css", "../../../packages/app-ui/src/transfer/transfer.css", "../src/app/app.css"]) {
      const css = await read(file);
      expect(css.match(RAW_COLOUR) ?? [], file).toEqual([]);
      expect(css.match(/cursor:\s*pointer/g) ?? [], file).toEqual([]);
    }
  });

  it("in the shared sheet, only a link points: the favorites rows, the dialogs' choices and feedback do not", async () => {
    const shell = await read("../../../packages/app-ui/src/shell.css");
    const pointing = rulesOf(shell, /./).filter((rule) => /cursor:\s*pointer/.test(rule)).map((rule) => rule.split("{")[0]!.trim());
    expect(pointing).toEqual([".sec-link"]);
  });

  it("a chosen colour or radio chip is the raised paper chip, not a Moon wash", async () => {
    const shell = await read("../../../packages/app-ui/src/shell.css");
    const chosen = rulesOf(shell, /\.color-choice\[aria-checked="true"\]|\.share-choice:has\(input:checked\)/);
    expect(chosen.length).toBeGreaterThan(0);
    for (const rule of chosen) {
      expect(rule).toContain("var(--thoth-selected-shadow)");
      expect(rule).not.toContain("--thoth-accent-soft");
    }
  });
});
