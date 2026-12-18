/**
 * The first open of a Private Space with no index yet (0.19.0): its pages under their file names, read only, with how far
 * the index is. Shown in place of the Shell until `Vault.open` resolves, so nothing writes to the space, nothing prunes
 * tabs, recents or favorites, and search, links, Tasks, the Board and MCP wait. A page is read straight from its file.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { basename, stripExtension } from "@thoth/domain";
import { PageEditor, type PageEditorHandle } from "@thoth/app-ui/editor/PageEditor.tsx";
import { createEditorContext } from "@thoth/app-ui/editor/context.ts";
import { EMPTY_LOOKUP } from "@thoth/app-ui/editor/links.ts";
import { EMPTY_SUGGESTER } from "@thoth/app-ui/editor/link-suggest.ts";
import { Disclosure, FolderIcon, PageIcon } from "@thoth/app-ui/order/icons.tsx";
import { TreeGroup } from "@thoth/app-ui/order/TreeGroup.tsx";
import { rowIndent, TreeList } from "@thoth/app-ui/order/TreeList.tsx";
import { treeKeyDown } from "@thoth/app-ui/order/tree-keys.ts";
import { useStrings } from "@thoth/app-ui/strings/index.ts";
import { toast } from "@thoth/app-ui/ui/toast.ts";
import { useDesktopStrings } from "../../strings/index.ts";
import { hasOverlayTitleBar } from "../../platform/window-glass.ts";
import { SkyLine } from "./SkyLine.tsx";
import { buildTree, type TreeNode } from "./tree.ts";

interface Props {
  root: string;
  paths: readonly string[];
  done: number;
  total: number;
  readFile(path: string): Promise<string>;
  /** A page was opened here: the Shell opens it (fresh from disk) once the space is ready. */
  onOpen(path: string): void;
  /** Opens a web link (Cmd+click) in the browser. */
  openExternal(url: string): void;
}

const noop = () => undefined;

export function GettingReady({ root, paths, done, total, readFile, onOpen, openExternal }: Props) {
  const s = useStrings();
  const t = s.gettingReady;
  const treeLabel = useDesktopStrings().shell.pagesInSpace;
  const tree = useMemo(() => buildTree(paths.map((path) => ({ path, title: stripExtension(basename(path)), mtimeMs: 0 }))), [paths]);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [page, setPage] = useState<{ path: string; text: string } | null>(null);
  const wanted = useRef<string | null>(null);
  const editor = useRef<PageEditorHandle>(null);
  // The latest callbacks, for the memoized tree (it re-renders on its own inputs, not on every progress tick).
  const latest = useRef({ readFile, onOpen, openExternal });
  latest.current = { readFile, onOpen, openExternal };
  const ctx = useMemo(
    () =>
      createEditorContext({
        lookup: () => EMPTY_LOOKUP,
        suggester: () => EMPTY_SUGGESTER,
        openPage: noop,
        media: () => null,
        openExternal: (url) => latest.current.openExternal(url),
        strings: s.editor,
      }),
    [s.editor],
  );
  const [overlay] = useState(() => hasOverlayTitleBar());
  const dragRegion = overlay ? { "data-tauri-drag-region": "" } : {};

  useEffect(() => {
    if (!page) return;
    editor.current?.load(page.text);
    editor.current?.setEditable(false);
  }, [page]);

  // Search and New page need the index: say so instead.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || !["k", "n"].includes(event.key.toLowerCase())) return;
      event.preventDefault();
      toast(t.busy, { id: "getting-ready" });
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [t.busy]);

  const shown = page?.path;
  const treeList = useMemo(() => {
    const open = (path: string) => {
      wanted.current = path;
      latest.current.onOpen(path);
      latest.current.readFile(path).then(
        (text) => wanted.current === path && setPage({ path, text }),
        (error: unknown) => toast(error instanceof Error ? error.message : String(error), { kind: "error", id: "getting-ready-read" }),
      );
    };
    const setFolder = (path: string, on: boolean) =>
      setExpanded((was) => {
        const next = new Set(was);
        if (on) next.add(path);
        else next.delete(path);
        return next;
      });

    const row = (node: TreeNode, depth: number, index: number, size: number): ReactNode => {
      const common = { "data-tree-id": node.path, "aria-level": depth + 1, "aria-posinset": index, "aria-setsize": size, style: rowIndent(depth), title: node.path } as const;
      if (node.kind === "page") {
        const current = node.path === shown;
        return (
          <li role="none" key={`page:${node.path}`}>
            <button
              type="button"
              role="treeitem"
              aria-selected={current}
              aria-current={current ? "page" : undefined}
              className={current ? "tree-item raised-chip" : "tree-item"}
              data-kind="page"
              {...common}
              onClick={() => open(node.path)}
              onKeyDown={(event) => treeKeyDown(event, { expandable: false, expanded: false, expand: noop, collapse: noop })}
            >
              <Disclosure open={false} hidden />
              <PageIcon />
              <span className="tree-label">{node.title}</span>
            </button>
          </li>
        );
      }
      const isOpen = expanded.has(node.path);
      return (
        <li role="none" key={`folder:${node.path}`}>
          <button
            type="button"
            role="treeitem"
            aria-expanded={isOpen}
            className="tree-item tree-folder"
            data-kind="folder"
            {...common}
            onClick={() => setFolder(node.path, !isOpen)}
            onKeyDown={(event) => treeKeyDown(event, { expandable: true, expanded: isOpen, expand: () => setFolder(node.path, true), collapse: () => setFolder(node.path, false) })}
          >
            <Disclosure open={isOpen} />
            <FolderIcon open={isOpen} />
            <span className="tree-label">{node.name}</span>
          </button>
          <TreeGroup open={isOpen} count={node.children.length}>
            {() => node.children.map((child, i) => row(child, depth + 1, i + 1, node.children.length))}
          </TreeGroup>
        </li>
      );
    };
    return <TreeList label={treeLabel}>{tree.map((node, i) => row(node, 0, i + 1, tree.length))}</TreeList>;
  }, [tree, expanded, shown, treeLabel]);

  const percent = total > 0 ? Math.min(100, Math.floor((done * 100) / total)) : 0;
  return (
    <div className="shell getting-ready" data-frame="" {...dragRegion}>
      <div className="frame-top" aria-hidden="true" {...dragRegion}>
        <SkyLine />
      </div>
      <nav className="sidebar" aria-label={root.split(/[\\/]/).filter(Boolean).pop() ?? root}>
        <div className="getting-ready-status">
          <p id="getting-ready-progress">{total > 0 ? t.progress(total, percent) : t.waiting}</p>
          {/* No count yet (another window indexes first): a bar with no value, which assistive tech reads as busy. */}
          {total > 0 ? (
            <div className="getting-ready-bar" role="progressbar" aria-labelledby="getting-ready-progress" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
              <span style={{ width: `${percent}%` }} />
            </div>
          ) : (
            <div className="getting-ready-bar" role="progressbar" aria-labelledby="getting-ready-progress" data-indeterminate="">
              <span />
            </div>
          )}
        </div>
        <div className="getting-ready-tree">
          {treeList}
        </div>
      </nav>
      <main className="main">
        {page && (
          <div className="page-scroll">
            <PageEditor ctx={ctx} onEdit={noop} onSaveShortcut={noop} handleRef={editor} />
          </div>
        )}
      </main>
    </div>
  );
}
