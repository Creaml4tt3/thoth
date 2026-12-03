/**
 * An empty page (ADR-0060 rule 4): its frontmatter holds nothing but `thoth_id` (a property of the person's own, such
 * as `x: 1`, makes it not empty), and after it there is nothing, or one level-1 heading and white space.
 */
import { parseFrontmatter } from "@thoth/content";

export function isEmptyPage(source: string): boolean {
  const { split, data, error } = parseFrontmatter(source);
  if (error || Object.keys(data).some((key) => key !== "thoth_id")) return false;
  const body = source.slice(split.present ? split.bodyOffset : split.bomLength);
  return /^\s*(?:#[ \t]+[^\r\n]*)?\s*$/.test(body);
}
