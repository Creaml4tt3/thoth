// @vitest-environment jsdom
/**
 * Undo after each answer on the waiting card (spec 5.8, plan Task 11). Undo after Apply takes back only the lines the
 * app added, found by their text (after NFC) wherever they are now, puts removed lines back next to their old
 * neighbours, leaves a line the person edited since and says so, and writes with compare-and-swap. Undo after Decline
 * brings the card back (the decline is sent only once Undo can no longer run). Undo after Allow takes the permission
 * back.
 */
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Vault } from "@thoth/local-store";
import { setDefaultEditorMode } from "@thoth/app-ui/editor/mode.ts";
import { takeBack, undoEdits } from "../src/features/connected-apps/undo.ts";
import { cleanup, editorBox, openApp, screen, waitFor, within, type Harness } from "./support/render.tsx";
import { createNodePlatform, tempDirs } from "./support/node-platform.ts";
import { FakeConnectedApps } from "./support/connected-apps.ts";

const dirs = tempDirs();
let root: string;

beforeEach(async () => {
  localStorage.clear();
  root = await dirs.dir();
});

afterEach(async () => {
  cleanup();
  setDefaultEditorMode("blocks");
  await dirs.cleanup();
});

describe("takeBack: the added lines by text, wherever they are now", () => {
  const before = "# Plan\n\nA garden.\n";
  const after = "# Plan\n\nA garden.\n- buy seeds\n- dig beds\n";

  it("leaves what the person typed above and below the added lines", () => {
    const now = "# Plan\nMine above.\n\nA garden.\nMine between.\n- buy seeds\n- dig beds\nMine below.\n";
    expect(takeBack(before, after, now)).toEqual({ text: "# Plan\nMine above.\n\nA garden.\nMine between.\nMine below.\n", kept: 0 });
  });

  it("finds an added line the person moved", () => {
    const now = "- dig beds\n# Plan\n\nA garden.\n- buy seeds\n";
    expect(takeBack(before, after, now).text).toBe("# Plan\n\nA garden.\n");
  });

  it("keeps an added line the person edited, and counts it", () => {
    const now = "# Plan\n\nA garden.\n- buy seeds, the good ones\n- dig beds\n";
    expect(takeBack(before, after, now)).toEqual({ text: "# Plan\n\nA garden.\n- buy seeds, the good ones\n", kept: 1 });
  });

  it("with repeated identical lines removes only as many as were added, nearest first", () => {
    const twice = "- milk\n- eggs\n";
    const added = "- milk\n- eggs\n- milk\n";
    // The person typed the same line again at the top: theirs stays, the one added at the end goes.
    expect(takeBack(twice, added, "- milk\n- milk\n- eggs\n- milk\n").text).toBe("- milk\n- milk\n- eggs\n");
    // Moved: the agent's line now sits among the person's; only one goes, the one nearest to where it was.
    expect(takeBack(twice, added, "- milk\n- eggs\nnotes\n- milk\n").text).toBe("- milk\n- eggs\nnotes\n");
  });

  it("puts removed lines back next to their old neighbours", () => {
    const old = "# Plan\nKeep one.\nGone line.\nKeep two.\n";
    const changed = "# Plan\nKeep one.\nNew line.\nKeep two.\n";
    // The person wrote elsewhere meanwhile.
    const now = "Top note.\n# Plan\nKeep one.\nNew line.\nKeep two.\nEnd note.\n";
    expect(takeBack(old, changed, now).text).toBe("Top note.\n# Plan\nKeep one.\nGone line.\nKeep two.\nEnd note.\n");
    // The neighbour above went: next to the one below.
    expect(takeBack(old, changed, "# Plan\nNew line.\nKeep two.\n").text).toBe("# Plan\nGone line.\nKeep two.\n");
  });

  it("compares Thai after NFC", () => {
    // The same word with its marks typed in the other order (ุ then ่, or ่ then ุ).
    const typed = "- \u0E1B\u0E39\u0E48\u0E19";
    const saved = "- \u0E1B\u0E48\u0E39\u0E19";
    expect(saved.normalize("NFC")).toBe(typed.normalize("NFC"));
    expect(takeBack("# แผน\n", `# แผน\n${typed}\n`, `# แผน\n${saved}\nของฉัน\n`)).toEqual({ text: "# แผน\nของฉัน\n", kept: 0 });
  });
});

describe("undoEdits on a real Vault", () => {
  let vault: Vault;
  beforeEach(async () => {
    await writeFile(join(root, "Plan.md"), "# Plan\n\nA garden.\n- buy seeds\n");
    const connection = await createNodePlatform({ vault: root }).openVault(root);
    vault = (await Vault.open({ fs: connection.fs, sql: connection.sql })).vault;
  });
  const text = (path: string) => readFile(join(root, path), "utf8");
  const edit = { path: "Plan.md", before: "# Plan\n\nA garden.\n", after: "# Plan\n\nA garden.\n- buy seeds\n" };

  it("writes as you, over the version it read", async () => {
    const renames: unknown[] = [];
    const rename = vault.fs.rename.bind(vault.fs);
    vault.fs.rename = (from, to, options) => (renames.push(options?.by), rename(from, to, options));
    expect(await undoEdits(vault, [edit])).toEqual({ undone: ["Plan.md"], kept: 0, refused: [] });
    expect(await text("Plan.md")).toBe("# Plan\n\nA garden.\n");
    expect(renames).toEqual([{ kind: "you" }]);
  });

  it("refuses the write when the page changes on disk while Undo runs, and loses nothing", async () => {
    const read = vault.readPage.bind(vault);
    vault.readPage = async (path) => {
      const page = await read(path);
      await writeFile(join(root, "Plan.md"), "# Plan\n\nA garden.\n- buy seeds\nTyped elsewhere.\n");
      return page;
    };
    expect(await undoEdits(vault, [edit])).toEqual({ undone: [], kept: 0, refused: ["Plan.md"] });
    expect(await text("Plan.md")).toBe("# Plan\n\nA garden.\n- buy seeds\nTyped elsewhere.\n");
  });

  it("removes a new page that holds only what was added, and keeps one the person wrote in", async () => {
    await writeFile(join(root, "New.md"), "# New\nAdded.\n");
    await writeFile(join(root, "Kept.md"), "# Kept\nAdded.\nMine.\n");
    const outcome = await undoEdits(vault, [
      { path: "New.md", before: null, after: "# New\nAdded.\n" },
      { path: "Kept.md", before: null, after: "# Kept\nAdded.\n" },
    ]);
    expect(outcome.undone).toEqual(["New.md", "Kept.md"]);
    await expect(text("New.md")).rejects.toThrow();
    expect(await text("Kept.md")).toBe("Mine.\n");
  });

  it("brings back a deleted page only where no file stands now", async () => {
    expect((await undoEdits(vault, [{ path: "Gone.md", before: "# Gone\n", after: null }])).undone).toEqual(["Gone.md"]);
    expect(await text("Gone.md")).toBe("# Gone\n");
    expect((await undoEdits(vault, [{ path: "Plan.md", before: "# Old\n", after: null }])).refused).toEqual(["Plan.md"]);
    expect(await text("Plan.md")).toBe("# Plan\n\nA garden.\n- buy seeds\n");
  });
});

describe("Undo on the answer's toast", () => {
  const PLAN = "# Plan\n\nA garden.\n";
  const hash = (text: string) => createHash("sha256").update(text).digest("hex");
  let apps: FakeConnectedApps;

  beforeEach(async () => {
    apps = new FakeConnectedApps();
    apps.state = { ...apps.state, enabled: true, listening: true, apps: [{ name: "Claude", allowed: true, decidedAt: "2026-11-02T08:00:00Z", propose: true }] };
    await writeFile(join(root, "Plan.md"), PLAN);
  });

  async function open(options = {}): Promise<{ app: Harness; shown: string }> {
    const app = await openApp(root, options, createNodePlatform({ vault: root, connectedApps: apps }));
    await screen.findByRole("tree");
    const shown = app.platform.connections[0]!.root;
    apps.state.spaces = [shown];
    return { app, shown };
  }
  let next = 0;
  const propose = (shown: string, after: string) => {
    const id = `prop_${(next++).toString(16).padStart(32, "0")}`;
    apps.propose({ id, app: "Claude", kind: "edit", root: shown, space: "Notes", path: "Plan.md", baseHash: hash(PLAN), before: PLAN, after });
    return id;
  };
  const proposed = () => screen.findByRole("group", { name: "Claude proposes changes" });
  const bell = () => screen.getByRole("button", { name: /^Notifications/ });
  const toastOf = async (message: string) => within((await screen.findByText(message)).closest<HTMLElement>(".toast")!);

  it("after Apply all, takes back only the app's lines, keeps the line edited in Plain, and says so", async () => {
    setDefaultEditorMode("plain");
    // No autosave: the edit is still only in the editor when Undo is clicked, so Undo must save it first.
    const { app, shown } = await open({ autosaveMs: 600_000 });
    // The page is open in the editor all along.
    await app.user.click(within(await screen.findByRole("tree")).getByRole("treeitem", { name: "Plan" }));
    const editor = await waitFor(async () => (await editorBox()).closest<HTMLElement>(".cm-editor") ?? Promise.reject(new Error("not Plain yet")));
    const view = EditorView.findFromDOM(editor)!;
    await waitFor(() => expect(view.state.doc.toString()).toBe(PLAN));

    propose(shown, "# Plan\n\nA garden.\n- buy seeds\n- dig beds\n");
    await app.user.click(within(await proposed()).getByRole("button", { name: "Apply all" }));
    const done = await toastOf("Applied 1 change.");
    await waitFor(() => expect(view.state.doc.toString()).toContain("- dig beds"));
    const at = view.state.doc.toString().indexOf("- buy seeds") + "- buy seeds".length;
    view.dispatch({ changes: { from: at, insert: " and bulbs" }, userEvent: "input.type" });
    const top = view.state.doc.toString().indexOf("\n");
    view.dispatch({ changes: { from: top, insert: "\nMine, typed." }, userEvent: "input.type" });

    await app.user.click(done.getByRole("button", { name: "Undo" }));
    expect(await screen.findByText("Took the changes back. Kept 1 line you edited since.")).toBeTruthy();
    expect(await app.read("Plan.md")).toBe("# Plan\nMine, typed.\n\nA garden.\n- buy seeds and bulbs\n");
    // The open editor follows the page, with no conflict to answer.
    await waitFor(() => expect(view.state.doc.toString()).toBe("# Plan\nMine, typed.\n\nA garden.\n- buy seeds and bulbs\n"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("after Decline, brings the card back; the decline is sent only when the toast goes", async () => {
    const { app, shown } = await open();
    const made = propose(shown, "# Plan\n\nA bigger garden.\n");
    await waitFor(() => expect(bell().getAttribute("aria-label")).toMatch(/1 unread/));
    await app.user.click(within(await proposed()).getByRole("button", { name: "Decline" }));
    const declined = await toastOf("Declined Claude’s changes. Nothing was written.");
    await waitFor(() => expect(screen.queryByRole("group", { name: "Claude proposes changes" })).toBeNull());
    // Counted as answered at once, though not sent yet.
    await waitFor(() => expect(bell().getAttribute("aria-label")).toBe("Notifications"));
    expect(apps.calls.some((c) => c[0] === "settle")).toBe(false);

    await app.user.click(declined.getByRole("button", { name: "Undo" }));
    expect(await proposed()).toBeTruthy();
    await waitFor(() => expect(bell().getAttribute("aria-label")).toMatch(/1 unread/));
    expect(apps.calls.some((c) => c[0] === "settle")).toBe(false);

    // Declined again, and the toast closed: now it is sent.
    await app.user.click(within(await proposed()).getByRole("button", { name: "Decline" }));
    const again = await toastOf("Declined Claude’s changes. Nothing was written.");
    expect(apps.calls.some((c) => c[0] === "settle")).toBe(false);
    await app.user.click(again.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(apps.calls).toContainEqual(["settle", made, "declined"]));
    expect(await app.read("Plan.md")).toBe(PLAN);
    // It stays gone once the host has it as declined.
    await waitFor(() => expect(screen.queryByRole("region", { name: "Waiting for you" })).toBeNull());
  });

  it("after Allow, takes the permission back: the app is no longer allowed", async () => {
    apps.state.apps = [];
    const { app } = await open();
    apps.connect("Claude Desktop");
    await app.user.click(within(await screen.findByRole("group", { name: "Let “Claude Desktop” read your notes?" })).getByRole("button", { name: "Allow" }));
    const allowed = await toastOf("Claude Desktop may read your notes. Change this in Settings › Connected apps.");
    expect(apps.state.apps.find((a) => a.name === "Claude Desktop")?.allowed).toBe(true);
    await app.user.click(allowed.getByRole("button", { name: "Undo" }));
    expect(await screen.findByText("Claude Desktop may not read your notes. Change this in Settings › Connected apps.")).toBeTruthy();
    expect(apps.calls.filter((c) => c[0] === "decide")).toEqual([
      ["decide", "Claude Desktop", true],
      ["decide", "Claude Desktop", false],
    ]);
    expect(apps.state.apps.find((a) => a.name === "Claude Desktop")?.allowed).toBe(false);
  });

  it("after letting an app propose, takes that back too", async () => {
    const { app } = await open();
    apps.wantsToPropose("Claude");
    await app.user.click(within(await screen.findByRole("group", { name: "Let “Claude” propose changes?" })).getByRole("button", { name: "Allow" }));
    const allowed = await toastOf("Claude may propose changes. Change this in Settings › Connected apps.");
    await app.user.click(allowed.getByRole("button", { name: "Undo" }));
    expect(await screen.findByText("Claude may not propose changes. Change this in Settings › Connected apps.")).toBeTruthy();
    expect(apps.calls).toContainEqual(["mayPropose", "Claude", false]);
  });
});
