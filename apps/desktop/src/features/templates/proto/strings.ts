/** Mock-up only: the words the new template picker adds. Moved into the string modules if the owner approves it. */
import type { Lang } from "../starters.ts";

const en = {
  preview: "Preview",
  previewOf: (name: string) => `Preview of ${name}`,
  use: (name: string) => `Use ${name}`,
  untitled: "Untitled",
  keys: "↑ ↓ to move · Enter to use · Esc to close",
  loading: "Loading the preview…",
  unreadable: "Thoth could not read this template. You can still use it.",
  blank: "This template is empty.",
  starterNote: "Thoth adds it to your Templates folder the first time you use it.",
};

const th: typeof en = {
  preview: "ตัวอย่าง", // REVIEW
  previewOf: (name) => `ตัวอย่างของ ${name}`, // REVIEW
  use: (name) => `ใช้ ${name}`, // REVIEW
  untitled: "ไม่มีชื่อ", // REVIEW
  keys: "↑ ↓ เลื่อน · Enter ใช้ · Esc ปิด", // REVIEW
  loading: "กำลังโหลดตัวอย่าง…", // REVIEW
  unreadable: "Thoth อ่านแม่แบบนี้ไม่ได้ แต่ยังใช้ได้", // REVIEW
  blank: "แม่แบบนี้ว่างเปล่า", // REVIEW
  starterNote: "Thoth จะเพิ่มแม่แบบนี้ในโฟลเดอร์ Templates เมื่อคุณใช้ครั้งแรก", // REVIEW
};

export const protoStrings = (lang: Lang) => (lang === "th" ? th : en);
