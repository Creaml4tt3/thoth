/** Word moves in Thai, with the real keyboard: two words to the right, then a typed "|" lands between them, in Blocks and in Plain. */
import { expect, test, type Page } from "@playwright/test";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startBridge, type Bridge } from "./bridge.ts";
import { settled } from "./settled.ts";
import { buildAll } from "./setup.ts";
import { pickSpace } from "./pick-space.ts";
import { clickInEditor } from "./editor-click.ts";

const THAI = "ฉันชอบกินข้าวผัด";

let built: { dist: string; bridgeDir: string; binary: string };
let scratch: string;
let bridge: Bridge;

test.beforeAll(async () => {
  built = await buildAll();
});

test.beforeEach(async ({ page }) => {
  scratch = await realpath(await mkdtemp(join(tmpdir(), "thoth-e2e-thai-")));
  const vault = join(scratch, "Vault");
  await mkdir(vault, { recursive: true });
  await writeFile(join(vault, "Thai.md"), `# Thai\n\n${THAI}\n`);
  bridge = await startBridge({ dist: built.dist, bridgeDir: built.bridgeDir, host: { binary: built.binary, pickVault: vault, dataDir: join(scratch, "data") } });
  await page.addInitScript(bridge.initScript);
  await page.goto(bridge.url);
  await pickSpace(page);
});

test.afterEach(async ({ page }) => {
  await page.close();
  await bridge.close();
  await rm(scratch, { recursive: true, force: true });
});

async function openThai(page: Page) {
  const tree = page.getByRole("tree", { name: "Pages in this Private Space" });
  const start = page.getByRole("button", { name: /start writing/i });
  await expect(tree.or(start)).toBeVisible();
  if (await start.isVisible()) await start.click();
  await settled(page);
  await tree.getByRole("treeitem", { name: "Thai", exact: true }).click();
  const box = page.getByRole("textbox", { name: /page content/i });
  await expect(box).toContainText(THAI);
  return box;
}

for (const mode of ["Blocks", "Plain"] as const) {
  test(`${mode}: the word-right key twice, then "|", lands after ฉันชอบ`, async ({ page }) => {
    let box = await openThai(page);
    if (mode === "Plain") {
      await page.getByRole("group", { name: "Editor mode" }).getByRole("button", { name: "Plain" }).click();
      box = page.getByRole("textbox", { name: /page content/i });
    }
    if (mode === "Blocks") await clickInEditor(box, THAI);
    else await box.getByText(THAI).click();
    await page.keyboard.press("Home");
    const mac = await page.evaluate(() => /Mac OS X|Macintosh/.test(navigator.userAgent));
    // Option+→ ends the word on mac; Ctrl+→ starts the next one elsewhere. Either way two presses pass ฉัน and ชอบ.
    for (let i = 0; i < 2; i++) await page.keyboard.press(mac ? "Alt+ArrowRight" : "Control+ArrowRight");
    await page.keyboard.type("|");
    await expect(box).toContainText("ฉันชอบ|กินข้าวผัด");
  });
}
