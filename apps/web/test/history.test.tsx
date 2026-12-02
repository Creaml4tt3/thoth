// @vitest-environment jsdom
// A workspace page's History in the web client (ADR-0059): the clock in a wide page header, an item of the "…" menu in a
// narrow one (never both), and the same dialog from either.
import { act } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { FakeWebServer } from "./support/fake-web-server.ts";
import { cleanup, editorBox, fakeBrowser, screen, signInThroughUi, waitFor, within } from "./support/render.tsx";
import { installResizeObserver, uninstallResizeObserver } from "../../../tests/helpers/resize-observer.ts";

afterEach(() => {
  uninstallResizeObserver();
  cleanup();
});

describe("History of a workspace page in the web client", () => {
  it("is the clock in a wide header and an item of the \"…\" menu in a narrow one, and opens the dialog from either", async () => {
    const setWidth = installResizeObserver(1000);
    const server = new FakeWebServer();
    const ws = server.workspace("Notes", "viewer");
    server.servers.writeAsOther(ws, { title: "Alpha", markdown: "# Alpha\n\nBody.\n" });
    const browser = fakeBrowser(server);
    await signInThroughUi(browser);
    await browser.user.click(await screen.findByRole("treeitem", { name: "Alpha" }));
    await editorBox();
    const clock = () => screen.queryByRole("button", { name: "History" });
    const more = () => screen.queryByRole("button", { name: "More actions" });
    const dialog = () => screen.findByRole("dialog", { name: "History of Alpha" });
    const close = async () => {
      await browser.user.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    };

    await screen.findByRole("button", { name: "History" });
    expect(more()).toBeNull();
    await browser.user.click(clock()!);
    await dialog();
    await close();

    act(() => setWidth(400));
    await screen.findByRole("button", { name: "More actions" });
    expect(clock()).toBeNull();
    await browser.user.click(more()!);
    const item = within(await screen.findByRole("menu", { name: "More actions" })).getByRole("menuitem", { name: "History" });
    expect(item.querySelector("kbd")?.textContent).toBeTruthy();
    await browser.user.click(item);
    await dialog();
    await close();

    act(() => setWidth(1000));
    await screen.findByRole("button", { name: "History" });
    expect(more()).toBeNull();
  });
});
