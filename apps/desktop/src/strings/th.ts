/**
 * Thai text of the desktop app's own views. Same keys as `en.ts`; written for Thai readers, not word for word.
 * "Private Space" stays in English as the product's name for it, as on the Thai website.
 */
import { th as shared } from "@thoth/app-ui/strings/th.ts";
import type { DesktopStrings } from "./en.ts";

const count = (n: number) => n.toLocaleString("th-TH");

export const th: DesktopStrings = {
  onboarding: {
    lede: "ที่เก็บทุกสิ่งที่คุณรู้แบบส่วนตัว ไฟล์ของคุณอยู่ในคอมพิวเตอร์เป็น Markdown ในโฟลเดอร์ที่คุณเลือกเอง ไม่ต้องมีบัญชี ไม่ต้องใช้คลาวด์",
    startNew: "เริ่ม Private Space ใหม่", // REVIEW
    openExisting: "เปิดโฟลเดอร์ที่คุณใช้อยู่", // REVIEW
    opening: "กำลังเปิด…",
    headline: ["โน้ตของคุณ", "ไฟล์ของคุณ"],
    startNewNote: "โฟลเดอร์ว่าง พร้อมหน้าแนะนำการใช้งานไม่กี่หน้า",
    openExistingNote: "โฟลเดอร์ Obsidian หรือโฟลเดอร์ Markdown ใดก็ได้ ไม่มีการคัดลอกหรือย้ายไฟล์",
    promise: ["อยู่ในคอมพิวเตอร์ของคุณ", "Markdown ธรรมดา", "ไม่ต้องมีบัญชี"],
    folderNote: {
      title: "เปิดโฟลเดอร์นี้ตรงที่อยู่เดิมไหม", // REVIEW
      body: "Thoth เปิดไฟล์เหล่านี้ตรงที่อยู่เดิม และแก้ไฟล์เฉพาะตอนที่คุณแก้เท่านั้น Thoth เก็บโฟลเดอร์ .thoth เล็ก ๆ ไว้ที่นี่สำหรับข้อมูลของตัวเอง", // REVIEW
      obsidian: "Obsidian ยังใช้ไฟล์ชุดเดียวกันนี้ต่อได้ Thoth ไม่เปลี่ยนการตั้งค่าของ Obsidian", // REVIEW
      open: "เปิด", // REVIEW
      another: "เลือกโฟลเดอร์อื่น", // REVIEW
    },
    whereNext: {
      title: "ไปที่ไหนต่อ", // REVIEW
      lede: "Private Space ในเครื่องนี้ และเวิร์กสเปซที่คุณใช้ร่วมกับทีม", // REVIEW
      justLeft: "เพิ่งปิด", // REVIEW
      newSpace: "Private Space ใหม่", // REVIEW
      openFolder: "เปิดโฟลเดอร์", // REVIEW
      server: (name, state) => `${name}, ${state}`,
      signIn: (server) => `เข้าสู่ระบบ ${server}`, // REVIEW
      connectLede: "ใส่ที่อยู่เซิร์ฟเวอร์ที่ทีมให้มา แล้วค่อยเข้าสู่ระบบ", // REVIEW
      connectButton: "เชื่อมต่อ", // REVIEW
    },
    ready: "พร้อมแล้ว",
    readyLede: " เป็น Private Space แล้ว ทุกอย่างที่คุณเขียนที่นี่คือไฟล์ Markdown ในโฟลเดอร์นั้น",
    startWriting: "เริ่มเขียน",
    importFrom: "นำเข้าจาก Notion หรือ Obsidian",
  },

  shell: {
    sidebar: "แถบด้านข้าง",
    search: "ค้นหา",
    local: "ในเครื่อง",
    pages: "หน้า",
    spaceKind: "Private Space",
    workspaceKind: (server) => `${server} · เวิร์กสเปซ`,
    spaceFailed: "ยังบันทึกการแก้ไขไม่ได้ จึงยังเปิดพื้นที่นี้ไว้ ตรวจสอบหน้าที่เปิดอยู่ แล้วลองอีกครั้ง",
    views: "มุมมอง", // REVIEW
    pagesInSpace: "หน้าใน Private Space นี้",
    privateSection: (label) => `Private Space ${label}`,
    sectionOptions: (name) => `ตัวเลือกของส่วน ${name}`,
    sectionGripTip: "ลากเพื่อย้าย หรือคลิกเพื่อดูตัวเลือก",
    sectionMenu: (name) => `ส่วน: ${name}`,
    moveSectionUp: "ย้ายส่วนขึ้น",
    moveSectionDown: "ย้ายส่วนลง",
    sectionMoved: (name, position, total) => `ย้าย ${name} ไปลำดับที่ ${count(position)} จาก ${count(total)}`,
    noPages: "ยังไม่มีหน้า",
    newPage: "หน้าใหม่",
    newFolder: "โฟลเดอร์ใหม่",
    untitledFolder: "โฟลเดอร์ไม่มีชื่อ",
    folderCreated: (name) => `สร้างโฟลเดอร์ ${name} แล้ว`,
    untitledPage: "ไม่มีชื่อ",
    pageCreated: (name) => `สร้างหน้า ${name} แล้ว`, // REVIEW
    windowFailed: (reason) => `ย้ายแท็บไปหน้าต่างใหม่ไม่ได้: ${reason}`,
    leave: "กลับไปที่ Private Space", // REVIEW
    switcher: {
      label: (space) => `${space}, Private Space: สลับพื้นที่`,
      workspaceLabel: (workspace, server) => `${workspace}, ${server} · เวิร์กสเปซ: สลับพื้นที่`,
      tip: "สลับ Private Space หรือเวิร์กสเปซ", // REVIEW
      menu: "สลับพื้นที่", // REVIEW
      find: "พิมพ์เพื่อค้นหา", // REVIEW
      onThisMac: "ในเครื่อง Mac นี้", // REVIEW
      onThisComputer: "ในคอมพิวเตอร์เครื่องนี้",
      connected: "เชื่อมต่อแล้ว", // REVIEW
      signedOut: "ออกจากระบบแล้ว", // REVIEW
      unreachable: "เชื่อมต่อไม่ได้", // REVIEW
      connecting: "กำลังเชื่อมต่อ…", // REVIEW
      members: (n) => `เวิร์กสเปซ · ${n.toLocaleString()} คน`, // REVIEW
      all: "ดู Private Space ทั้งหมด", // REVIEW
      add: "เพิ่ม Private Space", // REVIEW
      connect: "เชื่อมต่อกับเซิร์ฟเวอร์", // REVIEW
      demo: "หรือลองใช้เซิร์ฟเวอร์ทดลองฟรี", // REVIEW
    },
    leaveFailed: "ยังบันทึกการแก้ไขไม่ได้ จึงยังเปิด Private Space นี้ไว้ ตรวจสอบหน้าที่เปิดอยู่ แล้วลองอีกครั้ง", // REVIEW
    discardAndClose: "ทิ้งการแก้ไขแล้วปิด",
    closeUnsaved: (pages) =>
      `${pages.length > 0 ? `บันทึกการแก้ไขใน ${pages.map((p) => `“${p}”`).join(", ")} ไม่ได้` : "บันทึกการแก้ไขบางส่วนในหน้าต่างนี้ไม่ได้"} หน้าต่างนี้จึงยังเปิดอยู่ ตรวจดูหน้านั้น หรือคัดลอกข้อความเก็บไว้ที่อื่นก่อน แล้วค่อยปิดหน้าต่างอีกครั้ง`,
    titleNotUpdated: (name) => `เปลี่ยนชื่อเป็น ${name} แล้ว แต่ไม่ได้อัปเดตชื่อภายในหน้า เพราะหน้านี้มีการเปลี่ยนแปลง`,
    unsavedChanges: "หน้าที่เปิดอยู่มีการเปลี่ยนแปลงที่ยังบันทึกไม่ได้",
    settings: "การตั้งค่า",
    revealFailed: (detail) => `แสดงในตัวจัดการไฟล์ไม่ได้: ${detail}`, // REVIEW
    trashName: { mac: "ถังขยะ", windows: "ถังรีไซเคิล", linux: "ถังขยะ" }, // REVIEW
    watchError: (detail) => `การเปลี่ยนแปลงจากนอก Thoth อาจไม่แสดงขึ้นมาเอง: ${detail}`,
    networkNotice: "Private Space นี้อยู่บนไดรฟ์เครือข่ายหรือไดรฟ์ที่ซิงก์ โน้ตของคุณใช้งานได้ตามปกติ และ Thoth เก็บข้อมูลของตัวเองไว้ในคอมพิวเตอร์เครื่องนี้ โปรดอย่าแก้ไขหน้าเดียวกันบนสองเครื่องพร้อมกัน", // REVIEW
  },


  search: {
    title: "ค้นหา",
    label: "ค้นหาหน้า",
    placeholder: "ค้นหาหน้า หรือพิมพ์ > เพื่อใช้คำสั่ง",
    results: "ผลการค้นหา",
    recent: "หน้าที่เปิดล่าสุด", // REVIEW
    none: (query) => `ไม่มีหน้าที่ตรงกับ “${query}”`,
  },

  page: {
    readOnly: "ไฟล์นี้ไม่ใช่ UTF-8 ที่ถูกต้อง Thoth จึงเปิดให้อ่านอย่างเดียวและจะไม่เขียนทับเด็ดขาด หากต้องการแก้ไข ให้เปิดด้วยโปรแกรมอื่น",
    goneTitle: "หน้านี้ไม่มีแล้ว",
    goneDetail: (path) => `ไม่มี ${path} บนดิสก์แล้ว`,
  },

  opened: {
    openFolder: "เปิดโฟลเดอร์ของไฟล์นี้เป็น Private Space", // REVIEW
    openFolderFailed: "เปิดโฟลเดอร์ของไฟล์นี้เป็น Private Space ไม่ได้", // REVIEW
    goneTitle: "ไฟล์นี้ไม่มีแล้ว", // REVIEW
    goneDetail: (name) => `${name} ถูกย้ายหรือลบนอก Thoth`, // REVIEW
    loadFailed: "Thoth เปิดไฟล์นี้ไม่ได้", // REVIEW
  },

  settings: {
    title: "การตั้งค่า",
    groups: { you: "คุณ", space: "Private Space นี้", connections: "การเชื่อมต่อ", app: "แอป" },
    privateSpace: "Private Space",
    local: "ในเครื่อง",
    vaultNote: "หน้าต่าง ๆ คือไฟล์ Markdown ในโฟลเดอร์นี้ ดัชนีการค้นหาอยู่ในคอมพิวเตอร์เครื่องนี้ และสร้างใหม่ได้เสมอ", // REVIEW
    reveal: { mac: "แสดงใน Finder", windows: "แสดงใน File Explorer", linux: "แสดงในตัวจัดการไฟล์" },
    switchSpace: "เปลี่ยน Private Space",
    appearance: "หน้าตา",
    language: "ภาษา",
    languageHint: "ตามระบบ คือใช้ภาษาเดียวกับคอมพิวเตอร์ของคุณ",
    system: "ตามระบบ",
    theme: "ธีม",
    themeHint: "ตามระบบจะใช้โหมดสว่างหรือมืดตามที่ตั้งไว้ในคอมพิวเตอร์",
    editor: "ตัวแก้ไข",
    editorNote: "ทั้งสองโหมดแก้ไขไฟล์ Markdown ไฟล์เดียวกัน สลับโหมดของหน้าไหนก็ได้ด้วย Ctrl/Cmd+Shift+E หรือปุ่มสลับด้านบนของหน้า",
    defaultMode: "โหมดแก้ไขเริ่มต้น",
    // Settings → Editor → Link previews (ADR-0020).
    linkPreviews: "ตัวอย่างลิงก์",
    linkPreviewsNote: "ลิงก์ที่อยู่บรรทัดเดียวโดด ๆ แสดงการ์ดที่มีชื่อ คำอธิบาย และรูปของหน้านั้นได้ Thoth จะดึงข้อมูลมาให้ ซึ่งทำให้เว็บไซต์รู้ว่าคุณเปิดดู ส่วนลิงก์ในหน้าของเวิร์กสเปซจะรอจนกว่าคุณจะกดโหลดตัวอย่าง",
    linkPreviewModes: { on: "เปิด", paste: "เฉพาะลิงก์ที่ฉันวาง", off: "ปิด" },
    clearLinkPreviews: "ล้างตัวอย่างลิงก์",
    linkPreviewsCleared: "ล้างตัวอย่างลิงก์แล้ว",
    linkPreviewsClearFailed: "ล้างตัวอย่างลิงก์ไม่ได้",
    index: "ดัชนีการค้นหา",
    indexNote: "การสร้างดัชนีใหม่จะอ่านทุกไฟล์อีกครั้งแล้วสร้างดัชนีขึ้นใหม่ ไฟล์ของคุณไม่ถูกเปลี่ยน",
    rebuild: "สร้างดัชนีใหม่",
    rebuilding: "กำลังสร้างดัชนีใหม่…",
    rebuilt: (pages) => `สร้างดัชนีใหม่แล้ว (อ่าน ${count(pages)} หน้า)`,
    meaningScope: {
      title: "ค้นหาตามความหมาย", // REVIEW
      memories: "ความจำ", // REVIEW
      all: "ความจำและโน้ต", // REVIEW
      note: "เมื่อเลือก ความจำและโน้ต การค้นหาและเอเจนต์ของคุณจะหาหน้าจากความหมายได้ด้วย สำหรับครั้งแรก Thoth จะอ่านทุกหน้าบนคอมพิวเตอร์เครื่องนี้ ซึ่งอาจใช้เวลาสักพักถ้า Private Space มีขนาดใหญ่ ระหว่างนั้นยังสามารถใช้งาน Thoth ได้ตามปกติ",
      building: (done, total) => `กำลังเตรียมหน้าให้ค้นหาตามความหมายได้… ${count(done)} จาก ${count(total)}`, // REVIEW
      offHint: "ถ้าเปลี่ยนกลับเป็น ความจำ Thoth จะลบข้อมูลที่สร้างไว้สำหรับโน้ต โน้ตของคุณยังอยู่เหมือนเดิม ถ้าเลือก ความจำและโน้ต อีกครั้ง Thoth จะอ่านทุกหน้าใหม่",
      needsModule: "ก่อนใช้งาน ให้ดาวน์โหลด “ค้นหาตามความหมาย” ที่การตั้งค่า → โมดูล",
    },
    importExport: "นำเข้าโน้ต",
    importNote: "นำหน้าเข้ามาจาก Notion หรือ Obsidian Thoth แค่อ่านต้นฉบับของคุณเท่านั้น",
    importFrom: "นำเข้าจาก Notion หรือ Obsidian",
    importMemories: "นำเข้าความจำจาก Claude Code หรือ Codex",
    gettingStarted: "เริ่มต้นใช้งาน",
    tourNote: "ทัวร์สั้น ๆ ของแถบด้านข้าง การค้นหา ตัวแก้ไข แท็บ และการกลับไปที่ Private Space", // REVIEW
    showTour: "แสดงทัวร์อีกครั้ง",
  },

  // การตั้งค่า → วันนี้ (ADR-0051). REVIEW: ทั้งกลุ่มนี้
  backups: {
    title: "การสำรองข้อมูล",
    off: "สำรอง Private Space นี้ไว้ในโฟลเดอร์ที่คุณเลือก: โฟลเดอร์อื่น ไดรฟ์ภายนอก หรือโฟลเดอร์ใน iCloud Drive หรือ Google Drive",
    choose: "เลือกโฟลเดอร์…",
    change: "เปลี่ยนโฟลเดอร์…",
    stop: "หยุดสำรองข้อมูล",
    stopped: (path) => `การสำรองข้อมูลปิดอยู่ ไฟล์สำรองของคุณยังอยู่ที่ ${path}`,
    resume: "เปิดการสำรองข้อมูลอีกครั้ง", // REVIEW
    goesTo: (path) => `ไฟล์สำรองจะอยู่ที่ ${path}`,
    cloud: "ถ้าโฟลเดอร์นี้อยู่ใน iCloud Drive, Google Drive หรือบริการคล้ายกัน บริการนั้นจะอัปโหลดไฟล์สำรองของคุณ",
    last: (when, files, size) => `สำรองล่าสุด: ${when} ${count(files)} ไฟล์ ${size}`,
    none: "ยังไม่มีการสำรอง",
    failed: (reason, when) => `สำรองครั้งล่าสุดไม่สำเร็จ: ${reason}${when ? ` สำรองที่สำเร็จล่าสุด: ${when}` : ""}`,
    reasons: {
      missing: "ไม่พบโฟลเดอร์ (ไดรฟ์เสียบอยู่หรือไม่)",
      full: "ดิสก์ของโฟลเดอร์นี้เต็ม",
      denied: "Thoth ไม่มีสิทธิ์เขียนในโฟลเดอร์นี้",
      failed: "เกิดข้อผิดพลาด (ดูรายละเอียดในไฟล์บันทึกของ Thoth)",
    },
    now: "สำรองเลย",
    running: (done, total) => `กำลังสำรอง… ${count(done)} จาก ${count(total)} ไฟล์`,
    schedule: "วันละครั้งขณะที่ Thoth เปิดอยู่ Thoth เก็บไว้ 10 ชุดล่าสุด",
    unavailable: "การสำรองข้อมูลปิดอยู่บนเครื่องนี้ เพราะ Thoth ไม่มีโฟลเดอร์ของตัวเองให้เก็บการตั้งค่า",
    problem: (message) => `เปลี่ยนการสำรองข้อมูลไม่ได้: ${message}`,
    restore: "กู้คืนจากไฟล์สำรอง…",
    restoreIntro: "Thoth จะแตกไฟล์สำรองลงในโฟลเดอร์ใหม่และเปิดในหน้าต่างใหม่ Private Space ปัจจุบันของคุณจะไม่ถูกเปลี่ยน",
    restored: (files, path) => `กู้คืน ${count(files)} ไฟล์ไว้ที่ ${path} แล้ว`,
    renamed: (n) => `มี ${count(n)} ไฟล์ที่ใช้ชื่อเดิมบนเครื่องนี้ไม่ได้ จึงเปลี่ยนชื่อให้:`,
    renamedLinks: "ลิงก์ที่ชี้ไปยังหน้าที่ถูกเปลี่ยนชื่อไม่ได้เปลี่ยนตาม ลิงก์ที่ใช้ชื่อเดิมอาจต้องแก้ไข",
    openRestored: "เปิดโฟลเดอร์นี้",
    restoreProblem: (message) => `กู้คืนไฟล์สำรองไม่ได้: ${message}`,
  },

  pageHistory: {
    title: "ประวัติของหน้า",
    note: (size) => `Thoth เก็บฉบับก่อนหน้าของหน้าต่าง ๆ ไว้บนเครื่องนี้: ทุกฉบับเป็นเวลา 7 วัน จากนั้นวันละฉบับจนครบ 90 วัน ใช้พื้นที่ ${size}`,
    baseline: (done, total) => `กำลังเก็บสำเนาแรกของแต่ละหน้า… ${count(done)} จาก ${count(total)}`,
    capped: "พื้นที่ประวัติเต็ม Thoth จึงเก็บฉบับเก่าไว้น้อยลง",
    broken: (date) => `ประวัติของหน้าหยุดทำงานเมื่อ ${date} และเริ่มใหม่แล้ว ข้อมูลเดิมเก็บแยกไว้ในโฟลเดอร์ข้อมูลของ Thoth`,
    off: "ประวัติของหน้าปิดอยู่บนเครื่องนี้ เพราะ Thoth ไม่มีโฟลเดอร์ของตัวเองให้เก็บ",
    workspaces: "หน้าในเวิร์กสเปซเก็บประวัติไว้บนเซิร์ฟเวอร์ของเวิร์กสเปซนั้น ไม่ใช่บนเครื่องนี้",
    deletedPages: "หน้าที่ลบแล้ว…",
    clear: "ลบประวัติของหน้า…",
    clearTitle: "ลบประวัติของหน้าหรือไม่",
    clearBody: "ลบฉบับก่อนหน้าทั้งหมดของหน้าใน Private Space นี้ออกจากเครื่องนี้หรือไม่ หน้าที่คุณลบไปแล้วจะนำกลับมาไม่ได้อีก หน้าที่มีอยู่ตอนนี้ยังอยู่เหมือนเดิม และย้อนกลับไม่ได้",
    clearDeleted: (n, more) => `หน้าที่ลบแล้ว ${count(n)} หน้า${more ? "ขึ้นไป" : ""}จะหายไปถาวร`,
    clearConfirm: "ลบประวัติของหน้า",
    cancel: "ยกเลิก",
    cleared: "ลบประวัติของหน้าแล้ว",
    failed: (message) => `ลบประวัติของหน้าไม่ได้: ${message}`,
    deleted: {
      title: "หน้าที่ลบแล้ว",
      command: "หน้าที่ลบแล้ว",
      filter: "ค้นหาหน้าที่ลบแล้ว",
      list: "หน้าที่ลบแล้ว",
      deletedOn: (date) => `ลบเมื่อ ${date}`,
      outside: "นอก Thoth",
      versions: "ฉบับต่าง ๆ",
      text: "ข้อความของฉบับนี้",
      bringBack: "นำฉบับนี้กลับมา",
      comesBack: (where) => `หน้านี้จะกลับมาที่ ${where}`,
      folderGone: (folder, space) => `โฟลเดอร์ ${folder} ของหน้านี้ไม่อยู่แล้ว จึงจะกลับมาที่ชั้นบนสุดของ ${space}`, // REVIEW
      renamed: (name, restored) => `มีหน้าชื่อ “${name}” อยู่แล้ว หน้านี้จึงจะกลับมาเป็น “${restored}” ไม่มีอะไรถูกเขียนทับ`,
      restoredName: (name, n) => (n === 1 ? `${name} (กู้คืน)` : `${name} (กู้คืน ${n})`),
      broughtBack: (name, where) => `นำ “${name}” กลับมาที่ ${where} แล้ว`,
      folderGoneAfter: (folder) => `โฟลเดอร์ ${folder} ไม่อยู่แล้ว`,
      renamedAfter: (name) => `มีหน้าชื่อ “${name}” อยู่แล้ว หน้านี้จึงได้ชื่อใหม่`,
      open: (name) => `เปิด “${name}”`,
      undone: (name) => `“${name}” กลับไปอยู่ในหน้าที่ลบแล้ว สิ่งที่แก้ไขหลังจากนั้นเก็บไว้เป็นฉบับหนึ่ง`, // REVIEW
      undoFailed: (message) => `เลิกทำไม่ได้: ${message}`,
      unsaved: "บันทึกการแก้ไขบางส่วนไม่ได้ จึงยังไม่ได้เลิกทำอะไร",
      moved: "หน้านี้ถูกย้ายหรือแทนที่ จึงไม่ได้เลิกทำอะไร",
      trashHint: "หน้านี้อาจยังอยู่ในถังขยะของระบบด้วย",
      empty: "ยังไม่มีหน้าที่ลบแล้วซึ่งมีประวัติบนเครื่องนี้",
      noMatch: "ไม่มีหน้าที่ลบแล้วที่ตรงกัน",
      failed: (message) => `นำกลับมาไม่ได้: ${message}`,
      broken: "ประวัติของหน้าใช้งานไม่ได้ในตอนนี้ หน้าของคุณยังปลอดภัย",
    },
  },

  daily: {
    title: "วันนี้", // REVIEW
    on: "บันทึกประจำวัน", // REVIEW
    onHint: (keys) => `กดการ์ด “วันนี้” ในหน้าแรกหรือกด ${keys} เพื่อเปิดหน้าของวันนี้`,
    note: "ที่ที่การ์ดวันนี้ในหน้าแรกและ Alt+Shift+T ใช้เก็บหน้าของวันนี้ใน Private Space นี้ และหน้าที่ใช้เป็นแม่แบบ บันทึกไว้ในโฟลเดอร์นี้ จึงติดไปกับโฟลเดอร์", // REVIEW
    folder: "โฟลเดอร์", // REVIEW
    folderHint: "เว้นว่างไว้เพื่อใช้ระดับบนสุดของ Private Space นี้", // REVIEW
    pattern: "ชื่อไฟล์", // REVIEW
    patternHint: "YYYY ปี, YY ปีสองหลัก, MM หรือ M เดือน, MMM หรือ MMMM ชื่อเดือน, DD หรือ D วัน, ddd หรือ dddd ชื่อวัน, [ข้อความ] ใช้ตามที่เขียน, / สำหรับโฟลเดอร์ย่อย ชื่อเดือนและวันเป็นภาษาอังกฤษ ปีเป็น ค.ศ.", // REVIEW
    template: "แม่แบบ", // REVIEW
    templateHint: "หน้าที่ใช้เริ่มต้น เช่น Templates/Daily.md เว้นว่างไว้ถ้าไม่ใช้ {{date}}, {{time}} และ {{title}} ในหน้านั้นจะถูกเติมให้", // REVIEW
    preview: (path) => `หน้าของวันนี้: ${path}`, // REVIEW
    save: "บันทึก", // REVIEW
    saved: "บันทึกแล้ว", // REVIEW
    reset: "ใช้ค่าเริ่มต้นของ Thoth", // REVIEW
    saveFailed: (reason) => `บันทึกไม่ได้: ${reason}`, // REVIEW
    problems: {
      folder: "ใช้ชื่อโฟลเดอร์นี้ไม่ได้ ใช้พาธภายใน Private Space นี้ ที่ไม่มี .thoth, .obsidian หรืออักขระอย่าง : * ?", // REVIEW
      template: "แม่แบบต้องเป็นหน้า .md ภายใน Private Space นี้", // REVIEW
      empty: "ใส่รูปแบบชื่อไฟล์", // REVIEW
      token: (token) => `Thoth สร้าง ${token} ไม่ได้ ใช้ตัวที่ระบุไว้ด้านล่าง หรือใส่ข้อความใน [วงเล็บเหลี่ยม]`, // REVIEW
      bracket: "มี [ ที่ไม่ได้ปิดด้วย ]", // REVIEW
      name: "รูปแบบนี้สร้างชื่อไฟล์ที่ใช้ไม่ได้ ใช้ / คั่นระหว่างส่วนเท่านั้น และไม่ใช้อักขระอย่าง : * ?", // REVIEW
    },
    obsidian: {
      title: "ใช้โฟลเดอร์โน้ตรายวันของ Obsidian ไหม", // REVIEW
      ask: (folder) => `ใช้ ${folder} สำหรับวันนี้ แบบที่ Obsidian ใช้ไหม`, // REVIEW
      topLevel: "ระดับบนสุดของโฟลเดอร์นี้", // REVIEW
      folder: "โฟลเดอร์", // REVIEW
      pattern: "ชื่อไฟล์", // REVIEW
      template: "แม่แบบ", // REVIEW
      none: "ไม่มี", // REVIEW
      once: "Thoth อ่านการตั้งค่าของ Obsidian ครั้งนี้ครั้งเดียว และไม่แก้ไขเลย คุณเปลี่ยนได้ภายหลังที่ การตั้งค่า → วันนี้", // REVIEW
      cannot: (reason) => `Thoth ใช้ชื่อไฟล์นี้ไม่ได้: ${reason}`, // REVIEW
      use: "ใช้เลย", // REVIEW
      keep: "ใช้ของ Thoth", // REVIEW
      choose: "เลือกในการตั้งค่า", // REVIEW
    },
  },

  // ทัวร์ครั้งแรก (ADR-0032). REVIEW: ทั้งกลุ่มนี้
  tour: {
    progress: (step, total) => `${count(step)} จาก ${count(total)}`,
    back: "ย้อนกลับ",
    next: "ถัดไป",
    done: "เสร็จแล้ว",
    skip: "ข้ามทัวร์",
    steps: {
      tree: { title: "หน้าของคุณ", body: "ทุกหน้าและโฟลเดอร์ใน Private Space นี้ คลิกเพื่อเปิด หรือลากเพื่อจัดลำดับ" },
      create: { title: "หน้าและโฟลเดอร์ใหม่", body: "กด + เพื่อสร้างหน้าใหม่ คลิกขวาที่ “หน้า” เพื่อสร้างโฟลเดอร์ใหม่ พิมพ์ > import ในช่องค้นหาเพื่อนำเข้าโน้ตจาก Notion หรือ Obsidian" },
      search: { title: "ค้นหาและคำสั่ง", body: (keys) => `${keys} ค้นหาหน้าใดก็ได้ พิมพ์ > ก่อนเพื่อเรียกคำสั่งด้วยชื่อ` },
      editor: { title: "เขียนเป็นบล็อก", body: "พิมพ์ / ที่บรรทัดว่างเพื่อเปิดเมนูบล็อก ที่จับทางซ้ายของบล็อกใช้ย้ายบล็อกหรือเปิดเมนูของบล็อก" },
      tabs: { title: "แท็บ", body: "ทุกหน้าเปิดในแท็บ คลิกขวาที่แท็บเพื่อปักหมุด หรือแยกไปทางขวา" },
      home: { title: "หน้าแรก ไทม์ไลน์ และบอร์ด", body: "หน้าแรกพาคุณกลับไปทำต่อจากที่ค้างไว้ ไทม์ไลน์เรียงหน้าของคุณตามวันที่ และบอร์ดให้คุณจัดวางหน้าได้อิสระ ใช้ปุ่มสลับพื้นที่ด้านบนเพื่อเปิด Private Space อื่น" },
      assistant: { title: "ผู้ช่วย", body: "ถามผู้ช่วยเกี่ยวกับหน้าของคุณ ผู้ช่วยจะแสดงทุกการเปลี่ยนแปลงให้ดูก่อนเขียนลงไฟล์" },
    },
  },

  // Settings → Notifications (ADR-0018).
  notifications: {
    title: "การแจ้งเตือน",
    system: "การแจ้งเตือนของระบบ",
    systemHint: "เฉพาะตอนที่ Thoth อยู่เบื้องหลัง คือหน้าต่างไม่ได้อยู่ในโฟกัสหรือถูกซ่อนไว้ รายการใต้กระดิ่งจะมีทุกเหตุการณ์เสมอ",
    sound: "เล่นเสียง", // REVIEW
    bellList: "รายการใต้กระดิ่ง",
    bellListHint: "มีทุกเหตุการณ์เสมอ การเปลี่ยนแปลงที่รอตรวจและแอปที่ขออนุญาตจะรออยู่ที่นั่น และบนการ์ดด้านล่างของหน้า จนกว่าคุณจะตอบ", // REVIEW
    alwaysOn: "เปิดอยู่เสมอ",
    waits: "รอคำตอบจากคุณ จึงเปิดอยู่เสมอ",
    kinds: "แสดงการแจ้งเตือนของระบบเมื่อ",
    kind: {
      agentReview: "การแก้ไขพร้อมให้ตรวจ",
      agentFinished: "งานเสร็จแล้ว",
      agentFailed: "งานล้มเหลว",
      agentLimit: "งานหยุดเพราะถึงขีดจำกัด",
      transferDone: "คัดลอกหรือย้ายเสร็จแล้ว",
      transferFailed: "คัดลอกหรือย้ายไม่สำเร็จ",
      importDone: "นำเข้าเสร็จแล้ว",
      importFailed: "นำเข้าเสร็จแล้ว แต่มีข้อผิดพลาด",
      saveConflict: "การบันทึกขัดกัน",
      update: "มีเวอร์ชันใหม่ออกแล้ว",
      memories: "เอเจนต์บันทึกความจำ", // REVIEW
      backupStale: "ไม่ได้สำรองข้อมูลมาระยะหนึ่ง",
    },
    groups: { agent: "ผู้ช่วย Thoth", transfer: "คัดลอกและย้าย", import: "นำเข้า", editor: "การแก้ไข" },
    updateEntry: "เพิ่มเวอร์ชันใหม่ลงในรายการใต้กระดิ่ง",
    memoriesEntry: "เพิ่มความจำที่เอเจนต์บันทึกลงในรายการใต้กระดิ่ง", // REVIEW
    privacy: "การแจ้งเตือนจะบอกชื่อหน้า โฟลเดอร์ เวิร์กสเปซ และเอเจนต์เท่านั้น ไม่แสดงเนื้อหาของหน้า สิ่งที่เอเจนต์เขียน หรืองานที่คุณสั่ง",
    click: "คลิกการแจ้งเตือนเพื่อนำ Thoth ขึ้นมาด้านหน้า เรื่องที่แจ้งอยู่บนสุดของรายการใต้กระดิ่ง",
  },

  // The update notice (ADR-0022).
  /** การตั้งค่า → ความช่วยเหลือและความคิดเห็น (ADR-0033) */
  helpFeedback: {
    title: "ความช่วยเหลือและความคิดเห็น", // REVIEW
    intro: "เจอปัญหา มีไอเดีย หรือมีคำถาม ส่งมาได้เลย ระบบจะส่งเฉพาะข้อมูลที่คุณให้เราและส่งเฉพาะข้อมูลที่จำเป็น เช่น เวอร์ชันของแอปกับข้อมูลระบบหากคุณเปิดไว้ และรายงานของแอปหากคุณต้องการส่ง",
    send: "ส่งความคิดเห็น…", // REVIEW
    email: (address: string) => `หรือเขียนถึง ${address}`, // REVIEW
    saveDiagnostics: "บันทึกข้อมูลวินิจฉัย…", // REVIEW
    diagnosticsSaved: "บันทึกแล้ว", // REVIEW
    diagnosticsNotSaved: "ไม่ได้บันทึก", // REVIEW
    diagnosticsFailed: "บันทึกข้อมูลวินิจฉัยไม่สำเร็จ", // REVIEW
    keepLog: "เก็บรายงานของแอปไว้ในคอมพิวเตอร์เครื่องนี้", // REVIEW
    keepLogHint: "รายงานข้อผิดพลาดขนาดเล็กที่เก็บไว้ในเครื่องนี้เท่านั้น คุณแนบไปกับการแจ้งปัญหาได้ ปิดแล้วรายงานจะถูกลบ", // REVIEW
  },

  updates: {
    popup: (version) => `Thoth ${version} ออกแล้ว`,
    body: (date) => `${date ? `เผยแพร่เมื่อ ${date} ` : ""}ปุ่มดาวน์โหลดจะเปิดหน้าดาวน์โหลดในเบราว์เซอร์ของคุณ Thoth ไม่ติดตั้งให้เอง`,
    download: "ดาวน์โหลด",
    whatsNew: "มีอะไรใหม่",
    later: "ไว้ทีหลัง",
    skip: "ข้ามเวอร์ชันนี้",
    announce: (version) => `Thoth เวอร์ชันใหม่ ${version} ออกแล้ว`,
    openFailed: "เปิดเบราว์เซอร์ไม่ได้",
    general: "การอัปเดต", // REVIEW
    notify: "แจ้งฉันเมื่อมีเวอร์ชันใหม่",
    notifyHint: "เมื่อเปิดแอป และวันละครั้งระหว่างที่ยังเปิดอยู่ Thoth จะถามที่ download.thothnotes.com ว่าเวอร์ชันล่าสุดคืออะไร โดยส่งไปเพียงหมายเลขเวอร์ชันของตัวเองเท่านั้น ถ้าปิดไว้ จะไม่มีการส่งคำขอเลย",
    current: (version) => `คุณใช้ Thoth ${version}`,
    checkNow: "ตรวจสอบเดี๋ยวนี้",
    checking: "กำลังตรวจสอบ…",
    upToDate: "คุณใช้เวอร์ชันล่าสุดแล้ว",
    available: (version) => `Thoth ${version} ออกแล้ว`,
    failed: "ตรวจสอบไม่ได้ ลองใหม่ภายหลัง",
    off: "เปิด “แจ้งฉันเมื่อมีเวอร์ชันใหม่” เพื่อตรวจสอบ",

    // In-app updates (ADR-0034). REVIEW: every string below needs a native reader.
    bodyInApp: (date) => `${date ? `เผยแพร่เมื่อ ${date} ` : ""}ปุ่มอัปเดตจะดาวน์โหลด ตรวจว่า Thoth เป็นผู้ลงนาม แล้วติดตั้งให้ คุณเลือกได้ว่าจะรีสตาร์ตเมื่อไร`, // REVIEW
    update: "อัปเดต", // REVIEW
    install: "ดาวน์โหลดและติดตั้งอัปเดตในแอป", // REVIEW
    installHint: "เมื่อคุณกดอัปเดต Thoth จะดาวน์โหลดเวอร์ชันใหม่จาก download.thothnotes.com ตรวจลายเซ็น แล้วติดตั้งให้ ถ้าปิดไว้ ปุ่มดาวน์โหลดจะเปิดหน้าดาวน์โหลดแทน",
    installOnQuit: "ติดตั้งอัปเดตเมื่อออกจาก Thoth",
    installOnQuitHint:
      "เมื่อพบเวอร์ชันใหม่ Thoth จะดาวน์โหลดไว้เบื้องหลังและตรวจลายเซ็น แล้วติดตั้งตอนที่คุณออกจากแอป หลังบันทึกการแก้ไขของคุณแล้ว Thoth จะไม่เปิดขึ้นมาเองอีก ปุ่มรีสตาร์ตเดี๋ยวนี้ยังใช้ได้เหมือนเดิม", // REVIEW
    installOnQuitUnsupported: "Thoth ชุดนี้ติดตั้งด้วยตัวติดตั้งที่ต้องขอสิทธิ์ผู้ดูแลระบบ จึงติดตั้งอัปเดตเองตอนออกจากแอปไม่ได้ ใช้ปุ่มรีสตาร์ตเดี๋ยวนี้แทน", // REVIEW
    downloadingTitle: (version) => `กำลังอัปเดตเป็น Thoth ${version}`, // REVIEW
    downloading: "กำลังดาวน์โหลด…", // REVIEW
    progressLabel: "ความคืบหน้าการดาวน์โหลด", // REVIEW
    progress: (received, total) => {
      const mb = (n: number) => `${(n / 1_048_576).toFixed(1)} MB`;
      return total ? `${Math.floor((received / total) * 100)}% (${mb(received)} จาก ${mb(total)})` : mb(received); // REVIEW
    },
    cancel: "ยกเลิก",
    readyTitle: (version) => `Thoth ${version} พร้อมแล้ว`, // REVIEW
    readyInstalled: "ติดตั้งแล้ว รีสตาร์ต Thoth เพื่อใช้งาน การแก้ไขของคุณจะถูกบันทึกก่อน", // REVIEW
    readyOnRestart: "จะติดตั้งเมื่อ Thoth รีสตาร์ต Thoth จะปิดไปครู่หนึ่ง การแก้ไขของคุณจะถูกบันทึกก่อน", // REVIEW
    readyOnQuit: "จะติดตั้งเมื่อคุณออกจาก Thoth หลังบันทึกการแก้ไขของคุณแล้ว หรือรีสตาร์ตเดี๋ยวนี้เพื่อใช้งานทันที",
    restartNow: "รีสตาร์ตเดี๋ยวนี้", // REVIEW
    restarting: "กำลังรีสตาร์ต…", // REVIEW
    saveFailed: "บันทึกการแก้ไขบางส่วนไม่ได้ Thoth จึงยังไม่รีสตาร์ต ตรวจดูปัญหาในหน้านั้นแล้วลองใหม่", // REVIEW
    tryAgain: "ลองอีกครั้ง",
    stopped: "Thoth ยังไม่รีสตาร์ต เพราะบันทึกการแก้ไขในหน้าต่างอื่นไม่ได้ หน้าต่างนั้นแสดงอยู่ด้านหน้าแล้ว และบอกว่าเป็นหน้าไหน",
    busy: (runs) => `ผู้ช่วย ${runs} รายการยังทำงานอยู่ การรีสตาร์ตจะหยุดงานนั้น`, // REVIEW
    restartAnyway: "รีสตาร์ตเลย", // REVIEW
    failedTitle: (version) => `ไม่ได้ติดตั้ง Thoth ${version}`, // REVIEW
    failedReason: {
      offline: "Thoth ดาวน์โหลดอัปเดตไม่ได้ ตรวจการเชื่อมต่อแล้วลองใหม่ หรือดาวน์โหลดจากเว็บไซต์", // REVIEW
      verify: "ยืนยันไม่ได้ว่าอัปเดตนี้ลงนามโดย Thoth จึงไม่ได้ติดตั้งอะไรเลย ดาวน์โหลดจากเว็บไซต์แทน", // REVIEW
      disk: "พื้นที่ดิสก์ไม่พอสำหรับอัปเดต ลบไฟล์ที่ไม่ใช้แล้วลองใหม่ หรือดาวน์โหลดจากเว็บไซต์", // REVIEW
      cancelled: "ยกเลิกอัปเดตแล้ว ไม่ได้ติดตั้งอะไร", // REVIEW
      failed: "ติดตั้งอัปเดตไม่ได้ ดาวน์โหลดจากเว็บไซต์แทน", // REVIEW
      quit: "ไม่ได้ติดตั้งตอนที่ Thoth ปิด คุณจึงยังใช้เวอร์ชันเดิมอยู่ ลองอีกครั้ง หรือดาวน์โหลดจากเว็บไซต์",
    },
    announceProgress: (version, percent) => `กำลังดาวน์โหลด Thoth ${version}: ${percent}%`, // REVIEW
    announceReady: (version) => `Thoth ${version} พร้อมแล้ว รีสตาร์ตเพื่อใช้งาน`, // REVIEW
    announceFailed: (version) => `ไม่ได้ติดตั้ง Thoth ${version}`, // REVIEW
  },

  pdfToPage: {
    title: "หน้าจาก PDF", // REVIEW
    command: "หน้าจาก PDF…", // REVIEW
    reading: "กำลังอ่าน PDF…", // REVIEW
    progress: (page, pages) => `หน้า ${count(page)} จาก ${count(pages)}`, // REVIEW
    limit: "ได้สูงสุด 50 หน้าและ 50 MB หน้าที่มีข้อความอยู่แล้วจะอ่านตามนั้น หน้าอื่นอ่านด้วย OCR บนคอมพิวเตอร์เครื่องนี้", // REVIEW
    cancel: "ยกเลิก", // REVIEW
    close: "ปิด", // REVIEW
    openSettings: "เปิดการตั้งค่า", // REVIEW
    notInstalled: "ยังไม่ได้ดาวน์โหลด OCR ดาวน์โหลดได้ที่ การตั้งค่า → โมดูล แล้วลองอีกครั้ง", // REVIEW
    tooLarge: "PDF นี้ใหญ่เกิน 50 MB", // REVIEW
    badFile: "อ่านไฟล์นี้เป็น PDF ไม่ได้", // REVIEW
    timeout: "อ่านนานเกินไปจึงหยุดแล้ว ไม่ได้สร้างหน้าใด", // REVIEW
    failed: "อ่าน PDF ไม่ได้ ไม่ได้สร้างหน้าใด", // REVIEW
    untitled: "ไฟล์ PDF", // REVIEW
    importedFrom: "นำเข้าจาก ", // REVIEW
    firstPages: (read, total) => `อ่านเฉพาะ ${count(read)} หน้าแรกจากทั้งหมด ${count(total)} หน้า`, // REVIEW
    pageHeading: (n) => `หน้า ${count(n)}`, // REVIEW
  },

  // Settings → Modules: the OCR module (ADR-0055).
  modules: {
    title: "โมดูล", // REVIEW
    ocrTitle: "OCR (ภาษาไทยและอังกฤษ)", // REVIEW
    ocrNote: "อ่านข้อความในรูปภาพและ PDF บนคอมพิวเตอร์เครื่องนี้ ใช้ได้กับคำสั่ง คัดลอกข้อความ และ แทรกข้อความด้านล่าง บนรูปภาพ และ หน้าจาก PDF ดาวน์โหลดแยกต่างหาก รูปภาพและ PDF ของคุณไม่ออกจากคอมพิวเตอร์เครื่องนี้", // REVIEW
    unavailable: "Thoth รุ่นนี้ยังไม่มี OCR", // REVIEW
    fast: "เร็ว (แนะนำ)", // REVIEW
    fastNote: "เร็วและแม่นกับภาพหน้าจอและเอกสารพิมพ์", // REVIEW
    second: "ความเห็นที่สอง", // REVIEW
    secondNote: "อีกโมเดลหนึ่งไว้ลองเมื่อแบบเร็วอ่านพลาด อ่านภาษาอังกฤษและตัวเลขได้ดีกว่าเล็กน้อย", // REVIEW
    mb: (bytes) => `${(bytes / 1_048_576).toFixed(1)} MB`,
    download: (size) => `ดาวน์โหลด (${size})`, // REVIEW
    remove: "ลบ", // REVIEW
    removed: (name, size) => `ลบ ${name} แล้ว ได้พื้นที่คืน ${size}`, // REVIEW
    undo: "เลิกทำ", // REVIEW
    restored: (name) => `${name} กลับมาแล้ว`, // REVIEW
    undoGone: "นำกลับไม่สำเร็จ กรุณาดาวน์โหลดใหม่อีกครั้ง",
    cancel: "ยกเลิก", // REVIEW
    needsUpdate: "โมเดลนี้ต้องใช้ Thoth เวอร์ชันใหม่กว่านี้ อัปเดต Thoth ก่อน แล้วจึงดาวน์โหลด",
    update: "อัปเดต", // REVIEW
    uses: (size) => `ใช้พื้นที่ ${size}`, // REVIEW
    updateReady: (size) => `มีโมเดลที่ดีกว่าแล้ว (${size})`, // REVIEW
    downloading: "กำลังดาวน์โหลด…", // REVIEW
    checking: "กำลังตรวจว่าอ่านข้อความได้ถูกต้อง…", // REVIEW
    progressLabel: "ความคืบหน้าการดาวน์โหลด", // REVIEW
    progress: (received, total) => {
      const mb = (n: number) => `${(n / 1_048_576).toFixed(1)} MB`;
      return total ? `${Math.floor((received / total) * 100)}% (${mb(received)} จาก ${mb(total)})` : mb(received); // REVIEW
    },
    failed: {
      offline: "Thoth ดาวน์โหลดไม่ได้ ตรวจการเชื่อมต่อแล้วลองอีกครั้ง", // REVIEW
      verify: "ไฟล์ที่ดาวน์โหลดไม่ตรงกับที่ Thoth คาดไว้ จึงไม่ได้ติดตั้งอะไร ลองใหม่ภายหลัง", // REVIEW
      disk: "พื้นที่ดิสก์ไม่พอ ลบไฟล์บางส่วนแล้วลองอีกครั้ง", // REVIEW
      cancelled: "ยกเลิกการดาวน์โหลดแล้ว ไม่ได้ติดตั้งอะไร", // REVIEW
      failed: "ติดตั้งไม่ได้ ลองใหม่ภายหลัง", // REVIEW
      test: "โมเดลใหม่อ่านภาพทดสอบไม่ถูกต้อง Thoth จึงเก็บของเดิมไว้", // REVIEW
    },
    autoUpdate: "อัปเดตโมเดล OCR อัตโนมัติ", // REVIEW
    autoUpdateHint: "เมื่อ Thoth ตรวจหาอัปเดต จะดาวน์โหลดโมเดล OCR รุ่นใหม่ของตัวเลือกที่คุณดาวน์โหลดไว้ด้วย ถ้าปิด คุณเลือกเองว่าจะอัปเดตเมื่อไร", // REVIEW
    meaningTitle: "ค้นหาตามความหมาย", // REVIEW
    meaningNote: "ให้เอเจนต์ของคุณค้นความจำตามความหมายได้ เช่น ถามว่า “กาแฟที่ฉันสั่งประจำ” ก็เจอความจำเรื่องลาเต้แม้ใช้คำต่างกัน โมดูลนี้ทำงานบนคอมพิวเตอร์เครื่องนี้ ความจำและโน้ตของคุณไม่ออกจากเครื่อง ต้องดาวน์โหลดโมดูลนี้แยก",
    meaningUnavailable: "เครื่องนี้ใช้การค้นหาตามความหมายไม่ได้ ต้องใช้ Mac ที่มีชิป Apple silicon หรือใช้ Windows หรือ Linux บนเครื่องที่มีชิป Intel หรือ AMD แบบ 64 บิต",
    meaningUnavailableBuild: "Thoth รุ่นนี้ยังไม่มีการค้นหาตามความหมาย",
    meaningChecking: "กำลังตรวจว่าเข้าใจคำถามทดสอบได้ถูกต้อง…", // REVIEW
    meaningFailedTest: "โมเดลใหม่ไม่ผ่านการทดสอบ Thoth จึงเก็บโมเดลเดิมไว้",
    meaningFilling: (done, total) => `กำลังเตรียมความจำให้ค้นหาตามความหมายได้… ${count(done)} จาก ${count(total)}`, // REVIEW
    meaningAutoUpdate: "อัปเดตโมเดลค้นหาตามความหมายอัตโนมัติ", // REVIEW
    meaningAutoUpdateHint: "เมื่อ Thoth ตรวจหาอัปเดต จะดาวน์โหลดโมเดลค้นหาตามความหมายรุ่นใหม่ด้วย ถ้าปิด คุณเลือกเองว่าจะอัปเดตเมื่อไร", // REVIEW
    errors: {
      MODULE_BUSY: "มีการดาวน์โหลดอื่นอยู่ รอให้เสร็จหรือยกเลิกก่อน", // REVIEW
      MEANING_BUSY: "กำลังดาวน์โหลดโมดูล “ค้นหาตามความหมาย” รอให้เสร็จหรือยกเลิกก่อน",
      MEANING_NOT_INSTALLED: "ยังไม่ได้ดาวน์โหลดโมดูล “ค้นหาตามความหมาย” ดาวน์โหลดได้ที่การตั้งค่า → โมดูล",
      MEANING_FAILED: "การค้นหาตามความหมายหยุดทำงาน ให้ลบโมดูล “ค้นหาตามความหมาย” ที่การตั้งค่า → โมดูล แล้วดาวน์โหลดอีกครั้ง",
      MEANING_CHANGED: "ไฟล์ของโมดูล “ค้นหาตามความหมาย” ในเครื่องเปลี่ยนไป ให้ลบโมดูลแล้วดาวน์โหลดอีกครั้ง",
    },
  },

  connectedApps: {
    title: "แอปที่เชื่อมต่อ",
    // REVIEW
    intro: "แอปในเครื่องนี้ที่ใช้ MCP ได้ เช่น Claude Desktop หรือ Cursor จะค้นหาและอ่าน Private Space ที่คุณแชร์ไว้ที่นี่ได้ และถ้าคุณอนุญาต ก็เสนอการแก้ไขได้ด้วย โดยคุณตรวจดูก่อนทุกครั้ง ไม่มีอะไรถูกเขียนจนกว่าคุณจะยืนยัน",
    unavailable: "เครื่องนี้ยังใช้แอปที่เชื่อมต่อไม่ได้",
    enable: "ให้แอปอื่นอ่านโน้ตของฉัน",
    enableHint: "ปิดอยู่โดยค่าเริ่มต้น แอปจะอ่าน Private Space ได้ก็ต่อเมื่อ Thoth เปิดอยู่และ Private Space นั้นเปิดอยู่ในหน้าต่างหนึ่ง",
    notListening: (reason) => `Thoth เริ่มรอรับการเชื่อมต่อจากแอปไม่ได้: ${reason}`,
    spaces: "Private Space ที่แอปอ่านได้",
    spacesHint: "เฉพาะที่ติ๊กไว้เท่านั้น Private Space อื่นของคุณแอปจะมองไม่เห็น",
    apps: "แอป",
    selfReported: "แต่ละแอปบอกชื่อของตัวเองตอนเชื่อมต่อ Thoth ตรวจสอบชื่อนั้นไม่ได้ อนุญาตเฉพาะแอปที่คุณตั้งค่าเองเท่านั้น",
    noApps: "ยังไม่มีแอปใดเชื่อมต่อ",
    allowed: "อนุญาตแล้ว",
    denied: "ไม่อนุญาต",
    waiting: "รอคำตอบจากคุณ",
    allow: "อนุญาต",
    revoke: "เพิกถอน",
    remove: "นำออก",
    setup: "ตั้งค่าแอป",
    setupHint: "วางข้อความนี้ในการตั้งค่า MCP ของแอป (Claude Desktop: claude_desktop_config.json, Cursor: mcp.json) ข้อความนี้จะเปิด thoth-mcp ที่มากับ Thoth",
    copySetup: "คัดลอกการตั้งค่า",
    cards: {
      lede: "Thoth เพิ่มตัวเองลงในแอปเหล่านี้ให้ได้ แต่ละแอปบอกว่าจะเปลี่ยนอะไร ไฟล์ที่แก้จะถูกสำรองไว้ก่อน", // REVIEW
      apps: {
        "claude-code": { name: "Claude Code", what: "รัน claude mcp add --scope user thoth เพื่อให้ Claude Code ทุกเซสชันใช้ Thoth ได้" },
        codex: { name: "Codex และแอป ChatGPT", what: "เพิ่ม Thoth ลงใน ~/.codex/config.toml ที่ Codex และแอป ChatGPT บนเดสก์ท็อปใช้ร่วมกัน" },
        "claude-desktop": { name: "Claude Desktop", what: "เพิ่ม Thoth ลงใน claude_desktop_config.json แล้วเปิด Claude Desktop ใหม่" },
        cursor: { name: "Cursor", what: "เพิ่ม Thoth ลงใน ~/.cursor/mcp.json โดย Cursor จะแสดงไว้ใน Settings → MCP" },
      }, // REVIEW
      setUp: "ตั้งค่า", // REVIEW
      setUpAgain: "ตั้งค่าอีกครั้ง", // REVIEW
      server: {
        this: "ตั้งค่าแล้ว",
        other: "ตั้งค่าไว้กับ Thoth อีกชุดหนึ่ง",
        edited: "ตั้งค่าไว้เองด้วยมือในแบบที่ Thoth แก้ไม่ได้",
        none: "ยังไม่ได้ตั้งค่า",
        unavailable: "ไม่มีในเครื่องนี้",
        unknown: "ตรวจการตั้งค่าของแอปไม่ได้",
      }, // REVIEW
      instructionsState: {
        this: "เพิ่มคำแนะนำแล้ว",
        none: "ยังไม่มีคำแนะนำ",
        outdated: "คำแนะนำเป็นแบบเก่า เพิ่มอีกครั้งเพื่ออัปเดต",
        edited: "คำแนะนำถูกแก้ด้วยมือ",
        unknown: "ตรวจคำแนะนำไม่ได้",
      }, // REVIEW
      replace: "แทนที่", // REVIEW
      added: (name) => `เพิ่ม Thoth ลงใน ${name} แล้ว`, // REVIEW
      replaced: (name) => `แทนที่เซิร์ฟเวอร์ thoth ใน ${name} แล้ว`, // REVIEW
      already: (name) => `${name} ตั้งค่าไว้แล้ว`, // REVIEW
      backup: (path) => `ไฟล์เดิมเก็บไว้ที่ ${path}`, // REVIEW
      exists: (name) => `${name} มีเซิร์ฟเวอร์ชื่อ thoth อยู่แล้ว อาจมาจากการตั้งค่าครั้งก่อน แทนที่ด้วยอันนี้ไหม`, // REVIEW
      serverEdited: (name) => `เซิร์ฟเวอร์ thoth ของ ${name} ถูกเขียนเองด้วยมือในแบบที่ Thoth แก้ไม่ได้ ให้คัดลอกการตั้งค่าแล้วแก้ในการตั้งค่าของแอปเอง`, // REVIEW
      notThere: (name) => `ยังไม่ได้ตั้งค่า ${name} ในเครื่องนี้ เปิดแอปนั้นสักครั้งแล้วลองอีกครั้ง`, // REVIEW
      failed: (message) => `ตั้งค่าไม่ได้: ${message}`, // REVIEW
      copyCommand: "คัดลอกคำสั่ง", // REVIEW
      other: "เอเจนต์อื่น ๆ", // REVIEW
      otherWhat: "คัดลอกพรอมต์นี้ไปวางในเอเจนต์ แล้วเอเจนต์จะตั้งค่า Thoth ตามคู่มือ", // REVIEW
      otherPrompt: "ช่วยตั้งค่า Thoth ให้เป็นความจำของฉัน ตามคู่มือนี้: https://thothnotes.com/agents/setup", // REVIEW
      copyPrompt: "คัดลอกพรอมต์", // REVIEW
      copied: "คัดลอกแล้ว", // REVIEW
      instructionsWhat:
        "คำแนะนำคือข้อความสั้น ๆ ที่บอกให้เอเจนต์ค้นและบันทึกความจำใน Thoth โดย Thoth จะเพิ่มลงใน ~/.claude/CLAUDE.md สำหรับ Claude Code และ ~/.codex/AGENTS.md สำหรับ Codex หลังสำรองไฟล์ไว้ก่อน สำหรับ Claude Desktop และ Cursor ให้คัดลอกไปวางในคำแนะนำของแอปเอง (ใน Cursor: Settings → Rules)", // REVIEW
      addInstructions: "เพิ่มคำแนะนำ", // REVIEW
      copyInstructions: "คัดลอกคำแนะนำ", // REVIEW
      instructed: (file) => `เพิ่มคำแนะนำลงใน ${file} แล้ว`, // REVIEW
      instructedAlready: (file) => `${file} มีคำแนะนำอยู่แล้ว`, // REVIEW
      instructedReplaced: (file) => `อัปเดตคำแนะนำใน ${file} แล้ว`, // REVIEW
      instructionsEdited: "ข้อความของ Thoth ในไฟล์นั้นถูกแก้ด้วยมือ Thoth จึงไม่แตะไฟล์ ให้คัดลอกคำแนะนำแล้วใส่เอง", // REVIEW
      firstSteps: "ขั้นแรก", // REVIEW
      firstStepsWhat: "เมื่อตั้งค่าแอปแล้ว ลองพิมพ์ข้อความเหล่านี้ในแอปนั้น ข้อแรกเชื่อมต่อกับ Thoth ข้อที่สองบอกเอเจนต์เกี่ยวกับตัวคุณ", // REVIEW
      starters: [
        "เชื่อมต่อกับ Thoth แล้วบอกว่าคุณจำอะไรเกี่ยวกับฉันได้บ้าง",
        "ถามคำถามสั้น ๆ 5 ข้อว่าฉันเป็นใคร ทำงานแบบไหน และกำลังทำอะไรอยู่ แล้วบันทึกคำตอบลงใน Thoth",
      ], // REVIEW
      copy: "คัดลอก", // REVIEW
      memories: {
        label: "ความจำเดิมของคุณ", // REVIEW
        found: (count) => (count === "999+" ? "พบมากกว่า 999 รายการ" : `พบ ${count.toLocaleString("th")} รายการ`), // REVIEW
        importFound: "นำเข้า", // REVIEW
        importQuiet: "นำเข้าความจำ", // REVIEW
        needsShare: "หากต้องการนำเข้า ให้แชร์ Private Space นี้กับแอปที่เชื่อมต่อก่อน",
        share: "แชร์ Private Space นี้",
        prompt: "Import my memories into Thoth",
        promptIn: (space) => `Import my memories into Thoth, into the Private Space ${space}`,
        paste: (name) => `คัดลอกแล้ว วางใน ${name} ได้เลย เอเจนต์จะถามก่อนอ่านอะไรก็ตาม และไม่ลบความจำเดิมของคุณ`, // REVIEW
        orType: (command) => `หรือพิมพ์ ${command}`, // REVIEW
        manyDays: "อาจใช้เวลามากกว่าหนึ่งวัน เพราะเอเจนต์บันทึกความจำได้ไม่เกินวันละ 100 รายการ", // REVIEW
        imported: (count, name) => `✓ ความจำ ${count.toLocaleString("th")} รายการจาก ${name}`, // REVIEW
        failed: (message) => `เริ่มนำเข้าไม่ได้: ${message}`, // REVIEW
      },
      skillsWhat: (count) =>
        count === 0 ? "จะเพิ่มสกิลของ Thoth และลิงก์ไปยัง Claude Code และ Codex ด้วย" : `จะเพิ่มสกิลของ Thoth และลิงก์สกิลของคุณ ${count.toLocaleString("th")} รายการไปยัง Claude Code และ Codex ด้วย`, // REVIEW
      skillsAdded: (names) => `เพิ่มสกิล ${names.length} รายการ: ${names.join(", ")}`, // REVIEW
      skillsLinked: (count) => `ลิงก์สกิล ${count.toLocaleString("th")} รายการแล้ว`, // REVIEW
      skillsNewer: (count) => `สกิลของ Thoth ${count} รายการมีเวอร์ชันใหม่กว่า`, // REVIEW
      skillsUpdate: "อัปเดต", // REVIEW
      skillsUpdated: (names) => `อัปเดต ${names.join(", ")} แล้ว`, // REVIEW
      skillsKept: (names) => `คุณแก้ ${names.join(", ")} ไว้ Thoth จึงไม่เปลี่ยน`, // REVIEW
    },
    // REVIEW
    setupMoved: {
      title: "คัดลอกการตั้งค่าอีกครั้ง",
      body: "ตอนนี้ Thoth เก็บข้อมูลไว้ใต้ชื่อแอปใหม่ แอปที่คุณตั้งค่าไว้ก่อนเวอร์ชันนี้จึงเชื่อมต่อไม่ได้ ให้คัดลอกการตั้งค่าด้านล่างแล้ววางในแต่ละแอปอีกครั้ง",
      dismiss: "รับทราบ",
    },
    copied: "คัดลอกแล้ว",
    copyFailed: "คัดลอกไม่ได้ ให้เลือกข้อความแล้วคัดลอกเอง",
    log: "คำขอ",
    logHint: "คำขอทุกครั้งใน 30 วันล่าสุด: เมื่อไร แอปไหน ขออะไร และหน้าไหน เก็บไว้ในเครื่องนี้เท่านั้น และไม่เก็บเนื้อหาของหน้าหรือคำที่ค้นหา",
    showLog: "แสดงคำขอ",
    refreshLog: "รีเฟรช",
    noRequests: "ยังไม่มีคำขอ",
    logLabel: "คำขอจากแอปที่เชื่อมต่อ",
    when: (date) => date.toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short" }),
    columns: { time: "เวลา", app: "แอป", tool: "สิ่งที่ขอ", pages: "หน้า", result: "ผล" },
    tools: {
      search: "ค้นหา",
      list_pages: "รายการหน้า",
      list_tasks: "รายการงาน", // Codex 2026-12-16
      read_page: "อ่านหน้า",
      backlinks: "ลิงก์มายังหน้า",
      propose_create_page: "เสนอหน้าใหม่", // REVIEW
      propose_edit_page: "เสนอการแก้ไข", // REVIEW
      propose_append: "เสนอการเพิ่มเนื้อหา", // REVIEW
      list_proposals: "ข้อเสนอของแอป", // REVIEW
      get_proposal: "ข้อเสนอหนึ่งรายการ", // REVIEW
      recall: "เรียกดูความจำ", // REVIEW
      remember: "บันทึกความจำ", // REVIEW
      update_memory: "แก้ไขความจำ", // REVIEW
      forget: "ลืมความจำ", // REVIEW
      list_memories: "รายการความจำ", // REVIEW
      list_skills: "รายการสกิล", // REVIEW
      get_skill: "อ่านสกิล", // REVIEW
      unknown: "สิ่งที่ไม่รู้จัก",
    },
    answered: "ตอบแล้ว",
    refused: {
      DENIED: "ปฏิเสธ: ไม่ได้รับอนุญาต",
      NOT_ALLOWED: "ปฏิเสธ: รอคำตอบจากคุณ",
      NOT_ENABLED: "ปฏิเสธ: ปิดแอปที่เชื่อมต่ออยู่",
      NO_SPACE: "ไม่มี Private Space ที่แชร์เปิดอยู่",
      NOT_FOUND: "ไม่พบ",
      TOO_LARGE: "ใหญ่เกินไป",
      TIMEOUT: "ใช้เวลานานเกินไป",
      BAD_ARGUMENT: "คำขอไม่ถูกต้อง",
      BUSY: "ไม่ว่าง",
      EXISTS: "ปฏิเสธ: มีหน้านี้อยู่แล้ว", // REVIEW
      CONFLICT: "ปฏิเสธ: หน้าถูกแก้ไขไปแล้ว", // REVIEW
      FORGOTTEN: "ปฏิเสธ: คุณให้ลืมเรื่องนี้ไปแล้ว", // REVIEW
      STATED: "ปฏิเสธ: คุณบอกไว้ไม่ตรงกัน", // REVIEW
      LOOKS_LIKE_SECRET: "ปฏิเสธ: ดูเหมือนข้อมูลลับ", // REVIEW
      TOO_MANY: "ปฏิเสธ: โฟลเดอร์ความจำเต็ม", // REVIEW
    },
    failed: (code) => `ไม่สำเร็จ (${code})`,
    prompt: {
      title: (app) => `ให้ “${app}” อ่านโน้ตของคุณไหม`,
      body: (spaces) => `แอปนี้จะค้นหาและอ่านหน้าใน ${spaces} ได้ แต่แก้ไขอะไรไม่ได้ถ้าคุณไม่ได้ตรวจดูก่อน`, // REVIEW
      nothingShared: "ยังไม่ได้แชร์ Private Space ใด ติ๊กเลือกได้ที่ การตั้งค่า → แอปที่เชื่อมต่อ",
      caution: (app) => `แอปตั้งชื่อตัวเอง Thoth ตรวจสอบไม่ได้ว่าใช่ ${app} จริงหรือไม่ อนุญาตเฉพาะเมื่อคุณเพิ่งตั้งค่าแอปนี้เอง`,
    },
    // REVIEW: the strings below, for proposed changes (ADR-0048).
    mayPropose: "เสนอการแก้ไขได้", // REVIEW
    mayProposeHint: "ปิดอยู่จนกว่าคุณจะเปิด การแก้ไขแต่ละรายการจะรอให้คุณตรวจดูที่กระดิ่ง ไม่มีอะไรถูกเขียนจนกว่าคุณจะกดใช้", // REVIEW
    // REVIEW: the strings below, for agents' memory (ADR-0052).
    memories: "ให้เอเจนต์บันทึกความจำได้โดยไม่ต้องถาม", // REVIEW
    memoriesHint:
      "เปิดอยู่เป็นค่าเริ่มต้น แอปที่อนุญาตแล้วจะบันทึก แก้ไข และลืมความจำได้เฉพาะในโฟลเดอร์ความจำของ Private Space ที่แชร์ไว้ ถ้าปิด ความจำแต่ละรายการจะรอให้คุณตรวจดูที่กระดิ่ง เหมือนการเสนอการแก้ไข", // REVIEW
    mayRemember: "บันทึกความจำได้โดยไม่ต้องถาม", // REVIEW
    closed: "ให้เอเจนต์ใช้โฟลเดอร์ความจำได้แม้ Thoth ปิดอยู่", // REVIEW
    closedHint:
      "ปิดอยู่เป็นค่าเริ่มต้น ขณะที่ Thoth ปิดอยู่ แอปที่อนุญาตแล้วยังเรียกดูความจำ อ่านสกิล และบันทึกความจำใหม่ในโฟลเดอร์ความจำของ Private Space ที่แชร์ไว้ได้ ส่วนการแก้ไขหรือลืมความจำ และหน้าอื่นทั้งหมด ต้องรอจนเปิด Thoth สิ่งที่แอปบันทึกไว้จะแสดงใน “ดูความจำ”", // REVIEW
    memoryFolder: (folder) => `โฟลเดอร์ความจำ: ${folder}`, // REVIEW
    team: {
      title: "ความจำของทีม", // REVIEW
      hint: "แอปเรียกดูและบันทึกความจำในโฟลเดอร์ Team memory ของเวิร์กสเปซที่ติ๊กไว้ที่นี่ได้ ในนามของคุณ: เห็นเท่าที่คุณเห็น และตามบทบาทของคุณ ความจำแต่ละรายการรอการตรวจ เว้นแต่เวิร์กสเปซปิดการตรวจไว้", // REVIEW
      none: "ยังไม่มีเวิร์กสเปซบนเซิร์ฟเวอร์ของคุณที่ใช้ความจำของทีมได้", // REVIEW
      space: (name) => `แอปเรียกเวิร์กสเปซนี้ว่า “${name}”`, // REVIEW
      review: "ความจำของเอเจนต์ต้องผ่านการตรวจ", // REVIEW
      reviewHint: "ใช้กับทุกคนในเวิร์กสเปซนี้ ถ้าปิด ความจำจากผู้แก้ไขขึ้นไปจะถูกบันทึกทันที", // REVIEW
      entry: (n) => `ความจำของทีม ${count(n)} รายการรอตรวจ`, // REVIEW
      entryBody: "จากเอเจนต์ สำหรับเวิร์กสเปซของคุณ จะยังไม่บันทึกจนกว่าจะกดใช้", // REVIEW
      dialog: "ความจำของทีม", // REVIEW
      lede: "เอเจนต์เสนอความจำเหล่านี้ให้เวิร์กสเปซของคุณ กดใช้เพื่อบันทึกลงในโฟลเดอร์ Team memory เป็นการแก้ไขของคุณเอง", // REVIEW
      loading: "กำลังโหลด…",
      empty: "ไม่มีความจำของทีมที่รอตรวจ", // REVIEW
      from: (agent, author) => (author ? `${agent} ของ ${author}` : agent), // REVIEW
      changes: "แก้ไขความจำ", // REVIEW
      adds: "ความจำใหม่", // REVIEW
      apply: "ใช้", // REVIEW
      decline: "ปฏิเสธ", // REVIEW
      applied: (title) => `บันทึก “${title}” ลงในความจำของทีมแล้ว`, // REVIEW
      declined: (title) => `ปฏิเสธ “${title}” แล้ว`, // REVIEW
      changed: "ความจำนี้ถูกแก้ไขหลังจากที่เอเจนต์เสนอมา ให้ปฏิเสธ หรือขอให้เอเจนต์เสนอใหม่", // REVIEW
      failed: (message) => `ทำไม่ได้: ${message}`, // REVIEW
      activity: "กิจกรรมความจำของทีม", // REVIEW
      activityLine: (title, agent, author, by) => `“${title}”: ${agent} ของ ${author} ใช้โดย ${by}`, // REVIEW
      someone: "ใครบางคน", // REVIEW
    },
    skills: {
      title: "สกิล", // REVIEW
      toggle: "ใช้สกิลของ Private Space นี้ใน Claude Code และ Codex", // REVIEW
      hint: "ลิงก์แต่ละสกิลใน Skills/ (โฟลเดอร์ที่มี SKILL.md) ไปไว้ที่ ~/.agents/skills และ ~/.claude/skills เพื่อให้เอเจนต์ใช้ได้แม้ปิด Thoth อยู่ Thoth จะไม่แทนที่ไฟล์หรือโฟลเดอร์ที่มีอยู่แล้ว", // REVIEW
      linked: (names) => (names.length === 0 ? "ยังไม่มีสกิลให้ลิงก์" : `ลิงก์แล้ว ${count(names.length)} สกิล: ${names.join(", ")}`), // REVIEW
      skipped: (names) => `ไม่ได้ลิงก์ เพราะมีชื่อเดียวกันอยู่แล้ว: ${names.join(", ")}`, // REVIEW
      off: "ลบลิงก์แล้ว", // REVIEW
      failed: (message) => `ลิงก์สกิลไม่ได้: ${message}`, // REVIEW
    },
    terminal: {
      title: "เทอร์มินัล",
      toggle: "ใช้ Thoth จากเทอร์มินัล",
      hint: "เพิ่มคำสั่ง thoth ให้คุณ และให้สคริปต์หรือเอเจนต์ที่ไม่มี MCP ใช้ได้ Thoth จะถามครั้งเดียวว่าให้ “Thoth CLI” อ่านโน้ตของคุณไหม และทุกการแก้หน้าจะรอให้คุณตรวจก่อน",
      linked: (path) => `เพิ่ม ${path} แล้ว เป็นลิงก์ไปยังคำสั่ง thoth ของ Thoth`,
      copied: (path) => `คัดลอกคำสั่ง thoth ของ Thoth ไปไว้ที่ ${path} แล้ว`,
      added: (folder) => `เพิ่ม ${folder} ใน PATH ของคุณแล้ว (เฉพาะบัญชีคุณ) เปิดเทอร์มินัลใหม่เพื่อใช้ thoth`,
      already: (path) => `มี thoth อยู่แล้วที่ ${path}`,
      madeFolder: (folder) => `สร้างโฟลเดอร์ ${folder} แล้ว`,
      removed: (path) => `ลบ ${path} แล้ว`,
      removedPath: (folder) => `เอา ${folder} ออกจาก PATH ของคุณแล้ว`,
      nothing: "ไม่มีอะไรให้ลบ Thoth ยังไม่ได้เพิ่ม thoth",
      notOnPath: (profile) => `เทอร์มินัลของคุณยังไม่หาคำสั่งใน ~/.local/bin เพิ่มบรรทัดนี้ใน ${profile} แล้วเปิดเทอร์มินัลใหม่:`, // REVIEW
      failed: (message) => `เปลี่ยนไม่ได้: ${message}`,
      unavailable: "Thoth ชุดนี้ไม่มีคำสั่ง thoth แอปที่ติดตั้งแล้วมี", // REVIEW
    },
    folderPrompt: {
      title: "จะให้เอเจนต์ใช้โฟลเดอร์ไหนเก็บความจำ", // REVIEW
      body: (space) =>
        `${space} มีโฟลเดอร์ชื่อ Memory ที่มีหน้าของคุณเองอยู่แล้ว เอเจนต์แก้ไขและลืมหน้าในโฟลเดอร์ความจำได้โดยไม่ต้องถามคุณ จึงควรเลือกโฟลเดอร์ที่จะให้เอเจนต์ใช้`, // REVIEW
      other: "โฟลเดอร์สำหรับความจำของเอเจนต์", // REVIEW
      otherHint: "โฟลเดอร์ใน Private Space นี้ เช่น Agent memory หรือ AI/Memory Thoth จะสร้างให้ตอนที่เอเจนต์บันทึกความจำครั้งแรก", // REVIEW
      useOther: "ใช้โฟลเดอร์นี้", // REVIEW
      useMemory: "ใช้ Memory ต่อไป", // REVIEW
      later: "Thoth จะจำคำตอบของคุณไว้สำหรับ Private Space นี้", // REVIEW
      failed: (message) => `ใช้โฟลเดอร์นั้นไม่ได้: ${message}`, // REVIEW
    },
    proposePrompt: {
      title: (app) => `ให้ “${app}” เสนอการแก้ไขไหม`, // REVIEW
      body: "แอปนี้ต้องการเสนอการแก้ไขหน้าของคุณ การแก้ไขแต่ละรายการจะรอให้คุณตรวจดูที่กระดิ่ง เป็นส่วนที่ต่างกันซึ่งคุณกดใช้หรือปฏิเสธได้ ไม่มีอะไรถูกเขียนจนกว่าคุณจะกดใช้", // REVIEW
    },
    proposals: {
      title: "การแก้ไขที่เสนอมา", // REVIEW
      lede: "แอปที่เชื่อมต่อเสนอการแก้ไขเหล่านี้ ไม่มีอะไรถูกเขียนจนกว่าคุณจะกดใช้ และแต่ละรายการจะถูกตรวจกับหน้าในตอนนี้ก่อน", // REVIEW
      none: "ไม่มีการแก้ไขที่เสนอมารอตรวจ", // REVIEW
      loading: "กำลังโหลด…", // REVIEW
      from: (app) => `จาก “${app}”`, // REVIEW
      applyAll: (app) => `ใช้ทั้งหมดจาก ${app}`, // REVIEW
      apply: "ใช้", // REVIEW
      applyAnyway: "ใช้อยู่ดี", // REVIEW
      decline: "ปฏิเสธ", // REVIEW
      kinds: { create: "หน้าใหม่", edit: "แก้ไข", append: "เพิ่มเนื้อหา" }, // REVIEW
      when: (date) => date.toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short" }),
      label: (path) => `การแก้ไขที่เสนอสำหรับ ${path}`, // REVIEW
      conflict: "หน้านี้ถูกแก้ไขหลังจากที่แอปเสนอมา จึงยังไม่มีอะไรถูกเขียน ส่วนที่ต่างกันด้านล่างเทียบกับหน้าในตอนนี้ กดใช้อยู่ดีเพื่อแทนที่เวอร์ชันนั้น หรือปฏิเสธ", // REVIEW
      conflictExists: "ตอนนี้มีไฟล์อยู่ที่ตำแหน่งนี้แล้ว จึงสร้างหน้าใหม่นี้ไม่ได้ ให้ปฏิเสธ แล้วขอให้แอปใช้ตำแหน่งอื่น", // REVIEW
      applied: (path) => `ใช้กับ ${path} แล้ว`, // REVIEW
      failed: (message) => `ใช้ไม่ได้: ${message}`, // REVIEW
      declineFailed: (message) => `ปฏิเสธไม่ได้: ${message}`,
    },
    memoriesView: {
      title: "ความจำ", // REVIEW
      open: "ดูความจำ", // REVIEW
      lede: (folder) => `สิ่งที่เอเจนต์ของคุณจำไว้ เก็บเป็นหน้าใน ${folder} เอเจนต์อ่านสิ่งเหล่านี้เมื่อเริ่มทำงาน แก้ไขหรือลบได้เหมือนหน้าอื่น ๆ`, // REVIEW
      loading: "กำลังโหลด…",
      none: "ยังไม่มีความจำ เมื่อแอปที่คุณอนุญาตบันทึกความจำ จะแสดงที่นี่", // REVIEW
      app: "แอป", // REVIEW
      allApps: "ทุกแอป", // REVIEW
      aboutMe: "เกี่ยวกับฉัน", // REVIEW
      aboutMeHint: "สรุปสั้น ๆ ที่เอเจนต์อ่านเป็นอย่างแรก", // REVIEW
      kinds: {
        profile: "เกี่ยวกับคุณ",
        preference: "สิ่งที่ชอบ",
        work: "งานที่กำลังทำ",
        people: "บุคคล",
        reference: "ข้อมูลอ้างอิง",
        note: "บันทึก",
      }, // REVIEW
      byYou: "คุณ", // REVIEW
      meta: (by, date) => `${by} · อัปเดต ${date.toLocaleDateString("th-TH", { dateStyle: "medium" })}`, // REVIEW
      inferred: "อนุมานเอง", // REVIEW
      inferredHint: "เอเจนต์สรุปเอง คุณไม่ได้บอกไว้", // REVIEW
      stale: (days) => `อัปเดตเมื่อ ${count(days)} วันก่อน ตรวจดูว่ายังถูกต้องอยู่`, // REVIEW
      replaced: "ถูกแทนที่ด้วยความจำที่ใหม่กว่า", // REVIEW
      ended: (date) => `สิ้นสุดเมื่อ ${date.toLocaleDateString("th-TH", { dateStyle: "medium" })}`,
      recent: "การเปลี่ยนแปลงล่าสุด", // REVIEW
      recentHint: "สิ่งที่แอปบันทึก แก้ไข หรือลืมโดยไม่ถามในช่วง 30 วันที่ผ่านมา ย้อนกลับจะนำข้อความเดิมกลับมา", // REVIEW
      actions: {
        created: (app, title) => `${app} บันทึก “${title}”`,
        updated: (app, title) => `${app} แก้ไข “${title}”`,
        forgot: (app, title) => `${app} ลืม “${title}”`,
      }, // REVIEW
      when: (date) => date.toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short" }),
      undo: "ย้อนกลับ", // REVIEW
      undoLabel: (title) => `ย้อนกลับการเปลี่ยนแปลงของ ${title}`, // REVIEW
      changedSince: "ถูกแก้ไขหลังจากนั้น", // REVIEW
      undone: (title) => `ย้อนกลับการเปลี่ยนแปลงของ ${title} แล้ว`, // REVIEW
      undoFailed: (message) => `ย้อนกลับไม่ได้: ${message}`, // REVIEW
    },
  },

  servers: {
    title: "เซิร์ฟเวอร์",
    intro: "เชื่อมต่อกับเซิร์ฟเวอร์ Thoth เพื่อทำงานในเวิร์กสเปซที่แชร์กัน Thoth เก็บการเข้าสู่ระบบไว้ในพวงกุญแจของระบบ หน้าต่างนี้ไม่เคยเห็นข้อมูลนั้น",
    unreachable: (detail) => `ติดต่อเซิร์ฟเวอร์ Thoth ที่ที่อยู่นั้นไม่ได้ ${detail}`,
    unusable: (detail) => `ใช้ที่อยู่นี้ไม่ได้ ${detail}`,
    enterAddress: "ใส่ที่อยู่ของเซิร์ฟเวอร์ เช่น https://thoth.example.com",
    signedIn: "เข้าสู่ระบบแล้ว",
    signedOut: "ออกจากระบบแล้ว",
    account: (name, email, token) => `เข้าสู่ระบบแล้ว${name === null ? "" : `ในชื่อ ${name}${email ? ` (${email})` : ""}`}${token ? " ด้วยโทเค็นส่วนตัว" : ""}`,
    notSignedIn: "ยังไม่ได้เข้าสู่ระบบ",
    limitsTitle: "ข้อจำกัดของเซิร์ฟเวอร์นี้:",
    waiting: (provider) => `เข้าสู่ระบบด้วย ${provider} ในเบราว์เซอร์ให้เสร็จ Thoth กำลังรอให้กลับมา`,
    cancel: "ยกเลิก",
    signInWith: (provider) => `เข้าสู่ระบบด้วย ${provider}`,
    useToken: "ใช้โทเค็นส่วนตัว",
    signOut: "ออกจากระบบ",
    signingOut: "กำลังออกจากระบบ…",
    remove: "ลบ",
    tokenLabel: "โทเค็นส่วนตัว (ส่งให้ส่วนหลังของแอปครั้งเดียว แล้วเก็บไว้ในพวงกุญแจของระบบ จะไม่แสดงอีก)",
    checking: "กำลังตรวจสอบ…",
    signInWithToken: "เข้าสู่ระบบด้วยโทเค็น",
    signOutTitle: (server) => `ออกจากระบบ ${server} ใช่ไหม`, // REVIEW
    signOutBody: "แท็บเวิร์กสเปซของเซิร์ฟเวอร์นี้จะปิดในคอมพิวเตอร์เครื่องนี้ คุณเข้าสู่ระบบใหม่ได้ทุกเมื่อ หน้าบนเซิร์ฟเวอร์ไม่ถูกเปลี่ยน และไม่มีอะไรใน Private Space ของคุณถูกแตะต้อง",
    notSaved: "บันทึกหน้าที่เปิดอยู่ไม่ได้ จึงยังไม่ได้ออกจากระบบ บันทึกหน้านั้นหรือปิดแท็บของมัน แล้วลองอีกครั้ง",
    removeTitle: (server) => `ลบ ${server} ใช่ไหม`,
    removeBody: "Thoth จะออกจากระบบของเซิร์ฟเวอร์นี้ ปิดแท็บเวิร์กสเปซของมัน และลืมเซิร์ฟเวอร์นี้ไป หน้าบนเซิร์ฟเวอร์ไม่ถูกเปลี่ยน และไม่มีอะไรใน Private Space ของคุณถูกแตะต้อง", // REVIEW
    keepIt: "เก็บไว้",
    removeServer: "ลบเซิร์ฟเวอร์",
    suggested: "แนะนำ",
    connecting: "กำลังเชื่อมต่อ…",
    addStarter: (name) => `เพิ่ม${name}`,
    addServer: "เพิ่มเซิร์ฟเวอร์",
    address: "ที่อยู่เซิร์ฟเวอร์",
    starter: {
      name: "เซิร์ฟเวอร์ทดลองของ Thoth",
      caution: "เซิร์ฟเวอร์ทดลองใช้ฟรี มีข้อจำกัดการใช้งาน บัญชีที่ไม่ได้ใช้ 90 วันจะถูกลบ และอาจมีการล้างข้อมูลทั้งหมด จึงควรเก็บงานสำคัญไว้ใน Private Space ของคุณ",
    },
    serverSection: (server) => `เซิร์ฟเวอร์ ${server}`,
    signIn: "เข้าสู่ระบบ",
    loading: "กำลังโหลด…",
    noWorkspaces: "ยังไม่มีเวิร์กสเปซ",
    workspacesOn: (server) => `เวิร์กสเปซบน ${server}`,
    removedTitle: "เซิร์ฟเวอร์นี้ถูกลบแล้ว",
    removedDetail: "เพิ่มเซิร์ฟเวอร์อีกครั้งในการตั้งค่าเพื่อเปิดหน้าของมัน",
    signedOutOf: (server) => `ออกจากระบบ ${server} แล้ว`,
    signInAgainDetail: "เข้าสู่ระบบอีกครั้งเพื่อเปิดหน้านี้",
    signInTo: (server) => `เข้าสู่ระบบ ${server}`,
    editsStay: "สิ่งที่คุณแก้ไขยังอยู่ในหน้านี้ หลังเข้าสู่ระบบแล้ว ให้กด ลองอีกครั้ง เพื่อบันทึก",
  },

  // Thai for the assistant was written by the implementer, not a native reviewer. "Thoth", "Claude Code" and "Codex"
  // stay in English as names.
  agents: {
    title: "ผู้ช่วย Thoth",
    askAgent: "ถาม Thoth…",
    lede: "Thoth ส่งหน้าบางหน้าให้เครื่องมือ AI ที่คุณใช้อยู่แล้วช่วยทำงาน เครื่องมือจะทำงานกับสำเนา และคุณตรวจทุกการเปลี่ยนแปลงก่อนที่จะมีอะไรถูกเขียนลงใน Private Space เริ่มงานได้จากมาสคอตที่มุมหน้าต่าง",
    unavailable: "ผู้ช่วย Thoth ต้องใช้แอป Thoth บนเดสก์ท็อป เบราว์เซอร์รันโปรแกรมบนคอมพิวเตอร์ของคุณไม่ได้",
    recovered: (n) => `มี ${count(n)} งานที่หยุดไปตอนปิด Thoth ครั้งล่าสุด สำเนาของงานเหล่านั้นถูกลบแล้ว และไม่มีการเปลี่ยนแปลงใดถูกนำไปใช้`,
    awaiting: (n) => `มี ${count(n)} งานที่รอให้คุณตรวจ เปิดได้ที่ งานก่อนหน้า หรือคลิกที่มาสคอต`,
    dismiss: "ปิด",
    notice: {
      export_restricted: (workspace) => `${workspace ? `“${workspace}”` : "เวิร์กสเปซนี้"} ไม่อนุญาตให้คัดลอกหน้าออกไป จึงส่งให้เอเจนต์ไม่ได้`,
      forbidden: (workspace) => `บทบาทของคุณใน${workspace ? ` “${workspace}”` : "เวิร์กสเปซนี้"} อ่านหน้าเหล่านี้ไม่ได้ จึงส่งให้เอเจนต์ไม่ได้`,
      not_found: (workspace) => `หน้าในเวิร์กสเปซหายไป หรือคุณไม่ได้เป็นสมาชิก${workspace ? `ของ “${workspace}”` : ""}แล้ว เอาหน้านั้นออกแล้วลองอีกครั้ง`,
      unavailable: "ติดต่อเวิร์กสเปซไม่ได้ ตรวจสอบเซิร์ฟเวอร์ (การตั้งค่า → เซิร์ฟเวอร์) แล้วลองอีกครั้ง",
      reviewGone: "เปิดการตรวจนี้อีกไม่ได้ เพราะสำเนาที่บันทึกไว้ถูกลบหรือเสียหาย ไม่มีการเปลี่ยนแปลงใดถูกนำไปใช้",
      workspaceOff: "ปิดการใช้หน้าจากเวิร์กสเปซไว้ที่ การตั้งค่า → ผู้ช่วย Thoth → สิทธิ์",
    },

    picker: {
      legend: "เอเจนต์",
      short: {
        checking: "กำลังตรวจ…",
        ready: (version) => `พร้อม ${version}`,
        missing: "ไม่พบ",
        too_old: "เก่าเกินไป",
        unsupported: "ต้องอัปเดต",
        not_logged_in: "ยังไม่ได้เข้าสู่ระบบ",
        sandbox_unavailable: "ไม่มีแซนด์บ็อกซ์ที่นี่",
        error: "ไม่ตอบ",
      },
    },

    status: {
      searched: "Thoth หาในโฟลเดอร์เหล่านี้:",
      check: "ตรวจอีกครั้ง",
    },

    facts: {
      label: "รายละเอียด",
      version: (version) => `เวอร์ชัน ${version}`,
      noVersion: "ไม่มีเวอร์ชัน",
      notInstalled: "ยังไม่ได้ติดตั้ง",
      signedIn: "เข้าสู่ระบบแล้ว",
      signedOut: "ยังไม่ได้เข้าสู่ระบบ",
      sandbox: "แซนด์บ็อกซ์ใช้ได้",
      noSandbox: "ไม่มีแซนด์บ็อกซ์",
      unknown: "ยังไม่ทราบ",
    },

    providers: {
      claude: {
        name: "Claude Code",
        caution: "เอเจนต์ทำงานด้วยสิทธิ์ผู้ใช้ของคุณ Thoth จำกัดสิ่งที่ส่งให้เอเจนต์ ไม่ได้จำกัดสิ่งที่เอเจนต์ทำได้",
        checking: "กำลังหา Claude Code…",
        ready: (version) => `Claude Code ${version} พร้อมใช้งาน ใช้การเข้าสู่ระบบ Claude ของคุณเอง Thoth ไม่เห็นข้อมูลนั้น`,
        missing: "ยังไม่ได้ติดตั้ง Claude Code หรือ Thoth หาไม่พบ",
        missingFix: "ติดตั้ง Claude Code (ดู code.claude.com/docs/en/setup หรือใช้ brew install --cask claude-code) แล้วกด ตรวจอีกครั้ง",
        tooOld: (version, minimum) => `Claude Code ${version} เก่าเกินไป Thoth ต้องใช้เวอร์ชัน ${minimum} ขึ้นไป`,
        tooOldFix: "รัน claude update ในเทอร์มินัล แล้วกด ตรวจอีกครั้ง",
        unsupported: (version) => `Claude Code ${version} ไม่มีตัวเลือกที่ Thoth ต้องใช้:`,
        unsupportedFix: "อัปเดต Claude Code (รัน claude update ในเทอร์มินัล) แล้วกด ตรวจอีกครั้ง",
        notLoggedIn: "ติดตั้ง Claude Code แล้ว แต่ยังไม่ได้เข้าสู่ระบบ",
        notLoggedInFix: "รัน claude ในเทอร์มินัลแล้วเข้าสู่ระบบ (หรือ claude auth login) แล้วกด ตรวจอีกครั้ง",
        sandboxUnavailable: (message) => `ตรวจ Claude Code ไม่ได้: ${message}`,
        sandboxFix: "ตรวจอีกครั้ง",
        error: (message) => `Claude Code ไม่ตอบ: ${message}`,
        modelHint: "เว้นว่างไว้เพื่อใช้ค่าเริ่มต้นของ Claude Code หรือพิมพ์ชื่อย่อ เช่น sonnet, opus หรือ haiku",
        badModel: "ชื่อโมเดลนี้ Claude Code ไม่รับ",
        session: (model) => `เริ่มด้วย ${model} เครื่องมือ: อ่านและแก้ไขไฟล์ในโฟลเดอร์ของตัวเองเท่านั้น`,
        retry: (attempt) => `Claude Code กำลังลองใหม่ (ครั้งที่ ${count(attempt)})…`,
        budgetHint: "Claude Code จะหยุดเมื่อค่าใช้จ่ายที่ประมาณเองถึงจำนวนนี้ ค่าประมาณอาจคลาดเคลื่อนเล็กน้อย เปลี่ยนค่าเริ่มต้นได้ที่ การตั้งค่า → ผู้ช่วย Thoth",
        noBudget: "Claude Code ไม่รองรับ",
        errors: {
          not_logged_in: "Claude Code ยังไม่ได้เข้าสู่ระบบ รัน claude ในเทอร์มินัลแล้วเข้าสู่ระบบ จากนั้นลองอีกครั้ง",
          billing: "บัญชี Claude ของคุณยังชำระค่าใช้จ่ายสำหรับงานนี้ไม่ได้",
          rate_limit: "ใช้งาน Claude ถึงขีดจำกัดแล้ว ลองใหม่ภายหลัง",
          model_not_found: "Claude Code ไม่รู้จักโมเดลนี้ หรือบัญชีของคุณใช้โมเดลนี้ไม่ได้",
          cli: "Claude Code แจ้งข้อผิดพลาด:",
          spawn: "เริ่ม Claude Code ไม่ได้:",
        },
      },
      codex: {
        name: "Codex",
        caution: "Codex รันคำสั่งเชลล์ Thoth ให้ Codex ทำงานเฉพาะในแซนด์บ็อกซ์ของ Codex เอง คำสั่งและการแก้ไขของ Codex อ่านได้เฉพาะโฟลเดอร์ของงานนี้และไฟล์ระบบ เขียนได้เฉพาะโฟลเดอร์นี้ และใช้เครือข่ายไม่ได้ ตัว Codex เองทำงานด้วยสิทธิ์ผู้ใช้ของคุณ",
        checking: "กำลังหา Codex…",
        ready: (version) => `Codex ${version} พร้อมใช้งานพร้อมแซนด์บ็อกซ์ ใช้การเข้าสู่ระบบ Codex ของคุณเอง Thoth ไม่เห็นข้อมูลนั้น`,
        missing: "ยังไม่ได้ติดตั้ง Codex หรือ Thoth หาไม่พบ",
        missingFix: "ติดตั้ง Codex CLI (ดู developers.openai.com/codex/cli: npm install -g @openai/codex หรือ brew install --cask codex) แล้วกด ตรวจอีกครั้ง",
        tooOld: (version, minimum) => `Codex ${version} เก่าเกินไป Thoth ต้องใช้เวอร์ชัน ${minimum} ขึ้นไป`,
        tooOldFix: "รัน codex update ในเทอร์มินัล (หรืออัปเดตด้วยเครื่องมือที่ใช้ติดตั้ง) แล้วกด ตรวจอีกครั้ง",
        unsupported: (version) => `Codex ${version} ไม่มีตัวเลือกที่ Thoth ต้องใช้:`,
        unsupportedFix: "อัปเดต Codex (รัน codex update ในเทอร์มินัล) แล้วกด ตรวจอีกครั้ง",
        notLoggedIn: "ติดตั้ง Codex แล้ว แต่ยังไม่ได้เข้าสู่ระบบ",
        notLoggedInFix: "รัน codex login ในเทอร์มินัล แล้วกด ตรวจอีกครั้ง",
        sandboxUnavailable: (message) => `แซนด์บ็อกซ์ของ Codex ใช้งานบนคอมพิวเตอร์เครื่องนี้ไม่ได้ Thoth จึงจะไม่รัน Codex เพราะถ้าไม่มีแซนด์บ็อกซ์ คำสั่งที่ Codex รันจะมีสิทธิ์ทั้งหมดของคุณ Codex แจ้งว่า: ${message}`,
        sandboxFix: "บน Linux ให้ติดตั้ง bubblewrap (เช่น sudo apt install bubblewrap) บน Windows ให้ตั้งค่าแซนด์บ็อกซ์ Windows ของ Codex (developers.openai.com/codex/windows) แล้วกด ตรวจอีกครั้ง",
        error: (message) => `Codex ไม่ตอบ: ${message}`,
        modelHint: "เว้นว่างไว้เพื่อใช้ค่าเริ่มต้นของ Codex หรือพิมพ์ชื่อโมเดล เช่น gpt-5.5",
        badModel: "ชื่อโมเดลนี้ Codex ไม่รับ",
        session: (model) => `เริ่มด้วย ${model} คำสั่งและการแก้ไขทำงานในแซนด์บ็อกซ์ของ Codex: เฉพาะโฟลเดอร์นี้ ไม่มีเครือข่าย`,
        retry: (attempt) => `Codex กำลังเชื่อมต่อใหม่ (ครั้งที่ ${count(attempt)})…`,
        budgetHint: "Codex ไม่มีวงเงินค่าใช้จ่ายของตัวเอง จึงไม่ได้ตั้งไว้ เวลาสูงสุดยังใช้อยู่",
        noBudget: "Codex ไม่รองรับ",
        errors: {
          not_logged_in: "Codex ยังไม่ได้เข้าสู่ระบบ รัน codex login ในเทอร์มินัล จากนั้นลองอีกครั้ง",
          billing: "บัญชี OpenAI ของคุณยังชำระค่าใช้จ่ายสำหรับงานนี้ไม่ได้",
          rate_limit: "ใช้งาน Codex ถึงขีดจำกัดแล้ว ลองใหม่ภายหลัง",
          model_not_found: "Codex ไม่รู้จักโมเดลนี้ หรือบัญชีของคุณใช้โมเดลนี้ไม่ได้",
          cli: "Codex แจ้งข้อผิดพลาด:",
          spawn: "เริ่ม Codex ไม่ได้:",
        },
      },
    },

    form: {
      heading: "งานใหม่",
      context: "หน้าที่ส่งให้เอเจนต์",
      contextHint: "จะคัดลอกเฉพาะหน้าเหล่านี้และไฟล์แนบที่หน้าเหล่านี้ลิงก์ถึงไปให้เอเจนต์ เอเจนต์มองไม่เห็นส่วนอื่นใน Private Space เอเจนต์แก้ไขหน้าเหล่านี้ได้ และคุณตรวจทุกการเปลี่ยนแปลง",
      wholeSpace: "ทั้ง Private Space",
      wholeSpaceHint: "ทุกหน้าและไฟล์แนบ ยกเว้นโฟลเดอร์ .thoth ของ Thoth เอง ทุกการเปลี่ยนแปลงยังต้องผ่านการตรวจทีละไฟล์ก่อนจะมีอะไรถูกเขียน",
      wholeSpaceOn: "รวมทั้ง Private Space แล้ว",
      total: (files, size) => `จะคัดลอก ${count(files)} ไฟล์ (${size}) ให้เอเจนต์`,
      totalNone: "ไม่มีอะไรใน Private Space ถูกคัดลอก",
      totalLimits: (files, size) => `ขีดจำกัด: ${count(files)} ไฟล์ และ ${size} ต่อหนึ่งงาน`,
      workspace: "หน้าจากเวิร์กสเปซ (อ่านอย่างเดียว)",
      workspaceHint: "สำเนาจะอยู่ในโฟลเดอร์แยกที่อ่านได้อย่างเดียว เอเจนต์อ่านได้ แต่สิ่งที่เอเจนต์ทำกับสำเนาเหล่านี้จะไม่ถูกบันทึกหรือส่งกลับ แสดงเฉพาะเวิร์กสเปซที่คุณคัดลอกหน้าออกมาได้",
      workspaceNone: "ยังไม่มีเวิร์กสเปซให้เลือก เพิ่มเซิร์ฟเวอร์และเข้าสู่ระบบก่อน (การตั้งค่า → เซิร์ฟเวอร์)",
      workspaceLoading: "กำลังโหลดหน้า…",
      workspaceEmpty: "เวิร์กสเปซนี้ไม่มีหน้า",
      workspaceBlocked: (reason) => (reason === "export_restricted" ? "เวิร์กสเปซนี้ไม่อนุญาตให้คัดลอกหน้าออกไป" : "บทบาทของคุณที่นี่อ่านหน้าไม่ได้"),
      workspacePage: (title, workspace) => `${title} (${workspace} อ่านอย่างเดียว)`,
      workspaceAdded: (n) => `เพิ่มหน้าจากเวิร์กสเปซแล้ว ${count(n)} หน้า`,
      workspaceRemove: (title) => `เอา ${title} ออก`,
      filter: "กรองหน้าและโฟลเดอร์",
      selected: (n) => `เลือกแล้ว ${count(n)} รายการ`,
      folder: (name, n) => `${name} (โฟลเดอร์ ${count(n)} หน้า)`,
      inFolder: "รวมอยู่กับโฟลเดอร์แล้ว",
      clear: "ล้าง",
      none: "ไม่มีหน้าที่ตรงกัน",
      task: "งาน",
      taskHint: "ต้องการให้เอเจนต์ทำอะไรกับหน้าเหล่านี้",
      model: "โมเดล (ไม่บังคับ)",
      limits: "ขีดจำกัดของงานนี้",
      timeLimit: "เวลาสูงสุด",
      timeOption: (minutes) => `${count(minutes)} นาที`,
      budget: "วงเงินค่าใช้จ่าย",
      budgetOption: (usd) => `US$${Number.isInteger(usd) ? usd : usd.toFixed(2)}`,
      noLimit: "ไม่จำกัด",
      useDefault: (what) => `ค่าเริ่มต้น (${what})`,
      start: "เริ่ม",
      starting: "กำลังคัดลอกหน้า…",
      needContext: "เลือกอย่างน้อยหนึ่งหน้าหรือหนึ่งโฟลเดอร์ ทั้ง Private Space หรือหน้าจากเวิร์กสเปซ",
      needTask: "เขียนว่าต้องการให้เอเจนต์ทำอะไร",
      contextTooMany: "ไฟล์มากเกินไปสำหรับหนึ่งงาน เลือกหน้าหรือโฟลเดอร์ให้น้อยลง",
      contextTooLarge: "ข้อมูลมากเกินไปสำหรับหนึ่งงาน เลือกหน้าหรือโฟลเดอร์ให้น้อยลง",
      contextFileTooLarge: "มีไฟล์หนึ่งใหญ่เกินกว่าจะส่งให้เอเจนต์ เลือกอย่างอื่น",
      contextMissing: "สิ่งที่คุณเลือกหายไปแล้ว เลือกใหม่อีกครั้ง",
      privateOff: "ปิดการใช้หน้าใน Private Space ไว้ที่ การตั้งค่า → ผู้ช่วย Thoth → สิทธิ์",
      wholeSpaceOff: "ปิดการส่งทั้ง Private Space ไว้ที่ การตั้งค่า → ผู้ช่วย Thoth → สิทธิ์",
      workspaceOff: "ปิดการใช้หน้าจากเวิร์กสเปซไว้ที่ การตั้งค่า → ผู้ช่วย Thoth → สิทธิ์",
    },

    run: {
      heading: "การทำงาน",
      working: "เอเจนต์กำลังทำงานกับสำเนา…",
      transcript: "สิ่งที่เอเจนต์กำลังทำ",
      cancel: "ยกเลิก",
      cancelling: "กำลังยกเลิก…",
      tool: { Read: "กำลังอ่าน", Edit: "กำลังแก้ไข", Write: "กำลังเขียน", Glob: "กำลังดูรายการไฟล์", Grep: "กำลังค้นหา", Shell: "กำลังรันคำสั่ง", Delete: "กำลังลบ", WebSearch: "กำลังค้นเว็บ", MCP: "กำลังใช้เครื่องมือ" },
      denied: (tool) => `ไม่อนุญาต: ${tool}`,
      toolError: "การเรียกเครื่องมือล้มเหลว",
      cost: (usd) => `ค่าใช้จ่ายโดยประมาณ: US$${usd}`,
      tokens: (input, cached, output) => `โทเคน: เข้า ${input.toLocaleString("th")} (แคช ${cached.toLocaleString("th")}) ออก ${output.toLocaleString("th")}`,
      cancelled: "ยกเลิกแล้ว ไม่มีอะไรใน Private Space ถูกเปลี่ยน",
      stoppedTime: (minutes) => `หยุดเมื่อถึงเวลาสูงสุด${minutes === null ? "" : ` (${count(minutes)} นาที)`} ยังตรวจสิ่งที่เอเจนต์ทำไว้ก่อนหน้านั้นได้`,
      stoppedBudget: (usd) => `หยุดเมื่อถึงวงเงินค่าใช้จ่าย${usd === null ? "" : ` (US$${Number.isInteger(usd) ? usd : usd.toFixed(2)})`} ยังตรวจสิ่งที่เอเจนต์ทำไว้ก่อนหน้านั้นได้`,
      noChanges: "เอเจนต์ทำงานเสร็จโดยไม่ได้เปลี่ยนอะไร",
      noPageChanges: "ไม่มีหน้าใดถูกเปลี่ยน",
      failed: "เอเจนต์หยุดเพราะมีข้อผิดพลาด ไม่มีอะไรใน Private Space ถูกเปลี่ยน",
      errors: {
        budget: "ถึงวงเงินค่าใช้จ่ายแล้ว",
        timeout: "งานใช้เวลานานเกินไปจึงถูกหยุด",
        output_limit: "เอเจนต์พิมพ์ผลลัพธ์มากเกินไปจึงถูกหยุด",
        cancelled: "ยกเลิกแล้ว",
        review: "อ่านการเปลี่ยนแปลงของเอเจนต์ไม่ได้:",
      },
    },

    review: {
      heading: "ตรวจการเปลี่ยนแปลง",
      lede: "ยังไม่มีอะไรถูกเขียน เลือกการเปลี่ยนแปลงที่จะนำไปใช้ ส่วนที่เหลือจะถูกทิ้ง",
      kinds: { modified: "แก้ไข", added: "ใหม่", deleted: "ลบ" },
      approve: (path) => `นำการเปลี่ยนแปลงของ ${path} ไปใช้`,
      all: "เลือกทั้งหมด",
      none: "ไม่เลือกเลย",
      apply: (n) => `นำ ${count(n)} การเปลี่ยนแปลงไปใช้`,
      applying: "กำลังนำไปใช้…",
      discard: "ทิ้งทั้งหมด",
      differences: (path) => `การเปลี่ยนแปลงของ ${path}`,
      before: "หน้าของคุณ",
      after: "ฉบับของเอเจนต์",
      stale: "หน้านี้ถูกแก้ใน Private Space หลังเอเจนต์เริ่มทำงาน จะไม่เขียนทับสิ่งที่คุณแก้ การนำไปใช้จะกลายเป็นความขัดแย้ง และคุณเก็บฉบับของเอเจนต์ไว้เป็นสำเนาได้",
      file: (size) => `ไฟล์ขนาด ${size} ไม่มีตัวอย่างข้อความ`,
      deleted: "เอเจนต์ลบรายการนี้",
      problems: {
        unsafe_path: "ชื่อนี้ไม่ปลอดภัยสำหรับ Private Space จะไม่ถูกนำไปใช้",
        reserved: "อยู่ในโฟลเดอร์ .thoth ที่ Thoth เก็บข้อมูลของตัวเอง จะไม่ถูกนำไปใช้",
        symlink: "เป็นทางลัด (symbolic link) จะไม่ถูกติดตามหรือนำไปใช้",
        special_file: "ไม่ใช่ไฟล์ปกติ จะไม่ถูกนำไปใช้",
        too_large: "ใหญ่เกินขนาดที่กำหนด จะไม่ถูกนำไปใช้",
        not_utf8: "ไม่ใช่ข้อความ UTF-8 ที่ถูกต้อง ถ้านำไปใช้เป็นการแก้หน้าจะทำให้ไบต์เปลี่ยน จึงไม่นำไปใช้",
        too_many: "มีไฟล์มากเกินไป ไฟล์ที่เหลือไม่ได้ถูกตรวจ",
        unreadable: "อ่านไม่ได้ จะไม่ถูกนำไปใช้",
        read_only: "หน้าจากเวิร์กสเปซที่อ่านได้อย่างเดียว: ทิ้งการเปลี่ยนแปลงแล้ว",
      },
    },

    applied: {
      heading: "ผลลัพธ์",
      applied: "นำไปใช้แล้ว",
      rejected: "ไม่ได้นำไปใช้ (ไม่ได้เลือก)",
      readOnly: "หน้าจากเวิร์กสเปซที่อ่านได้อย่างเดียว: ทิ้งการเปลี่ยนแปลงแล้ว",
      conflict: "ไม่ได้นำไปใช้ เพราะถูกแก้ใน Private Space หลังเริ่มงาน ฉบับของคุณยังอยู่",
      failed: (message) => `ไม่ได้นำไปใช้: ${message}`,
      copied: (copy) => `เก็บฉบับของเอเจนต์ไว้เป็น ${copy} แล้ว`,
      keepCopy: "เก็บฉบับของเอเจนต์ไว้เป็นสำเนา",
      open: (path) => `เปิด ${path}`,
      newTask: "งานใหม่",
      discarded: "ทิ้งการเปลี่ยนแปลงทั้งหมดแล้ว ไม่มีอะไรถูกเขียน",
    },

    history: {
      heading: "งานก่อนหน้า",
      empty: "ยังไม่มีงาน",
      states: {
        staging: "กำลังเตรียม",
        running: "กำลังทำงาน",
        review: "รอการตรวจ",
        applied: "นำไปใช้แล้ว",
        done: "ไม่มีการเปลี่ยนแปลง",
        discarded: "ทิ้งแล้ว",
        cancelled: "ยกเลิกแล้ว",
        failed: "ล้มเหลว",
        interrupted: "หยุดไปตอนปิด Thoth",
      },
      stoppedTime: "หยุดเมื่อถึงเวลาสูงสุด",
      stoppedBudget: "หยุดเมื่อถึงวงเงินค่าใช้จ่าย",
      summary: (pages, applied) => `ส่งให้ ${count(pages)} ไฟล์ · นำไปใช้ ${count(applied)} การเปลี่ยนแปลง`,
      date: "วันที่",
      task: "งาน",
      agent: "เอเจนต์",
      model: "โมเดล",
      cost: "ค่าใช้จ่าย",
      outcome: "ผลลัพธ์",
      defaultModel: "ค่าเริ่มต้น",
      noCost: "ไม่ทราบ",
      costOf: (usd) => `US$${usd < 0.01 ? usd.toFixed(4) : usd.toFixed(2)}`,
      tokensOf: (tokens) => `${tokens.toLocaleString("th")} โทเคน`,
      reviewAgain: "ตรวจการเปลี่ยนแปลง",
      openDetails: "เปิดบันทึกการทำงานและการเปลี่ยนแปลง",
      closeDetails: "ปิด",
      detailsHeading: "รายละเอียดที่บันทึกไว้ของงานนี้",
      loading: "กำลังโหลด…",
      noDetails: "บันทึกการทำงานและการเปลี่ยนแปลงของงานนี้หายไปแล้ว (ถูกลบ หรือเก่ากว่าที่เก็บประวัติไว้)",
      transcript: "สิ่งที่เอเจนต์ทำ",
      changes: "สิ่งที่เอเจนต์เสนอ",
      noChanges: "เอเจนต์ไม่ได้เสนอการเปลี่ยนแปลงใด",
      noReview: "ไม่ได้เก็บการเปลี่ยนแปลงที่เสนอของงานนี้ไว้",
      noOriginal: "ไม่ได้เก็บต้นฉบับไว้ จึงแสดงเฉพาะฉบับของเอเจนต์",
      omitted: "ใหญ่เกินกว่าจะแสดงที่นี่",
      localOnly: "เก็บไว้ในคอมพิวเตอร์เครื่องนี้เท่านั้น ไม่อยู่ใน Private Space",
    },

    answer: {
      heading: "คำตอบ",
      copy: "คัดลอกคำตอบ",
      copied: "คัดลอกแล้ว",
      copyFailed: "คัดลอกไม่ได้ เลือกข้อความแล้วคัดลอกเองแทน",
    },

    session: {
      tab: "เซสชันผู้ช่วย",
      facts: "เกี่ยวกับงานนี้",
      agent: "เอเจนต์",
      model: "โมเดล",
      started: "เริ่มเมื่อ",
      state: "สถานะ",
      defaultModel: "ค่าเริ่มต้น",
      transcript: "บันทึกการทำงาน",
      loading: "กำลังโหลด…",
      missing: "งานนี้ไม่อยู่ในรายการงานแล้ว งานที่เก่าที่สุดจะถูกลบเมื่อมีครบ 200 งาน",
      elsewhere: "งานนี้เป็นของหน้าต่างอื่น ติดตาม ยกเลิก หรือตรวจการเปลี่ยนแปลงได้ที่หน้าต่างนั้น",
      detailsGone: "คำตอบและบันทึกการทำงานของงานนี้ถูกลบแล้วตามที่ตั้งไว้ใน การตั้งค่า → ผู้ช่วย Thoth → ประวัติการทำงาน รายการงานยังเก็บงานที่สั่งและผลลัพธ์ไว้",
      reviewAgain: "ตรวจการเปลี่ยนแปลง",
      askAgain: "ถามอีกครั้ง",
      changes: "สิ่งที่เอเจนต์เสนอ",
      turns: "คำถามและคำตอบ",
      question: (n) => `คำถามที่ ${count(n)}`,
      context: (sent, earlier, deleted, notAllowed) => {
        const parts = [
          sent === 0
            ? "ไม่ได้ส่งคำถามก่อนหน้าไปพร้อมคำถามนี้"
            : sent === earlier
              ? earlier === 1
                ? "ส่งคำถามก่อนหน้าและคำตอบไปพร้อมคำถามนี้แล้ว"
                : `ส่งคำถามและคำตอบก่อนหน้าทั้ง ${count(earlier)} รายการไปพร้อมคำถามนี้แล้ว`
              : `ส่ง ${count(sent)} รายการล่าสุดจาก ${count(earlier)} รายการก่อนหน้าไปเป็นบริบท`,
        ];
        if (deleted > 0) parts.push(`ไม่ได้ส่ง ${count(deleted)} รายการเพราะรายละเอียดถูกลบแล้ว`);
        if (notAllowed > 0) parts.push(`ไม่ได้ส่ง ${count(notAllowed)} รายการเพราะใช้หน้าที่คำถามนี้ไม่ได้รับ`);
        const long = earlier - sent - deleted - notAllowed;
        if (long > 0) parts.push(`ไม่ได้ส่ง ${count(long)} รายการที่เก่ากว่าเพื่อไม่ให้เกินความยาวที่กำหนด`);
        return parts.join(" ");
      },
      composer: "ถามต่อ",
      composerHint: (mac) => (mac ? "กด ⌘ Return เพื่อส่ง" : "กด Ctrl+Enter เพื่อส่ง"),
      send: "ส่ง",
      sending: "กำลังส่ง…",
      sendFailed: "ส่งคำถามไม่ได้ คลิกที่มาสคอตเพื่อดูรายละเอียด",
      sameContext: (what) => `ใช้หน้าและการตั้งค่าเดียวกับคำถามล่าสุด: ${what}`,
      pages: (n) => `${count(n)} หน้า`,
      wholeSpace: "ทั้ง Private Space",
      anyModel: "โมเดลเริ่มต้น",
      workspacePages: (n) => `หน้าจากเวิร์กสเปซ ${count(n)} หน้า`,
      workspaceDropped: "หน้าจากเวิร์กสเปซจะไม่ถูกเก็บไว้หลัง Thoth เริ่มใหม่ เพิ่มอีกครั้งได้ที่ เปลี่ยนหน้าหรือการตั้งค่า",
      change: "เปลี่ยนหน้าหรือการตั้งค่า…",
      blocked: {
        running: "รอคำตอบก่อนแล้วจึงถามต่อ",
        review: "ตรวจการเปลี่ยนแปลงที่เสนอก่อน แล้วจึงถามต่อได้",
        busy: "ผู้ช่วยกำลังทำงานอื่นอยู่ในหน้าต่างนี้ ถามได้เมื่องานนั้นเสร็จ",
        notAllowed: "สิทธิ์ไม่อนุญาตให้ใช้สิ่งที่คำถามล่าสุดได้รับแล้ว เปลี่ยนหน้าหรือการตั้งค่า",
        unknown: "บทสนทนานี้ไม่อยู่ในรายการงานแล้ว",
      },
      ownedElsewhere: "บทสนทนานี้เป็นของหน้าต่างอื่น ถามต่อได้ที่หน้าต่างนั้น",
    },

    sidebar: {
      heading: "ผู้ช่วย",
      more: (n) => `แสดงเพิ่มอีก ${count(n)} รายการ`,
      less: "แสดงน้อยลง",
      turns: (n) => `${count(n)} คำถาม`,
    },

    providersHeading: "เอเจนต์",
    providersLede: "Thoth เรียกใช้เครื่องมือบรรทัดคำสั่งที่คุณติดตั้งและเข้าสู่ระบบไว้แล้ว Thoth ไม่เคยเห็นข้อมูลเข้าสู่ระบบของคุณ",

    permissions: {
      heading: "สิทธิ์และขีดจำกัด",
      lede: "สิ่งที่ส่งให้เอเจนต์ได้ และค่าเริ่มต้นของทุกงาน เปลี่ยนขีดจำกัดเฉพาะงานเดียวได้ในตัวเลือกของกล่องข้อความ",
      private: "หน้าและโฟลเดอร์ใน Private Space",
      privateHint: "สำเนาของหน้าและโฟลเดอร์ที่คุณเลือก เอเจนต์แก้ไขได้ และคุณตรวจทุกการเปลี่ยนแปลง",
      wholeSpace: "ทั้ง Private Space",
      wholeSpaceHint: "ทุกหน้าและไฟล์แนบ ยกเว้นโฟลเดอร์ .thoth ของ Thoth เอง",
      workspace: "หน้าจากเวิร์กสเปซ (อ่านอย่างเดียว)",
      workspaceHint: "สำเนาของหน้าที่คุณคัดลอกออกจากเวิร์กสเปซได้ สิ่งที่เอเจนต์ทำกับหน้าเหล่านี้จะไม่ถูกบันทึกหรือส่งกลับ",
      limits: "ขีดจำกัดเริ่มต้น",
      codexNote: "Codex ไม่มีวงเงินค่าใช้จ่ายของตัวเอง วงเงินจึงใช้กับ Claude Code เท่านั้น ส่วนเวลาสูงสุดใช้กับทั้งสองตัว",
    },

    usage: {
      heading: "การใช้งาน",
      lede: "จากงานที่บันทึกไว้ในคอมพิวเตอร์เครื่องนี้ Claude Code รายงานค่าใช้จ่ายโดยประมาณ ส่วน Codex รายงานจำนวนโทเคน",
      period: "แสดงตาม",
      periods: { day: "วัน", week: "สัปดาห์", month: "เดือน" },
      chart: (runs, from, to) => `จำนวนงานต่อช่วงเวลา ตั้งแต่ ${from} ถึง ${to} รวม ${count(runs)} งาน ตัวเลขอยู่ในตารางด้านล่าง`,
      table: "แสดงตัวเลข",
      when: "ช่วงเวลา",
      claudeRuns: "งานของ Claude Code",
      cost: "ค่าใช้จ่าย",
      codexRuns: "งานของ Codex",
      tokens: "โทเคน",
      total: "รวม",
      none: "ยังไม่มีงานในช่วงนี้",
      weekOf: (date) => `สัปดาห์ของ ${date}`,
    },

    settings: {
      heading: "ประวัติการทำงาน",
      lede: "ค่าเริ่มต้นของทุกงาน เปลี่ยนขีดจำกัดเฉพาะงานเดียวได้ในแบบฟอร์มงาน Codex ไม่มีวงเงินค่าใช้จ่าย ใช้เฉพาะเวลาสูงสุด",
      time: "เวลาสูงสุด",
      budget: "วงเงินค่าใช้จ่าย",
      retention: "เก็บประวัติการทำงานไว้",
      retentionOption: (days) => (days === 0 ? "ตลอดไป" : `${count(days)} วัน`),
      retentionHint: "บันทึกการทำงานและการเปลี่ยนแปลงของงานที่เสร็จแล้วเก็บไว้ในคอมพิวเตอร์เครื่องนี้เท่านั้น ไม่อยู่ใน Private Space และรายการที่เก่ากว่านั้นจะถูกลบอัตโนมัติ งานที่รอการตรวจจะถูกเก็บไว้เสมอ",
      clear: "ลบประวัติตอนนี้",
      clearConfirm: "ลบบันทึกการทำงานและการเปลี่ยนแปลงของทุกงานที่เสร็จแล้วหรือไม่ รายการงานยังอยู่",
      clearYes: "ลบ",
      clearNo: "เก็บไว้",
      cleared: (n) => (n === 0 ? "ไม่มีอะไรให้ลบ" : `ลบรายละเอียดที่บันทึกไว้ของ ${count(n)} งานแล้ว`),
    },
  },

  mascot: {
    name: "ผู้ช่วย Thoth",
    states: { idle: "พร้อม", listening: "กำลังฟัง", working: "กำลังทำงาน", review: "การเปลี่ยนแปลงพร้อมให้ตรวจ", done: "เสร็จแล้ว", error: "หยุดเพราะมีข้อผิดพลาด", sleeping: "กำลังพัก" },
    announce: {
      idle: "ผู้ช่วย Thoth พร้อมแล้ว",
      listening: "ผู้ช่วย Thoth กำลังฟัง",
      working: "ผู้ช่วย Thoth กำลังทำงาน",
      review: "ผู้ช่วย Thoth: การเปลี่ยนแปลงพร้อมให้คุณตรวจแล้ว",
      done: "ผู้ช่วย Thoth: เสร็จแล้ว",
      error: "ผู้ช่วย Thoth: งานหยุดเพราะมีข้อผิดพลาด",
      sleeping: "ผู้ช่วย Thoth กำลังพัก",
    },
    hint: "คลิกเพื่อถาม ลากหรือใช้ปุ่มลูกศรเพื่อย้าย",
    button: "ผู้ช่วย", // REVIEW
    buttonHint: "ถามหรือมอบหมายงาน",
    outHint: "Thoth ออกมาอยู่บนหน้าแล้ว", // REVIEW
    reviewHint: "คลิกเพื่อตรวจการเปลี่ยนแปลง",
    shrink: "ย่อผู้ช่วย",
    expand: "ขยายผู้ช่วย",
    bubble: {
      title: "ถาม Thoth",
      close: "ปิด",
      context: "บริบท",
      contextNone: "ยังไม่มี เพิ่มหน้าได้ด้วยปุ่ม +",
      remove: (name) => `เอา ${name} ออก`,
      selection: (words) => `ข้อความที่เลือก (${count(words)} คำ)`,
      wholeSpace: "ทั้ง Private Space",
      workspacePage: (title) => `${title} (อ่านอย่างเดียว)`,
      add: "เพิ่มบริบท",
      addDone: "เสร็จ",
      agent: "เอเจนต์",
      agentOption: (name, state) => `${name} · ${state}`,
      options: "ตัวเลือก",
      task: "งาน",
      taskHint: "ถามหรือมอบหมายงาน…",
      working: "กำลังทำงาน…",
      reviewReady: "การเปลี่ยนแปลงพร้อมให้คุณตรวจแล้ว",
      openReview: "ตรวจการเปลี่ยนแปลง",
      openResult: "เปิดผลลัพธ์",
      openInTab: "เปิดในแท็บ",
      askAgain: "ถามอีกครั้ง",
      followUp: "ถามต่อ",
      followUpTo: (title) => `ถามต่อจาก “${title}”`,
      notFollowUp: "ถามเป็นงานใหม่",
      settings: "การตั้งค่าผู้ช่วย",
      appliedSummary: (n) => (n === 0 ? "ไม่ได้นำการเปลี่ยนแปลงใดไปใช้" : `นำการเปลี่ยนแปลง ${count(n)} รายการไปใช้แล้ว`),
    },
    settings: {
      heading: "มาสคอต",
      lede: "Thoth อยู่ในปุ่มผู้ช่วยที่ด้านล่างของแถบด้านข้าง พอคุณถาม Thoth จะออกมาบนหน้า คุณลาก Thoth ไปที่อื่นได้",
      show: "แสดงมาสคอต",
      showHint: "ปิด: กล่องคำถามจะเปิดขึ้นโดยที่ผู้ช่วย Thoth ไม่ออกมา",
      doze: "งีบเมื่อไม่ได้ใช้งาน",
      dozeHint: "หลังจากคุณไม่ได้ใช้งาน 30 วินาที", // REVIEW
      size: "ขนาด",
      sizes: { compact: "เล็ก", full: "เต็มตัว", auto: "อัตโนมัติ" },
      sizeHint: "อัตโนมัติจะแสดงเต็มตัว และย่อเล็กลงขณะที่คุณพิมพ์ในหน้าหรือเมื่อหน้าต่างแคบ",
      scale: "มาตราส่วน",
      scaleValue: (percent) => `${count(percent)}%`,
      motion: "การเคลื่อนไหว",
      motions: { full: "เต็มที่", calm: "นุ่มนวล", off: "ปิด" },
      motionHint: "นุ่มนวลจะเคลื่อนไหวน้อยลงและช้าลง ปิดจะแสดงภาพนิ่งของแต่ละสถานะ เมื่อคอมพิวเตอร์ขอให้ลดการเคลื่อนไหว มาสคอตจะอยู่นิ่งไม่ว่าจะเลือกอะไรไว้ที่นี่",
      snap: "ชิดขอบอัตโนมัติ",
      snapHint: "เมื่อปล่อยมือ มาสคอตจะเลื่อนไปที่ขอบหรือมุมที่ใกล้ที่สุด",
      reset: "รีเซ็ตตำแหน่ง",
      resetDone: "กลับไปที่มุมขวาล่างแล้ว",
      preview: "ตัวอย่าง",
    },
  },

  // Transfers.
  /** Shared with the web client (`@thoth/app-ui/transfer`). */
  transfer: shared.transfer,


  wizard: {
    region: "นำเข้า",
    steps: { source: "แหล่งที่มา", scan: "สแกน", where: "ปลายทาง", run: "นำเข้า", done: "เสร็จ" },
    stepsLabel: "ขั้นตอน",
    stepOf: (step, total) => `นำเข้าโน้ต · ขั้นที่ ${step} จาก ${total}`,
    folders: { parent: "นำเข้า", untitled: (system, date) => `นำเข้าจาก ${system} ${date}` }, // REVIEW
    close: "ปิด",
    back: "ย้อนกลับ",
    continue: "ต่อไป",
    backToStart: "กลับไปเริ่มใหม่",

    source: {
      title: "เลือกแหล่งที่มา",
      lede: "เลือกสิ่งที่จะนำเข้า Thoth จะคัดลอกเข้ามาใน Private Space นี้ ต้นฉบับถูกอ่านอย่างเดียว ไม่ถูกเปลี่ยนแปลง", // REVIEW
      question: "นำเข้าจาก",
      names: { notion: "ไฟล์ส่งออกจาก Notion", obsidian: "vault ของ Obsidian หรือโฟลเดอร์ Markdown" }, // REVIEW
      hints: { notion: "ไฟล์ส่งออกจาก Notion แบบ Markdown & CSV เป็น ZIP หรือโฟลเดอร์ที่แตกไฟล์แล้ว", obsidian: "vault, ไฟล์ส่งออกจาก Bear หรือโฟลเดอร์ใดก็ได้ที่มีไฟล์ .md" }, // REVIEW
      ready: "เตรียมให้พร้อม",
      how: {
        notion: "ใน Notion เปิด Settings แล้วเลือก Export all workspace content เลือกรูปแบบ Markdown & CSV และรวมหน้าย่อย เก็บ ZIP ไว้ตามเดิม หรือแตกไฟล์แล้วเลือกโฟลเดอร์ก็ได้",
        obsidian: "เลือกโฟลเดอร์นั้นโดยตรง โฟลเดอร์ย่อยจะเข้ามาเป็นโฟลเดอร์ และทุกไฟล์จะตามมาด้วย รวมถึงรูปภาพและ PDF ถ้ามาจาก Obsidian ให้ปิดแอปก่อน หรือรอให้ซิงก์เสร็จ การตั้งค่าและโค้ดปลั๊กอินไม่ถูกนำเข้า", // REVIEW
      },
      bear: "มาจาก Bear ใช่ไหม เลือกโน้ตทั้งหมด แล้วเลือก File › Export Notes › Markdown จากนั้นเลือกโฟลเดอร์ที่ได้",
      zip: "เลือกไฟล์ ZIP",
      folder: "เลือกโฟลเดอร์",
      scanning: "กำลังสแกน… ยังไม่มีอะไรถูกนำเข้า",
      unfinished: "การนำเข้าที่ยังไม่เสร็จ",
      state: { cancelled: "หยุดแล้ว", failed: "นำเข้าไม่สำเร็จ", interrupted: "หยุดกลางคัน" }, // REVIEW
      progress: (done, total, into) => `นำเข้าแล้ว ${count(done)} จาก ${count(total)} รายการ ไปที่ ${into}`,
      topLevel: "ระดับบนสุด",
      resume: "ทำต่อ",
      resumeLabel: (source) => `นำเข้า ${source} ต่อ`,
    },

    preview: {
      title: (name) => `สิ่งที่อยู่ใน “${name}”`,
      lede: "Thoth อ่านแล้ว ยังไม่มีอะไรถูกนำเข้า",
      contents: "สิ่งที่จะนำเข้า",
      stats: { pages: "หน้า", folders: "โฟลเดอร์", attachments: "ไฟล์แนบ", databases: "ฐานข้อมูล / CSV", skipped: "ข้าม" },
      links: "ลิงก์",
      linkStats: { resolved: "เชื่อมได้", unresolved: "ไม่พบปลายทาง", ambiguous: "ตรงกับหลายหน้า", external: "ลิงก์ภายนอก" },
      already: (n, where) => `เนื้อหานี้เคยนำเข้าแล้ว ${count(n)} ครั้ง (ไปที่ ${where}) ถ้านำเข้าอีกจะได้สำเนาแยกกัน`,
      duplicates: (n) => `ชื่อหน้าซ้ำกัน (${count(n)})`,
      duplicatesNote: "หน้าที่ชื่อซ้ำกันจะไม่ถูกรวมกัน แต่ละหน้าเก็บเป็นไฟล์ของตัวเอง",
      pagesCount: (n) => `${count(n)} หน้า`,
      kinds: { skip: "จะไม่ถูกนำเข้า", change: "เข้ามาในแบบที่ต่างไป", info: "ควรรู้ไว้" }, // REVIEW
      warnings: "คำเตือน",
      noWarnings: "ไม่พบปัญหา",
      andMore: (n) => `และอีก ${count(n)} รายการ`,
      files: "ไฟล์ไหนบ้าง",
      safe: "Thoth แค่อ่านแหล่งที่มาของคุณ ไม่เปลี่ยน ไม่ย้าย และไม่ลบ",
    },

    where: {
      title: "จะให้ไปอยู่ที่ไหน",
      lede: "Thoth สร้างที่ใหม่เสมอ สิ่งที่มีอยู่แล้วจึงไม่ถูกเปลี่ยนแปลง",
      question: "ปลายทาง",
      folder: { title: (space) => `โฟลเดอร์ใหม่ใน ${space}`, hint: "แนะนำ อยู่ในแถบข้างร่วมกับหน้าอื่น ๆ ของคุณ" },
      space: { title: "Private Space ใหม่", hint: "โฟลเดอร์ของตัวเองในคอมพิวเตอร์เครื่องนี้ พร้อมแถบข้างของตัวเอง" },
      name: "ชื่อโฟลเดอร์",
      needName: "ตั้งชื่อก่อน",
      reserved: "โฟลเดอร์ .thoth สงวนไว้ให้ Thoth ใช้",
      invalid: "ชื่อโฟลเดอร์นี้ใช้ไม่ได้",
      checking: "กำลังตรวจชื่อ…",
      goesTo: (path) => `หน้าต่าง ๆ จะไปอยู่ใน ${path}`, // REVIEW
      taken: (want, final) => `มี “${want}” อยู่แล้ว Thoth ไม่เพิ่มเข้าไปในนั้น การนำเข้านี้จึงไปอยู่ใน “${final}”`,
      pickSpace: "เลือกโฟลเดอร์ว่าง…",
      pickAnother: "เลือกโฟลเดอร์อื่น…",
      spaceNone: "เลือกโฟลเดอร์ว่างสำหรับ Private Space ใหม่ ในหน้าต่างเลือกโฟลเดอร์สร้างโฟลเดอร์ใหม่ได้",
      spaceAt: (path) => `Private Space ใหม่ที่ ${path}`,
      notEmpty: "โฟลเดอร์นั้นมีไฟล์อยู่แล้ว Thoth ไม่เพิ่มเข้าไปในนั้น ให้เลือกโฟลเดอร์ว่าง หรือสร้างใหม่ในหน้าต่างเลือกโฟลเดอร์",
      identity: "เพิ่ม Thoth ID ให้แต่ละหน้า",
      identityHint: "บล็อกเล็ก ๆ ด้านบนของแต่ละหน้าที่นำเข้า ช่วยให้ลิงก์และการนำเข้าครั้งต่อไปคงที่ ต้นฉบับไม่ถูกเปลี่ยนแปลง", // REVIEW
      start: (name) => `นำเข้าไปที่ “${name}”`,
      startPlain: "นำเข้า",
      preparing: "กำลังเตรียม…",
    },

    run: {
      title: "กำลังนำเข้า…",
      cancelling: "กำลังหยุด…",
      lede: (where) => `กำลังคัดลอกไปที่ ${where} ต้นฉบับถูกอ่านอย่างเดียว`,
      phases: { staging: "อ่านและแปลงไฟล์", verifying: "ตรวจสอบ", committing: "เพิ่มลงใน Private Space" },
      waiting: "รอ",
      errors: (n) => `รายการที่มีข้อผิดพลาด (${count(n)})`,
      note: "หยุดได้ทุกเมื่อ สิ่งที่นำเข้าแล้วจะยังอยู่ และนำเข้าส่วนที่เหลือทีหลังได้",
      stop: "หยุด",
    },

    leave: {
      title: "หยุดนำเข้าไหม",
      body: (where) => `สิ่งที่นำเข้าแล้วจะยังอยู่ใน ${where} นำเข้าส่วนที่เหลือทีหลังได้`,
      keep: "นำเข้าต่อ",
      stop: "หยุด",
    },

    report: {
      headline: { completed: "นำเข้าเสร็จแล้ว", failed: "นำเข้าเสร็จแต่มีข้อผิดพลาด", other: "นำเข้าเสร็จแล้ว" },
      partial: (done, total) => `นำเข้าแล้ว ${count(done)} จาก ${count(total)} รายการ`,
      lede: (where) => `หน้าต่าง ๆ อยู่ใน ${where}`, // REVIEW
      results: "ผลการนำเข้า",
      stats: { pages: "หน้าที่นำเข้า", attachments: "ไฟล์แนบ", databases: "ฐานข้อมูล / CSV", skipped: "ข้าม", failed: "ไม่สำเร็จ", warnings: "คำเตือน" },
      failedItems: "รายการที่ไม่สำเร็จ",
      notYet: (n) => `ยังไม่ได้นำเข้า ${count(n)} รายการ นำเข้าตอนนี้ได้เลย`, // REVIEW
      links: (resolved, unresolved, ambiguous) => `ลิงก์: เชื่อมได้ ${count(resolved)} ไม่พบปลายทาง ${count(unresolved)} ตรงกับหลายหน้า ${count(ambiguous)}`,
      safe: "Thoth แค่อ่านแหล่งที่มาของคุณ ไม่ได้เปลี่ยน ย้าย หรือลบ",
      again: "นำเข้าอย่างอื่น",
      other: (n) => `นำเข้าอีก ${count(n)} รายการที่เหลือ`,
      openLabel: (folder) => `เปิดโฟลเดอร์ที่นำเข้า ${folder ?? "(ระดับบนสุด)"}`,
      open: (name) => `เปิด${name === null ? "หน้าที่นำเข้า" : ` “${name}”`}`,
      openSpace: (name) => `เปิด “${name}”`,
      space: (name) => `Private Space ใหม่ “${name}”`,
    },

    undo: {
      remove: "เอาสิ่งที่นำเข้าออก…",
      title: (n) => `เอา ${count(n)} รายการที่นำเข้าออกไหม`,
      body: (where) => `Thoth จะเอาออกเฉพาะสิ่งที่การนำเข้านี้เพิ่มไว้ใน ${where} หน้าที่คุณแก้ไขหลังจากนั้นจะยังอยู่ หน้าอื่น ๆ และแหล่งที่มาไม่ถูกแตะต้อง`,
      keep: "เก็บไว้",
      confirm: (n) => `เอาออก ${count(n)} รายการ`,
      done: (n, where) => `นำเข้า ${count(n)} รายการไปที่ ${where} แล้ว`,
      undo: "เลิกทำ",
      working: "กำลังเอาสิ่งที่นำเข้าออก…",
      removed: (n) => `เอาออกแล้ว ${count(n)} รายการ`, // REVIEW
      kept: (names, more) => `หน้าที่คุณแก้ไขหลังนำเข้ายังอยู่: ${names.map((n) => `“${n}”`).join(", ")}${more > 0 ? ` และอีก ${count(more)} หน้า` : ""}`,
      failed: (message) => `เอาสิ่งที่นำเข้าออกไม่ได้: ${message}`,
    },

    warnings: {
      unresolved_link: { title: "ลิงก์ไปยังหน้าที่ไม่ได้อยู่ในการนำเข้า", explanation: "ลิงก์เหล่านี้ชี้ไปยังสิ่งที่ไม่ได้อยู่ในไฟล์ส่งออก จึงเก็บไว้ตามที่เขียน และจะใช้ได้ถ้านำเข้าหน้านั้นทีหลัง" },
      ambiguous_link: { title: "ลิงก์ที่ตรงกับหลายหน้า", explanation: "ลิงก์เหล่านี้ตรงกับไฟล์มากกว่าหนึ่งไฟล์ Thoth จึงไม่เดา และเก็บไว้ตามเดิม" },
      link_not_rewritable: { title: "ลิงก์ที่เขียนใหม่ไม่ได้", explanation: "ตำแหน่งใหม่ของปลายทางมีอักขระที่ใส่ในลิงก์ไม่ได้ ลิงก์จึงเก็บข้อความเดิมไว้" },
      renamed_on_collision: { title: "เปลี่ยนชื่อเพื่อไม่ให้ชื่อชนกัน", explanation: "มีไฟล์ชื่อเดียวกันอยู่แล้ว (หรือมีซ้ำสองครั้ง) จึงต่อท้ายด้วยตัวเลข ไม่มีอะไรถูกเขียนทับ" },
      destination_exists: { title: "ข้ามเพราะมีไฟล์อยู่แล้ว", explanation: "คุณตั้งให้ข้ามเมื่อชื่อชนกัน ไฟล์เดิมจึงไม่ถูกแตะต้อง และรายการเหล่านี้ไม่ได้นำเข้า" },
      file_folder_conflict: { title: "ชื่อเดียวใช้เป็นทั้งไฟล์และโฟลเดอร์", explanation: "วางรายการเหล่านี้ไม่ได้ เพราะต้องใช้ชื่อเดียวกันเป็นทั้งไฟล์และโฟลเดอร์ จึงข้ามไป" },
      reserved_path: { title: "อยู่ในโฟลเดอร์ .thoth", explanation: "Thoth เก็บข้อมูลของตัวเองไว้ในโฟลเดอร์ .thoth และไม่นำเข้าไปในนั้นเด็ดขาด รายการเหล่านี้จึงถูกข้าม" },
      skipped_metadata: { title: "ข้ามข้อมูลของเครื่องมือ", explanation: "โฟลเดอร์ข้อมูลของระบบควบคุมเวอร์ชันและของ Thoth ไม่ถูกนำเข้า" },
      hidden_skipped: { title: "ไฟล์ซ่อน ไม่ได้นำเข้า", explanation: "ไฟล์และโฟลเดอร์ที่ชื่อขึ้นต้นด้วยจุดเป็นไฟล์ซ่อนในคอมพิวเตอร์ Thoth จึงไม่นำเข้า" }, // REVIEW
      obsidian_config_skipped: { title: "ข้ามการตั้งค่า Obsidian", explanation: "การตั้งค่าแอปและปลั๊กอินของ Obsidian ไม่ถูกนำเข้า และโค้ดปลั๊กอินไม่ถูกเรียกใช้" },
      plugin_syntax: { title: "ไวยากรณ์ที่ต้องใช้ปลั๊กอิน", explanation: "ไวยากรณ์ของ Dataview, Templater และปลั๊กอินแบบเดียวกันเก็บไว้เป็นข้อความหรือโค้ด และจะไม่ทำงานใน Thoth" },
      obsidian_comment: { title: "ความคิดเห็นของ Obsidian", explanation: "ความคิดเห็นแบบ %% … %% เก็บไว้เป็นข้อความ และจะมองเห็นได้ใน Thoth" },
      custom_task_status: { title: "สถานะงานแบบกำหนดเอง", explanation: "งานอย่าง [/] เก็บไว้เป็นข้อความ ไม่ใช่ช่องติ๊ก" },
      embed_size: { title: "ขนาดของสิ่งที่ฝัง", explanation: "ขนาดอย่าง ![[image|300]] เก็บไว้ในไฟล์ แต่ยังไม่นำไปใช้ตอนแสดงผล" },
      html_block: { title: "บล็อก HTML เก็บไว้ตามต้นฉบับ", explanation: "Notion ส่งออกส่วนเหล่านี้ (เช่น กล่องเน้นข้อความหรือบล็อกพับได้) เป็น HTML จึงเก็บไว้ตามเดิม ไม่ได้แปลงเป็นบล็อกของ Thoth" },
      notion_url_link: { title: "ลิงก์ไปยัง notion.so", explanation: "ลิงก์เหล่านี้ชี้ไปยังหน้า Notion ที่อาจไม่ได้อยู่ในไฟล์ส่งออก จึงเก็บไว้เป็นลิงก์เว็บ" },
      database_semantics_lost: { title: "ฐานข้อมูลนำเข้าเป็น CSV", explanation: "ฐานข้อมูลแต่ละอันกลายเป็นไฟล์ CSV ต้นฉบับ ความสัมพันธ์ สูตร rollup มุมมอง และระบบอัตโนมัติไม่ถูกสร้างขึ้นใหม่" },
      database_view_csv: { title: "ไฟล์ส่งออกของมุมมองฐานข้อมูล", explanation: "CSV นี้มีแค่มุมมองหนึ่งของฐานข้อมูล ไฟล์ส่งออกฉบับเต็มนำเข้ามาด้วยกัน" },
      csv_ragged_rows: { title: "แถว CSV ไม่เท่ากัน", explanation: "บางแถวมีจำนวนคอลัมน์ไม่เท่ากับหัวตาราง ไฟล์ถูกนำเข้าโดยไม่เปลี่ยนแปลง" },
      csv_not_utf8: { title: "CSV ไม่ใช่ UTF-8", explanation: "ไฟล์ถูกคัดลอกมาทุกไบต์ตามเดิม และอาจแสดงอักขระแปลก ๆ ในโปรแกรมอื่น" },
      invalid_utf8: { title: "หน้าที่ไม่ใช่ UTF-8", explanation: "หน้าเหล่านี้ถูกคัดลอกมาทุกไบต์ตามเดิม เปิดได้แบบอ่านอย่างเดียว และลิงก์ไม่ถูกเขียนใหม่" },
      malformed_frontmatter: { title: "อ่าน frontmatter ไม่ได้", explanation: "อ่านบล็อกข้อมูลของหน้าไม่ได้ หน้าจึงนำเข้าตามต้นฉบับโดยไม่แก้ไข" },
      identity_not_written: { title: "ไม่ได้เขียน Thoth ID", explanation: "การเพิ่ม ID ต้องแก้เนื้อหาที่ Thoth อ่านได้ไม่ปลอดภัย หน้าเหล่านี้จึงได้ ID ชั่วคราวในดัชนีแทน" },
      unsafe_path: { title: "ปฏิเสธตำแหน่งที่ไม่ปลอดภัย", explanation: "รายการที่ตำแหน่งอาจหลุดออกนอกปลายทาง (เช่น ../) ถูกปฏิเสธเพื่อความปลอดภัย" },
      symlink_entry: { title: "ไม่ตามทางลัด", explanation: "Thoth ไม่ตามลิงก์สัญลักษณ์ (symbolic link) จึงไม่นำเข้ารายการเหล่านี้" },
      special_entry: { title: "ข้ามไฟล์พิเศษ", explanation: "รายการที่ไม่ใช่ไฟล์ธรรมดาถูกข้าม" },
      duplicate_entry: { title: "รายการซ้ำ", explanation: "ตำแหน่งเดียวกันปรากฏมากกว่าหนึ่งครั้ง เก็บไว้เฉพาะรายการแรก" },
      entry_too_large: { title: "ไฟล์ใหญ่เกินขีดจำกัด", explanation: "ไฟล์เหล่านี้ใหญ่เกินขีดจำกัดความปลอดภัยต่อไฟล์ จึงไม่ได้นำเข้า" },
      encrypted_entry: { title: "รายการที่เข้ารหัส", explanation: "อ่านรายการในไฟล์บีบอัดที่ตั้งรหัสผ่านไว้ไม่ได้ จึงข้ามไป" },
      nested_archive: { title: "ไฟล์บีบอัดซ้อนกัน", explanation: "ไฟล์บีบอัดที่ซ้อนลึกเกินหนึ่งชั้นจะไม่ถูกเปิด" },
    },
    unknownWarning: "ตัวนำเข้ารายงานเรื่องนี้ ดูรายละเอียดของไฟล์ที่เกี่ยวข้องด้านล่าง",
  },
  waiting: {
    region: "รอคุณอยู่",
    app: "แอป", // REVIEW
    later: "ไว้ทีหลัง", // REVIEW
    expand: "ดูสิ่งที่รออยู่",
    previous: "ก่อนหน้า", // REVIEW
    next: "ถัดไป", // REVIEW
    position: (at, of) => `${count(at)} จาก ${count(of)}`, // REVIEW
    pill: (n) => `มี ${count(n)} เรื่องรอคุณอยู่`,
    review: "ตรวจดูการแก้ไข", // REVIEW
    applyAll: "ใช้ทั้งหมด", // REVIEW
    decline: "ปฏิเสธ", // REVIEW
    allow: "อนุญาต", // REVIEW
    deny: "ไม่อนุญาต", // REVIEW
    more: (n) => `และอีก ${count(n)} รายการ`, // REVIEW
    added: (n) => `เพิ่ม ${count(n)} บรรทัด`, // REVIEW
    removed: (n) => `ลบ ${count(n)} บรรทัด`, // REVIEW
    inSpace: (space) => `ใน ${space}`, // REVIEW
    proposes: (app) => `${app} เสนอการแก้ไข`, // REVIEW
    applied: (n) => `แก้ไขแล้ว ${count(n)} รายการ`,
    conflicted: (n) => `มี ${count(n)} หน้าที่เปลี่ยนไปหลังจากเสนอการแก้ไข จึงรอให้คุณตรวจดูก่อน`,
    declined: (who) => `ปฏิเสธการแก้ไขของ ${who} แล้ว ไม่มีอะไรเปลี่ยนแปลง`,
    mayRead: (app) => `คุณอนุญาตให้ ${app} อ่านโน้ตของคุณแล้ว เปลี่ยนสิทธิ์ได้ที่การตั้งค่า → แอปที่เชื่อมต่อ`,
    mayNotRead: (app) => `คุณไม่อนุญาตให้ ${app} อ่านโน้ตของคุณ เปลี่ยนสิทธิ์ได้ที่การตั้งค่า → แอปที่เชื่อมต่อ`,
    mayPropose: (app) => `คุณอนุญาตให้ ${app} เสนอการแก้ไขแล้ว เปลี่ยนสิทธิ์ได้ที่การตั้งค่า → แอปที่เชื่อมต่อ`,
    mayNotPropose: (app) => `คุณไม่อนุญาตให้ ${app} เสนอการแก้ไข เปลี่ยนสิทธิ์ได้ที่การตั้งค่า → แอปที่เชื่อมต่อ`,
    failed: (message) => `ทำไม่สำเร็จ: ${message}`,
    undo: "เลิกทำ", // REVIEW
    undone: "ยกเลิกการเปลี่ยนแปลงแล้ว",
    kept: (n) => `เก็บ ${count(n)} บรรทัดที่คุณแก้ไว้`,
    refused: (n) => `มี ${count(n)} หน้าที่เปลี่ยนไประหว่างเลิกทำ จึงปล่อยไว้ตามเดิม`,
    notPages: (n) => `มี ${count(n)} ไฟล์ที่ไม่ใช่หน้า จะยังคงเดิมตามที่แก้ไขไปแล้ว`,
    unsaved: "มีหน้าที่แก้ไขแล้วแต่ยังไม่ได้บันทึก Thoth จึงไม่ได้เลิกทำ รอสักครู่แล้วลองใหม่",
  },
  templates: {
    row: "เริ่มจากแม่แบบ",
    more: "แม่แบบอื่น…",
    started: (name) => `เริ่มจาก ${name} แล้ว`,
    undo: "เลิกทำ",
    undone: "หน้านี้กลับเป็นเหมือนเดิมแล้ว",
    added: (path) => `เพิ่ม ${path} แล้ว แก้ไขได้เหมือนหน้าทั่วไป`,
    today: "หน้าของวันนี้จะเริ่มจากแม่แบบนี้ด้วย",
    changed: "หน้านี้เปลี่ยนไปแล้ว จึงไม่ได้ใช้แม่แบบ",
    undoChanged: "หน้านี้เปลี่ยนไปหลังจากใช้แม่แบบ จึงเลิกทำไม่ได้",
    failed: (detail) => `ใช้แม่แบบไม่ได้: ${detail}`,
    savedNotUsed: (path, detail) => `เพิ่ม ${path} แล้ว แต่ใช้กับหน้านี้ไม่ได้: ${detail}`,
    notFolder: "Templates เป็นไฟล์ ไม่ใช่โฟลเดอร์ จึงเพิ่มแม่แบบไม่ได้ เปลี่ยนชื่อไฟล์นั้นก่อนเพื่อใช้แม่แบบ",
    ambiguous: (name) => `ในโฟลเดอร์ Templates มีไฟล์ชื่อ ${name} มากกว่าหนึ่งไฟล์ เปลี่ยนชื่อไฟล์หนึ่งก่อน`,
    previewOf: (name) => `ตัวอย่างของ ${name}`, // REVIEW
    untitled: "ไม่มีชื่อ", // REVIEW
    loading: "กำลังโหลดตัวอย่าง…", // REVIEW
    unreadable: "Thoth โหลดตัวอย่างของแม่แบบนี้ไม่ได้ คุณยังใช้แม่แบบได้", // REVIEW
    blank: "แม่แบบนี้ว่างเปล่า", // REVIEW
    starterNote: "Thoth จะเพิ่มแม่แบบนี้ในโฟลเดอร์ Templates เมื่อคุณใช้ครั้งแรก", // REVIEW
    example: "ตัวอย่าง", // REVIEW
    exampleNote: "หลังใช้ไปหนึ่งสัปดาห์ หน้าจะออกมาประมาณนี้ ตอนเริ่มใช้ คุณจะได้โครงเปล่าไว้กรอก", // REVIEW
  },


  tasks: {
    title: "งาน", // owner 2026-12-16
    open: (n: number) => `ยังไม่เสร็จ ${n.toLocaleString()} งาน`, // Codex 2026-12-16
    groups: { overdue: "เลยกำหนด", today: "วันนี้", upcoming: "เร็ว ๆ นี้", none: "ไม่มีวันที่" }, // Codex 2026-12-16
    groupLabel: (name: string, n: number) => `${name}, ${n.toLocaleString()} งาน`, // Codex 2026-12-16
    empty: { before: "ยังไม่มีงานให้ทำ พิมพ์ ", code: "- [ ]", after: " ในหน้าไหนก็ได้เพื่อเพิ่มงาน" }, // Codex 2026-12-16
    allDone: "เสร็จหมดแล้ว", // Codex 2026-12-16
    noMatch: "ไม่มีงานที่ตรงกับตัวกรอง", // Codex 2026-12-16
    filter: "กรองงาน", // Codex 2026-12-16
    showMore: "แสดงเพิ่ม", // Codex 2026-12-16
    addDate: "+ วันที่", // Codex 2026-12-16
    repeats: "ทำซ้ำ", // Codex 2026-12-16
    todayChip: "วันนี้", // Codex 2026-12-16
    ticked: (text: string) => `ติ๊ก “${text}” แล้ว`, // Codex 2026-12-16
    undo: "เลิกทำ", // Codex 2026-12-16
    undoChanged: "งานนี้เปลี่ยนไปแล้ว จึงเลิกทำไม่ได้", // Codex 2026-12-16
    changed: "งานนี้เปลี่ยนไป อัปเดตรายการให้แล้ว", // Codex 2026-12-16
    unsaved: "บันทึกหน้าที่เปิดอยู่ก่อน", // Codex 2026-12-16
    openPage: "เปิดหน้า", // Codex 2026-12-16
    notEditable: "Thoth แก้หน้านี้ไม่ได้ เพราะไม่ใช่ข้อความ UTF-8", // Codex 2026-12-16
    repeatHint: "งานที่ทำซ้ำต้องติ๊กในหน้าต้นทาง", // Codex 2026-12-16
    dueSet: (text: string, date: string) => `${text}: ครบกำหนด ${date}`, // Codex 2026-12-16
    dueRemoved: (text: string) => `${text}: ไม่มีวันที่`, // Codex 2026-12-16
    pick: { label: "เลือกวันที่", today: "วันนี้", tomorrow: "พรุ่งนี้", nextWeek: "สัปดาห์หน้า", remove: "ลบวันที่", previousMonth: "เดือนก่อน", nextMonth: "เดือนถัดไป" }, // Codex 2026-12-16
    chipLabel: (date: string) => `ครบกำหนด ${date}, เปลี่ยนวันที่`, // Codex 2026-12-16
    addDateLabel: "เพิ่มวันที่", // Codex 2026-12-16
    checkLabel: (text: string) => `ติ๊กว่าเสร็จแล้ว: ${text}`, // Codex 2026-12-16
  },
  newPage: {
    heading: "หน้าใหม่ใน", // REVIEW
    privateSpace: "Private Space",
    thisSpace: "Private Space นี้", // REVIEW
    readOnly: "คุณอ่านเวิร์กสเปซนี้ได้อย่างเดียว", // REVIEW
    sharedWith: (workspace, server, people) => `หน้านี้จะแชร์ในเวิร์กสเปซ ${workspace} บนเซิร์ฟเวอร์ ${server} มี ${people} ที่เปิดดูได้`, // REVIEW
    people: (n) => `${n.toLocaleString()} คน`, // REVIEW
    noTemplatesYet: "จะใช้แม่แบบในเวิร์กสเปซได้เร็ว ๆ นี้ ตอนนี้เริ่มจากหน้าว่างได้เลย", // REVIEW
    blank: "หน้าว่าง", // REVIEW
    blankLine: "มีแค่ชื่อหน้า", // REVIEW
    yourTemplate: "แม่แบบของคุณ", // REVIEW
    all: "แม่แบบทั้งหมด…", // REVIEW
    failed: (detail) => `สร้างหน้าไม่ได้: ${detail}`, // REVIEW
  },
};
