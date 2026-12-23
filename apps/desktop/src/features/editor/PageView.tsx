import { useCallback, useEffect, useMemo, useState } from "react";
import { basename, stripExtension } from "@thoth/domain";
import { PageFrame } from "@thoth/app-ui/editor/PageFrame.tsx";
import { FavoriteButton } from "@thoth/app-ui/favorites/FavoriteButton.tsx";
import { DownloadButton } from "@thoth/app-ui/download/DownloadButton.tsx";
import { useStrings } from "@thoth/app-ui/strings/index.ts";
import type { PageSession } from "@thoth/app-ui/editor/page-session.ts";
import { privateHistorySource } from "../history/private-source.ts";
import { useSession } from "../../app/context.ts";
import { useDesktopStrings } from "../../strings/index.ts";
import { refusesChange } from "../shell/page-lock.ts";
import { PRIVATE_SECTION } from "../shell/sections.ts";
import { requestShowSidebar } from "@thoth/app-ui/ui/sidebar-hidden.ts";
import { PrivateConnections } from "./PrivateConnections.tsx";
import { loadLinkLookup, vaultPageStore } from "./vault-store.ts";
import { vaultPageMedia } from "./vault-media.ts";
import { PageTemplates } from "../templates/TemplateRow.tsx";
import { dropFresh } from "../templates/fresh.ts";

/** Focuses what `find` returns once it is on screen (the sidebar opens a folder a moment after it is asked to), and scrolls it into view. */
function focusWhenShown(find: () => HTMLElement | null, tries = 40): void {
  const el = find();
  if (el && !el.closest("[hidden]")) {
    el.focus();
    el.scrollIntoView?.({ block: "nearest" });
  } else if (tries > 0) setTimeout(() => focusWhenShown(find, tries - 1), 30);
}

/** A page of the Private Space: a Markdown file in the vault. */
export function PageView({ path }: { path: string }) {
  const { vault, connection, revision, openPage, openFolder, refresh, notifications, openSettings } = useSession();
  // The title and aliases Connections looks for (frontmatter `title`, else the file name; `aliases`), from the index.
  const [title, setTitle] = useState(() => stripExtension(basename(path)));
  const [aliases, setAliases] = useState<readonly string[]>([]);
  useEffect(() => {
    let live = true;
    void vault.pageByPath(path).then(
      (p) => {
        if (!live || !p) return;
        setTitle(p.title);
        setAliases(p.aliases);
      },
      () => undefined,
    );
    return () => void (live = false);
  }, [vault, path, revision]);
  const locked = useCallback(() => refusesChange(path), [path]);
  const strings = useDesktopStrings();
  const t = strings.page;
  const ui = useStrings();
  const pageHistory = connection.history;
  const history = useMemo(
    () => (pageHistory ? { source: (session: PageSession) => privateHistorySource(pageHistory, path, session, ui), title: stripExtension(basename(path)), canRestore: true, onOpenSettings: () => openSettings() } : undefined),
    [pageHistory, path, ui, openSettings],
  );
  const store = useMemo(() => vaultPageStore(vault, path), [vault, path]);
  const media = useMemo(() => vaultPageMedia(vault, path), [vault, path]);
  const loadLinks = useCallback(() => loadLinkLookup(vault, path), [vault, path]);
  // A folder crumb and a `[[Folder/]]` link (ADR-0049) both open that folder in the sidebar and move focus to its row.
  const showFolder = useCallback(
    (folder: string) => {
      openFolder(folder, { openFirstPage: false });
      focusWhenShown(() => [...document.querySelectorAll<HTMLElement>(".private-tree [data-tree-id]")].find((el) => el.dataset["treeId"] === folder) ?? null);
    },
    [openFolder],
  );
  const onWritten = useCallback(() => void refresh([path]).catch(() => undefined), [refresh, path]);
  // A save conflict is a notification (ADR-0018): the page's name and where it is, nothing of its text.
  const onConflict = useCallback(
    (event: { kind: "shown" } | { kind: "resolved" }) => {
      if (event.kind === "shown") notifications.push({ kind: "saveConflict", page: stripExtension(basename(path)), open: { kind: "page", path } });
    },
    [notifications, path],
  );
  return (
    <PageFrame
      label={path}
      store={store}
      media={media}
      modeKey={{ space: connection.root, page: path }}
      crumbs={{
        badge: <span className="badge badge-private">{strings.shell.local}</span>,
        parts: path.split("/"),
        // A folder crumb opens that folder in the sidebar and moves focus to its row; the badge goes to the section.
        onCrumb: (index) => showFolder(path.split("/").slice(0, index + 1).join("/")),
        onBadge: () => {
          requestShowSidebar();
          focusWhenShown(() => document.querySelector<HTMLElement>(`[data-section="${PRIVATE_SECTION}"] .sec-toggle`));
        },
      }}
      checkTick={revision}
      onWritten={onWritten}
      loadLinks={loadLinks}
      linkTick={revision}
      openLink={openPage}
      openFolder={showFolder}
      openCopy={openPage}
      onConflict={onConflict}
      readOnlyNote={t.readOnly}
      missing={{ title: t.goneTitle, detail: t.goneDetail(path) }}
      footer={<PrivateConnections path={path} title={title} aliases={aliases} />}
      below={({ session, focus, write }) => <PageTemplates path={path} session={session} focus={focus} write={write} />}
      onEdited={() => dropFresh(path)}
      locked={locked}
      {...(history ? { history } : {})}
      exportTarget={{ kind: "private", path }}
      actions={
        <span className="page-actions">
          <FavoriteButton target={{ kind: "private", path }} />
          {/* Exactly the file on disk, as it is once pending edits are written. */}
          <DownloadButton title={stripExtension(basename(path))} read={async () => (await vault.readPage(path)).source} />
        </span>
      }
    />
  );
}
