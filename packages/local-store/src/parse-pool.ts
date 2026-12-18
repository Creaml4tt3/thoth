import { decodeText, parsePageTree, parseTasks, type PageDocument, type ParsedTask } from "@thoth/content";
import { sha256Hex } from "@thoth/domain";

/** A Markdown file's bytes, as read, for the reconcile to hash and parse. */
export interface ParseInput {
  path: string;
  bytes: Uint8Array;
}

/** What `parseOne` gives: the page's hash, document and tasks, or why it could not be parsed. */
export type ParseOutput = { path: string; hash: string; doc: PageDocument; tasks: ParsedTask[] } | { path: string; error: string };

/** Hashes, decodes and parses one page, as the reconcile always has. Pure: it runs the same in a Web Worker. */
export function parseOne({ path, bytes }: ParseInput): ParseOutput {
  try {
    const hash = sha256Hex(bytes);
    const text = decodeText(bytes).text;
    const { doc, tree } = parsePageTree(path, text);
    return { path, hash, doc, tasks: parseTasks(text, { tree, bodyOffset: doc.bodyOffset }) };
  } catch (error) {
    return { path, error: String((error as Error).message) };
  }
}

/** Parses pages for the reconcile; the results are in input order. */
export interface ParsePool {
  parse(inputs: readonly ParseInput[]): Promise<ParseOutput[]>;
  close(): void;
}

/** The default pool: parses on the calling thread. */
export const inThreadPool: ParsePool = {
  parse: async (inputs) => inputs.map(parseOne),
  close: () => undefined,
};
