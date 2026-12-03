// "New page" asked for from anywhere (the shortcut, the palette, the sidebar), and "New page from template…" the same
// way with the picker first (ADR-0060 rule 6).
import { expect, it } from "vitest";
import { clearNewFolder, currentNewFolder, requestNewPage } from "../src/order/new-folder-request.ts";

it("a plain New page request is unchanged, and one from a template says so", () => {
  requestNewPage();
  expect(currentNewFolder()).toEqual({ kind: "page", nonce: expect.any(Number) });
  requestNewPage({ parent: "Docs", template: true });
  expect(currentNewFolder()).toEqual({ kind: "page", parent: "Docs", template: true, nonce: expect.any(Number) });
  clearNewFolder();
  expect(currentNewFolder()).toBeNull();
});
