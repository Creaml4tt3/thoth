/**
 * Thoth's starter templates (spec 2026-12-03 §2, §3): bundled with the app in English and Thai and written into
 * `Templates/` only when first used, with an exclusive create. A file that is already there, under either language's
 * name, is the person's: it is used as it is and never replaced or updated (ADR-0060 rule 9).
 */
import { basename, collisionKey, stripExtension } from "@thoth/domain";
import { ConflictError, type Vault } from "@thoth/local-store";
import enDaily from "./starters/en/Daily.md?raw";
import enMeeting from "./starters/en/Meeting notes.md?raw";
import enProject from "./starters/en/Project brief.md?raw";
import enWeekly from "./starters/en/Weekly review.md?raw";
import enPerson from "./starters/en/Person.md?raw";
import enReading from "./starters/en/Reading notes.md?raw";
import enTodo from "./starters/en/To-do list.md?raw";
import thDaily from "./starters/th/Daily.md?raw";
import thMeeting from "./starters/th/บันทึกการประชุม.md?raw";
import thProject from "./starters/th/สรุปโครงการ.md?raw";
import thWeekly from "./starters/th/ทบทวนประจำสัปดาห์.md?raw";
import thPerson from "./starters/th/บุคคล.md?raw";
import thReading from "./starters/th/บันทึกการอ่าน.md?raw";
import thTodo from "./starters/th/รายการสิ่งที่ต้องทำ.md?raw";
import { AmbiguousTemplateError, templatesOnDisk } from "./folder.ts";

export type Lang = "en" | "th";
export type StarterId = "daily" | "meeting" | "project" | "weekly" | "person" | "reading" | "todo";

export interface Starter {
  id: StarterId;
  /** The order the row and the picker list starters in (spec §2's table). */
  order: number;
  /** What the row and the picker call it. */
  name: Record<Lang, string>;
  /** Its file name without `.md`, in `Templates/` (the daily note is `Daily` in both: Today's default template). */
  file: Record<Lang, string>;
  description: Record<Lang, string>;
  text: Record<Lang, string>;
}

const starter = (id: StarterId, order: number, en: [name: string, description: string, text: string, file?: string], th: [name: string, description: string, text: string, file?: string]): Starter => ({
  id,
  order,
  name: { en: en[0], th: th[0] },
  file: { en: en[3] ?? en[0], th: th[3] ?? th[0] },
  description: { en: en[1], th: th[1] },
  text: { en: en[2], th: th[2] },
});

export const STARTERS: readonly Starter[] = [
  starter("meeting", 1, ["Meeting notes", "Agenda, notes, decisions and action items", enMeeting], ["บันทึกการประชุม", "วาระ บันทึก ข้อสรุป และงานที่ต้องทำ", thMeeting]),
  starter("daily", 2, ["Daily note", "Plan, notes and what got done", enDaily, "Daily"], ["บันทึกประจำวัน", "แผน บันทึก และสิ่งที่ทำเสร็จ", thDaily, "Daily"]),
  starter("project", 3, ["Project brief", "Why, scope, people and milestones", enProject], ["สรุปโครงการ", "เหตุผล ขอบเขต คน และหมุดหมาย", thProject]),
  starter("weekly", 4, ["Weekly review", "Wins, lessons and next week's top three", enWeekly], ["ทบทวนประจำสัปดาห์", "สิ่งที่ดี บทเรียน และสามเรื่องหลักของสัปดาห์หน้า", thWeekly]),
  starter("person", 5, ["Person", "Who they are, with a running log", enPerson], ["บุคคล", "เขาเป็นใคร พร้อมบันทึกต่อเนื่อง", thPerson]),
  starter("reading", 6, ["Reading notes", "Key ideas, quotes and what to do next", enReading], ["บันทึกการอ่าน", "แนวคิดหลัก คำพูด และสิ่งที่จะทำต่อ", thReading]),
  starter("todo", 7, ["To-do list", "Now, next, later and waiting", enTodo], ["รายการสิ่งที่ต้องทำ", "ตอนนี้ ถัดไป ภายหลัง และรออยู่", thTodo]),
];

/** True when `path`, at the top of the Templates folder, has the starter's English or Thai file name. */
export function isStarterFile(s: Starter, path: string, folderKey: string): boolean {
  const key = collisionKey(path);
  if (!/\.md$/i.test(path) || !key.startsWith(`${folderKey}/`) || key.slice(folderKey.length + 1).includes("/")) return false;
  const stem = collisionKey(stripExtension(basename(path)));
  return stem === collisionKey(s.file.en) || stem === collisionKey(s.file.th);
}

/**
 * The starter's file: the one already in `Templates/` (either language's name, any case or Unicode form), else written
 * now in `lang` with an exclusive create. A create that meets a file uses that file. `added`: this call wrote it.
 */
export async function ensureStarter(vault: Vault, s: Starter, lang: Lang): Promise<{ path: string; added: boolean }> {
  const { folder, files } = await templatesOnDisk(vault);
  const folderKey = collisionKey(folder);
  const found = files.filter((f) => isStarterFile(s, f, folderKey));
  // Both languages' files, or two spellings of one on a case-sensitive disk: the person decides which one is meant.
  if (found.length > 1) throw new AmbiguousTemplateError(`${s.file[lang]}.md`);
  if (found[0]) return { path: found[0], added: false };
  const path = `${folder}/${s.file[lang]}.md`;
  try {
    await vault.writePage(path, s.text[lang], { expectedHash: null });
    return { path, added: true };
  } catch (error) {
    if (!(error instanceof ConflictError)) throw error;
    // Another window made it a moment ago (or a file that folds to that name): use what is there.
    const again = (await templatesOnDisk(vault)).files.filter((f) => isStarterFile(s, f, folderKey));
    if (again.length === 1) return { path: again[0]!, added: false };
    throw again.length > 1 ? new AmbiguousTemplateError(`${s.file[lang]}.md`) : error;
  }
}
