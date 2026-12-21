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
    expect(root.children.length).toBe(6); // title + 5 blocks
    for (const child of Array.from(root.children)) expect(child.hasAttribute("data-export-block")).toBe(true);
    expect(container.querySelector("pre")!.className).toContain("export-code");
    expect(await readFile(join(import.meta.dirname, "../src/features/export/export.css"), "utf8")).toMatch(/\.export-code \{ white-space: pre-wrap;/);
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

  it("treats a failed decode as settled", async () => {
    const root = document.createElement("div");
    root.innerHTML = '<img src="x.png">';
    (root.querySelector("img") as HTMLImageElement).decode = () => Promise.reject(new Error("broken"));
    await expect(whenReady(root)).resolves.toBeUndefined();
  });
});
