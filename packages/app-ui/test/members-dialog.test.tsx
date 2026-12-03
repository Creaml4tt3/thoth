// @vitest-environment jsdom
// Leave workspace in the Members dialog (ADR-0024): never offered while it is unknown whether this person is the only
// owner, and a question already open stops working once the list shows they are.
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Member, Role } from "@thoth/workspace-protocol";
import { MembersDialog } from "../src/workspace/MembersDialog.tsx";
import { chooseOption } from "./support/select.ts";

afterEach(() => cleanup());

function client(members: Member[], options: { hold?: boolean; fail?: boolean } = {}) {
  const roster = members.map((m) => ({ ...m }));
  const removed: string[] = [];
  return {
    removed,
    client: {
      getMe: async () => ({ id: "usr_me", displayName: "Ada" }),
      listMembers: () =>
        options.fail ? Promise.reject(new Error("offline")) : options.hold ? new Promise<Member[]>(() => undefined) : Promise.resolve(roster.map((m) => ({ ...m }))),
      setMemberRole: async (_ws: string, user: string, role: Role) => {
        roster.find((m) => m.userId === user)!.role = role;
      },
      removeMember: async (_ws: string, user: string) => void removed.push(user),
      createInviteLink: vi.fn(),
      listInviteLinks: async () => [],
      revokeInviteLink: vi.fn(),
    } as unknown as Parameters<typeof MembersDialog>[0]["client"],
  };
}

const open = (c: ReturnType<typeof client>["client"]) =>
  render(<MembersDialog client={c} workspace={{ id: "ws_1", name: "Design", role: "owner" }} me="usr_me" canInvite={false} onChanged={() => {}} onLeft={() => {}} onClose={() => {}} />);

const member = (userId: string, displayName: string, role: Role) => ({ userId, displayName, role }) as Member;

describe("Leave workspace", () => {
  it("is not offered while the members are loading", async () => {
    open(client([member("usr_me", "Ada", "owner")], { hold: true }).client);
    const leave = (await screen.findByRole("button", { name: "Leave workspace" })) as HTMLButtonElement;
    expect(screen.getByText("Loading members…")).toBeTruthy();
    expect(leave.disabled).toBe(true);
  });

  it("is not offered when the members could not be read", async () => {
    open(client([member("usr_me", "Ada", "owner")], { fail: true }).client);
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Leave workspace" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("an open question stops working once the list shows this person is the only owner", async () => {
    const user = userEvent.setup();
    const c = client([member("usr_me", "Ada", "owner"), member("usr_oz", "Oz", "owner")]);
    open(c.client);
    const leave = (await screen.findByRole("button", { name: "Leave workspace" })) as HTMLButtonElement;
    await waitFor(() => expect(leave.disabled).toBe(false));
    await user.click(leave);
    const question = screen.getByRole("group", { name: "Leave Design?" });
    // Oz is made an editor while the question is open: Ada is now the only owner.
    chooseOption(await screen.findByRole("combobox", { name: "Role of Oz" }), "Editor");
    await waitFor(() => expect((within(question).getByRole("button", { name: "Leave" }) as HTMLButtonElement).disabled).toBe(true));
    await user.click(within(question).getByRole("button", { name: "Leave" }));
    expect(c.removed).toEqual([]);
  });
});
