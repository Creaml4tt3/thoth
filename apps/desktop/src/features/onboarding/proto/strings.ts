/** Mock-up only: the words the 0.15.0 space picker adds to the first screen. Moved into the string modules if approved. */
import type { Lang } from "@thoth/app-ui/strings/index.ts";

const en = {
  backTitle: "Where to next?",
  backLede: "Your Private Spaces on this computer and the workspaces you share with a team.",
  thisComputer: "On this computer",
  justLeft: "Just left",
  connected: "Connected",
  newSpace: "New Private Space",
  openFolder: "Open a folder",
  connect: "Connect to a server",
  connectNote: "A team server, for workspaces you share.",
  connectTitle: "Connect to a server",
  connectButton: "Connect",
  connectLede: "Enter the address your team gave you. You sign in on the next step.",
  tryDemo: "Or try the free demo server",
  wouldOpen: (name: string, server: string) => `In the app, this opens ${name} on ${server}. (Prototype: no server.)`,
  wouldConnect: (address: string) => `In the app, this connects to ${address} and asks you to sign in. (Prototype: no server.)`,
  wouldDemo: "In the app, this adds the Thoth demo server and asks you to sign in. (Prototype: no server.)",
};

const th: typeof en = {
  backTitle: "ไปที่ไหนต่อ", // REVIEW
  backLede: "Private Space ในเครื่องนี้ และเวิร์กสเปซที่คุณใช้ร่วมกับทีม", // REVIEW
  thisComputer: "ในเครื่องนี้", // REVIEW
  justLeft: "เพิ่งออกมา", // REVIEW
  connected: "เชื่อมต่อแล้ว", // REVIEW
  newSpace: "Private Space ใหม่", // REVIEW
  openFolder: "เปิดโฟลเดอร์", // REVIEW
  connect: "เชื่อมต่อเซิร์ฟเวอร์", // REVIEW
  connectNote: "เซิร์ฟเวอร์ของทีม สำหรับเวิร์กสเปซที่ใช้ร่วมกัน", // REVIEW
  connectTitle: "เชื่อมต่อเซิร์ฟเวอร์", // REVIEW
  connectButton: "เชื่อมต่อ", // REVIEW
  connectLede: "ใส่ที่อยู่ที่ทีมให้มา แล้วเข้าสู่ระบบในขั้นถัดไป", // REVIEW
  tryDemo: "หรือลองเซิร์ฟเวอร์สาธิตฟรี", // REVIEW
  wouldOpen: (name, server) => `ในแอปจริง จะเปิด ${name} บน ${server} (ต้นแบบ: ไม่มีเซิร์ฟเวอร์)`, // REVIEW
  wouldConnect: (address) => `ในแอปจริง จะเชื่อมต่อ ${address} แล้วให้คุณเข้าสู่ระบบ (ต้นแบบ: ไม่มีเซิร์ฟเวอร์)`, // REVIEW
  wouldDemo: "ในแอปจริง จะเพิ่มเซิร์ฟเวอร์สาธิตของ Thoth แล้วให้คุณเข้าสู่ระบบ (ต้นแบบ: ไม่มีเซิร์ฟเวอร์)", // REVIEW
};

export const pickerStrings = (lang: Lang) => (lang === "th" ? th : en);
