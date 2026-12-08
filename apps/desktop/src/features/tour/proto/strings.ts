/** Mock-up only: the tour's ending and the line after Skip. Moved into the string modules if the owner approves it. */
import type { Lang } from "@thoth/app-ui/strings/index.ts";

const en = {
  doneTitle: "You're all set",
  doneBody: "That was the whole tour. You can see it again any time in Settings → Help and feedback.",
  doneButton: "Start writing",
  skipped: "Tour skipped. You can see it again in Settings → Help and feedback.",
};

const th: typeof en = {
  doneTitle: "พร้อมแล้ว", // REVIEW
  doneBody: "จบทัวร์แล้ว ดูอีกครั้งได้ทุกเมื่อที่ การตั้งค่า → ความช่วยเหลือและความคิดเห็น", // REVIEW
  doneButton: "เริ่มเขียน", // REVIEW
  skipped: "ข้ามทัวร์แล้ว ดูอีกครั้งได้ที่ การตั้งค่า → ความช่วยเหลือและความคิดเห็น", // REVIEW
};

export const tourProtoStrings = (lang: Lang) => (lang === "th" ? th : en);
