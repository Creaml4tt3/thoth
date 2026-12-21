// The export service enforces the workspace "no export" rule at run time, from a fresh listWorkspaces() each call.
import { describe, expect, it, vi } from "vitest";
import { createExportService, ExportRefused } from "../src/features/export/export-service.ts";

const target = { kind: "workspace" as const, server: "s", workspace: "w", page: "p" };

function setup(exportRestricted: boolean) {
  const listWorkspaces = vi.fn(async () => [{ id: "w", exportRestricted }]);
  const getPage = vi.fn(async () => ({ revision: { title: "Plan" }, markdown: "# Plan" }));
  const directory = { client: () => ({ listWorkspaces, getPage }) } as never;
  const service = createExportService({ vault: async () => "# Alpha", directory, media: () => ({ load: async () => ({ state: "missing" }) }), restricted: "no" });
  return { service, listWorkspaces, getPage };
}

describe("export service", () => {
  it("allows a private page and reads it", async () => {
    const { service } = setup(true);
    expect(await service.allowed({ kind: "private", path: "Notes/Alpha.md" })).toBe(true);
    expect(await service.open({ kind: "private", path: "Notes/Alpha.md" })).toMatchObject({ title: "Alpha", markdown: "# Alpha" });
  });
  it("refuses a restricted workspace from the fresh list, without reading the page", async () => {
    const { service, getPage } = setup(true);
    await expect(service.open(target)).rejects.toBeInstanceOf(ExportRefused);
    expect(getPage).not.toHaveBeenCalled();
  });
  it("asks the server on every open", async () => {
    const { service, listWorkspaces } = setup(false);
    expect(await service.open(target)).toMatchObject({ title: "Plan" });
    await service.open(target);
    expect(listWorkspaces).toHaveBeenCalledTimes(2);
  });
});
