/**
 * An empty page (ADR-0060 rule 4): its frontmatter holds nothing but `thoth_id` (a property or a comment of the person's
 * own, such as `x: 1`, makes it not empty), and its Markdown is no block at all, or one `#` level-1 heading. Decided on
 * the parsed blocks, so an indented code block that reads `# important` is text, not a heading.
 */
import { parseFrontmatter, parseMarkdownTree } from "@thoth/content";

const ID_ONLY = /^thoth_id:[ \t]*[^\s#]*[ \t]*$/;

export function isEmptyPage(source: string): boolean {
  const { split, error } = parseFrontmatter(source);
  if (error) return false;
  if (split.present && split.yaml.split(/\r?\n/).some((line) => line.trim() !== "" && !ID_ONLY.test(line))) return false;
  const body = source.slice(split.present ? split.bodyOffset : split.bomLength);
  const blocks = parseMarkdownTree(body).children;
  if (blocks.length === 0) return true;
  const [only] = blocks;
  if (blocks.length !== 1 || only?.type !== "heading" || only.depth !== 1) return false;
  // `#` written out, not a setext `===` underline: that is text the person wrote.
  return body.slice(only.position?.start.offset ?? 0).startsWith("#");
}
