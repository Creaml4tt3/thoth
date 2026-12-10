/**
 * Mock-up only (`pnpm proto` has no server): made-up places a new page could go, beside the real Private Space, so the
 * "New page in" choice can be tried. Choosing one of them makes nothing; it says what the app would do.
 */
export type Place =
  | { kind: "here"; id: "here"; name: string; detail: string }
  | { kind: "private"; id: string; name: string; detail: string }
  | { kind: "workspace"; id: string; name: string; server: string; detail: string };

export const FAKE_PRIVATE: readonly Place[] = [{ kind: "private", id: "p:family", name: "Family", detail: "~/Documents/Family" }];

export const FAKE_SERVERS: readonly { name: string; status: string; workspaces: readonly Place[] }[] = [
  {
    name: "Studio team",
    status: "Connected",
    workspaces: [
      { kind: "workspace", id: "w:studio:design", name: "Design", server: "Studio team", detail: "12 people" },
      { kind: "workspace", id: "w:studio:launch", name: "Launch plan", server: "Studio team", detail: "4 people" },
    ],
  },
];
