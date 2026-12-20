// @vitest-environment jsdom
// Exact titles first in the web search (0.19.0): the merge over workspaces must not bury an exact hit in a later one.
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import type { Workspace } from "@thoth/workspace-protocol";
import type { ServerDirectory } from "@thoth/app-ui/workspace/directory.ts";
import { SearchDialog } from "../src/SearchDialog.tsx";

afterEach(cleanup);

const hit = (pageId: string, title: string, exact?: boolean) => ({ pageId, title, revisionId: "r", ...(exact ? { exact: true } : {}) });

describe("SearchDialog", () => {
  it("lists an exact hit from the third workspace first", async () => {
    const workspaces = ["A", "B", "C"].map((name) => ({ id: `ws-${name}`, name }) as unknown as Workspace);
    const byWorkspace: Record<string, ReturnType<typeof hit>[]> = {
      "ws-A": [hit("a1", "Page 10")],
      "ws-B": [hit("b1", "Page 100")],
      "ws-C": [hit("c1", "Page 1", true)],
    };
    const directory = { client: () => ({ search: async (id: string) => ({ items: byWorkspace[id], nextCursor: null }) }) } as unknown as ServerDirectory;
    render(<SearchDialog directory={directory} workspaces={workspaces} canSearch commands={[]} onRun={() => {}} onOpen={() => {}} onClose={() => {}} onSearched={() => {}} />);
    await userEvent.setup().type(screen.getByRole("combobox"), "page 1");
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(3));
    expect(screen.getAllByRole("option").map((o) => o.querySelector("b")?.textContent)).toEqual(["Page 1", "Page 10", "Page 100"]);
  });
});
