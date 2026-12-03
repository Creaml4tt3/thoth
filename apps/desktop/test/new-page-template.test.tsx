// @vitest-environment jsdom
// "New page from template…" (spec 2026-12-03 §4.4, ADR-0060 rule 6): the picker first, then the page made exactly as
// New page makes it, and the template filled in once the rename ends, under the final name.
import { fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LinkResolver, parseFrontmatter, parsePage } from "@thoth/content";
import { cleanup, openApp, screen, waitFor, within, type Harness } from "./support/render.tsx";
import { tempDirs } from "./support/node-platform.ts";
import { ALPHA, seed } from "./support/fixtures.ts";

const dirs = tempDirs();
let root: string;
const RETRO = "---\ntags: [retro]\naliases: [\"{{title}}\"]\nsummary: '{{title}}: notes'\n---\n# Retro\n\nFor {{title}}. See [[Alpha]] and [plan](../Docs/Plan.md).\n";

beforeEach(async () => {
  localStorage.clear();
  root = await dirs.dir();
  await seed(root, { "Alpha.md": ALPHA, "Docs/Plan.md": "# Plan\n", "Templates/Retro.md": RETRO });
});
afterEach(async () => {
  cleanup();
  localStorage.clear();
  await dirs.cleanup();
});

const tree = () => screen.findByRole("tree", { name: "Pages in this Private Space" });

async function palette(app: Harness) {
  await tree();
  await app.user.keyboard("{Control>}k{/Control}");
  await app.user.keyboard(">new page from");
  await app.user.click(await screen.findByRole("option", { name: /^New page from template…/ }));
  return screen.findByRole("dialog", { name: "Choose a template" });
}

describe("New page from template…", () => {
  it("Escape in the picker makes nothing", async () => {
    const app = await openApp(root);
    await palette(app);
    await app.user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Choose a template" })).toBeNull());
    await expect(app.read("Untitled.md")).rejects.toThrow();
  });

  it("makes the page as New page does, then fills the template under the name given in the rename", async () => {
    const app = await openApp(root);
    await palette(app);
    await app.user.keyboard("{Enter}"); // Retro, the first of "Your templates"
    const field = await screen.findByRole("textbox", { name: "Rename Untitled" });
    await waitFor(async () => expect(await app.read("Untitled.md")).toMatch(/^---\nthoth_id: \S+\n---\n# Untitled\n$/));
    expect(screen.queryByRole("group", { name: "Start from a template" })).toBeNull();
    await app.user.clear(field);
    await app.user.keyboard("Bob's plan{Enter}");
    await waitFor(async () => expect(await app.read("Bob's plan.md")).toContain("For Bob's plan."));
    const text = await app.read("Bob's plan.md");
    const front = parseFrontmatter(text);
    expect(front.error).toBeUndefined();
    expect(front.data["aliases"]).toEqual(["Bob's plan"]);
    expect(front.data["tags"]).toEqual(["retro"]);
    expect(front.data["summary"]).toBe("Bob's plan: notes");
    expect(text.match(/thoth_id:/g)).toHaveLength(1);
    expect(text).toContain("# Bob's plan\n");
    // The template's links reach the same pages from the new page's place.
    const files = ["Alpha.md", "Docs/Plan.md", "Bob's plan.md"];
    const resolver = new LinkResolver(files, files.map((path) => ({ path, aliases: [] })));
    const reached = parsePage("Bob's plan.md", text).references.map((r) => resolver.resolve("Bob's plan.md", r));
    expect(reached.map((r) => (r.state === "resolved" ? r.path : r.state))).toEqual(["Alpha.md", "Docs/Plan.md"]);
    expect(await app.read("Templates/Retro.md")).toBe(RETRO);
  });

  it("never replaces what another window wrote to the new page before its rename ended", async () => {
    const app = await openApp(root);
    await palette(app);
    await app.user.keyboard("{Enter}");
    const field = await screen.findByRole("textbox", { name: "Rename Untitled" });
    await waitFor(async () => expect(await app.read("Untitled.md")).toMatch(/# Untitled\n$/));
    const id = /thoth_id: (\S+)/.exec(await app.read("Untitled.md"))![1];
    const theirs = `---\nthoth_id: ${id}\n---\n# Their notes\n`;
    await app.external("Untitled.md", theirs);
    app.platform.emit({ paths: ["Untitled.md"] });
    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: "Their notes" })).toBeTruthy());
    await app.user.clear(field);
    await app.user.keyboard("Kept{Enter}");
    await screen.findByText(/The page changed, so the template was not used\./);
    expect(await app.read("Kept.md")).toBe(theirs);
  });

  it("from a folder's menu makes it in that folder, and a taken name gets a number", async () => {
    await seed(root, { "Docs/Untitled.md": "# Untitled\n" });
    const app = await openApp(root);
    fireEvent.contextMenu(within(await tree()).getByRole("treeitem", { name: "Docs" }));
    await app.user.click(await screen.findByRole("menuitem", { name: "New page from template…" }));
    await screen.findByRole("dialog", { name: "Choose a template" });
    await app.user.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}{Enter}"); // Project brief
    await screen.findByRole("textbox", { name: "Rename Untitled 2" });
    await app.user.keyboard("{Enter}");
    await waitFor(async () => expect(await app.read("Docs/Untitled 2.md")).toContain("## What done looks like"));
    expect(await app.read("Docs/Untitled 2.md")).toContain("# Untitled 2\n");
    expect(await app.read("Templates/Project brief.md")).toContain("## Why");
    expect(await app.read("Docs/Untitled.md")).toBe("# Untitled\n");
  });

  it("with the sidebar hidden, the picker still opens where it can be used, and the rename field is shown after a choice", async () => {
    const app = await openApp(root);
    await tree();
    await app.user.click(screen.getByRole("button", { name: "Hide sidebar" }));
    await waitFor(() => expect(document.querySelector(".sidebar")?.hasAttribute("inert")).toBe(true));
    await app.user.keyboard("{Control>}{Alt>}n{/Alt}{/Control}");
    const dialog = await screen.findByRole("dialog", { name: "Choose a template" });
    expect(dialog.closest(".sidebar")).toBeNull();
    expect(document.activeElement).toBe(within(dialog).getByRole("combobox", { name: "Find a template" }));
    await app.user.keyboard("{Enter}");
    const field = await screen.findByRole("textbox", { name: "Rename Untitled" });
    await waitFor(() => expect(document.querySelector(".sidebar")?.hasAttribute("inert")).toBe(false));
    expect(field.closest("[hidden]")).toBeNull();
  });

  it("the plain New page is unchanged", async () => {
    const app = await openApp(root);
    await tree();
    await app.user.click(screen.getByRole("button", { name: "New page" }));
    await screen.findByRole("textbox", { name: "Rename Untitled" });
    expect(screen.queryByRole("dialog")).toBeNull();
    await app.user.keyboard("{Escape}");
    expect(await app.read("Untitled.md")).toMatch(/^---\nthoth_id: \S+\n---\n# Untitled\n$/);
  });
});
