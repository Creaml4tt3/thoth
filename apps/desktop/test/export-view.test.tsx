// @vitest-environment jsdom
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ExportView, type ExportPage } from "../src/features/export/ExportView.tsx";
import { whenReady } from "../src/features/export/ready.ts";

const page = (markdown: string, media: ExportPage["media"] = async () => null): ExportPage => ({ title: "Trip notes", markdown, media });
const show = (p: ExportPage) => render(<ExportView page={p} theme="light" width={800} />);

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("ExportView", () => {
  it("shows the title as h1 and Thai text", () => {
    show(page("# Trip notes\n\nสวัสดีครับ วันนี้อากาศดี\n"));
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Trip notes");
    expect(screen.getByText("สวัสดีครับ วันนี้อากาศดี")).toBeTruthy();
  });

  it("marks every top-level block, and code wraps", async () => {
    const { container } = show(page("Intro\n\n## Part\n\n```\nlong line\n```\n\n- a\n- b\n\n> quote\n"));
    const root = container.querySelector(".export-view")!;
    expect(root.querySelectorAll("[data-export-block]").length).toBe(6); // title + 5 blocks
    for (const child of Array.from(root.children)) expect(child.matches("[data-export-block], .export-keep")).toBe(true);
    expect(container.querySelector("pre")!.className).toContain("export-code");
    expect(await readFile(join(import.meta.dirname, "../src/features/export/export.css"), "utf8")).toMatch(/\.export-code \{ white-space: pre-wrap;/);
  });

  it("keeps a body h1 that differs from the title, without a second h1", () => {
    show(page("# Meeting with Ann\n\nbody\n"));
    const h1 = screen.getAllByRole("heading", { level: 1 });
    expect(h1.map((h) => h.textContent)).toEqual(["Meeting with Ann"]);
    expect(h1[0]!.hasAttribute("data-export-block")).toBe(true);
  });

  it("keeps an ordered list's start number", () => {
    const { container } = show(page("1. a\n\n```\ncode\n```\n\n2. b\n\n- c\n"));
    const lists = Array.from(container.querySelectorAll("ol"));
    expect(lists.map((ol) => ol.getAttribute("start"))).toEqual([null, "2"]);
    expect(container.querySelector("ul")!.hasAttribute("start")).toBe(false);
  });

  it("puts a task's box on its text's line, in a tight and a loose list", () => {
    const { container } = show(page("- [x] Done **now**\n- [ ] Open\n  - nested\n\ntext\n\n- [x] Loose\n\n- plain\n"));
    const items = Array.from(container.querySelectorAll("li")).map((li) => li.firstElementChild!.outerHTML);
    expect(items).toEqual(["<p>☑ Done <strong>now</strong></p>", "<p>☐ Open</p>", "<p>nested</p>", "<p>☑ Loose</p>", "<p>plain</p>"]);
    for (const li of container.querySelectorAll("li")) expect(li.firstChild!.nodeName).toBe("P");
  });

  it("shows a callout's title, never its marker", () => {
    const { container } = show(page("> [!note] Good to **know**\n> Body with `code`.\n>\n> More.\n\n> [!WARNING]-\n> Careful.\n\n> [!tip] Only a title\n\n> plain [!note] quote\n"));
    const quotes = Array.from(container.querySelectorAll("blockquote"));
    const lines = quotes.map((q) => Array.from(q.children).map((p) => p.textContent));
    expect(lines).toEqual([["Good to know", "Body with code.", "More."], ["Warning", "Careful."], ["Only a title"], ["plain [!note] quote"]]);
    expect(quotes.map((q) => q.querySelector(".export-callout-title") !== null)).toEqual([true, true, true, false]);
  });

  // Each part of a note is its own block, so a photo or a table in it is fitted and cut like any other.
  it("shows footnotes as written: the mark in the text, and the note with all its blocks", () => {
    const { container } = show(page("A claim[^1] and[^ก].\n\n[^1]: The **source**.\n\n    ![Map](map.png)\n\n    | a |\n    | - |\n\n[^ก]:\n    - item\n\n> Quote\n>\n> [^q]: Inside\n"));
    expect(container.querySelector("p")!.textContent).toBe("A claim[1] and[ก].");
    const notes = Array.from(container.querySelectorAll("[data-footnote]"));
    expect(notes.map((n) => `${n.tagName} ${n.textContent}`)).toEqual(["P [1] The source.", "P Map", "TABLE a", "P [ก] ", "UL item", "P [q] Inside"]);
    expect(notes.map((n) => n.hasAttribute("data-export-block"))).toEqual([true, true, true, true, true, false]);
  });

  // With the mark in the photo's own paragraph, the photo would count as text and could be cut through.
  it("keeps a note's mark apart from a photo it opens with, so the photo stays a block of its own", () => {
    const { container } = show(page("A[^1] B[^2] C[^3] D[^4] E[^5].\n\n[^1]: ![Map](https://example.org/m.png)\n\n[^2]: ![[pic.png]]\n\n[^3]: ![Map](https://example.org/m.png) from 1890\n\n[^4]: ![A](https://example.org/a.png)\\\n    [![B](https://example.org/b.png)](https://example.org)\n\n[^5]: ![[Trip itinerary]]\n"));
    const notes = Array.from(container.querySelectorAll("[data-footnote][data-export-block]"));
    const parts = notes.map((n) => [n.textContent!.trim(), n.querySelector("img, .export-image-placeholder") !== null]);
    expect(parts).toEqual([["[1]", false], ["", true], ["[2]", false], ["", true], ["[3]  from 1890", true], ["[4]", false], ["", true], ["[5] Trip itinerary", false]]);
  });

  it("shows an image and a link written with a reference", () => {
    const { container } = show(page("![Map][m] and [site][s]\n\n[m]: https://example.org/m.png\n[s]: https://example.org/\n"));
    expect(container.querySelector("img")!.getAttribute("src")).toBe("https://example.org/m.png");
    expect(container.querySelector("a")!.outerHTML).toBe('<a href="https://example.org/">site</a>');
  });

  // The app never loads images from the web (its CSP); without a description, an empty box would say nothing.
  it("shows a web image that didn't load as its description, else the site it is on (the rest of an address can hold a key)", () => {
    const { container } = show(page("![](https://example.org/a.png) ![Map](https://example.org/b.png) ![](https://me:pw@example.org/s--Signature--/c.png?X-Amz-Signature=abc#t) ![](http://[bad)\n"));
    act(() => container.querySelectorAll("img").forEach((img) => void img.dispatchEvent(new Event("error"))));
    expect(Array.from(container.querySelectorAll(".export-image-placeholder")).map((p) => p.textContent)).toEqual(["example.org", "Map", "example.org", "[bad"]);
    expect(container.querySelector(".export-view")!.outerHTML).not.toMatch(/Signature|pw@/);
  });

  it("aligns a table's columns as the page does", () => {
    const { container } = show(page("| a | b | c |\n| - | -: | :-: |\n| 1 | 2 | 3 |\n"));
    for (const tag of ["th", "td"]) expect(Array.from(container.querySelectorAll<HTMLElement>(tag)).map((c) => c.style.textAlign)).toEqual(["", "right", "center"]);
  });

  // Thai marks reach above a heading's tight line, and a picture that starts at the heading would clip them.
  it("leaves room above a heading's text for Thai marks", async () => {
    expect(await readFile(join(import.meta.dirname, "../src/features/export/export.css"), "utf8")).toMatch(/\.export-view :is\(h1, h2, h3, h4, h5, h6\) \{ padding-top: 0\.2em; \}/);
  });

  it("keeps headings with the block after them, but not with a long list", () => {
    const long = Array.from({ length: 30 }, (_, i) => `- ${i}`).join("\n");
    const { container } = show(page(`## A\n\n### B\n\n\`\`\`\ncode\n\`\`\`\n\ntext\n\n## C\n\n${long}\n\n## End\n`));
    const kept = Array.from(container.querySelectorAll(".export-keep")).map((k) => Array.from(k.children).map((c) => c.tagName));
    expect(kept).toEqual([["H2", "H3", "PRE"]]);
  });

  it("renders Thoth's inline syntax and never raw syntax or ids", async () => {
    const id = "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";
    const { container } = show(
      page(`<u>under</u> <span data-color="red">hot</span> <span onclick="x()">bad</span> ==lit== [[Other page]] [[thoth:page/${id}|Label]] [[thoth:page/${id}]] ![[pic.png]]`, async (s) => (s === "pic.png" ? "blob:p" : null)),
    );
    await waitFor(() => expect(container.querySelector("img")).toBeTruthy());
    expect(container.querySelector("u")!.textContent).toBe("under");
    expect(container.querySelector('span.tc[data-color="red"]')!.textContent).toBe("hot");
    expect(container.querySelector("mark")!.textContent).toBe("lit");
    expect(container.querySelector("img")!.getAttribute("src")).toBe("blob:p");
    const text = container.textContent!;
    expect(text).toContain("Other page");
    expect(text).toContain("Label");
    expect(text).toContain('<span onclick="x()">bad</span>');
    for (const raw of ["[[", "==", id, "thoth:"]) expect(text).not.toContain(raw);
    expect(container.querySelector("[onclick]")).toBeNull();
  });

  it("shows a placeholder for an image that cannot load", async () => {
    const { container } = show(page("![Map](map.png)\n\n![Gone](gone.png)", async (src) => (src === "map.png" ? "blob:x" : null)));
    await waitFor(() => expect(container.querySelectorAll(".export-image-placeholder").length).toBe(1));
    const img = container.querySelector("img")!;
    act(() => void img.dispatchEvent(new Event("error")));
    expect(container.querySelectorAll(".export-image-placeholder").length).toBe(2);
  });
});

describe("whenReady", () => {
  it("settles after the timeout when an image never decodes", async () => {
    vi.useFakeTimers();
    const root = document.createElement("div");
    root.innerHTML = '<img src="x.png">';
    (root.querySelector("img") as HTMLImageElement).decode = () => new Promise(() => {});
    let done = false;
    void whenReady(root, 5_000).then(() => (done = true));
    await vi.advanceTimersByTimeAsync(4_900);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(done).toBe(true);
  });

  it("stops polling at the timeout when an image never resolves", async () => {
    vi.useFakeTimers();
    const { container } = show(page("![a](a.png)", () => new Promise(() => {})));
    let done = false;
    void whenReady(container.firstElementChild as HTMLElement, 1_000).then(() => (done = true));
    await vi.advanceTimersByTimeAsync(1_100);
    expect(done).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("treats a failed decode as settled", async () => {
    const root = document.createElement("div");
    root.innerHTML = '<img src="x.png">';
    (root.querySelector("img") as HTMLImageElement).decode = () => Promise.reject(new Error("broken"));
    await expect(whenReady(root)).resolves.toBeUndefined();
  });

  it("revokes the blob URL it showed on unmount, and one that resolves after unmount", async () => {
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const shown = show(page("![a](a.png)\n", async () => "blob:shown"));
    await waitFor(() => expect(shown.container.querySelector("img")?.getAttribute("src")).toBe("blob:shown"));
    expect(revoke).not.toHaveBeenCalled();
    shown.unmount();
    expect(revoke).toHaveBeenCalledWith("blob:shown");
    let resolve!: (u: string) => void;
    const late = show(page("![b](b.png)\n", () => new Promise<string>((r) => (resolve = r))));
    late.unmount();
    await act(async () => resolve("blob:late"));
    expect(revoke).toHaveBeenCalledWith("blob:late");
    revoke.mockRestore();
  });
});
