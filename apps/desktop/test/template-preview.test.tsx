// @vitest-environment jsdom
// The template picker's preview (owner 2026-12-08): a starter shows a filled-in example and what it is for, at once; a
// template of the person's own shows its real text, filled for now and the page's title. Moving quickly over the list
// never flickers: the last preview stays until the next is read, and "Loading" shows only after a slow read. Undo from
// a toast after the page left the screen writes that page only, and only while it is as the template left it.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openNodeVault } from "@thoth/local-store/node";
import { renderHook, act } from "@testing-library/react";
import { requestNewPage, usePendingNewFolder } from "@thoth/app-ui/order/new-folder-request.ts";
import { cleanup, openApp, screen, waitFor, within, type Harness } from "./support/render.tsx";
import { tempDirs } from "./support/node-platform.ts";
import { ALPHA, seed } from "./support/fixtures.ts";
import { previewOf } from "../src/features/templates/preview.ts";
import { exampleOf } from "../src/features/templates/examples.ts";
import { STARTERS } from "../src/features/templates/starters.ts";
import { undoTemplateOnDisk } from "../src/features/templates/apply.ts";
import { en } from "../src/strings/en.ts";

const dirs = tempDirs();
let root: string;

beforeEach(async () => {
  localStorage.clear();
  root = await dirs.dir();
});
afterEach(async () => {
  cleanup();
  localStorage.clear();
  await dirs.cleanup();
});

describe("previewOf", () => {
  it("fills the title and date, and keeps tags, fields, headings, to-dos and labels", () => {
    const meeting = STARTERS.find((s) => s.id === "meeting")!.text.en;
    const p = previewOf(meeting, { now: new Date(2026, 11, 8, 9, 30), title: "Kickoff" });
    expect(p.tags).toEqual(["meeting"]);
    expect(p.fields.map((f) => f.name)).toEqual(["date"]);
    expect(p.lines[0]).toEqual({ kind: "h1", text: "Kickoff" });
    expect(p.lines).toContainEqual({ kind: "h2", text: "Agenda" });
    expect(p.lines).toContainEqual({ kind: "todo", text: "", done: false });
    expect(p.lines.find((l) => l.kind === "label")).toMatchObject({ label: "When" });
  });

  it("reads every starter in both languages", () => {
    for (const s of STARTERS) for (const lang of ["en", "th"] as const) expect(previewOf(s.text[lang], { now: new Date(), title: "T" }).lines.length).toBeGreaterThan(1);
  });

  it("reads ticked to-dos and numbered lines", () => {
    const p = previewOf("- [x] done\n- [ ] open\n1. first", { now: new Date(), title: "T" });
    expect(p.lines).toEqual([
      { kind: "todo", text: "done", done: true },
      { kind: "todo", text: "open", done: false },
      { kind: "bullet", text: "first", n: "1" },
    ]);
  });
});

describe("the starters' examples", () => {
  it("has a filled-in example and a good-for line for every starter, in both languages", () => {
    for (const s of STARTERS)
      for (const lang of ["en", "th"] as const) {
        const ex = exampleOf(s.id, lang);
        expect(ex.goodFor.length).toBeGreaterThan(10);
        const p = previewOf(ex.text, { now: new Date(), title: "T" });
        expect(p.lines.filter((l) => l.kind === "h2").length).toBeGreaterThanOrEqual(2);
      }
  });
});

describe("New page requests", () => {
  it("carry a chosen template, so a Home card makes the page from it without the picker", () => {
    const { result } = renderHook(() => usePendingNewFolder());
    act(() => requestNewPage({ use: "starter:weekly" }));
    expect(result.current).toMatchObject({ kind: "page", use: "starter:weekly" });
    expect(result.current).not.toHaveProperty("template");
  });
});

/** The palette's "New page from template…". */
async function picker(app: Harness) {
  await screen.findByRole("tree", { name: "Pages in this Private Space" });
  await app.user.keyboard("{Control>}k{/Control}");
  await app.user.keyboard(">new page from");
  await app.user.click(await screen.findByRole("option", { name: /^New page from template…/ }));
  return screen.findByRole("dialog", { name: "Choose a template" });
}
const preview = (dialog: HTMLElement) => dialog.querySelector<HTMLElement>(".template-preview")!;

describe("the picker's preview", () => {
  it("shows a starter's example and what it is for at once, and a template of the person's own as it is", async () => {
    await seed(root, { "Alpha.md": ALPHA, "Templates/Retro.md": "---\ntags: [retro]\n---\n# {{title}}\n\n## Went well\n- [ ] Thank Sam\n" });
    const app = await openApp(root);
    const dialog = await picker(app);
    // Retro, the first of "Your templates": its own text, with the new page's title.
    const retro = await within(dialog).findByRole("complementary", { name: "Preview of Retro" });
    await waitFor(() => expect(retro.querySelector(".template-h1")?.textContent).toBe("Untitled"));
    expect(retro.textContent).toContain("Went well");
    expect(retro.textContent).toContain("#retro");
    expect(retro.querySelector(".template-badge")).toBeNull();
    expect(retro.querySelector(".template-goodfor")!.textContent).toBe("");

    await app.user.hover(within(dialog).getByRole("option", { name: /^Meeting notes/ }));
    const meeting = await within(dialog).findByRole("complementary", { name: "Preview of Meeting notes" });
    expect(meeting.querySelector(".template-goodfor")!.textContent).toBe(exampleOf("meeting", "en").goodFor);
    expect(meeting.querySelector(".template-badge")!.textContent).toBe("Example");
    expect(meeting.textContent).toContain("Garden app kickoff");
    expect(meeting.textContent).toContain("How it looks after a week of use.");
    expect(meeting.textContent).toContain("Thoth adds it to your Templates folder the first time you use it.");
    expect(within(dialog).getByRole("button", { name: "Use Meeting notes" })).toBeTruthy();
  });

  it("keeps the last preview while the next is read, and never flashes Loading on a quick move", async () => {
    await seed(root, { "Alpha.md": ALPHA, "Templates/A plan.md": "# Plan A\n", "Templates/B plan.md": "# Plan B\n" });
    const app = await openApp(root);
    const dialog = await picker(app);
    await waitFor(() => expect(preview(dialog).textContent).toContain("Plan A"));
    await app.user.keyboard("{ArrowDown}");
    // Named for the new one at once; the sheet still shows A until B is read.
    expect(preview(dialog).getAttribute("aria-label")).toBe("Preview of B plan");
    expect(preview(dialog).textContent).toContain("Plan A");
    expect(preview(dialog).textContent).not.toContain("Loading");
    await waitFor(() => expect(preview(dialog).textContent).toContain("Plan B"));
    expect(dialog.textContent).not.toContain("Loading the preview…");
  });

  it("shows a written starter's example while it is as Thoth wrote it, and its own text once changed", async () => {
    const meeting = STARTERS.find((s) => s.id === "meeting")!;
    await seed(root, { "Alpha.md": ALPHA, "Templates/Meeting notes.md": meeting.text.en, "Templates/Daily.md": "# My own day\n" });
    const app = await openApp(root);
    const dialog = await picker(app);
    await app.user.type(within(dialog).getByRole("combobox"), "meeting");
    await waitFor(() => expect(preview(dialog).querySelector(".template-badge")?.textContent).toBe("Example"));
    await app.user.clear(within(dialog).getByRole("combobox"));
    await app.user.type(within(dialog).getByRole("combobox"), "daily");
    await waitFor(() => expect(preview(dialog).textContent).toContain("My own day"));
    expect(preview(dialog).querySelector(".template-badge")).toBeNull();
  });
});

describe("Undo after the page left the screen", () => {
  const applied = { text: "# Page\n\n## Agenda\n", replaced: "# Page\n" };

  it("writes the text from before while the file is exactly what the template wrote", async () => {
    await seed(root, { "Page.md": applied.text });
    const { vault } = await openNodeVault(root);
    expect(await undoTemplateOnDisk(vault, "Page.md", applied, en.templates)).toBe(en.templates.undone);
    expect(await readFile(join(root, "Page.md"), "utf8")).toBe(applied.replaced);
  });

  it("leaves a page changed since, or gone, alone", async () => {
    await seed(root, { "Page.md": `${applied.text}Typed later.\n` });
    const { vault } = await openNodeVault(root);
    expect(await undoTemplateOnDisk(vault, "Page.md", applied, en.templates)).toBe(en.templates.undoChanged);
    expect(await readFile(join(root, "Page.md"), "utf8")).toBe(`${applied.text}Typed later.\n`);
    expect(await undoTemplateOnDisk(vault, "Gone.md", applied, en.templates)).toBe(en.templates.undoChanged);
  });
});

describe("the picker's and Home's style sheets", () => {
  const css = (path: string) => readFile(new URL(path, import.meta.url), "utf8").then((text) => text.replace(/\/\*[\s\S]*?\*\//g, ""));
  it("take colours from the tokens, never point, and never track or upper-case Thai", async () => {
    const templates = await css("../../../packages/app-ui/src/templates/templates.css");
    const shell = await css("../../../packages/app-ui/src/shell.css");
    const home = shell.split("}").filter((rule) => /\.home-(view|start|place|card|cards|where|shared|dot|link|all|continue|hello)\b/.test(rule.split("{")[0] ?? ""));
    expect(home.length).toBeGreaterThan(10);
    for (const text of [templates, home.join("}")]) {
      expect(text.match(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/gi) ?? []).toEqual([]);
      expect(text.match(/cursor:\s*pointer/g) ?? []).toEqual([]);
      expect(text.match(/text-transform:\s*uppercase/g) ?? []).toEqual([]);
      // Tracking only through the tokens, which are 0 under :lang(th).
      expect(text.match(/letter-spacing:\s*-?[\d.]+(em|px)/g) ?? []).toEqual([]);
    }
  });
});
