/**
 * English UI text: the shared editor and workspace views (desktop and web) and the web client.
 * Thai is in `th.ts` with the same shape. The desktop app provides the language it resolved (system or
 * Settings → Language); its own views' text is in `apps/desktop/src/strings`.
 */
import type { TextColor } from "@thoth/editor";
import type { BlockKind } from "../editor/block-kinds.ts";
import type { ConflictChoice } from "../editor/page-session.ts";
import type { ShortcutGroup, ShortcutId } from "../keyboard/shortcuts.ts";

export type Lang = "en" | "th";
type Where = "disk" | "server";
type Choice = { title: string; hint: string };

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

export const en = {
  lang: "en" as Lang,
  /** Shown in the language switch, in its own language. */
  name: "English",

  editor: {
    status: { idle: "", dirty: "Unsaved changes", saving: "Saving…", saved: "Saved", error: "Not saved" },
    modeGroup: "Editor mode",
    /** The editor's accessible name. */
    content: "Page content",
    /** The line under a page's breadcrumbs. */
    pageInfo: {
      created: (when: string) => `Created ${when}`,
      edited: (when: string) => `Edited ${when}`,
      by: (name: string) => `by ${name}`,
      byYou: "by you",
    },
    modeSwitchTitle: "Switch editor mode (Ctrl/Cmd+Shift+E)",
    modes: {
      blocks: { label: "Blocks", hint: "Formatted blocks, like Notion" },
      plain: { label: "Plain", hint: "Markdown text with live preview, like Obsidian" },
    },
    breadcrumb: "Breadcrumb",
    retry: "Retry",
    /** "Your version was saved as <b>label</b>." */
    copySaved: { before: "Your version was saved as ", after: "." },
    openIt: "Open it",
    changedAgain: {
      disk: "The file changed on disk again. Review the new version and choose again.",
      server: "The page changed on the server again. Review the new version and choose again.",
    } satisfies Record<Where, string>,

    // Inside the editors (menus, node views, live preview).
    insertBlock: "Insert block",
    noMatchingBlocks: "No matching blocks",
    blockMenu: "Block menu",
    turnInto: "Turn into",
    duplicate: "Duplicate",
    delete: "Delete",
    moveUp: "Move up",
    moveDown: "Move down",
    handleLabel: "Drag to move, click for block menu",
    handleTitle: "Drag to move · Click for menu",
    /** The card under the pointer while blocks are dragged: several, a table, any other block with no text. */
    dragBlocks: (n: number) => plural(n, "block"),
    dragTable: "Table",
    dragBlock: "Block",
    linkToPage: "Link to page",
    linkAlias: (alias: string) => `alias “${alias}”`,
    linkNoMatch: (query: string) => `No page matches “${query}”. Keep typing to link to a new page.`,
    linkNoPages: "No other pages yet.",
    /** `@` (ADR-0049): the menu's name, what a row is, and the empty list. */
    linkMention: (people: boolean): string => (people ? "Link to a page, folder or person" : "Link to a page or folder"),
    linkFolder: "Folder",
    linkPerson: "Person",
    linkAtNoMatch: (query: string) => (query ? `Nothing matches “${query}”.` : "Nothing to link to yet."),
    linkOpenFolder: "Click to show it in the sidebar",
    linkUnresolvedFolder: (target: string) => `No folder named "${target}"`,
    linkUnavailable: "Page not available",
    mention: (name: string) => `Mention of ${name}`,
    fold: (collapsed: boolean, toggle: boolean) => `${collapsed ? "Expand" : "Collapse"} ${toggle ? "toggle" : "callout"}`,
    preserved: (kind: "html" | "math" | "raw") => `${kind === "html" ? "HTML" : kind === "math" ? "Math" : "Markdown"} · preserved as written`,
    preservedTitle: "Preserved as written",
    linkAmbiguous: (candidates: string) => `Ambiguous: ${candidates}`,
    linkUnresolved: (target: string) => `No page named "${target}" yet`,
    linkOpenPage: (mod: string) => `Click to open · ${mod}+click: new tab · Shift+click: new window`,
    linkOpenWeb: (mod: string) => `${mod}+click to open`,
    linkState: { resolved: "open page", ambiguous: "ambiguous link", unresolved: "unresolved link" },
    embed: "Embed · ",
    done: "Done",

    /** The toolbar on selected text in Blocks mode (ADR-0016 rule 1). */
    styles: {
      toolbar: "Text formatting",
      bold: "Bold",
      italic: "Italic",
      underline: "Underline",
      strike: "Strikethrough",
      code: "Inline code",
      link: "Link",
      color: "Text colour",
      highlight: "Highlight",
      colorMenu: "Text colour",
      /** Shown for `default` and each palette name. */
      colorNames: { default: "Default", gray: "Gray", brown: "Brown", orange: "Orange", yellow: "Yellow", green: "Green", blue: "Blue", purple: "Purple", red: "Red" } satisfies Record<"default" | TextColor, string>,
      linkAddress: "Link address",
      linkPlaceholder: "Paste a link or type a page path",
      linkApply: "Apply",
      linkRemove: "Remove link",
      linkInvalid: "Use an address that starts with http, https, mailto or tel, or a page path.",
      /** Tooltip: the action and its shortcut. */
      withShortcut: (label: string, shortcut: string) => `${label} (${shortcut})`,
    },

    /** The preview card under a link alone in its paragraph (ADR-0020). The page's own text is shown as text only. */
    linkCard: {
      /** The card's accessible name: the page's title, or the site when there is none yet. */
      label: (name: string) => `Link preview: ${name}`,
      loading: "Loading preview…",
      load: "Load preview",
      /** Why a workspace page waits: loading tells the site you looked. */
      loadHint: "Loading a preview tells the site you looked.",
      options: "Link preview options",
      showAsLink: "Show as link",
      open: "Open",
      copy: "Copy link",
    },

    /** Images in pages (ADR-0028). `name` is the file name, or the address as written. */
    image: {
      /** The `/` menu item. */
      slash: { title: "Image", description: "Add a picture from a file" },
      /** The accessible name of an image whose alt text is empty. */
      unnamed: (name: string) => `Image: ${name}`,
      loading: (name: string) => `Loading image: ${name}`,
      missing: (name: string) => `Image not found: ${name}`,
      refused: (name: string) => `Image not shown (outside this space): ${name}`,
      notImage: (name: string) => `Not an image: ${name}`,
      tooLarge: (name: string) => `Image too large to show (over 20 MB): ${name}`,
      unreadable: (name: string) => `Could not read image: ${name}`,
      /** A web image is not loaded; its address is a link. */
      remote: "Web image, not loaded:",
      remoteTitle: "Images from the web are not loaded. Open the address in your browser.",
      editAlt: "Edit alt text",
      altLabel: "Alt text",
      altHint: "Describe the image for people who cannot see it. Enter saves, Escape cancels.",
      save: "Save",
      cancel: "Cancel",
      adding: "Adding image…",
      added: (name: string) => `Image added: ${name}`,
      addFailed: (detail: string) => `Could not add the image: ${detail}`,
      pageMoving: "the page is being renamed or moved. Add it again.",
      notAnImageFile: "This file is not an image a page can show.",
      fileTooLarge: "The image is larger than 20 MB.",
      // Reading an image's text (ADR-0055).
      copyText: "Copy text",
      insertText: "Insert text below",
      remoteNoOcr: "Web images are not read",
      notLoadedNoOcr: "The image isn't loaded",
      reading: "Reading text…",
      copied: "Text copied",
      copyFailed: "The text was read, but it could not be copied.",
      inserted: "Text inserted below the image",
      noText: "No text found in this image",
      otherModel: "Try the other model",
      notInstalled: "OCR isn't downloaded yet. Download it in Settings → Modules.",
      openSettings: "Open Settings",
      cancelled: "Cancelled. Nothing was changed.",
      ocrFailed: {
        "too-large": "This image is too large to read.",
        "bad-file": "This image can't be read.",
        timeout: "Reading took too long and was stopped.",
        failed: "The text could not be read.",
      } as Record<"too-large" | "bad-file" | "timeout" | "failed", string>,
      dismiss: "Close",
    },

    blocks: {
      text: { title: "Text", description: "Plain paragraph" },
      h1: { title: "Heading 1", description: "Big section heading" },
      h2: { title: "Heading 2", description: "Medium section heading" },
      h3: { title: "Heading 3", description: "Small section heading" },
      bullet: { title: "Bulleted list", description: "A simple list with bullets" },
      numbered: { title: "Numbered list", description: "A list with numbering" },
      todo: { title: "To-do list", description: "Track tasks with checkboxes" },
      toggle: { title: "Toggle", description: "A block you can fold open and closed" },
      callout: { title: "Callout", description: "Make writing stand out" },
      quote: { title: "Quote", description: "Capture a quote" },
      code: { title: "Code", description: "A block of code" },
      divider: { title: "Divider", description: "Visually divide blocks" },
    } satisfies Record<BlockKind, { title: string; description: string }>,
  },

  conflict: {
    text: {
      disk: { title: "This page changed on disk", side: "On disk", changed: "was changed outside Thoth", deleted: "was deleted or moved outside Thoth", group: "the version on disk" },
      server: { title: "This page changed on the server", side: "On the server", changed: "was changed by someone else", deleted: "was deleted on the server", group: "the version on the server" },
    } satisfies Record<Where, { title: string; side: string; changed: string; deleted: string; group: string }>,
    /** Follows the page's name in bold. */
    intro: (what: string) => ` ${what} while you have unsaved edits. Nothing has been overwritten. Choose what to keep.`,
    yourEdits: "Your edits",
    differences: (group: string) => `Differences between ${group} and your edits`,
    chooseToContinue: "Choose one to continue",
    choices: {
      disk: {
        mine: { title: "Keep mine", hint: "Replace the file on disk with what is in the editor." },
        theirs: { title: "Keep theirs", hint: "Reload the file from disk and drop my unsaved edits." },
        both: { title: "Keep both", hint: "Save my version as a separate conflict copy, then reload the file from disk." },
      },
      server: {
        mine: { title: "Keep mine", hint: "Replace the version on the server with what is in the editor." },
        theirs: { title: "Keep theirs", hint: "Load the version on the server and drop my unsaved edits." },
        both: { title: "Keep both", hint: "Save my version as a new page in this workspace, then load the version on the server." },
      },
    } satisfies Record<Where, Record<ConflictChoice, Choice>>,
  },

  /** Page history (ADR-0059): the History dialog of Private Space and workspace pages. */
  /** Export as PDF and Share as image (0.19.0). */
  export: {
    pdf: "Export as PDF…",
    image: "Share as image…",
    restricted: "This workspace doesn't allow pages to be exported.",
    tooMany: "This page needs more than 10 pictures. Export it as a PDF instead?",
    mark: "Show “made with Thoth”",
    light: "Light",
    dark: "Dark",
    png: "PNG",
    jpg: "JPG",
    save: "Save…",
    copy: "Copy",
    /** With more than one picture: Copy takes only the first. */
    copyFirst: "Copy picture 1",
    continued: "continued",
    tooBig: "This page is too big to export. Its images can be about 37 MB in total. Use smaller images or split the page.",
    printFailed: "The page couldn't be printed. Try again.",
    /** Share as image: the dialog. */
    imageTitle: "Share as image",
    theme: "Colors",
    format: "Format",
    /** Under each preview. */
    count: (i: number, n: number) => `${i}/${n}`,
    picture: (i: number, n: number) => `Picture ${i} of ${n}`,
    making: "Making the pictures…",
    /** At the bottom of each picture when the mark is on. */
    madeWith: "made with Thoth",
    pdfInstead: "Export as PDF",
    saved: (n: number) => (n === 1 ? "Saved 1 picture." : `Saved ${n} pictures.`),
    copied: "Picture 1 copied.",
    copyUnavailable: "Copy isn't available here. Save the pictures instead.",
    failed: "The pictures couldn't be made. Try again.",
  },

  history: {
    button: "History",
    /** The "…" button that holds History when the page header has no room for its own button. */
    more: "More actions",
    command: "Page history",
    menu: "History…",
    /** On the notice that someone changed a workspace page (ADR-0041). */
    seeChanges: "See what changed",
    title: (name: string) => `History of ${name}`,
    versions: "Versions",
    today: "Today",
    yesterday: "Yesterday",
    current: "Current",
    views: { changes: "Changes to now", version: "This version" },
    viewsLabel: "Show",
    summary: (added: number, removed: number) => `${plural(added, "line")} added, ${removed.toLocaleString()} removed`,
    noChanges: "Same text as the page now.",
    unchanged: (n: number) => `… ${plural(n, "unchanged line")}`,
    addedLine: "Added",
    removedLine: "Removed",
    compareRegion: "Changes from this version to the page now",
    versionRegion: "The text of this version",
    restore: "Restore this version",
    copy: "Copy text",
    copied: "Copied the text of this version.",
    restored: (date: string) => `Restored the version from ${date}.`,
    /** The line above Restore: what it will do. */
    goBackLine: (date: string) => `The page gets the text from ${date}. The text it has now is saved as a version first.`,
    undo: "Undo",
    conflict: "The page changed while restoring, so nothing was restored.",
    failed: "Could not restore this version. Your page is as it was.",
    isCurrent: "This is the page as it is now.",
    empty: "No earlier versions yet. Thoth keeps one each time the page is saved.",
    tooLarge: "This page is larger than 2 MB, so Thoth doesn't keep its history.",
    tooDifferent: "Too different to compare line by line. Showing this version instead.",
    broken: "Page history isn't working right now. Your page is safe.",
    openSettings: "Open Settings",
    loading: "Loading…",
    older: "Show older",
    sameAs: (date: string) => `Same text as ${date}`,
    retention: (n: number) => `This server keeps earlier versions for ${plural(n, "day")}.`,
    /** Who wrote a version (spec §1.3). */
    by: {
      you: "You",
      app: (app: string) => app,
      proposal: (app: string) => `${app} (proposal you applied)`,
      assistant: (app: string) => `${app} (assistant)`,
      import: "Import",
      transfer: "Moved from a workspace",
      restore: (date: string) => `You restored the version of ${date}`,
      outside: "Changed outside Thoth",
      closed: "Changed while Thoth was closed",
      first: "First version Thoth saw",
      /** Edits made after a Bring back or Go back, kept when it was undone. */
      beforeUndo: "You, before Undo",
      formerMember: "A former member",
    },
    wasFolder: "This version was a folder, so it can't replace a page.",
    wasPage: "This version was a page, so it can't replace a folder.",
  },

  modal: { close: "Close" },

  workspace: {
    badge: (name: string) => `Workspace · ${name}`,
    badgeShort: "Workspace",
    onServer: (workspace: string, server: string) => `${workspace} on ${server}`,
    readOnly: (name: string) => `You are a viewer in ${name}, so this page is read-only.`,
    missingTitle: "This page is gone",
    missingDetail: "It was deleted on the server, or you no longer have access to it.",
    pageFallback: "Page",
    couldNotLoad: "Could not load this workspace",
    loading: "Loading…",
    noPages: "No pages yet.",
    pagesIn: (name: string) => `Pages in ${name}`,
    newPageIn: (name: string) => `New page in ${name}`,
    newPage: "New page",
    newPageTitle: "Untitled",
    creating: "Creating…",
    /** Shown instead of a page of a workspace the user was removed from or left (ADR-0024), or that was deleted (ADR-0025). */
    noAccessTitle: "You no longer have access to this workspace",
    noAccessDetail: "You left it, an owner removed you, or it was deleted. An owner can restore a deleted workspace for 30 days, or send you a new invite link.",
    /** ADR-0041: an open page reloaded because someone else changed it on the server. `name` null: the author is not known. */
    changedBy: (name: string | null) => (name ? `Updated by ${name} just now.` : "Updated on the server just now."),
    dismissChange: "Dismiss",
    /** ADR-0041: who else has the page open. */
    presence: (names: string[]) =>
      names.length === 1 ? `${names[0]} is also here` : names.length === 2 ? `${names[0]} and ${names[1]} are also here` : `${names[0]}, ${names[1]} and ${plural(names.length - 2, "other")} are also here`,
    presenceLabel: "Who else has this page open",
  },

  /** Both page trees (Private Space and workspaces): rename, folders, moving and ordering. */
  tree: {
    rename: "Rename",
    renameLabel: (title: string) => `Rename ${title}`,
    menuLabel: (title: string) => `Actions for ${title}`,
    newPageInside: "New page inside",
    newPageFromTemplate: "New page from template…",
    newFolderInside: "New folder inside",
    /** A page or folder at the top level, from a section's or the empty area's menu. */
    newPage: "New page",
    openNewTab: "Open in new tab",
    /** A folder's label color (0.2.6). */
    color: "Color…",
    colorDialog: {
      title: (name: string) => `Color for “${name}”`,
      label: "Folder color",
      none: "None",
      cancel: "Cancel",
    },
    colorFailed: (detail: string) => `Could not change the color: ${detail}`,
    newPageFailed: (detail: string) => `Could not create the page: ${detail}`,
    moveUp: "Move up",
    moveDown: "Move down",
    moveTo: "Move to…",
    /** A public read-only link to the page (ADR-0023). */
    share: "Share…",
    /** Which teams see a folder or page (ADR-0042). */
    visibleTo: "Visible to…",
    visibility: {
      title: (name: string) => `Who sees “${name}”`,
      intro: "Choose who sees this and everything inside it. Owners and managers always see everything.",
      everyone: "Everyone in the workspace",
      teams: "Only these teams",
      noTeams: "There are no teams yet. Make one in Members….",
      above: "A folder above this one is also limited to some teams.",
      loading: "Loading…",
      save: "Save",
      saving: "Saving…",
      cancel: "Cancel",
      pickOne: "Choose at least one team.",
      failed: (detail: string) => `Could not change who sees it: ${detail}`,
      saved: (name: string) => `Changed who sees ${name}.`,
    },
    folder: "Folder",
    /** Shown as a tooltip on a folder row. */
    itemCount: (n: number) => (n === 0 ? "Empty" : plural(n, "item")),
    /** Said by screen readers after a move, for example "Plan moved to position 2 of 5". */
    movedTo: (title: string, position: number, total: number) => `${title} moved to position ${position} of ${total}`,
    movedInto: (title: string, folder: string) => `${title} moved into ${folder}`,
    movedToTop: (title: string) => `${title} moved to the top level`,
    renamed: (title: string) => `Renamed to ${title}`,
    renameFailed: (detail: string) => `Could not rename: ${detail}`,
    moveFailed: (detail: string) => `Could not move: ${detail}`,
    orderUnavailable: "This server cannot keep a custom order, so pages are sorted A–Z and cannot be reordered.",
    newFolderTitle: "New folder",
    newFolder: "New folder",
    newFolderIn: (name: string) => `New folder in ${name}`,
    newFolderFailed: (detail: string) => `Could not create the folder: ${detail}`,
    /** Why a name was refused in the Private Space tree (the others are in `renameDialog`). */
    nameProblem: {
      reserved: "That name is reserved.",
      invalid: "A name cannot contain : * ? \" < > | or control characters, end with a dot, or be a system name like CON.",
      tooLong: "That name is too long.",
    },
    renameDialog: {
      title: (name: string) => `Rename “${name}”`,
      name: "New name",
      rename: "Rename",
      cancel: "Cancel",
      empty: "Give it a name.",
      invalid: "A name cannot contain / or \\.",
      exists: "Something with that name is already there.",
    },
    /** "Delete…" in a tree's menu, and the question it asks first. */
    delete: "Delete…",
    deleteDialog: {
      title: (name: string) => `Delete “${name}”?`,
      /** The Private Space: the system Trash keeps it. `trash` is its name on this computer. */
      privatePage: (trash: string) => `This page moves to the ${trash}. You can put it back from there.`,
      privateFolder: (pages: number, trash: string) =>
        `This folder and everything in it${pages > 0 ? `, including ${plural(pages, "page")},` : ""} move to the ${trash}. You can put them back from there.`,
      /** A workspace: gone for every member. */
      workspacePage: (others: number) =>
        others > 0 ? `This page and the ${plural(others, "page")} inside it are deleted for everyone in this workspace.` : "This page is deleted for everyone in this workspace.",
      workspaceFolder: (others: number) =>
        others > 0 ? `This folder and the ${plural(others, "page")} inside it are deleted for everyone in this workspace.` : "This folder is deleted for everyone in this workspace.",
      /** ADR-0043: the server keeps it in the workspace's Trash. */
      inTrash: "It stays in the workspace's Trash for 30 days.",
      delete: "Delete",
      deleting: "Deleting…",
      cancel: "Cancel",
    },
    deleted: (name: string) => `Deleted ${name}`,
    deleteFailed: (detail: string) => `Could not delete: ${detail}`,
    moveDialog: {
      title: (name: string) => `Move “${name}” to…`,
      destination: "Move into",
      topLevel: "Top level",
      move: "Move",
      cancel: "Cancel",
    },
    /** Duplicate in a tree's menu (ADR-0047). */
    duplicate: "Duplicate",
    duplicateStructure: "Duplicate structure only",
    duplicateTo: "Duplicate to…",
    /** The copy's name: "Roadmap (copy)", then "Roadmap (copy 2)"… */
    copyName: (title: string, n: number) => (n === 1 ? `${title} (copy)` : `${title} (copy ${n})`),
    duplicated: (title: string) => `Duplicated ${title}`,
    duplicateFailed: (detail: string) => `Could not duplicate: ${detail.replace(/\.$/, "")}. Nothing was copied.`,
    duplicateQuota: (limit: number, current: number, adding: number) =>
      `The copy does not fit: this workspace is limited to ${plural(limit, "page")}, ${current.toLocaleString()} are in use and the copy needs ${adding.toLocaleString()}. Nothing was copied.`,
    duplicateDialog: {
      title: (name: string, pages: number) => (pages > 0 ? `Duplicate ${name} and its ${plural(pages, "page")}?` : `Duplicate ${name}?`),
      copy: "The copy goes right below it, with the same pages, folders and order. Earlier versions and share links are not copied.",
      structure: "The copy keeps the pages, folders and order, but each page keeps only its title.",
      everyone: "Only some teams can see the original. The copy keeps no team limits, so it will be visible to everyone in this workspace.",
      below: "Only some teams can see some of the pages inside. Their copies keep no team limits, so they will be visible to everyone in this workspace.",
      noLimits: "The copy keeps no team limits.",
      duplicate: "Duplicate",
      duplicating: "Duplicating…",
      cancel: "Cancel",
    },
    duplicateToDialog: {
      title: (name: string) => `Duplicate “${name}” to…`,
      destination: "Put the copy in",
      pages: (pages: number) => `The ${plural(pages, "page")} inside are copied too.`,
    },
    /** By the pointer while pages are dragged from one space onto the other (ADR-0006, amendment of 2026-10-26). */
    across: {
      copyTo: (name: string) => `Copy to ${name}…`,
      moveTo: (name: string) => `Move to ${name}…`,
      privateSpace: "Private Space",
      viewer: (workspace: string) => `You are a viewer in ${workspace}.`,
      noTransfers: (server: string) => `${server} does not accept transfers.`,
      exportRestricted: (workspace: string) => `${workspace} does not allow copying or moving its pages out.`,
      signedOut: (server: string) => `Sign in to ${server} first.`,
      /** The key hint on a Move chip: holding it copies instead. */
      copyKey: (mac: boolean): string => (mac ? "⌥ copy" : "Alt copy"),
      /** A move within one Space, by the pointer. */
      moveInto: (name: string) => `Move into ${name}`,
      moveHere: "Move here",
    },
  },

  /** Public read-only share links of a workspace page (ADR-0023). */
  share: {
    title: (name: string) => `Share “${name}”`,
    intro: "Anyone with a link can read this page and the pages inside it. They cannot edit or comment, and they do not need to sign in.",
    expiry: "The link stops working after",
    days: (n: number) => plural(n, "day"),
    never: "Never",
    create: "Create link",
    creating: "Creating…",
    newLink: "Public link",
    copy: "Copy link",
    copied: "Link copied",
    copyFailed: "Could not copy. Select the link and copy it yourself.",
    onlyOnce: "This device keeps the link, so you can copy it again from Active links. Other devices cannot show it.",
    active: "Active links",
    none: "No active links.",
    loading: "Loading links…",
    created: (date: string) => `Created ${date}`,
    expires: (date: string) => `stops working ${date}`,
    neverExpires: "never stops working",
    ends: (date: string) => `Stops working ${date}`,
    endsNever: "Never stops working",
    linkLabel: (date: string) => `Link created ${date}`,
    copyLabel: (date: string) => `Copy the link created ${date}`,
    revoke: "Revoke",
    revokeLabel: (date: string) => `Revoke the link created ${date}`,
    revoked: "Link revoked. It no longer works.",
    failed: (detail: string) => `Could not create the link: ${detail}`,
    listFailed: (detail: string) => `Could not load the links: ${detail}`,
    revokeFailed: (detail: string) => `Could not revoke the link: ${detail}`,
    done: "Done",
  },

  /** Members and invite links of a workspace (ADR-0024). */
  /** The Trash of a workspace (ADR-0043). */
  trash: {
    menuItem: "Trash…",
    title: (workspace: string) => `Trash of “${workspace}”`,
    introManage: "Deleted pages and folders stay here for 30 days, then they are gone for good. You can restore anything here, or delete it for good now.",
    introEditor: "Pages and folders you deleted stay here for 30 days, then they are gone for good. Restore one to put it back where it was.",
    list: "Deleted pages",
    loading: "Loading the Trash…",
    empty: "The Trash is empty.",
    line: (folder: boolean, below: number, by: string | null, deleted: string, until: string) =>
      `${folder ? "Folder" : "Page"}${below > 0 ? ` with ${plural(below, "page")} inside` : ""} · deleted ${deleted}${by ? ` by ${by}` : ""} · can be restored until ${until}`,
    restore: "Restore",
    restoreLabel: (name: string) => `Restore ${name}`,
    restored: (name: string) => `Restored ${name}.`,
    restoreFailed: (detail: string) => `Could not restore it: ${detail}`,
    purge: "Delete for good…",
    purgeLabel: (name: string) => `Delete for good: ${name}`, // starts with the visible words (WCAG 2.5.3)
    purgeTitle: (name: string) => `Delete ${name} for good?`,
    purgeBody: (below: number) => `${below > 0 ? `It and the ${plural(below, "page")} inside it` : "It"} will be gone for good, with every earlier version. This cannot be undone.`,
    purgeConfirm: "Delete for good",
    purged: (name: string) => `Deleted ${name} for good.`,
    purgeFailed: (detail: string) => `Could not delete it: ${detail}`,
    loadFailed: (detail: string) => `Could not load the Trash: ${detail}`,
    cancel: "Cancel",
    done: "Done",
  },
  members: {
    menuItem: "Members…",
    button: (workspace: string) => `Members of ${workspace}`,
    workspaceMenu: (workspace: string) => `Actions for ${workspace}`,
    title: (workspace: string) => `Members of “${workspace}”`,
    intro: "Everyone in the workspace sees who is in it and each person's role. Emails are never shown.",
    list: "Members",
    loading: "Loading members…",
    you: "you",
    roles: { owner: "Owner", manager: "Manager", editor: "Editor", viewer: "Viewer" } as Record<"owner" | "manager" | "editor" | "viewer", string>,
    roleHints: { owner: "Everything a manager does, plus making owners and renaming or deleting the workspace", manager: "Manages members, invite links, teams and the Trash; sees every page", editor: "Reads and edits pages", viewer: "Reads pages" } as Record<"owner" | "manager" | "editor" | "viewer", string>,
    roleOf: (name: string) => `Role of ${name}`,
    remove: "Remove",
    removeLabel: (name: string) => `Remove ${name} from the workspace`,
    confirmRemove: (name: string) => `Remove ${name}?`,
    confirmRemoveBody: "They lose access at once, and public links they made stop working.",
    removeConfirm: "Remove member",
    leave: "Leave workspace",
    confirmLeave: (workspace: string) => `Leave ${workspace}?`,
    confirmLeaveBody: "You lose access at once. To come back, an owner or a manager has to invite you again.",
    leaveConfirm: "Leave",
    cancel: "Cancel",
    roleChanged: (name: string, role: string) => `${name} is now ${role}.`,
    removed: (name: string) => `${name} was removed from the workspace.`,
    lastOwner: "A workspace needs at least one owner. Make someone else an owner first.",
    failed: (detail: string) => `Could not change the members: ${detail}`,
    loadFailed: (detail: string) => `Could not load the members: ${detail}`,
    readOnlyNote: "Only owners and managers change roles and invite people.",
    ownersNote: "Only an owner can make someone an owner, or change or remove an owner.",
    invite: "Invite people",
    inviteIntro: "Anyone with the link can sign in and join with the role you choose, until it stops working.",
    inviteRole: "Join as",
    inviteExpiry: "The link stops working after",
    inviteUses: "People who can join with it",
    days: (n: number) => plural(n, "day"),
    people: (n: number) => plural(n, "person", "people"),
    noRoom: "The workspace has no room for more members.",
    create: (role: string) => `Create ${role.toLowerCase()} invite link`,
    creating: "Creating…",
    newLink: "Invite link",
    copy: "Copy link",
    copied: "Link copied",
    copyFailed: "Could not copy. Select the link and copy it yourself.",
    onlyOnce: "Copy it now: the link is shown only this once. You can make a new one at any time.",
    active: "Active invite links",
    none: "No active invite links.",
    loadingLinks: "Loading links…",
    linkLine: (role: string, left: number, date: string, by: string) => `${role} · ${plural(left, "place")} left · stops working ${date} · by ${by}`,
    revoke: "Revoke",
    revokeLabel: (role: string, date: string) => `Revoke the ${role.toLowerCase()} invite link that stops working ${date}`,
    revoked: "Invite link revoked. It no longer works.",
    inviteFailed: (detail: string) => `Could not create the invite link: ${detail}`,
    linksFailed: (detail: string) => `Could not load the invite links: ${detail}`,
    revokeFailed: (detail: string) => `Could not revoke the invite link: ${detail}`,
    // Teams (ADR-0042).
    teams: "Teams",
    teamsIntro: "Owners and managers can limit a folder to some teams. Owners and managers see everything.",
    noTeams: "No teams yet.",
    loadingTeams: "Loading teams…",
    newTeam: "New team name",
    createTeam: "Create team",
    teamName: (name: string) => `Name of ${name}`,
    renameTeam: "Rename",
    renameTeamLabel: (name: string) => `Rename team ${name}`,
    deleteTeam: "Delete",
    deleteTeamLabel: (name: string) => `Delete team ${name}`,
    teamMember: (person: string, team: string) => `${person} in ${team}`,
    teamMembers: (n: number) => plural(n, "member"),
    teamCreated: (name: string) => `Team ${name} created.`,
    teamRenamed: (name: string) => `Team renamed to ${name}.`,
    teamDeleted: (name: string) => `Team ${name} deleted. Folders limited only to it are now seen by owners and managers only.`,
    confirmDeleteTeam: (name: string) => `Delete team ${name}?`,
    deleteTeamChecking: "Checking which folders are limited to it…",
    deleteTeamNothing: "No folders are limited to this team. Its pages stay where they are.",
    deleteTeamOnly: "Only owners and managers will see these, because no other team does:",
    deleteTeamShared: "These stay visible to their other teams:",
    deleteTeamConfirm: "Delete team",
    teamChanged: (name: string) => `Changed the members of ${name}.`,
    teamsFailed: (detail: string) => `Could not change the teams: ${detail}`,
    done: "Done",
  },

  /** Several workspaces per account (ADR-0025): new, rename, delete, recently deleted. */
  workspaces: {
    newWorkspace: "New workspace…",
    newOn: (server: string) => `New workspace on ${server}`,
    newTitle: "New workspace",
    newIntro: "You become its owner. Invite people with Members… once it exists.",
    name: "Name",
    empty: "Give it a name.",
    restrict: "Do not allow copying or moving pages out of it",
    restrictHint: "Members cannot copy or move its pages to their Private Space. This cannot be changed later.",
    count: (owned: number, limit: number) => `You own ${owned.toLocaleString()} of ${plural(limit, "workspace")} this server allows.`,
    countDeleted: (deleted: number) => `This counts ${plural(deleted, "recently deleted workspace")}: they count until they are deleted permanently.`,
    atLimit: (limit: number) => `You already own ${plural(limit, "workspace")}, the most this server allows. Delete one, or permanently delete one from Recently deleted, to make room.`,
    usage: (owned: number, limit: number) => `${owned.toLocaleString()} of ${plural(limit, "workspace")}`,
    tooManyToday: "You have created as many workspaces today as this server allows. Try again tomorrow.",
    create: "Create workspace",
    creating: "Creating…",
    created: (name: string) => `Created ${name}.`,
    createFailed: (detail: string) => `Could not create the workspace: ${detail}`,
    cancel: "Cancel",
    rename: "Rename…",
    renameLabel: (name: string) => `Rename ${name}`,
    renamed: (name: string) => `Renamed to ${name}.`,
    renameFailed: (detail: string) => `Could not rename the workspace: ${detail}`,
    delete: "Delete…",
    deleteTitle: (name: string) => `Delete “${name}”?`,
    deleteBody: (people: number) =>
      `${people === 1 ? "You lose" : `Its ${plural(people, "member")} lose`} access at once, and its share links and invite links stop working for good. For 30 days an owner can restore it, with its pages and members, from Recently deleted. After that it is deleted permanently.`,
    typeToConfirm: (name: string) => `To confirm, type the workspace's name: ${name}`,
    mismatch: "The name does not match.",
    deleteConfirm: "Delete workspace",
    deleting: "Deleting…",
    deleted: (name: string) => `Deleted ${name}. You can restore it for 30 days from Recently deleted.`,
    deleteFailed: (detail: string) => `Could not delete the workspace: ${detail}`,
    recentlyDeleted: "Recently deleted…",
    recentlyDeletedCount: (n: number) => `Recently deleted (${n.toLocaleString()})`,
    recentlyDeletedOn: (server: string) => `Recently deleted on ${server}`,
    deletedTitle: "Recently deleted workspaces",
    deletedIntro: "Workspaces you deleted, or another owner deleted, in the last 30 days. Restoring one brings back its pages and members; its old share and invite links stay off.",
    loadingDeleted: "Loading…",
    noneDeleted: "No workspace was deleted in the last 30 days.",
    deletedLine: (deleted: string, until: string) => `Deleted ${deleted} · can be restored until ${until}`,
    restore: "Restore",
    restoreLabel: (name: string) => `Restore ${name}`,
    restored: (name: string) => `Restored ${name}.`,
    restoreFailed: (detail: string) => `Could not restore the workspace: ${detail}`,
    purge: "Delete permanently…",
    purgeLabel: (name: string) => `Delete permanently: ${name}`, // starts with the visible words (WCAG 2.5.3)
    purgeTitle: (name: string) => `Delete “${name}” permanently?`,
    purgeBody: "Its pages, their history and its attachments are removed now, and it no longer counts toward your workspaces. This cannot be undone.",
    purgeConfirm: "Delete permanently",
    purged: (name: string) => `${name} was deleted permanently.`,
    purgeFailed: (detail: string) => `Could not delete the workspace permanently: ${detail}`,
    loadDeletedFailed: (detail: string) => `Could not load the deleted workspaces: ${detail}`,
    done: "Done",
  },

  /** Joining a workspace with an invite link someone sent (ADR-0024). */
  join: {
    title: "Join with an invite link",
    intro: "Paste an invite link someone sent you. Thoth adds its server if needed, asks you to sign in, and joins the workspace.",
    label: "Invite link",
    join: "Join",
    joining: "Joining…",
    notInvite: "That is not an invite link. An invite link looks like https://server/i/….",
    signIn: (server: string) => `Sign in to ${server} to join. Thoth joins right after you sign in.`,
    joined: (workspace: string, role: string) => `You joined ${workspace} as ${role}. It is in the sidebar now.`,
    already: (workspace: string, role: string) => `You are already a member of ${workspace} (${role}). Nothing changed.`,
    gone: "This invite link does not work: it may be mistyped, may have expired or been used up, or may have been revoked.",
    full: (detail: string) => `This workspace is full: ${detail}`,
    unsupported: "That server does not offer invite links.",
    failed: (detail: string) => `Could not join: ${detail}`,
  },

  limits: {
    pages: (n: number) => `${plural(n, "page")} per workspace`,
    members: (n: number) => `${plural(n, "member")} per workspace`,
    workspaces: (n: number) => `${plural(n, "workspace")} per account`,
    attachmentsPerWorkspace: (size: string) => `${size} of attachments per workspace`,
    perAttachment: (size: string) => `${size} per attachment`,
    perPage: (size: string) => `${size} per page`,
    retention: (n: number) => `Old versions of a page are kept for ${plural(n, "day")}`,
    inactiveAccounts: (n: number) => `Accounts with no sign-in for ${plural(n, "day")} are deleted, with the workspaces they alone own`,
    bytes: (n: number) => plural(n, "byte"),
  },

  /** The list of sections beside Settings. */
  settingsNav: "Settings sections",
  /** The search box above that list: it filters the settings page as you type. */
  settingsSearch: {
    label: "Find a setting",
    placeholder: "Find a setting",
    none: (query: string) => `No setting matches “${query}”. Try another word, or clear the search with Escape.`,
    results: (n: number) => (n === 0 ? "No settings found" : `${plural(n, "section")} found`),
  },

  /** The theme choice (Settings on the desktop, the account area on the web). */
  theme: { label: "Theme", light: "Light", dark: "Dark", system: "System" },

  /** The shortcuts list (Cmd/Ctrl+/) and the command palette (ADR-0016 rule 7). */
  keyboard: {
    title: "Keyboard shortcuts",
    intro: "Every command can be reached with the keyboard. Press Ctrl/Cmd+K and type > to find a command by name.",
    close: "Close",
    groups: { general: "Everywhere", assistant: "Thoth assistant", tabs: "Tabs", tree: "Page tree", editor: "Editor" } satisfies Record<ShortcutGroup, string>,
    /** Marks a shortcut that has other keys in the web version. */
    webDiffers: "Different on the desktop app",
    desktopDiffers: "Different in the web version",
    webNote: "Browsers keep some keys for themselves (new tab, close tab, switching tabs), so the web version uses these keys instead. Where they differ, the desktop keys are shown as well.",
    desktopKeys: (keys: string) => `Desktop app: ${keys}`,
    webKeys: (keys: string) => `Web: ${keys}`,
    searchOrCommands: "Search pages, or type > for commands",
    palette: {
      /** Under the search field before anything is typed. */
      hint: "Type > to run a command, for example “> new page”.",
      commands: "Commands",
      noCommands: "No command matches.",
    },
    /** Names of the palette's commands. */
    commands: {
      newPage: "New page",
      pageFromTemplate: "New page from template…",
      applyTemplate: "Start this page from a template…",
      newPageIn: (workspace: string) => `New page in ${workspace}`,
      newFolder: "New folder",
      newFolderIn: (workspace: string) => `New folder in ${workspace}`,
      rename: "Rename page",
      moveTo: "Move to…",
      duplicate: "Duplicate page",
      moveUp: "Move page up",
      moveDown: "Move page down",
      share: "Share page…",
      copyToWorkspace: "Copy page to another workspace…",
      moveToWorkspace: "Move page to another workspace…",
      members: (workspace: string) => `Members of ${workspace}…`,
      newWorkspace: "New workspace…",
      deletedWorkspaces: "Recently deleted workspaces…",
      renameWorkspace: (workspace: string) => `Rename workspace ${workspace}…`,
      deleteWorkspace: (workspace: string) => `Delete workspace ${workspace}…`,
      theme: (name: string) => `Change theme: ${name}`,
      settings: "Open Settings",
      /** Desktop only: the mascot's prompt bubble, its size, and the assistant's settings. */
      ask: "Ask the Assistant",
      assistantSize: "Shrink or expand the assistant",
      assistantSettings: "Open the assistant settings",
      notifications: "Show notifications",
      /** Desktop only: brings up the waiting card (spec 5.10), offered with its count while something waits. */
      showWaiting: "Show what is waiting for you",
      openToday: "Open today's page",
      goHome: "Go home",
      /** Timeline (ADR-0051). */
      openTimeline: "Open Timeline",
      openTasks: "Open Tasks",
      /** Desktop only: closes this Private Space in this window and shows the picker. */
      leaveSpace: "Back to Private Spaces",
      /** Desktop only: the first-run tour (ADR-0032), again. */
      showTour: "Show the tour",
      hideSidebar: "Hide sidebar",
      showSidebar: "Show sidebar",
      importPages: "Import from Notion or Obsidian…",
      newTab: "New tab",
      closeTab: "Close tab",
      nextTab: "Next tab",
      previousTab: "Previous tab",
      goToTab: (label: string) => `Go to tab: ${label}`,
      moveTabLeft: "Move tab left",
      moveTabRight: "Move tab right",
      /** Desktop only (ADR-0019). */
      moveTabToWindow: "Move tab to new window",
      /** Split view (ADR-0030). */
      focusOtherPane: "Focus the other pane",
      toggleMode: "Switch between Blocks and Plain mode",
      sendFeedback: "Send feedback…",
      shortcuts: "Show keyboard shortcuts",
      format: (style: string) => `Format: ${style}`,
      color: (name: string) => `Text colour: ${name}`,
    },
    names: {
      "palette.open": "Search pages, or type > for commands",
      "shortcuts.open": "Show keyboard shortcuts",
      "settings.open": "Open Settings",
      "page.new": "New page",
      "page.newFromTemplate": "New page from template",
      "folder.new": "New folder",
      "theme.cycle": "Change theme (light, dark, system)",
      "page.favorite": "Add the open page to Favorites, or take it out",
      "page.history": "Open the page's history",
      "tab.new": "New tab",
      "tab.close": "Close tab",
      "tab.next": "Next tab",
      "tab.previous": "Previous tab",
      "tab.jump": "Go to tab 1–9 (9 is the last tab)",
      "tab.openNew": "Open a page in a new tab",
      "tab.move": "Move the tab left or right",
      "tab.menu": "Open the tab's menu",
      "tab.pin": "Pin or unpin the current tab",
      "tab.split": "Split the current tab to the right, or move it to the other pane",
      "pane.focusOther": "Move focus to the other pane",
      "region.next": "Move focus between the sidebar and the panes",
      "tree.move": "Move between pages and folders",
      "tree.expand": "Open or close a folder",
      "tree.open": "Open the page",
      "tree.rename": "Rename",
      "tree.reorder": "Move the page up or down",
      "tree.menu": "Open the page's menu",
      "tree.duplicate": "Duplicate the page or folder",
      "section.move": "Move the sidebar section up or down",
      "editor.save": "Save now",
      "editor.mode": "Switch between Blocks and Plain",
      "editor.blockMenu": "Block menu",
      "editor.blockMove": "Move the block up or down",
      "style.bold": "Bold",
      "style.italic": "Italic",
      "style.underline": "Underline",
      "style.strike": "Strikethrough",
      "style.code": "Inline code",
      "style.highlight": "Highlight",
      "style.link": "Link",
      "style.toolbar": "Go to the formatting toolbar",
      "dialog.close": "Close a dialog or menu",
      "assistant.ask": "Ask Thoth (open the assistant's bubble)",
      "assistant.size": "Shrink or expand the assistant",
      "today.open": "Open today's page",
      "home.open": "Back to Private Spaces (closes this one in this window)",
      "sidebar.toggle": "Hide or show the sidebar",
    } satisfies Record<ShortcutId, string>,
  },

  /** Tabs above the page (ADR-0016 rule 5). */
  /** The drag handle on the sidebar's edge. */
  sidebar: {
    resize: "Resize sidebar",
    resizeHint: "Drag to resize. Double-click or press Enter to reset.",
    /** The whole sidebar folded away and back: the button in its brand row, and the one at the start of the tab bar. */
    hide: "Hide sidebar",
    show: "Show sidebar",
  },

  /** Home (ADR-0029): the tab with recent pages and favorites, which a new tab shows too. */
  home: {
    title: "Home",
    /** The brand row in the sidebar (the mark and "Thoth"): a button that opens Home. Its name keeps the word shown. */
    brand: "Thoth home",
    /** By the local clock: until noon, until six, then evening. */
    greeting: { morning: "Good morning", afternoon: "Good afternoon", evening: "Good evening" },
    recent: "Recent",
    recentEmpty: "Pages you open show here.",
    favorites: "Favorites",
    /** The Today card among Home's "New page in" cards (ADR-0050): today's page in the Private Space's Daily folder. */
    openToday: "Open today's page",
    startToday: "Start today's page",
    todayFailed: (reason: string) => `Today's page could not be made: ${reason}`,
    /** The link to the Timeline (ADR-0051). */
    timeline: "Timeline",
    /** Tonight's Moon under the greeting (spec 5.5): its phase on the night of the local date. */
    tonight: (phase: string) => `${phase} tonight`,
    moonPhases: {
      new: "New moon",
      waxingCrescent: "Waxing crescent",
      firstQuarter: "First quarter",
      waxingGibbous: "Waxing gibbous",
      full: "Full moon",
      waningGibbous: "Waning gibbous",
      lastQuarter: "Last quarter",
      waningCrescent: "Waning crescent",
    },
  },

  /** Timeline (ADR-0051 rules 14–17): pages by date, newest first, grouped by day. */
  /** Tasks (0.18.0): the sidebar switch and the tab. The view's own words are the desktop's `tasks`. */
  tasks: {
    title: "Tasks",
  },
  timeline: {
    title: "Timeline",
    /** The sidebar and command palette entry. */
    open: "Open Timeline",
    lead: "Your pages by date, newest first.",
    /** The Edited / Dated choice. */
    sortBy: "Show pages by",
    edited: "Edited",
    editedHint: "When the page was last changed",
    dated: "Dated",
    datedHint: "The date in the page: its date field, or a daily note's name",
    /** Dated is on, but no page in the list names a date, so it looks the same as Edited. */
    noDates: "None of these pages has a date yet, so they are listed by when they were edited. A page gets a date from a line such as date: 2026-11-09 at its top (in Plain mode), or from a daily note's name.",
    tags: "Filter by tag",
    tagsHint: "Pages with every selected tag",
    clearTags: "Clear tags",
    today: "Today",
    yesterday: "Yesterday",
    topLevel: "Top level",
    /** Said politely after a filter changes. */
    count: (n: number) => (n === 1 ? "1 page shown" : `${n.toLocaleString("en")} pages shown`),
    empty: "No pages yet.",
    emptyLead: "Pages you write show up here.",
    emptyFiltered: "No page has all the selected tags.",
    emptyFilteredLead: "Turn off a tag to see more pages.",
    loading: "Loading pages…",
    /** A workspace on a server without `page-tags`. */
    noTags: "This server doesn't share tags or dates, so pages are listed by when they were edited. Its owner can update it to Thoth 0.7.0 or later.",
    /** Which space the Timeline lists. */
    space: "Space",
    privateSpace: "Private Space",
  },

  /** The Connections panel under a page (ADR-0050). */
  connections: {
    title: "Connections",
    links: "Links from this page",
    noLinks: "This page links to no other page.",
    backlinks: "Backlinks",
    noBacklinks: "No page links here yet.",
    mentions: "Unlinked mentions",
    searching: "Searching…",
    noMentions: "No page mentions this one without a link.",
    mentionsUnavailable: "Mentions can't be looked for here.",
    mentionsCapped: "Only the first ones are shown.",
    titleTooShort: "This page's title is too short to look for.",
    /** Under a mention found by one of the page's aliases (ADR-0051 rule 12). */
    matchedAlias: (name: string) => `Alias: ${name}`,
    mentionsFound: (n: number) => (n === 1 ? "1 unlinked mention." : `${n} unlinked mentions.`),
    link: "Link",
    linkLabel: (page: string) => `Link the mention in ${page}`,
    linked: (page: string) => `Linked in ${page}.`,
    linkChanged: (page: string) => `${page} changed; nothing was written. Try again.`,
    linkGone: (page: string) => `The mention in ${page} is no longer there.`,
    linkFailed: (page: string) => `Could not write ${page}.`,
  },

  /**
   * Notifications (ADR-0018): the bell, its list, and the text of each event. An event names pages, folders,
   * workspaces and the agent only; never page text, the task or what the agent wrote.
   */
  notifications: {
    bell: "Notifications",
    bellUnread: (n: number) => `Notifications, ${n.toLocaleString()} unread`,
    heading: "Notifications",
    empty: "Nothing yet. Finished agent runs, transfers, imports and save conflicts show here.",
    markAllRead: "Mark all read",
    clear: "Clear",
    unread: "Unread",
    /** "Plan", "Plan and 1 more page", "Plan and 4 more pages". */
    pages: (first: string, more: number) => (more === 0 ? first : `${first} and ${plural(more, "more page", "more pages")}`),
    agentReview: "Changes ready for review",
    agentFinished: "The answer is ready",
    agentFailed: (reason: string) => `The run failed: ${reason}`,
    failures: {
      notSignedIn: (agent: string) => `${agent} is not signed in`,
      billing: (agent: string) => `${agent} needs a paid plan or credit`,
      rateLimit: (agent: string) => `${agent} hit its usage limit`,
      modelNotFound: (agent: string) => `${agent} does not know that model`,
      error: (agent: string) => `${agent} stopped with an error`,
    },
    agentLimitTime: "The run stopped at its time limit",
    agentLimitBudget: "The run stopped at its spending limit",
    agentLimitReview: "its work so far can be reviewed",
    transferDone: (mode: "copy" | "move", where: string) => (mode === "copy" ? `Copied to ${where}` : `Moved to ${where}`),
    transferFailed: (mode: "copy" | "move", where: string) => `The ${mode} to ${where} did not finish`,
    privateSpace: "the Private Space",
    importDone: "Import complete",
    importFailed: "Import finished with errors",
    importBody: (pages: number, folder: string) => `${plural(pages, "page")} in ${folder}`,
    saveConflict: (page: string) => `${page} changed elsewhere while you were editing it`,
    saveConflictBody: "Choose which version to keep.",
    /** A new desktop version is out (ADR-0022). */
    update: (version: string) => `Thoth ${version} is out`,
    updateBody: "Open to download it, read what is new, or skip it.",
    /** A connected app saved or forgot memories without review (ADR-0052): "Claude Code saved 3 memories". */
    memories: (app: string, saved: number, forgot: number) =>
      saved > 0 && forgot > 0
        ? `${app} saved ${plural(saved, "memory", "memories")} and forgot ${forgot.toLocaleString()}`
        : forgot > 0
          ? `${app} forgot ${plural(forgot, "memory", "memories")}`
          : `${app} saved ${plural(saved, "memory", "memories")}`,
    memoriesBody: "Open to see them, or undo.",
    /** Backups are on and the last good one is old (ADR-0059). */
    backupStale: (space: string, days: number) => `Your last backup of ${space} was ${plural(days, "day")} ago.`,
    backupStaleBody: "Open Settings → Backups to back up now.",
    /** A connected app's changes, written without review as the user chose (ADR-0071). */
    appChanged: (app: string) => `${app} changed your notes`,
    /** System notifications only, for what waits on a card (ADR-0018). */
    appAsks: {
      read: (app: string) => `${app} asks to read your notes`,
      propose: (app: string) => `${app} asks to propose changes`,
      folder: (space: string) => `Agents ask which folder to use for memory in ${space}`,
    },
    appAsksBody: "Open Thoth to answer.",
    appProposes: (app: string) => `${app} proposes changes`,
  },

  /** Favorites (ADR-0027): starred pages, at the top of the sidebar. */
  /** Download as Markdown: a page's text as one .md file. */
  download: {
    button: "Download as Markdown",
    menu: "Download as Markdown…",
    saved: (name: string) => `Saved ${name}`,
    failed: (detail: string) => `Could not download: ${detail}`,
  },

  favorites: {
    section: "Favorites",
    list: "Favorites",
    /** The star in a page's header: one name, its state is `aria-pressed`. */
    button: "Favorite",
    add: "Add to Favorites",
    remove: "Remove from Favorites",
    added: (title: string) => `${title} added to Favorites`,
    removed: (title: string) => `${title} removed from Favorites`,
    menu: (title: string) => `Favorite: ${title}`,
    openNewTab: "Open in new tab",
    moveUp: "Move up",
    moveDown: "Move down",
    moved: (title: string, position: number, total: number) => `${title} moved to position ${position} of ${total}`,
    /** A workspace favorite whose server is signed out or not loaded yet: it stays, and opening it says why. */
    unavailable: "Not available right now",
    /** A starred folder (2026-12-15): its row's menu shows it in the sidebar, and its name says it is a folder. */
    showInSidebar: "Show in sidebar",
    folderName: (title: string) => `${title}, folder`,
    /** A starred folder that is not there now; it stays until it is back or removed. */
    missing: "Not found",
    missingFolder: "Folder not found",
    missingSaid: (title: string) => `${title} is not in this Private Space now. Remove it from Favorites, or put the folder back.`,
    full: (max: number) => `Favorites can hold ${max} of these. Remove one to add another.`,
    failed: (reason: string) => `Could not change Favorites: ${reason}`,
  },
  tabs: {
    list: "Open pages",
    new: "New tab",
    /** The button in a tab. It does not repeat the page name: the name is its description, so a search for the page finds one thing. */
    close: "Close tab",
    blank: "New tab",
    settings: "Settings",
    untitled: "Untitled",
    loading: "Loading…",
    /** The tab's menu (right click, the Menu key or Shift+F10) and what it says after a move (ADR-0019). */
    menu: (label: string) => `Tab: ${label}`,
    moveLeft: "Move tab left",
    moveRight: "Move tab right",
    moveToWindow: "Move tab to new window",
    movedTo: (label: string, position: number, total: number) => `${label} moved to position ${position} of ${total}`,
    movedToWindow: (label: string) => `${label} moved to a new window`,
    /** Shown on a tab dragged far enough out of the bar (desktop). */
    releaseForWindow: "Release to open in a new window",
    /** Pinned tabs (ADR-0027). */
    pin: "Pin tab",
    unpin: "Unpin tab",
    closeOthers: "Close other tabs",
    /** A pinned tab shows its first letters; this is its name for a screen reader. */
    pinnedName: (label: string) => `${label}, pinned`,
    pinnedSaid: (label: string) => `${label} pinned`,
    unpinnedSaid: (label: string) => `${label} unpinned`,
    /** Cmd/Ctrl+W, Delete or a middle-click on a pinned tab: it stays. */
    pinnedNoClose: "Pinned tab: unpin it to close it",
    /** Split view (ADR-0030): two panes side by side. */
    splitRight: "Split right",
    moveToOtherPane: "Move to other pane",
    /** The tab lists' names while there are two panes. */
    listLeft: "Open pages, left",
    listRight: "Open pages, right",
    /** On a tab dragged over the other pane. */
    dropHere: "Release to move to this pane",
    dropSplit: "Release to split right",
    /** A page dragged from the sidebar onto a tab bar, or onto the page area (0.12.4). */
    dropOpenNewTab: "Open in new tab",
    dropOpenHere: "Open here",
    movedToPane: (label: string, right: boolean) => `${label} moved to the ${right ? "right" : "left"} pane`,
    resizePanes: "Resize panes",
    resizePanesHint: "Drag, or use the arrow keys. Enter or a double-click makes them equal.",
  },

  /** Copy and move pages between spaces (ADR-0006, ADR-0009): the transfer dialog, its preview and its result. */
  transfer: {
    // Entry points.
    select: "Select pages",
    selectDone: "Done selecting",
    selectPage: (title: string) => `Select ${title}`,
    selected: (n: number) => `${n} selected`,
    copyTo: "Copy to workspace…",
    moveTo: "Move to workspace…",
    copyHere: "Copy to Private Space…",
    moveHere: "Move to Private Space…",
    transfers: "Transfers",
    noWorkspaces: "Add a server and sign in to a workspace first (Settings → Servers).",
    copyToOther: "Copy to another workspace…",
    toOther: "Copy or move to another workspace…",
    moveToOther: "Move to another workspace…",
    noOtherWorkspaces: "There is no other workspace you can add pages to. Join one, or sign in to another server, first.",

    // Dialog titles.
    titleTo: (mode: "copy" | "move", n: number) => `${mode === "copy" ? "Copy" : "Move"} ${n === 1 ? "1 page" : `${n} pages`} to a workspace`,
    titleFrom: (mode: "copy" | "move", title: string) => `${mode === "copy" ? "Copy" : "Move"} “${title}” to your Private Space`,
    titleBetween: (mode: "copy" | "move", title: string) => `${mode === "copy" ? "Copy" : "Move"} “${title}” to another workspace`,

    // Destination.
    destination: "Destination",
    workspace: "Workspace",
    chooseWorkspace: "Choose a workspace",
    parent: "Put the pages",
    topLevel: "At the top level",
    under: (title: string) => `Inside “${title}”`,
    folder: "Put the pages",
    folderHint: "A page that was moved out of this Private Space goes back where it was, if that place is free.",
    mode: "What happens to the original",
    copy: { title: "Copy", hint: "The original stays where it is. The copy gets its own identity." },
    moveToWs: { title: "Move", hint: "The original is deleted from your Private Space after the workspace has confirmed every page. A page you edit in the meantime is kept." },
    moveFromWs: { title: "Move", hint: "The page is deleted from the workspace after it is safely in your Private Space. If someone edits it in the meantime, it stays in the workspace." },
    moveBetween: { title: "Move", hint: "The pages are deleted from this workspace after the other workspace has confirmed every one. A page someone edits in the meantime stays here too." },
    attachments: "Include attachments the pages link to",

    // Preview.
    checking: "Checking what this transfer would do…",
    whoCanSee: "Who can see it",
    visibleTo: (n: number) => (n === 1 ? "Only you, the only member of this workspace." : `Everyone in this workspace (${n} members) can see these pages.`),
    membersHidden: (n: number) => `${n} members can see these pages. This server does not list them.`,
    roles: { owner: "owner", manager: "manager", editor: "editor", viewer: "viewer" },
    you: (role: string) => `Your role: ${role}`,
    pagesHeading: "Pages",
    attachmentsHeading: (n: number) => (n === 1 ? "1 attachment is uploaded" : `${n} attachments are uploaded`),
    attachmentsCopied: (n: number) => (n === 1 ? "1 attachment is copied with them" : `${n} attachments are copied with them`),
    fromWorkspace: (name: string) => `From ${name}`,
    linksHeading: "Links",
    links: {
      included: "point to pages or files in this transfer and are updated",
      already_at_destination: "point to pages already in the workspace and are updated",
      left_at_source: "point to pages that stay behind; they keep their target",
      external: "are web links and stay as they are",
      unresolved: "point to nothing that exists; they are kept as written",
    },
    linksIn: "From the workspace's point of view",
    flaggedTitle: "Links that will not work at the destination",
    details: "Details: members, pages and links",
    noLinks: "These pages have no links.",
    nothingLeaves: "Nothing has left this computer yet.",
    nothingLeavesFrom: "Nothing has been written to your Private Space yet.",
    nothingLeavesBetween: (name: string) => `Nothing has been written to ${name} yet.`,

    // Problems (block the transfer).
    problems: {
      server_unknown: "This server is no longer in your list.",
      unreachable: (detail: string) => `The server could not be reached. ${detail}`,
      signed_out: "You are signed out of this server. Sign in again in Settings → Servers.",
      incompatible: "This server speaks a different version of the workspace protocol.",
      no_transfers: "This server does not accept transfers, so copying and moving pages is turned off for it.",
      workspace_not_found: "The workspace no longer exists, or you are no longer a member.",
      forbidden: (role: string) => `You are a ${role} in this workspace, which does not allow this.`,
      export_restricted: "This workspace does not allow copying or moving its pages out. Its owner turned on an export restriction, and the server enforces it.",
      not_editable: (path: string) => `${path} is not UTF-8 text, so it cannot be given the stable ID a transfer needs.`,
      malformed_frontmatter: (path: string) => `${path} has frontmatter Thoth cannot read safely, so it cannot be given the stable ID a transfer needs.`,
      page_too_large: (path: string, size: string, limit: string) => `${path} is ${size}; this server accepts pages up to ${limit}.`,
      too_large_total: (size: string, limit: string) => `Together these pages are ${size}, more than ${limit} can be sent at once. Select fewer.`,
      quota: (limit: number, current: number, adding: number) => `The workspace holds ${current} of at most ${limit} pages, so ${adding} more do not fit.`,
      bad_folder: "That is not a valid folder in your Private Space.",
      nothing_selected: "Select at least one page.",
      same_workspace: "The pages are already in this workspace. Choose another one.",
      source_workspace_not_found: "The workspace these pages are in no longer exists, or you are no longer a member.",
      source_forbidden: (role: string) => `You are a ${role} in the workspace these pages are in, so you can copy them but not move them.`,
      page_gone: "A selected page was deleted in the meantime.",
    },

    // Warnings (do not block).
    warnings: {
      unresolved_links: (n: number) => `${n === 1 ? "1 link points" : `${n} links point`} to nothing that exists. ${n === 1 ? "It is" : "They are"} kept exactly as written.`,
      left_at_source: (n: number) => `${n === 1 ? "1 link points" : `${n} links point`} to pages that are not part of this transfer, so ${n === 1 ? "it" : "they"} will not open at the destination.`,
      attachments_unsupported: (n: number) => `This server does not take attachments, so ${n === 1 ? "1 linked file stays" : `${n} linked files stay`} behind.`,
      attachment_too_large: (path: string, size: string, limit: string) => `${path} is ${size}, over this server's ${limit} limit for one file. It stays behind.`,
      attachments_stay_in_workspace: (n: number) => `${n === 1 ? "1 linked file stays" : `${n} linked files stay`} in the workspace; Workspace → Private transfers bring pages only.`,
      quota_near: (limit: number, current: number, adding: number) => `After this the workspace holds ${current + adding} of at most ${limit} pages.`,
    },

    // Actions.
    cancel: "Cancel",
    startCopy: "Copy",
    startMove: "Move",
    close: "Close",
    retry: "Try again",
    stop: "Stop and undo",
    dismiss: "Dismiss",
    openResult: "Open",

    // Progress.
    working: "Transferring…",
    states: {
      plan: "Planning",
      validate: "Checking permissions and limits",
      stage: "Preparing at the destination",
      transfer: "Sending",
      verify: "Verifying",
      commit_destination: "Saving at the destination",
      finalize_source: "Removing the originals",
      done: "Done",
      destination_committed_source_cleanup_pending: "Done, originals kept",
      failed: "Not transferred",
      aborted: "Stopped",
    },
    progressLabel: "Transfer progress",

    // Results.
    resultDone: (mode: "copy" | "move", n: number, where: string) => `${n === 1 ? "1 page was" : `${n} pages were`} ${mode === "copy" ? "copied" : "moved"} to ${where}. Every page was checked at the destination.`,
    resultPending: (moved: number, kept: number, where: string) =>
      `${moved === 1 ? "1 page is" : `${moved} pages are`} now in ${where}, but the move is not finished: ${kept === 1 ? "1 original was" : `${kept} originals were`} kept because ${kept === 1 ? "it was" : "they were"} changed after the transfer started. Nothing was lost. Compare the two versions, then delete the one you do not need.`,
    resultFailed: (detail: string) => `Nothing was transferred, and the originals are unchanged. ${detail}`,
    resultAborted: "The transfer was stopped and undone. Nothing changed at the destination, and the originals are unchanged.",
    resultInterrupted: (detail: string) => `The transfer was interrupted: ${detail} Your originals are safe. Try again, or stop and undo.`,
    keptItems: "Originals kept",
    keptReason: {
      source_changed: "edited after the transfer started",
      source_moved: "moved after the transfer started",
      revision_conflict: "edited in the workspace after the transfer started",
      hash_mismatch: "could not be verified at the destination",
      kept_with_others: "kept because another page of this move could not be verified",
    } as Record<string, string>,
    keptOther: "kept for safety",
    conflictCopies: (n: number) => `${n === 1 ? "1 page" : `${n} pages`} already existed here with other changes, so ${n === 1 ? "it was" : "they were"} saved next to the original as a conflict copy.`,
    privateSpace: "your Private Space",

    // Startup recovery and the transfers list.
    recoveredTitle: "Unfinished transfers",
    recoveredCompleted: (n: number) => `${n === 1 ? "1 transfer" : `${n} transfers`} that was interrupted when Thoth last closed ${n === 1 ? "has" : "have"} been finished.`,
    recoveredRolledBack: (n: number) => `${n === 1 ? "1 transfer" : `${n} transfers`} that was interrupted before ${n === 1 ? "it was" : "they were"} saved at the destination ${n === 1 ? "was" : "were"} undone. The originals are unchanged.`,
    recoveredWaiting: (n: number) => `${n === 1 ? "1 transfer" : `${n} transfers`} could not be settled because the server is not reachable. Thoth will try again next time.`,
    pendingList: "Moves with originals kept",
    pendingItem: (n: number, where: string) => `${n === 1 ? "1 original" : `${n} originals`} kept · ${where}`,
  },
  /** Send feedback (ADR-0033): one dialog in the desktop app and the web client. */
  feedback: {
    title: "Send feedback",
    open: "Send feedback…",
    intro: "Tell us about a problem, an idea or a question.",
    kind: "What is it about?",
    kinds: { problem: "A problem", idea: "An idea", question: "A question" },
    message: "Your message",
    messageHint: (max: number) => `Up to ${max.toLocaleString()} characters.`,
    email: "Your email (optional)",
    emailHint: "Only if you would like an answer.",
    include: "Include the app version and system",
    includeHint: "This is exactly what is added:",
    privacy: "Only what you type here is sent, and the details above if you leave them on. Never your pages, their titles or file names.",
    /** `privacy` where the app log can be included (the desktop app). */
    privacyLog: "Only what you type here is sent, the details above if you leave them on, and, if you include it, the app log shown above. Your pages themselves are never sent.",
    includeLog: "Include recent app log",
    logHint: "This is everything that will be sent. File paths, links and email addresses are removed; check that nothing private is left.",
    logLoading: "Reading the app log…",
    noLog: "No log yet.",
    logFailed: "The app log could not be read. You can still send your message without it.",
    logRefused: "This server doesn't accept the app log yet. Untick “Include recent app log” and send again.",
    sendingTo: (server: string) => `Sent to ${server}.`,
    send: "Send",
    sending: "Sending…",
    cancel: "Cancel",
    close: "Close",
    sent: "Thank you. Your message was sent.",
    errors: {
      kind: "Choose what it is about.",
      message: "Write a message.",
      messageLong: (max: number) => `Keep it to ${max.toLocaleString()} characters.`,
      email: "Check the email address, or leave it empty.",
    },
    busy: "Too many messages for now. Wait a few minutes, or write to us by email.",
    failed: (reason: string) => `It could not be sent: ${reason}`,
    looking: "Finding where to send it…",
    noServer: "No server here can take feedback right now. Add the demo server in Settings → Servers, or write to us by email.",
    orEmail: "Or write to us by email",
    copyEmail: "Copy address",
    copied: "Copied.",
  },

  web: {
    loading: "Loading…",
    signInTitle: "Sign in to Thoth",
    signInLead: "Write and share pages in a workspace on the Thoth demo server.",
    signInWith: (provider: string) => `Sign in with ${provider}`,
    signingIn: "Signing in…",
    noProviders: "This server does not offer sign-in from the browser.",
    signInFailed: {
      access_denied: "Sign-in was cancelled, or the server is not accepting new accounts right now.",
      state: "This sign-in did not start here, or it took too long. Please try again.",
      exchange: "The server did not accept the sign-in. Please try again.",
      generic: "Sign-in did not finish. Please try again.",
    },
    unreachable: "Could not reach the Thoth server. Check your connection and try again.",
    tryAgain: "Try again",
    signOut: "Sign out",
    privacy: "Privacy",
    cookieSettings: "Cookie settings",
    knownAs: ", known as",
    signingOut: "Signing out…",
    signedInAs: (name: string) => `Signed in as ${name}`,
    caution: "A free demo for trying Thoth, with limits. Accounts unused for 90 days are deleted, and the demo may be reset, so keep a copy of anything important.",
    limitsTitle: "This server has limits:",
    workspaces: "Workspaces",
    noWorkspaces: "You are not in any workspace yet.",
    search: "Search",
    searchLabel: (workspace: string) => `Search ${workspace}`,
    searchPlaceholder: "Search pages",
    searchNone: "No pages match.",
    searchHint: "Type to search this workspace.",
    language: "Language",
    sessionEnded: "You were signed out. Signing in again leaves this page, so copy any text you have not saved first.",
    signInAgain: "Sign in again",
    sidebar: "Sidebar",
    pages: "Pages",
    /** The Settings tab of the web client. */
    settingsView: {
      title: "Settings",
      account: "Account",
      appearance: "Appearance",
      themeHint: "Light, dark, or the same as your system.",
      languageHint: "The language of menus and labels.",
      keyboard: "Keyboard",
      keyboardNote: "Every command can be reached with the keyboard. Browsers keep some keys, so the web version uses other keys there, and the list says which.",
      showShortcuts: "Show keyboard shortcuts",
      feedback: "Help and feedback",
      feedbackNote: "Found a problem, have an idea or a question? Send it to this server's team. Only what you type is sent, and the browser details if you leave them on.",
    },
  },
  /** The Board (ADR-0056): sticky notes for pages, string for links, an Overview and the user's own boards. */
  board: {
    title: "Board",
    overview: "Overview",
    newBoard: "New board",
    newBoardName: "Board name",
    newBoardPlaceholder: "OCR research",
    addNote: "Add note",
    linkTo: "Link to…",
    pin: "Pin to board",
    unpin: "Remove from board",
    /** Said after Remove from board: only the note goes, never the page. */
    removed: (title: string) => `Removed “${title}” from the board. The page stays.`,
    /** The hint line at the bottom left of the canvas, while nothing else is said there. */
    hint: (link: boolean): string => (link ? "Drag a note to move it. Drag its pin onto another note to link them." : "Drag a note to move it."),
    open: "Open",
    openNewTab: "Open in new tab",
    reveal: "Reveal in sidebar",
    listView: "List view",
    zoom: "Zoom",
    zoomIn: "Zoom in",
    zoomOut: "Zoom out",
    zoomFit: "Zoom to fit",
    zoomPercent: (percent: number) => `${percent}%`,
    allTags: "All tags",
    allFolders: "All folders",
    missing: "Missing note",
    /** A faded note: linked to the board, not pinned yet. */
    suggested: "Suggested",
    empty: "No notes yet. Add a note to start this board.",
    emptyOverview: "No pages yet.",
    instructions: "Tab moves between notes. Space selects a note and Escape clears the selection. Enter opens a note; arrow keys move the selected one, Shift for larger steps. Choosing a faded suggestion pins it. The context menu key or Shift+F10 shows more. Plus, minus and 0 zoom.",
    /** A note button's name: what it shows (title, first line, tags, WCAG 2.5.3), then how many pages it links with. */
    noteLabel: (title: string, excerpt: string, tags: readonly string[], links: number, state: "pinned" | "suggested" | "missing" | "free") =>
      state === "missing" ? `${title}, missing note` : [title, ...(excerpt ? [excerpt] : []), ...(tags.length ? [tags.map((t) => `#${t}`).join(" ")] : []), plural(links, "link"), ...(state === "suggested" ? ["suggested"] : [])].join(", "),
    menu: (title: string) => `Note: ${title}`,
    linksOf: (title: string) => `Links of ${title}`,
    linked: "Linked.",
    linkChanged: "The page changed; nothing was written.",
    linkGone: "That page is gone.",
    undoLinkEdited: "The link line was edited, so it was left in place.",
    /** "Link to…": the dialog's title, its filter box, and when no note matches. */
    linkToTitle: (title: string) => `Link ${title} to…`,
    linkFilter: "Find a note on this board",
    linkNone: "No other note matches.",
    linkFailed: "Couldn’t add the link.",
    /** A string dropped where no other note shows: on paper, a card, a toast or the zoom bar. */
    nothingToLink: "Nothing to link here.",
    /** Add note on a filtered board, when the filter would hide the new note. */
    filterOff: "The filter is off, so the new note shows.",
    /** The tab's header (Task 8): the board switcher, filters, dialogs and what a board that cannot be shown says. */
    switcher: "Board",
    filterTag: "Tag",
    filterFolder: "Folder",
    /** The search field at the top of the open tag and folder filters. */
    searchTags: "Search tags",
    searchFolders: "Search folders",
    noMatch: "No matches",
    create: "Create",
    cancel: "Cancel",
    addNoteFilter: "Find a page",
    addNoteNone: "No page matches.",
    gone: "This board is gone. It may have been moved or deleted.",
    invalid: "This board can’t be read, so Thoth leaves it as it is.",
    saveFailed: "Couldn’t save the board; it was read again.",
    fromPage: "Board from this page",
    openCommand: "Open Board",
    addNoteList: "Pages not on this board",
    deleteBoard: (trash: string) => `This board moves to the ${trash}. The pages on it stay. You can put it back from there.`,
    alsoOnBoard: "Also on this board",
    /** The Overview's Sky (ADR-0066): every page a star, nearer the Moon the more recently it was edited. */
    sky: {
      /** The Overview's view switch. */
      views: "Overview view",
      sky: "Sky",
      notes: "Notes",
      list: "List",
      instructions:
        "Each page is a star. Pages edited recently sit near the Moon, and each folder is a constellation. Tab to the stars, use the arrow keys to move between them, Space or a click to select one, Enter or a second click to open, Cmd or Ctrl+Enter for a new tab, Escape to clear the selection. Press / to search. Plus and minus zoom, 0 shows everything. The List view lists every page.",
      search: "Find a page",
      searchPlaceholder: "Find a page (/)",
      results: "Pages found",
      noMatch: "No page matches.",
      levels: "Zoom level",
      /** Not "Sky": the view switch beside it has a "Sky" button. */
      level: { sky: "Whole sky", stars: "Stars", scrolls: "Tablets" },
      /** The time rings' names, lettered along each ring. */
      rings: { today: "Today", week: "A week ago", month: "A month ago", quarter: "Three months ago", year: "A year ago", older: "Older" },
      phases: ["New Moon", "Waxing crescent", "First quarter", "Waxing gibbous", "Full Moon", "Waning gibbous", "Last quarter", "Waning crescent"],
      /** Today's day of the lunar month (`age`: days since the new Moon), after the phase under the Moon. */
      moonDay: (age: number, _waxing: boolean) => `day ${Math.min(29, Math.floor(age) + 1)}`,
      pages: (n: number) => plural(n, "page"),
      links: (n: number) => plural(n, "link"),
      /** The constellation of the pages at the top of the Space (in no folder). */
      top: "Top level",
      ago: (unit: "today" | "yesterday" | "days" | "months" | "years", n: number) =>
        unit === "today" ? "today" : unit === "yesterday" ? "yesterday" : `${plural(n, unit === "days" ? "day" : unit === "months" ? "month" : "year")} ago`,
      edited: (ago: string) => `Edited ${ago}`,
      /** A star's name: what its star or scroll shows (title, first line, tags, links, WCAG 2.5.3), then when it was edited. */
      starLabel: (title: string, excerpt: string, tags: readonly string[], links: number, ago: string) =>
        [title, ...(excerpt ? [excerpt] : []), ...(tags.length ? [tags.map((t) => `#${t}`).join(" ")] : []), plural(links, "link"), `edited ${ago}`].join(", "),
      linkedWith: "Linked with",
      andMore: (n: number) => `and ${n.toLocaleString()} more`,
      cardHint: "Click again or press Enter to open.",
      open: "Open",
      folderHint: "Click to fly there.",
      mostLinked: "Most linked",
      /** The line under the sky: how to read it. */
      legend: "Today is at the Moon. The further out a star, the longer since you touched it.",
      /** For screen readers, when the pages in view are more than get a button. */
      capped: (buttons: number, inView: number) => `${inView.toLocaleString()} pages and memories in view, ${buttons.toLocaleString()} have buttons, the most linked first. Search or the List view reaches every page.`,
      /** A click, Space or search selected a page or memory and the Sky flies there. */
      selected: (title: string) => `${title} selected. Press Enter or click again to open.`,
      /** The page being opened was deleted or renamed since it was selected. */
      gone: (title: string) => `${title} is no longer here, not opened`,
      filterDate: "Edited",
      date: { any: "Any time", today: "Edited today", week: "This week", month: "This month", year: "This year", older: "Older than a year" },
      emptyFiltered: "No page matches the filters.",
    },
    /** The Memory layer of the Overview (spec 2026-11-25 §3). */
    memory: {
      kind: { profile: "Profile", preference: "Preference", work: "Work", people: "People", reference: "Reference", note: "Note" },
      /** A memory card's name: kind, title, agent, age, and when it is replaced, ended or past its check age. */
      cardLabel: (kind: string, title: string, agent: string, days: number, stale: boolean, past?: "replaced" | "ended") =>
        [`${kind} memory: ${title}`, `from ${agent}`, days < 1 ? "today" : days === 1 ? "1 day old" : `${days.toLocaleString()} days old`, ...(past ? [past] : stale ? ["older than its check age"] : [])].join(", "),
      stated: "Stated",
      check: "Check",
      replaced: "Replaced",
      ended: "Ended",
      /** A dotted string: a page a memory names without linking it. */
      mentions: (memory: string, page: string) => `${memory} mentions ${page}, not linked`,
      link: "Link",
      linkMention: (page: string) => `Link ${page}`,
      badge: (agent: string, count: number) => `${agent}, ${plural(count, "memory", "memories")}`,
      others: "Others",
      showAgent: (agent: string) => `Show only memories from ${agent}`,
      allAgents: "All agents",
      area: (area: string, count: number) => `${area} · ${plural(count, "memory", "memories")}`,
      turnIntoPage: "Turn into a page",
      turnIntoPageOf: (area: string) => `Turn into a page: ${area}`,
      group: "Memories",
      groupOf: (kind: string) => `${kind} memories`,
      mentionsOf: (title: string) => `Pages ${title} mentions`,
      saved: (agent: string, title: string) => `${agent} saved a memory: ${title}`,
      savedMany: (count: number) => `Agents saved ${plural(count, "memory", "memories")}`,
      updated: (agent: string, title: string) => `${agent} updated a memory: ${title}`,
      forgot: (agent: string, title: string) => `${agent} forgot a memory: ${title}`,
      undo: "Undo",
      undone: (title: string) => `Undone: ${title} is in the Trash.`,
      undoFailed: (message: string) => `Could not undo: ${message}`,
      /** Link on a dotted string: the memory no longer has those words. */
      mentionGone: "That memory no longer mentions it; nothing was written.",
      /** The page "Turn into a page" makes: its two headings, and what the status says. */
      inMyWords: "In my words",
      fromMemories: "From memories",
      turnedIntoPage: (page: string) => `Made ${page}: write it in your own words.`,
      turnFailed: (message: string) => `Could not make the page: ${message}`,
    },
  },
  /** Page templates (ADR-0060): the picker. */
  templates: {
    title: "Choose a template",
    filter: "Find a template",
    yours: "Your templates",
    starters: "Thoth's starter templates",
    hide: "Hide starter templates",
    show: "Show Thoth's starter templates",
    edit: (name: string) => `Edit ${name}`,
    none: "No templates match.",
    empty: "No templates yet. Add a page to the Templates folder, or show Thoth's starters.",
    use: (name: string) => `Use ${name}`,
    /** Under the list; the keys are shown, not read (the combobox says how it works). */
    keys: "↑ ↓ to move · Enter to use · Esc to close",
  },
  /** The first open of a Private Space with no index yet (0.19.0): its pages, read only, until the index is ready. */
  gettingReady: {
    progress: (pages: number, percent: number) => `Getting your ${plural(pages, "page")} ready… ${percent}%`,
    /** Before there is a count: another window of this Private Space is getting it ready first. */
    waiting: "Getting your pages ready…",
    /** A toast for what waits until the index is ready (search, a new page). */
    busy: "Thoth is getting your pages ready. This works in a moment.",
  },
};

export type Strings = typeof en;
export type EditorStrings = Strings["editor"];
