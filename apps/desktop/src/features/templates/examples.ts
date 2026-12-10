/**
 * Each starter shown filled in, the way someone would really use it, with one line on what it is good for (owner
 * 2026-12-08). The picker shows this instead of the empty outline, so the benefit is visible before use; Home's cards
 * show the line. Made-up content only. Thai lines need a native review.
 */
import type { Lang, StarterId } from "./starters.ts";

export interface Example {
  /** One line: when you reach for it and what it gives you. */
  goodFor: string;
  /** The page as it looks after a while of real use (Markdown). */
  text: string;
}

const en: Record<StarterId, Example> = {
  meeting: {
    goodFor: "Walk out of every meeting knowing who does what by when.",
    text: `---
tags: [meeting]
---
# Garden app kickoff

**When:** Mon 9:30
**Who:** Robin, Sam, me

## Agenda
- Scope for the first beta
- Who tests on Android

## Notes
Robin wants watering reminders first. Photos can wait.

## Decisions
- Beta ships with reminders only
- Sam owns Android testing

## Action items
- [x] Robin: write the reminder copy
- [ ] Sam: set up two test phones by Friday
- [ ] Me: send the beta plan to the group
`,
  },
  daily: {
    goodFor: "Start the day with a plan, end it seeing what you got done.",
    text: `---
tags: [daily]
---
# Tuesday

## Plan
- [x] Finish the kitchen tile order
- [x] Call Sam about the beta
- [ ] 30 minutes of reading

## Notes
Tile shop has the green ones back in stock. Grout colour: warm grey.

## Done
- Ordered tiles, delivery Thursday
- Beta date moved to the 20th
`,
  },
  project: {
    goodFor: "One page that tells anyone why a project exists and what done looks like.",
    text: `---
status: active
tags: [project]
---
# Kitchen renovation

## Why
The counter is cracked and there's no space to cook together.

## What done looks like
New counter, tiles and one long shelf, finished before the holidays.

## In scope
- Counter, tiles, shelf

## Out of scope
- Cabinets (next year)

## People
- Owner: me, with Robin helping on weekends

## Milestones
- [x] Measure and order tiles
- [ ] Counter fitted (week 2)
- [ ] Shelf up (week 3)

## Risks and open questions
- Tile delivery may slip a week
`,
  },
  weekly: {
    goodFor: "Fifteen minutes on Friday to see your week and pick what matters next.",
    text: `---
tags: [weekly]
---
# Week 49

## What went well
- Beta plan agreed with Sam and Robin
- Read three chapters

## What did not
- Skipped two workouts

## What I learned
- Short meetings with a written agenda end on time

## Still open
- [ ] Shelf brackets

## Top three for next week
1. Send the beta to testers
2. Fit the counter
3. Two workouts, booked in the calendar
`,
  },
  person: {
    goodFor: "Remember what matters about people, and pick up where you left off.",
    text: `---
tags: [person]
---
# Sam

- **Role:** Android developer
- **Organisation:** Garden app team
- **How we met:** Hackathon, last spring

## About
Loves trail running. Prefers a written plan over calls.

## Notes and one-on-ones

### Dec 1
- Happy to own Android testing
- Asked for two test phones
`,
  },
  reading: {
    goodFor: "Keep the ideas from what you read, and what you'll do because of them.",
    text: `---
tags: [reading]
author: A. Writer
status: finished
---
# Small Habits

## In one sentence
Tiny changes, repeated, beat big plans you never start.

## Key ideas
- Make the good habit obvious and easy
- Track it where you'll see it

## Quotes
> You do not rise to your goals, you fall to your systems.

## What I will do with it
- [ ] Put running shoes by the door
- [ ] Daily note: one line on what I read
`,
  },
  todo: {
    goodFor: "See at a glance what to do now, what's next and what you're waiting on.",
    text: `---
tags: [todo]
---
# This week

## Now
- [ ] Reply to the tile shop
- [ ] Send the beta plan

## Next
- [ ] Book the counter fitter

## Later
- [ ] Repaint the hallway

## Waiting on
- [ ] Sam: test phones
`,
  },
};

const th: Record<StarterId, Example> = {
  meeting: {
    goodFor: "จบประชุมแล้วรู้เลยว่าใครต้องทำอะไรให้เสร็จเมื่อไร", // REVIEW
    text: `---
tags: [meeting]
---
# ประชุมนัดแรกของโครงการแอปดูแลสวน

**เมื่อ:** จันทร์ 9:30 น.
**ผู้เข้าร่วม:** โรบิน แซม และฉัน

## วาระ
- เบต้ารุ่นแรกจะมีอะไรบ้าง
- ใครจะทดสอบบน Android

## บันทึก
โรบินอยากให้เริ่มจากระบบเตือนรดน้ำ ส่วนรูปถ่ายไว้ทีหลังได้

## ข้อสรุป
- เบต้าจะมีแค่ระบบเตือนรดน้ำ
- แซมรับหน้าที่ทดสอบบน Android

## งานที่ต้องทำ
- [x] โรบิน: เขียนข้อความเตือน
- [ ] แซม: เตรียมโทรศัพท์ไว้ทดสอบสองเครื่องภายในวันศุกร์
- [ ] ฉัน: ส่งแผนเบต้าให้ทุกคน
`, // REVIEW
  },
  daily: {
    goodFor: "เริ่มวันด้วยการวางแผน พอจบวันก็ดูได้ว่าทำอะไรเสร็จไปบ้าง", // REVIEW
    text: `---
tags: [daily]
---
# วันอังคาร

## แผน
- [x] จัดการสั่งกระเบื้องห้องครัว
- [x] โทรหาแซมเรื่องเบต้า
- [ ] อ่านหนังสือ 30 นาที

## บันทึก
กระเบื้องสีเขียวมีของแล้ว ยาแนวใช้สีเทาโทนอุ่น

## ทำเสร็จแล้ว
- สั่งกระเบื้องแล้ว ร้านส่งวันพฤหัสบดี
- เลื่อนวันปล่อยเบต้าเป็นวันที่ 20
`, // REVIEW
  },
  project: {
    goodFor: "หน้าเดียวที่บอกทุกคนว่าโครงการนี้ทำไปเพื่ออะไร และเสร็จแล้วจะเป็นอย่างไร", // REVIEW
    text: `---
status: active
tags: [project]
---
# รีโนเวทห้องครัว

## ทำไปเพื่ออะไร
เคาน์เตอร์ร้าว และไม่มีที่ให้ทำอาหารด้วยกัน

## เสร็จแล้วจะเป็นอย่างไร
เปลี่ยนเคาน์เตอร์ ปูกระเบื้อง และติดชั้นวางยาวหนึ่งชั้นให้เสร็จก่อนวันหยุดยาว

## อยู่ในขอบเขต
- เคาน์เตอร์ กระเบื้อง ชั้นวาง

## นอกขอบเขต
- ตู้ครัว (ปีหน้า)

## คนที่เกี่ยวข้อง
- ฉันรับผิดชอบโครงการ โรบินมาช่วยช่วงสุดสัปดาห์

## หมุดหมาย
- [x] วัดขนาดและสั่งกระเบื้อง
- [ ] ติดเคาน์เตอร์ (สัปดาห์ที่ 2)
- [ ] ติดชั้นวาง (สัปดาห์ที่ 3)

## ความเสี่ยงและคำถามที่ยังค้างอยู่
- กระเบื้องอาจมาช้าหนึ่งสัปดาห์
`, // REVIEW
  },
  weekly: {
    goodFor: "ใช้เวลา 15 นาทีวันศุกร์ทบทวนสัปดาห์ที่ผ่านมา แล้วเลือกเรื่องสำคัญสำหรับสัปดาห์หน้า", // REVIEW
    text: `---
tags: [weekly]
---
# สัปดาห์ที่ 49

## อะไรที่ไปได้ดี
- ตกลงแผนเบต้ากับแซมและโรบินได้
- อ่านหนังสือไปสามบท

## อะไรที่ยังไม่ดี
- ออกกำลังกายไม่ครบ ขาดไปสองครั้ง

## สิ่งที่ได้เรียนรู้
- ถ้าเขียนหัวข้อไว้ก่อนแล้วประชุมสั้น ๆ ก็จบตรงเวลา

## เรื่องที่ยังค้างอยู่
- [ ] ขายึดชั้นวาง

## สามเรื่องหลักของสัปดาห์หน้า
1. ส่งเบต้าให้ผู้ทดสอบ
2. ติดเคาน์เตอร์
3. ออกกำลังกายสองครั้ง ลงปฏิทินไว้แล้ว
`, // REVIEW
  },
  person: {
    goodFor: "จำเรื่องสำคัญของแต่ละคนไว้ และคุยต่อจากครั้งก่อนได้ทันที", // REVIEW
    text: `---
tags: [person]
---
# แซม

- **บทบาท:** นักพัฒนา Android
- **องค์กร:** ทีมแอปดูแลสวน
- **รู้จักกันจาก:** แฮกกาธอนเมื่อฤดูใบไม้ผลิ

## เกี่ยวกับเขา
ชอบวิ่งเทรล ชอบให้เขียนแผนไว้มากกว่าโทรคุยกัน

## บันทึกและการคุยตัวต่อตัว

### 1 ธ.ค.
- ยินดีดูแลการทดสอบ Android
- ขอโทรศัพท์ไว้ทดสอบสองเครื่อง
`, // REVIEW
  },
  reading: {
    goodFor: "เก็บแนวคิดจากสิ่งที่อ่าน แล้วจดว่าจะเอาไปใช้อย่างไร", // REVIEW
    text: `---
tags: [reading]
author: นักเขียนคนหนึ่ง
status: finished
---
# นิสัยเล็ก ๆ

## สรุปในประโยคเดียว
เปลี่ยนทีละนิดแล้วทำซ้ำทุกวัน ได้ผลกว่าแผนใหญ่ที่ยังไม่ได้เริ่ม

## แนวคิดหลัก
- จัดให้มีอะไรเตือนให้ทำนิสัยดี ๆ และทำให้เริ่มได้ง่าย
- จดความคืบหน้าไว้ในที่ที่เห็นทุกวัน

## คำพูดที่น่าจดจำ
> เป้าหมายบอกว่าเราอยากไปถึงไหน สิ่งที่ทำเป็นประจำกำหนดว่าเราจะไปถึงไหนจริง ๆ

## จะนำไปใช้อย่างไร
- [ ] วางรองเท้าวิ่งไว้ข้างประตู
- [ ] จดเรื่องที่อ่านหนึ่งบรรทัดในบันทึกประจำวัน
`, // REVIEW
  },
  todo: {
    goodFor: "ดูแวบเดียวก็รู้ว่าตอนนี้ต้องทำอะไร ทำอะไรต่อ และรออะไรอยู่", // REVIEW
    text: `---
tags: [todo]
---
# สัปดาห์นี้

## ตอนนี้
- [ ] ตอบข้อความร้านกระเบื้อง
- [ ] ส่งแผนเบต้า

## ถัดไป
- [ ] นัดช่างติดเคาน์เตอร์

## ภายหลัง
- [ ] ทาสีทางเดิน

## รออยู่
- [ ] โทรศัพท์สำหรับทดสอบจากแซม
`, // REVIEW
  },
};

export const exampleOf = (id: StarterId, lang: Lang): Example => (lang === "th" ? th : en)[id];
