/**
 * App-wide session handed to every feature. Owned by the shell (`src/app`);
 * features read it through `useSession()` and never construct ports themselves.
 */
import { createContext, useContext } from "react";
import type { Vault } from "@thoth/local-store";
import type { Platform, VaultConnection } from "@thoth/platform";
import type { ImportService } from "../features/import/service.ts";
import type { OpenImportSource } from "../features/import/open-source.ts";
import type { ServerDirectory, WorkspacePageRef } from "@thoth/app-ui/workspace/directory.ts";
import type { TransferService } from "../features/transfer/service.ts";
import type { AgentsService } from "../features/agents/service.ts";
import type { AssistantController } from "../features/mascot/controller.ts";
import type { StarterServer } from "@thoth/app-ui/workspace/starter.ts";
import type { OpenOptions } from "@thoth/app-ui/tabs/model.ts";
import type { TabsController } from "@thoth/app-ui/tabs/useTabs.ts";
import type { Space } from "./tabs-store.ts";
import type { NotificationCenter, NotificationTarget, SystemNotifier } from "@thoth/app-ui/notifications/core.ts";
import type { NotificationPrefsStore } from "../features/notifications/prefs.ts";
import type { UpdateService } from "../features/updates/service.ts";
import type { RecentStore } from "@thoth/app-ui/home/recent.ts";

/** Tunables that tests (and later settings) override. */
export interface AppOptions {
  /** Idle time before an edited page is saved. 0 disables autosave. */
  autosaveMs: number;
  /** Quiet period that coalesces watcher events into one reconcile. */
  reconcileDebounceMs: number;
  /** Connects the import wizard to a source. Defaults to the marked function in `features/import/open-source.ts`. */
  openImportSource: OpenImportSource;
  now: () => Date;
  /** Change-feed polling interval for open workspaces (only while the window is visible). 0 disables polling. */
  pollMs: number;
  /** Suggested in Settings → Servers until added; null suggests nothing. */
  starterServer: StarterServer | null;
  /** Shows system notifications (ADR-0018): the notification plugin in the desktop app, nothing elsewhere. */
  notifier: SystemNotifier;
  /** How long the mascot's message after a run stays up. */
  messageMs: number;
  /** A window that answered a close request and was not closed this long after unlocks itself (ADR-0019). */
  closeSafetyMs: number;
  /** Open the Private Space of the last session at launch (ADR-0029, 2026-11-20); tests of the picker turn it off. */
  reopenLast?: boolean;
  /** The update notice (ADR-0022): time from the start to its first check, and between checks after that. */
  updateDelayMs: number;
  updateIntervalMs: number;
  /** Backups (ADR-0059): time from the start to the first daily check, and between checks after that. */
  backupDelayMs: number;
  backupIntervalMs: number;
}

/** What writing a window's edits before it closes found: `pages` names the pages that could not be saved. */
export interface CloseFlush {
  saved: boolean;
  pages: string[];
}

export interface Session {
  platform: Platform;
  connection: VaultConnection;
  vault: Vault;
  options: AppOptions;
  importService: ImportService;
  /** Bumped after any change to the index (save, reconcile, import) so views re-query. */
  revision: number;
  /**
   * The paths the latest `revision` changed (added, updated or removed), or null when it could be anything (a rescan,
   * an import). A view that only cares about some files can skip a re-read when none of these is one of them.
   */
  changedPaths?: readonly string[] | null;
  /**
   * Call after mutating the vault outside the shell (e.g. an import) to refresh views. `changed` names the only paths
   * touched, so an index that already has them (a save reindexes itself) is not checked against the whole vault again.
   */
  refresh(changed?: readonly string[]): Promise<void>;
  /** Opens a page in the current tab, or in a new one (`newTab`: Cmd/Ctrl+click, middle-click, Cmd/Ctrl+Enter). */
  openPage(path: string, options?: OpenOptions): void;
  /** Opens Settings as a tab (one only), optionally scrolled to a section. */
  openSettings(section?: "servers" | "agents" | "import" | "today" | "modules" | "backup"): void;
  /** The window's tabs (ADR-0016 rule 5): those of the space it shows. A tab of another space opens in that space. */
  tabs: TabsController;
  /** What the window shows (O5): its Private Space (null) or a workspace. The sidebar's tree and the tabs are its. */
  space: Space;
  /**
   * Shows another space: its tree and its own tabs replace this space's, in one render, after the edits on screen are
   * written. False when an edit could not be written: nothing changes.
   */
  switchSpace(next: Space): Promise<boolean>;
  /** Workspace servers: the host holds the credentials; this is the app's view of them. */
  servers: ServerDirectory;
  /** Opens a page of a workspace on a server, in the current tab or a new one. */
  openWorkspacePage(ref: WorkspacePageRef, options?: OpenOptions): void;
  /** Copy and move between this Private Space and workspaces (ADR-0006). */
  transfers: TransferService;
  /** The agent runs (ADR-0007); null where the host cannot run agent CLIs. */
  agents: AgentsService | null;
  /** The mascot and its prompt bubble; null where there are no agents. */
  assistant: AssistantController | null;
  /** Opens the mascot's prompt bubble; `selection` (vault paths) becomes the next task's context. */
  askAssistant(selection?: string[]): void;
  /** Opens the session tab of the current run (its transcript, answer, review and result); nothing without a run. */
  openAgentReview(): void;
  /** Opens the session tab of run `id`: its conversation's tab (one tab per conversation: an open one is brought forward). */
  openAgentRun(id: string): void;
  /**
   * True while this window is the only one on its Private Space (ADR-0019 rule 5). A run waiting for review that this
   * window does not run may then be reopened here; with other windows open it may be theirs, so it is shown read-only.
   */
  alone: boolean;
  /**
   * Expands a folder in the sidebar and opens its first page (e.g. "Open imported folder"); with `openFirstPage: false`
   * it only expands it (a breadcrumb: the open page stays). With `keepCurrent` (a notification) the first page goes to
   * its tab, or opens in a new one, instead of replacing the current tab's page. With `focus` (a favorite folder) the
   * Private Space's section unfolds too and the folder's row takes focus.
   */
  openFolder(path: string, options?: { openFirstPage?: boolean; keepCurrent?: boolean; focus?: boolean }): void;
  reveal: { path: string; nonce: number; focus?: boolean } | null;
  /** The open page registers how to write its pending edits, and `name`s itself for "could not be saved"; returns the unregister function. `left`: the key of a page already left, that only closing the window or moving its file waits for. */
  registerFlush(flush: () => Promise<boolean>, name?: string, left?: string): () => void;
  /** Writes every pending edit (with `moving`, a page or folder, also waits for the last save of pages already left: 5 seconds for one there, a second for another). False when something (a conflict, an error, a save there that doesn't end) still needs the user. */
  flushAll(moving?: string): Promise<boolean>;
  /** Asks the current leave guards, then writes pending edits. False keeps the current screen open. */
  flushToLeave(): Promise<boolean>;
  /**
   * A screen that asks before it is left (an import that runs): `ask` runs before a tab change, a switch of Private
   * Space or the window's close, and false keeps everything where it is. Returns the unregister function.
   */
  registerLeave(ask: () => Promise<boolean>): () => void;
  /** The pages opened last in this Private Space (ADR-0029), for a new tab. */
  recent: RecentStore;
  /** The notification list of this window (ADR-0018), and the user's settings for system notifications. */
  notifications: NotificationCenter;
  notificationPrefs: NotificationPrefsStore;
  /** Opens what a notification is about: a run's review or outcome, a page, a folder. */
  openNotification(target: NotificationTarget): void;
  /** Opens the Memories view (ADR-0052); nothing where there are no Connected apps. */
  openMemories(): void;
  /** The notice that a new desktop version is out (ADR-0022); null where the host has none. */
  updates: UpdateService | null;
  /**
   * Closes this Private Space in this window, after writing its edits, and shows the picker (ADR-0029, amendment of
   * 2026-10-28), or opens `next` instead (a Private Space from the switcher, 0.2.6). False when an edit could not be
   * written: nothing closes.
   */
  switchVault(next?: string): Promise<boolean>;
  /** Set when the filesystem watcher could not start; saving still works. */
  watchError: string | null;
  /** Which window this is (ADR-0019): "main", or the id of a window the app opened (`platform.windows`). */
  windowId: string;
}

export const SessionContext = createContext<Session | null>(null);

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error("useSession() outside an open vault");
  return session;
}
