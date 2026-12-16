import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * ADR-0067 rule 14: the bundled password blocklist, read from apps/server/assets. The Vercel build
 * (scripts/build-vercel.ts) replaces this module with `inlineBlocklistModule()`'s output, which embeds the same text,
 * and copies the list's license next to the function (review I4).
 */
const DIR = join(import.meta.dirname, "..", "assets");
export const BLOCKLIST_LICENSE = join(DIR, "password-blocklist.LICENSE");
export const blocklistText = (): string => readFileSync(join(DIR, "password-blocklist.txt"), "utf8");
export const inlineBlocklistModule = (): string => `export const blocklistText = () => ${JSON.stringify(blocklistText())};\n`;
