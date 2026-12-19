/** A title as exact search compares it: one Unicode form (NFC), lower case, trimmed, each run of spaces one space. */
export function titleKey(title: string): string {
  return title.normalize("NFC").toLowerCase().trim().replace(/\s+/g, " ");
}
