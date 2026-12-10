/** A Private Space page's History (ADR-0059): the host's versions of the file, restored through the page's session. */
import { decodeText } from "@thoth/content";
import type { PageHistory, VersionSummary } from "@thoth/platform";
import type { PageSession } from "@thoth/app-ui/editor/page-session.ts";
import { writerLabel, type HistoryEntry, type HistorySource } from "@thoth/app-ui/history/model.ts";
import type { Strings } from "@thoth/app-ui/strings/index.ts";

export function historyEntries(versions: readonly VersionSummary[], t: Strings["history"], locale: string): HistoryEntry[] {
  const when = (at: number) => new Date(at).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
  return versions.map((v, i) => ({ id: String(v.id), at: v.saved, label: writerLabel(v.by, t.by, when), size: v.size, hash: v.hash, current: i === 0 }));
}

export function privateHistorySource(history: PageHistory, path: string, session: PageSession, strings: Strings): HistorySource {
  const locale = strings.lang === "th" ? "th-TH" : "en";
  return {
    async list() {
      const list = await history.list({ path });
      return { entries: historyEntries(list.versions, strings.history, locale), next: null, ...(list.tooLarge ? { tooLarge: true } : {}) };
    },
    read: async (id) => decodeText(await history.read(Number(id))).text,
    restore: (entry, text, options) => session.restore(text, { kind: "restore", from: Number(entry.id), at: entry.at, ...(options?.undo ? { undo: true as const } : {}) }),
  };
}
