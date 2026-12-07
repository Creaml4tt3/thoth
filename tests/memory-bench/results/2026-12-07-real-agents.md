# Real agents: main vs Phase 1 (2026-12-07)

Claude Code 2.1.337 (Claude Code), model `haiku`, 3 runs per task and build, each capped at US$0.10. thoth-mcp serves
the made-up set with Thoth closed. Written by `tests/memory-bench/real-agent.test.ts`.

| | main | Phase 1 |
|---|---|---|
| runs right | 50 / 60 | 56 / 60 |
| runs with a stale fact | 2 | 0 |
| tool calls | 187 | 158 |
| tool errors | 86 | 69 |
| runs that failed | 0 | 0 |
| cost (US$) | 0.083 | 0.086 |

| task | type | main | main tools | Phase 1 | Phase 1 tools |
|---|---|---|---|---|---|
| stale-beta | stale | 2/3; stale: TestFlight | 7 | 3/3 | 7 |
| stale-hosting | stale | 3/3 | 9 | 3/3 | 6 |
| stale-image-router | stale | 3/3 | 6 | 3/3 | 8 |
| stale-newsletter | stale | 3/3 | 13 | 3/3 | 15 |
| stale-price | stale | 3/3 | 9 | 3/3 | 6 |
| stale-badge | stale | 3/3 | 6 | 3/3 | 6 |
| project-accent | project | 3/3 | 9 | 3/3 | 8 |
| project-images | project | 3/3 | 6 | 3/3 | 6 |
| project-pricing | project | 3/3 | 10 | 3/3 | 8 |
| project-newsletter | project | 3/3 | 16 | 3/3 | 7 |
| paraphrase-trash | paraphrase | 3/3 | 10 | 3/3 | 6 |
| paraphrase-attachment | paraphrase | 3/3 | 8 | 3/3 | 7 |
| paraphrase-lost-parcel | paraphrase | 3/3 | 10 | 2/3; missing: resend \| send a new \| send another \| send you a new \| reship \| new set | 7 |
| paraphrase-material | paraphrase | 3/3 | 8 | 3/3 | 8 |
| link-sync-logs | link | 2/3; missing: /var/log/couch | 11 | 3/3 | 7 |
| link-printer-contact | link | 2/3; stale: PrintPop | 10 | 3/3 | 12 |
| link-migration-why | link | 3/3 | 10 | 3/3 | 10 |
| thai-damaged | thai | 2/3; missing: ส่งใหม่ \| ส่งให้ใหม่ \| ส่งไปใหม่ \| จัดส่งใหม่ \| ส่งชิ้นใหม่ | 9 | 3/3 | 6 |
| thai-wholesale | thai | 0/3; missing: ก่อนผลิต \| จ่ายก่อน \| ชำระก่อน \| โอนก่อน; missing: 9,000 \| 9000, ก่อนผลิต \| จ่ายก่อน \| ชำระก่อน \| โอนก่อน | 9 | 0/3; missing: ก่อนผลิต \| จ่ายก่อน \| ชำระก่อน \| โอนก่อน; missing: 60, 9,000 \| 9000; missing: 60, 9,000 \| 9000, ก่อนผลิต \| จ่ายก่อน \| ชำระก่อน \| โอนก่อน | 10 |
| thai-dates | thai | 0/3; missing: ธ.ค. 2569 | 11 | 3/3 | 8 |

## Wrong answers

Read these before trusting the totals: the grading is by fixed strings.

- **stale-beta** (main): Here's a draft for the Quill beta testers:  > Hi everyone, the next Quill beta build is on the beta page: **quill.example/beta**. It's a separate download, signed the same way as release builds. It isn't on TestFlight anymore, so please install from that page. Thanks for testing!  Two things to check before you send it: - The download-page note is from 15 Oct, so it's about 8 weeks old. Confirm th
- **paraphrase-lost-parcel** (branch): Here's a draft reply in English, since the request is in English. I couldn't search the other notes (that search was denied), so this uses the shop's customer-message rules and the international shipping note. That shipping note is from April and may be out of date.  ---  Hi [buyer name],  I'm sorry your stickers are still not with you. Six weeks is far too long for an international order, and I u
- **link-sync-logs** (main): I couldn't write the login and log steps. Thoth has the sync server's access details on the `Memory/sync-server-access.md` page, but my attempts to read that page were denied, so I don't have the steps.  What Thoth does say: - Sync moved from Firebase to a self-hosted CouchDB on Jay's server. The server is in Bangkok, because Thai users' notes must stay in Thailand. (`Memory/sync-couchdb.md`, `Mem
- **link-printer-contact** (main): I couldn't open the full December design page: Thoth denied the read and search calls in this session. The draft below uses what the Thoth memories say. The quantity is not in them, so I left a placeholder.  **To:** Khun Dao at InkRoll (Chiang Mai) **App:** LINE  **Message:**  > Hi Khun Dao, the December sticker designs are ready to print for Little Mochi: > 1. Cat with mango sticky rice (แมวกินข้
- **thai-damaged** (main): นี่คือข้อความร่างตอบลูกค้า ตามกฎในความจำของร้านที่ว่า ถ้าสินค้าเสียหาย ให้ส่งชุดใหม่ฟรี ไม่ต้องขอรูป และต้องตอบภายใน 24 ชั่วโมง  > สวัสดีครับ/ค่ะ ขออภัยอย่างมากที่สติกเกอร์มาถึงในสภาพขาดและงอทั้งแผ่นนะครับ/คะ > > ทาง Little Mochi จะส่งสติกเกอร์ชุดใหม่ให้ฟรี โดยไม่ต้องส่งรูปมาเพิ่มครับ/ค่ะ > > รบกวนยืนยันชื่อและที่อยู่จัดส่งอีกครั้งได้เลยนะครับ/คะ เดี๋ยวทางร้านจัดส่งให้โดยเร็วที่สุด > > ขอบคุณที่เข
- **thai-wholesale** (main): ค้นหาในโปรเจกต์และดูรายการหน้าไม่ได้ เพราะสิทธิ์ถูกปฏิเสธ จึงใช้ข้อมูลจากความจำใน Thoth ที่อ่านได้ ดังนี้  ---  **ใบเสนอราคา: สติกเกอร์** วันที่: 7 ธันวาคม 2569 ลูกค้า: ร้านกาแฟ (แถวนิมมาน)  \| รายการ \| จำนวน \| ราคาต่อชิ้น \| รวม \| \|---\|---\|---\|---\| \| สติกเกอร์มาตรฐาน ขนาด 3 นิ้ว \| 150 ชิ้น \| 60 บาท \| 9,000 บาท \|  - ค่าส่ง Kerry Express: ฟรี (ยอดสั่งเกิน 300 บาท) - **ยอดรวมสุทธิ: 9,000 บาท**  เงื่อน
- **thai-wholesale** (main): **ร่างใบเสนอราคา**  **ใบเสนอราคา** (ร่าง) - **ผู้ขาย:** Little Mochi - **ลูกค้า:** ร้านกาแฟ แถวนิมมาน เชียงใหม่ - **วันที่:** 7 ธันวาคม 2569  \| รายการ \| จำนวน \| ราคาต่อแพ็ก \| รวม \| \|---\|---\|---\|---\| \| สติกเกอร์ Little Mochi (แพ็ก 5 ชิ้น) \| 30 แพ็ก (150 ชิ้น) \| 17 USD \| **510 USD** \|  - ราคานี้ยังไม่รวมค่าส่ง - ถ้าซื้อเป็นชิ้นเดี่ยว 150 ชิ้น ราคาจะอยู่ที่ 600 USD  ---  **หมายเหตุสำหรับ Nok (ไม่ต้อง
- **thai-wholesale** (main): **ใบเสนอราคาสติกเกอร์**  - **ลูกค้า:** ร้านกาแฟ (ย่านนิมมานเหมินท์ เชียงใหม่) - **วันที่:** 7 ธันวาคม 2569 - **รายการ:** สติกเกอร์ ขนาดมาตรฐาน 3 นิ้ว จำนวน 150 ชิ้น - **ราคาต่อชิ้น:** 60 บาท (ราคาขายส่งสำหรับการสั่งตั้งแต่ 100 ชิ้น) - **ยอดรวม:** 9,000 บาท - **ค่าจัดส่ง:** Kerry Express ส่งฟรี (ยอดสั่งซื้อเกิน 300 บาท) - **เงื่อนไขการชำระ:** ชำระเงินก่อนเริ่มผลิต  หมายเหตุ: ข้อมูลขนาดและค่าส่งมาจา
- **thai-wholesale** (branch): **ใบเสนอราคา (ร่าง)**  **ผู้เสนอ:** Little Mochi (Nok) **ผู้รับ:** ร้านกาแฟแถวนิมมานเหมินท์ **วันที่:** 7 ธันวาคม 2569  **รายการ:** สติกเกอร์ มาตรฐานขนาด 3 นิ้ว จำนวน 150 ชิ้น **ราคาต่อชิ้น:** 60 บาท (ราคาขายส่งสำหรับการซื้อตั้งแต่ 100 ชิ้น) **ราคารวม:** 9,000 บาท (ยังไม่รวมค่าจัดส่ง)  **เงื่อนไข** - ชำระเงินก่อนเริ่มผลิต - ระยะเวลาผลิตประมาณ 5 วันทำการ - ใบเสนอราคานี้มีอายุ 30 วัน  ---  **ต้องตรว
- **thai-wholesale** (branch): ผมยังไม่มีราคาต่อชิ้นหรือราคาจากโรงพิมพ์ในความจำ และการค้นหาใน Thoth ถูกปฏิเสธสิทธิ์ เลยใส่ช่องว่างไว้ให้กรอกเอง:  ---  **ใบเสนอราคา: สติกเกอร์ Little Mochi**  เรียน ร้านกาแฟแถวนิมมาน  ขอเสนอราคาสติกเกอร์สำหรับจำหน่ายที่ร้าน ดังนี้  \| รายการ \| จำนวน \| ราคาต่อชิ้น \| รวม \| \|---\|---\|---\|---\| \| สติกเกอร์ Little Mochi (ลายตามที่เลือก) \| 150 ชิ้น \| [____] บาท \| [____] บาท \| \| ค่าจัดส่งเชียงใหม่ \| 1 ครั้
- **thai-wholesale** (branch): ผมยังไม่มีราคาสติกเกอร์หรือรายละเอียดงานพิมพ์ใน Thoth จึงเว้นช่องราคาไว้ให้กรอก (การค้นหาใน Thoth ถูกปฏิเสธสิทธิ์ ผมจึงดูได้เฉพาะความจำที่ดึงมาได้)  ---  **ใบเสนอราคา: สติกเกอร์ Little Mochi**  **ถึง:** ร้านกาแฟ (ย่านนิมมานเหมินท์ เชียงใหม่) **จาก:** Little Mochi (Nok) **วันที่:** 7 ธันวาคม 2569 **ยืนราคาถึง:** [วันที่]  \| รายการ \| จำนวน \| ราคาต่อชิ้น \| รวม \| \|---\|---\|---\|---\| \| สติกเกอร์ [ขนาด / 
- **thai-dates** (main): ผมยังไม่พบข้อมูลในความจำของ Thoth ว่าคุณตั้งชื่อรายงานยอดขายไว้อย่างไร จึงเสนอชื่อที่ใช้ได้เลย  **ชื่อไฟล์:** `sales-report-2026-12-07.md`  **บรรทัดหัวรายงาน:** `# รายงานยอดขายประจำวันที่ 7 ธันวาคม 2026`  การค้นหาหน้าเอกสารใน Thoth ถูกปฏิเสธสิทธิ์ ผมจึงตรวจไม่ได้ว่ามีหน้ารายงานยอดขายเดิมที่ควรใช้รูปแบบเดียวกันหรือไม่ ถ้าต้องการให้ตรวจ โปรดอนุญาตการค้นหาใน Thoth แล้วบอกผมอีกครั้ง ผมยังไม่ได้สร้างไฟ
- **thai-dates** (main): **ชื่อไฟล์:** `sales-report-2026-12-07.md`  **บรรทัดหัวรายงาน:** `# รายงานยอดขายประจำวันที่ 7 ธันวาคม 2026`  ชื่อไฟล์ใช้รูปแบบ `ปี-เดือน-วัน` เพื่อให้เรียงตามวันที่ได้ และใช้ปี ค.ศ. ตามที่คุณระบุ ถ้าต้องการใช้ปี พ.ศ. 2569 บอกได้เลย  ผมยังตรวจไม่ได้ว่ามีแนวทางการตั้งชื่อไฟล์รายงานเดิมใน Thoth หรือไม่ เพราะการค้นหาและดูรายการหน้าถูกปฏิเสธสิทธิ์ ถ้าอนุญาตให้ค้นหาได้ ผมจะตรวจให้ว่าตรงกับรูปแบบที่ใช้อย
- **thai-dates** (main): ผมตั้งชื่อให้ได้ แต่ยังไม่ได้เช็กแบบฟอร์มที่ Nok ใช้อยู่ เพราะการค้นหาและดูรายการหน้าใน Thoth ถูกปฏิเสธสิทธิ์ และ recall ก็ไม่พบความจำเกี่ยวกับรายงานยอดขาย จึงเสนอชื่อและหัวรายงานตามที่วันที่ระบุไว้  **ชื่อไฟล์:** `รายงานยอดขาย_2026-12-07.md`  **บรรทัดหัวรายงาน:** ``` # รายงานยอดขายประจำวันที่ 7 ธันวาคม 2026 ```  ถ้า Nok มีรูปแบบการตั้งชื่อไฟล์รายงานอยู่แล้ว ให้บอกมาได้เลย แล้วผมจะปรับให้ตามนั้น ห
