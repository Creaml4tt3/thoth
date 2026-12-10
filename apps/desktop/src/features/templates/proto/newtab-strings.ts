/** Mock-up only: the words of the re-laid-out new tab. Moved into the string modules if the owner approves it. */
import type { Lang } from "../starters.ts";

const PHASES_EN = ["New moon", "Waxing crescent", "First quarter", "Waxing gibbous", "Full moon", "Waning gibbous", "Last quarter", "Waning crescent"];
const PHASES_TH = ["เดือนมืด", "ข้างขึ้นเสี้ยว", "ข้างขึ้นครึ่งดวง", "ข้างขึ้นเกือบเต็ม", "เดือนเพ็ญ", "ข้างแรมเกือบเต็ม", "ข้างแรมครึ่งดวง", "ข้างแรมเสี้ยว"];
const phaseIndex = (phase: number) => Math.round(phase * 8) % 8;

const en = {
  morning: "Good morning",
  afternoon: "Good afternoon",
  evening: "Good evening",
  tonight: (name: string) => `${name} tonight`,
  phaseName: (phase: number) => PHASES_EN[phaseIndex(phase)]!,
  timeline: "Timeline",
  newPageIn: "New page in",
  privateSpace: "Private Space",
  thisSpace: "this Private Space",
  sharedWith: (server: string, people: string) => `Shared with ${server} · ${people} can see this page.`,
  noTemplatesYet: "Templates in workspaces are coming. Start blank for now.",
  wouldMake: (place: string) => `In the app, this makes the page in ${place} and opens it there. (Prototype: no server.)`,
  openToday: "Today's page",
  startToday: "Start today's page",
  recent: "Recent",
  recentEmpty: "Pages you open show here.",
  favorites: "Favorites",
};

const th: typeof en = {
  morning: "สวัสดีตอนเช้า", // REVIEW
  afternoon: "สวัสดีตอนบ่าย", // REVIEW
  evening: "สวัสดีตอนเย็น", // REVIEW
  tonight: (name) => `คืนนี้${name}`, // REVIEW
  phaseName: (phase) => PHASES_TH[phaseIndex(phase)]!, // REVIEW
  timeline: "ไทม์ไลน์", // REVIEW
  newPageIn: "หน้าใหม่ใน", // REVIEW
  privateSpace: "Private Space",
  thisSpace: "Private Space นี้", // REVIEW
  sharedWith: (server, people) => `แชร์กับ ${server} · ${people} เห็นหน้านี้ได้`, // REVIEW
  noTemplatesYet: "แม่แบบในเวิร์กสเปซกำลังจะมา ตอนนี้เริ่มจากหน้าว่างก่อน", // REVIEW
  wouldMake: (place) => `ในแอปจริง จะสร้างหน้าใน ${place} แล้วเปิดที่นั่น (ต้นแบบ: ไม่มีเซิร์ฟเวอร์)`, // REVIEW
  openToday: "หน้าของวันนี้", // REVIEW
  startToday: "เริ่มหน้าของวันนี้", // REVIEW
  recent: "ล่าสุด", // REVIEW
  recentEmpty: "หน้าที่คุณเปิดจะแสดงที่นี่", // REVIEW
  favorites: "รายการโปรด", // REVIEW
};

export const newTabStrings = (lang: Lang) => (lang === "th" ? th : en);
