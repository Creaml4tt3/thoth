/**
 * The host's page history (ADR-0059) in memory, for desktop tests on Node: every save through Thoth (a rename from
 * `.thoth/tmp/` onto a page) becomes a version, as `crates/thoth-host/src/history` records it, without its grouping.
 */
import { sha256Hex } from "@thoth/domain";
import { decodeText, encodeText } from "@thoth/content";
import type { VaultFs } from "@thoth/local-store";
import type { DeletedPage, HistoryList, HistoryStatus, PageHistory, VersionSummary, Writer } from "@thoth/platform";

export class FakeHistory implements PageHistory {
  versions: (VersionSummary & { text: string; page: number })[] = [];
  deletedPages: DeletedPage[] = [];
  status_: HistoryStatus = { off: false, bytes: 0, pages: 0, versions: 0, capped: false, baseline: null, brokenAt: null };
  broken = false;
  cleared = 0;
  private pages = new Map<string, number>();
  private clock = Date.UTC(2026, 11, 1, 9, 0);

  /** A version of `path`, `minutes` after the last one. */
  record(path: string, text: string, by: Writer = { kind: "you" }, minutes = 10): VersionSummary {
    this.clock += minutes * 60_000;
    let page = this.pages.get(path);
    // Bring back continues the deleted page of the version it restores, as the host does.
    const revived = page === undefined && by.kind === "restore" ? this.deletedPages.find((d) => d.page === this.versions.find((v) => v.id === by.from)?.page) : undefined;
    if (revived) {
      this.deletedPages = this.deletedPages.filter((d) => d !== revived);
      this.pages.set(path, (page = revived.page));
    }
    if (page === undefined) this.pages.set(path, (page = Math.max(0, ...this.pages.values(), ...this.deletedPages.map((d) => d.page)) + 1));
    if (by.kind === "restore" && by.undo) this.labelBeforeUndo(page);
    const version = { id: this.versions.length + 1, path, started: this.clock, saved: this.clock, size: encodeText(text).length, hash: sha256Hex(text), by, text, page };
    this.versions.push(version);
    return version;
  }

  /** An Undo's write or delete keeps your edits since as "You, before Undo" (`label_before_undo` in the host). */
  private labelBeforeUndo(page: number): void {
    const newest = this.versions.filter((v) => v.page === page).at(-1);
    if (newest?.by.kind === "you") newest.by = { kind: "beforeUndo" };
  }

  /** `vault.trash` of a page succeeded: it is a deleted page, its versions kept. */
  trashed(path: string, by: Writer = { kind: "you" }): void {
    const page = this.pages.get(path);
    if (page === undefined) return;
    if (by.kind === "restore" && by.undo) this.labelBeforeUndo(page);
    this.pages.delete(path);
    const versions = this.versions.filter((v) => v.page === page);
    this.clock += 60_000;
    this.deletedPages.unshift({ page, path, deletedAt: this.clock, deletedBy: by, versions: versions.length, newest: versions.at(-1)?.saved ?? this.clock });
  }

  async list(which: { path: string } | { page: number }): Promise<HistoryList> {
    if (this.broken) throw Object.assign(new Error("broken"), { code: "SQLITE_ERROR" });
    const page = "path" in which ? this.pages.get(which.path) : which.page;
    const versions = this.versions.filter((v) => v.page === page).reverse().map(({ text: _text, page: _page, ...v }) => v);
    return { page: page ?? null, tooLarge: false, versions };
  }

  async read(version: number): Promise<Uint8Array> {
    const found = this.versions.find((v) => v.id === version);
    if (!found) throw Object.assign(new Error("no such version"), { code: "ENOENT" });
    return encodeText(found.text);
  }

  async deleted(): Promise<DeletedPage[]> {
    // A new list each time, as the host's answer is.
    return [...this.deletedPages];
  }

  async status(): Promise<HistoryStatus> {
    return this.status_;
  }

  async clear(): Promise<void> {
    this.cleared++;
    this.versions = [];
    this.deletedPages = [];
  }

  /** Wraps a vault fs's rename so saves through Thoth are recorded with who wrote them. */
  watch<T extends VaultFs>(fs: T): T {
    const rename: VaultFs["rename"] = fs.rename.bind(fs);
    (fs as VaultFs).rename = async (from, to, options) => {
      // Recorded before the rename, and taken back if it fails: a no-replace rename (link, then unlink) shows the new
      // file before it resolves, and a test that sees the file must see its version too.
      const saved = from.startsWith(".thoth/tmp/") && /\.md$/.test(to) ? decodeText(await fs.readFile(from)).text : null;
      const version = saved === null ? null : this.record(to, saved, options?.by ?? { kind: "you" }, 10);
      try {
        await rename(from, to, options);
      } catch (error) {
        if (version) this.versions = this.versions.filter((v) => v.id !== version.id);
        throw error;
      }
    };
    return fs;
  }
}
