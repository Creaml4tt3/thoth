/** Thai UI text. Same keys as `en.ts`; written for Thai readers, not word for word. */
import type { Strings } from "./en.ts";

const count = (n: number) => n.toLocaleString("th-TH");

export const th: Strings = {
  lang: "th",
  name: "ไทย",

  editor: {
    status: { idle: "", dirty: "ยังไม่ได้บันทึก", saving: "กำลังบันทึก…", saved: "บันทึกแล้ว", error: "บันทึกไม่สำเร็จ" },
    modeGroup: "โหมดแก้ไข",
    content: "เนื้อหาของหน้า", // REVIEW
    pageInfo: {
      created: (when: string) => `สร้างเมื่อ ${when}`, // REVIEW
      edited: (when: string) => `แก้ไขล่าสุด ${when}`, // REVIEW
      by: (name: string) => `โดย ${name}`, // REVIEW
      byYou: "โดยคุณ", // REVIEW
    },
    modeSwitchTitle: "สลับโหมดแก้ไข (Ctrl/Cmd+Shift+E)",
    modes: {
      blocks: { label: "บล็อก", hint: "จัดรูปแบบเป็นบล็อก แบบ Notion" },
      plain: { label: "ข้อความล้วน", hint: "พิมพ์ Markdown และเห็นผลทันที แบบ Obsidian" },
    },
    breadcrumb: "ตำแหน่งของหน้า",
    retry: "ลองอีกครั้ง",
    copySaved: { before: "เก็บฉบับของคุณไว้เป็น ", after: " แล้ว" },
    openIt: "เปิดดู",
    changedAgain: {
      disk: "ไฟล์บนดิสก์เปลี่ยนอีกครั้ง ลองดูฉบับล่าสุดแล้วเลือกใหม่",
      server: "หน้านี้บนเซิร์ฟเวอร์เปลี่ยนอีกครั้ง ลองดูฉบับล่าสุดแล้วเลือกใหม่",
    },

    insertBlock: "แทรกบล็อก",
    noMatchingBlocks: "ไม่พบบล็อกที่ตรงกัน",
    blockMenu: "เมนูบล็อก",
    turnInto: "เปลี่ยนเป็น",
    duplicate: "ทำสำเนา",
    delete: "ลบ",
    moveUp: "เลื่อนขึ้น",
    moveDown: "เลื่อนลง",
    handleLabel: "ลากเพื่อย้าย หรือคลิกเพื่อเปิดเมนูบล็อก",
    handleTitle: "ลากเพื่อย้าย · คลิกเพื่อเปิดเมนู",
    dragBlocks: (n) => `${count(n)} บล็อก`, // REVIEW
    dragTable: "ตาราง", // REVIEW
    dragBlock: "บล็อก", // REVIEW
    linkToPage: "ลิงก์ไปยังหน้า",
    linkAlias: (alias) => `ชื่อเรียกอื่น “${alias}”`,
    linkNoMatch: (query) => `ไม่มีหน้าที่ตรงกับ “${query}” พิมพ์ต่อเพื่อลิงก์ไปยังหน้าใหม่`,
    linkNoPages: "ยังไม่มีหน้าอื่น",
    linkMention: (people) => (people ? "ลิงก์ไปยังหน้า โฟลเดอร์ หรือคน" : "ลิงก์ไปยังหน้าหรือโฟลเดอร์"), // REVIEW
    linkFolder: "โฟลเดอร์", // REVIEW
    linkPerson: "คน", // REVIEW
    linkAtNoMatch: (query) => (query ? `ไม่มีอะไรตรงกับ “${query}”` : "ยังไม่มีอะไรให้ลิงก์"), // REVIEW
    linkOpenFolder: "คลิกเพื่อแสดงในแถบด้านข้าง", // REVIEW
    linkUnresolvedFolder: (target) => `ไม่มีโฟลเดอร์ชื่อ "${target}"`, // REVIEW
    linkUnavailable: "เปิดหน้านี้ไม่ได้", // REVIEW
    mention: (name) => `การกล่าวถึง ${name}`, // REVIEW
    fold: (collapsed, toggle) => `${collapsed ? "กาง" : "พับ"}${toggle ? "บล็อกพับได้" : "กล่องเน้นข้อความ"}`,
    preserved: (kind) => `${kind === "html" ? "HTML" : kind === "math" ? "สูตรคณิตศาสตร์" : "Markdown"} · เก็บไว้ตามต้นฉบับ`,
    preservedTitle: "เก็บไว้ตามต้นฉบับ",
    linkAmbiguous: (candidates) => `ตรงกับหลายหน้า: ${candidates}`,
    linkUnresolved: (target) => `ยังไม่มีหน้าชื่อ "${target}"`,
    linkOpenPage: (mod) => `คลิกเพื่อเปิด · ${mod}+คลิก: แท็บใหม่ · Shift+คลิก: หน้าต่างใหม่`, // REVIEW
    linkOpenWeb: (mod) => `${mod}+คลิกเพื่อเปิด`, // REVIEW
    linkState: { resolved: "เปิดหน้า", ambiguous: "ลิงก์ที่ตรงกับหลายหน้า", unresolved: "ลิงก์ที่ยังไม่มีหน้า" },
    embed: "ฝัง · ",
    done: "เสร็จแล้ว",

    styles: {
      toolbar: "จัดรูปแบบข้อความ",
      bold: "ตัวหนา",
      italic: "ตัวเอียง",
      underline: "ขีดเส้นใต้",
      strike: "ขีดฆ่า",
      code: "โค้ดในบรรทัด",
      link: "ลิงก์",
      color: "สีข้อความ",
      highlight: "ไฮไลต์",
      colorMenu: "สีข้อความ",
      colorNames: { default: "ค่าเริ่มต้น", gray: "เทา", brown: "น้ำตาล", orange: "ส้ม", yellow: "เหลือง", green: "เขียว", blue: "น้ำเงิน", purple: "ม่วง", red: "แดง" },
      linkAddress: "ที่อยู่ลิงก์",
      linkPlaceholder: "วางลิงก์ หรือพิมพ์ที่อยู่ของหน้า",
      linkApply: "ใช้",
      linkRemove: "เอาลิงก์ออก",
      linkInvalid: "ที่อยู่ต้องขึ้นต้นด้วย http, https, mailto หรือ tel หรือเป็นที่อยู่ของหน้า",
      withShortcut: (label, shortcut) => `${label} (${shortcut})`,
    },

    // Link previews (ADR-0020).
    linkCard: {
      label: (name) => `ตัวอย่างลิงก์: ${name}`,
      loading: "กำลังโหลดตัวอย่าง…",
      load: "โหลดตัวอย่าง",
      loadHint: "การโหลดตัวอย่างจะทำให้เว็บไซต์รู้ว่าคุณเปิดดู",
      options: "ตัวเลือกของตัวอย่างลิงก์",
      showAsLink: "แสดงเป็นลิงก์",
      open: "เปิด",
      copy: "คัดลอกลิงก์",
    },

    image: {
      slash: { title: "รูปภาพ", description: "เพิ่มรูปจากไฟล์" },
      unnamed: (name) => `รูปภาพ: ${name}`,
      loading: (name) => `กำลังโหลดรูป: ${name}`,
      missing: (name) => `ไม่พบรูป: ${name}`,
      refused: (name) => `ไม่แสดงรูปที่อยู่นอกพื้นที่นี้: ${name}`,
      notImage: (name) => `ไม่ใช่ไฟล์รูป: ${name}`,
      tooLarge: (name) => `รูปใหญ่เกิน 20 MB จึงไม่แสดง: ${name}`,
      unreadable: (name) => `อ่านไฟล์รูปไม่ได้: ${name}`,
      remote: "รูปจากเว็บ ไม่ได้โหลด:",
      remoteTitle: "แอปไม่โหลดรูปจากเว็บ เปิดที่อยู่นี้ในเบราว์เซอร์ได้",
      editAlt: "แก้ข้อความแทนรูป",
      altLabel: "ข้อความแทนรูป",
      altHint: "อธิบายรูปสำหรับคนที่มองไม่เห็นรูป กด Enter เพื่อบันทึก กด Escape เพื่อยกเลิก",
      save: "บันทึก",
      cancel: "ยกเลิก",
      adding: "กำลังเพิ่มรูป…",
      added: (name) => `เพิ่มรูปแล้ว: ${name}`,
      addFailed: (detail) => `เพิ่มรูปไม่สำเร็จ: ${detail}`,
      notAnImageFile: "ไฟล์นี้ไม่ใช่รูปที่หน้าแสดงได้",
      fileTooLarge: "รูปใหญ่เกิน 20 MB",
      copyText: "คัดลอกข้อความ", // REVIEW
      insertText: "แทรกข้อความด้านล่าง", // REVIEW
      remoteNoOcr: "ไม่อ่านรูปภาพจากเว็บ", // REVIEW
      notLoadedNoOcr: "รูปภาพยังไม่ได้โหลด", // REVIEW
      reading: "กำลังอ่านข้อความ…", // REVIEW
      copyFailed: "อ่านข้อความได้แล้ว แต่คัดลอกไม่ได้", // REVIEW
      copied: "คัดลอกข้อความแล้ว", // REVIEW
      inserted: "แทรกข้อความใต้รูปภาพแล้ว", // REVIEW
      noText: "ไม่พบข้อความในรูปภาพนี้", // REVIEW
      otherModel: "ลองอีกโมเดลหนึ่ง", // REVIEW
      notInstalled: "ยังไม่ได้ดาวน์โหลด OCR ดาวน์โหลดได้ที่ การตั้งค่า → โมดูล", // REVIEW
      openSettings: "เปิดการตั้งค่า", // REVIEW
      cancelled: "ยกเลิกแล้ว ไม่มีอะไรเปลี่ยน", // REVIEW
      ocrFailed: {
        "too-large": "รูปภาพนี้ใหญ่เกินกว่าจะอ่านได้", // REVIEW
        "bad-file": "อ่านรูปภาพนี้ไม่ได้", // REVIEW
        timeout: "อ่านนานเกินไปจึงหยุดแล้ว", // REVIEW
        failed: "อ่านข้อความไม่ได้", // REVIEW
      },
      dismiss: "ปิด", // REVIEW
    },

    blocks: {
      text: { title: "ข้อความ", description: "ย่อหน้าธรรมดา" },
      h1: { title: "หัวข้อ 1", description: "หัวข้อใหญ่ของส่วน" },
      h2: { title: "หัวข้อ 2", description: "หัวข้อขนาดกลาง" },
      h3: { title: "หัวข้อ 3", description: "หัวข้อย่อย" },
      bullet: { title: "รายการแบบจุด", description: "รายการที่มีจุดนำหน้า" },
      numbered: { title: "รายการแบบตัวเลข", description: "รายการที่มีเลขลำดับ" },
      todo: { title: "รายการสิ่งที่ต้องทำ", description: "ติดตามงานด้วยช่องติ๊ก" },
      toggle: { title: "บล็อกพับได้", description: "บล็อกที่พับเก็บและกางออกได้" },
      callout: { title: "กล่องเน้นข้อความ", description: "ทำให้ข้อความเด่นขึ้นมา" },
      quote: { title: "คำพูดอ้างอิง", description: "ยกคำพูดมาอ้างอิง" },
      code: { title: "โค้ด", description: "บล็อกสำหรับโค้ด" },
      divider: { title: "เส้นคั่น", description: "คั่นเนื้อหาให้แยกกันชัดเจน" },
    },
  },

  conflict: {
    text: {
      disk: { title: "หน้านี้ถูกเปลี่ยนบนดิสก์", side: "บนดิสก์", changed: "ถูกแก้ไขจากนอก Thoth", deleted: "ถูกลบหรือย้ายจากนอก Thoth", group: "ฉบับบนดิสก์" },
      server: { title: "หน้านี้ถูกเปลี่ยนบนเซิร์ฟเวอร์", side: "บนเซิร์ฟเวอร์", changed: "ถูกคนอื่นแก้ไข", deleted: "ถูกลบบนเซิร์ฟเวอร์", group: "ฉบับบนเซิร์ฟเวอร์" },
    },
    intro: (what) => ` ${what} ระหว่างที่คุณยังมีส่วนที่แก้ไขแต่ไม่ได้บันทึก ยังไม่มีอะไรถูกเขียนทับ เลือกว่าจะเก็บฉบับไหน`,
    yourEdits: "ที่คุณแก้ไข",
    differences: (group) => `ความต่างระหว่าง${group}กับที่คุณแก้ไข`,
    chooseToContinue: "เลือกหนึ่งข้อเพื่อไปต่อ",
    choices: {
      disk: {
        mine: { title: "ใช้ของฉัน", hint: "แทนที่ไฟล์บนดิสก์ด้วยเนื้อหาในตัวแก้ไข" },
        theirs: { title: "ใช้ฉบับบนดิสก์", hint: "โหลดไฟล์จากดิสก์ใหม่ และทิ้งส่วนที่ฉันแก้แต่ยังไม่ได้บันทึก" },
        both: { title: "เก็บไว้ทั้งคู่", hint: "บันทึกฉบับของฉันเป็นสำเนาแยกไว้ แล้วโหลดไฟล์จากดิสก์ใหม่" },
      },
      server: {
        mine: { title: "ใช้ของฉัน", hint: "แทนที่ฉบับบนเซิร์ฟเวอร์ด้วยเนื้อหาในตัวแก้ไข" },
        theirs: { title: "ใช้ฉบับบนเซิร์ฟเวอร์", hint: "โหลดฉบับบนเซิร์ฟเวอร์ และทิ้งส่วนที่ฉันแก้แต่ยังไม่ได้บันทึก" },
        both: { title: "เก็บไว้ทั้งคู่", hint: "บันทึกฉบับของฉันเป็นหน้าใหม่ในเวิร์กสเปซนี้ แล้วโหลดฉบับบนเซิร์ฟเวอร์" },
      },
    },
  },

  history: {
    button: "ประวัติ",
    more: "ตัวเลือกเพิ่มเติม",
    command: "ประวัติของหน้า",
    menu: "ประวัติ…",
    seeChanges: "ดูสิ่งที่เปลี่ยน",
    title: (name) => `ประวัติของ ${name}`,
    versions: "ฉบับต่าง ๆ",
    today: "วันนี้",
    yesterday: "เมื่อวาน",
    current: "ปัจจุบัน",
    views: { changes: "สิ่งที่เปลี่ยนจนถึงตอนนี้", version: "ฉบับนี้" },
    viewsLabel: "แสดง",
    summary: (added, removed) => `เพิ่ม ${count(added)} บรรทัด ลบ ${count(removed)} บรรทัด`,
    noChanges: "ข้อความเหมือนหน้าตอนนี้",
    unchanged: (n) => `… ${count(n)} บรรทัดที่ไม่เปลี่ยน`,
    addedLine: "เพิ่ม",
    removedLine: "ลบ",
    compareRegion: "สิ่งที่เปลี่ยนจากฉบับนี้ถึงหน้าตอนนี้",
    versionRegion: "ข้อความของฉบับนี้",
    restore: "กู้คืนฉบับนี้",
    copy: "คัดลอกข้อความ",
    copied: "คัดลอกข้อความของฉบับนี้แล้ว",
    restored: (date) => `กู้คืนฉบับวันที่ ${date} แล้ว`,
    goBackLine: (date) => `หน้านี้จะได้ข้อความจากฉบับวันที่ ${date} ข้อความตอนนี้จะถูกเก็บเป็นฉบับหนึ่งก่อน`, // REVIEW
    undo: "เลิกทำ",
    conflict: "หน้านี้เปลี่ยนไประหว่างกู้คืน จึงยังไม่ได้กู้คืนอะไร",
    failed: "กู้คืนฉบับนี้ไม่ได้ หน้าของคุณยังเหมือนเดิม",
    isCurrent: "นี่คือหน้าตามที่เป็นอยู่ตอนนี้",
    empty: "ยังไม่มีฉบับก่อนหน้า Thoth จะเก็บไว้ทุกครั้งที่บันทึกหน้า",
    tooLarge: "หน้านี้ใหญ่กว่า 2 MB Thoth จึงไม่เก็บประวัติของหน้านี้",
    tooDifferent: "ต่างกันมากเกินกว่าจะเทียบทีละบรรทัด จึงแสดงฉบับนี้แทน",
    broken: "ประวัติของหน้าใช้งานไม่ได้ในตอนนี้ หน้าของคุณยังปลอดภัย",
    openSettings: "เปิดการตั้งค่า",
    loading: "กำลังโหลด…",
    older: "แสดงฉบับที่เก่ากว่า",
    sameAs: (date) => `ข้อความเหมือนฉบับวันที่ ${date}`,
    retention: (n) => `เซิร์ฟเวอร์นี้เก็บฉบับก่อนหน้าไว้ ${count(n)} วัน`,
    by: {
      you: "คุณ",
      app: (app) => app,
      proposal: (app) => `${app} (ข้อเสนอที่คุณนำไปใช้)`,
      assistant: (app) => `${app} (ผู้ช่วย)`,
      import: "การนำเข้า",
      transfer: "ย้ายมาจากเวิร์กสเปซ",
      restore: (date) => `คุณกู้คืนฉบับวันที่ ${date}`,
      outside: "แก้ไขนอก Thoth",
      closed: "แก้ไขขณะที่ Thoth ปิดอยู่",
      first: "ฉบับแรกที่ Thoth เห็น",
      beforeUndo: "คุณ ก่อนเลิกทำ", // REVIEW
      formerMember: "อดีตสมาชิก",
    },
    wasFolder: "ฉบับนี้เคยเป็นโฟลเดอร์ จึงใช้แทนหน้าไม่ได้",
    wasPage: "ฉบับนี้เคยเป็นหน้า จึงใช้แทนโฟลเดอร์ไม่ได้",
  },

  modal: { close: "ปิด" },

  workspace: {
    badge: (name) => `เวิร์กสเปซ · ${name}`,
    badgeShort: "เวิร์กสเปซ",
    onServer: (workspace, server) => `${workspace} บน ${server}`,
    readOnly: (name) => `คุณมีสิทธิ์ดูอย่างเดียวใน ${name} จึงแก้ไขหน้านี้ไม่ได้`,
    missingTitle: "หน้านี้ไม่มีแล้ว",
    missingDetail: "หน้านี้ถูกลบบนเซิร์ฟเวอร์ หรือคุณไม่มีสิทธิ์เข้าถึงแล้ว",
    pageFallback: "หน้า",
    couldNotLoad: "โหลดเวิร์กสเปซนี้ไม่ได้",
    loading: "กำลังโหลด…",
    noPages: "ยังไม่มีหน้า",
    pagesIn: (name) => `หน้าใน ${name}`,
    newPageIn: (name) => `หน้าใหม่ใน ${name}`,
    newPage: "หน้าใหม่",
    newPageTitle: "ไม่มีชื่อ",
    creating: "กำลังสร้าง…",
    noAccessTitle: "คุณไม่มีสิทธิ์เข้าถึงเวิร์กสเปซนี้แล้ว",
    noAccessDetail: "คุณออกจากเวิร์กสเปซนี้ เจ้าของนำคุณออก หรือเวิร์กสเปซถูกลบ เจ้าของกู้คืนเวิร์กสเปซที่ลบได้ภายใน 30 วัน หรือส่งลิงก์เชิญใหม่ให้คุณ",
    changedBy: (name) => (name ? `${name} เพิ่งอัปเดตหน้านี้` : "หน้านี้เพิ่งอัปเดตบนเซิร์ฟเวอร์"), // REVIEW
    dismissChange: "ปิด", // REVIEW
    presence: (names) => (names.length <= 2 ? `${names.join(" และ ")} เปิดหน้านี้อยู่ด้วย` : `${names[0]}, ${names[1]} และอีก ${count(names.length - 2)} คนเปิดหน้านี้อยู่ด้วย`), // REVIEW
    presenceLabel: "คนอื่นที่เปิดหน้านี้อยู่", // REVIEW
  },

  tree: {
    rename: "เปลี่ยนชื่อ",
    renameLabel: (title) => `เปลี่ยนชื่อ ${title}`,
    menuLabel: (title) => `การทำงานของ ${title}`,
    newPageInside: "หน้าใหม่ข้างใน",
    newPageFromTemplate: "หน้าใหม่จากแม่แบบ…",
    newFolderInside: "โฟลเดอร์ใหม่ข้างใน",
    newPage: "หน้าใหม่",
    openNewTab: "เปิดในแท็บใหม่",
    color: "สี…", // REVIEW
    visibleTo: "ใครเห็นได้…", // REVIEW
    visibility: {
      title: (name) => `ใครเห็น “${name}” ได้`, // REVIEW
      intro: "เลือกว่าใครเห็นรายการนี้และทุกอย่างข้างในได้ เจ้าของและผู้จัดการเห็นทุกอย่างเสมอ", // REVIEW
      everyone: "ทุกคนในเวิร์กสเปซ", // REVIEW
      teams: "เฉพาะทีมเหล่านี้", // REVIEW
      noTeams: "ยังไม่มีทีม สร้างทีมได้ใน สมาชิก…", // REVIEW
      above: "โฟลเดอร์ที่อยู่เหนือขึ้นไปจำกัดให้บางทีมเห็นด้วย", // REVIEW
      loading: "กำลังโหลด…", // REVIEW
      save: "บันทึก", // REVIEW
      saving: "กำลังบันทึก…", // REVIEW
      cancel: "ยกเลิก",
      pickOne: "เลือกอย่างน้อยหนึ่งทีม", // REVIEW
      failed: (detail) => `เปลี่ยนว่าใครเห็นได้ไม่สำเร็จ: ${detail}`, // REVIEW
      saved: (name) => `เปลี่ยนว่าใครเห็น ${name} แล้ว`, // REVIEW
    },
    colorDialog: {
      title: (name) => `สีของ “${name}”`, // REVIEW
      label: "สีโฟลเดอร์", // REVIEW
      none: "ไม่มี", // REVIEW
      cancel: "ยกเลิก",
    },
    colorFailed: (detail) => `เปลี่ยนสีไม่ได้: ${detail}`, // REVIEW
    newPageFailed: (detail) => `สร้างหน้าไม่ได้: ${detail}`, // REVIEW
    moveUp: "เลื่อนขึ้น",
    moveDown: "เลื่อนลง",
    moveTo: "ย้ายไปที่…",
    share: "แชร์…",
    folder: "โฟลเดอร์",
    itemCount: (n) => (n === 0 ? "ว่างเปล่า" : `${count(n)} รายการ`),
    movedTo: (title, position, total) => `ย้าย ${title} ไปลำดับที่ ${count(position)} จาก ${count(total)}`,
    movedInto: (title, folder) => `ย้าย ${title} เข้าไปใน ${folder} แล้ว`,
    movedToTop: (title) => `ย้าย ${title} ไประดับบนสุดแล้ว`,
    renamed: (title) => `เปลี่ยนชื่อเป็น ${title} แล้ว`,
    renameFailed: (detail) => `เปลี่ยนชื่อไม่สำเร็จ: ${detail}`,
    moveFailed: (detail) => `ย้ายไม่สำเร็จ: ${detail}`,
    orderUnavailable: "เซิร์ฟเวอร์นี้เก็บลำดับที่กำหนดเองไม่ได้ จึงเรียงหน้าตาม A–Z และเรียงใหม่ไม่ได้",
    newFolderTitle: "โฟลเดอร์ใหม่",
    newFolder: "โฟลเดอร์ใหม่",
    newFolderIn: (name) => `โฟลเดอร์ใหม่ใน ${name}`,
    newFolderFailed: (detail) => `สร้างโฟลเดอร์ไม่สำเร็จ: ${detail}`,
    nameProblem: {
      reserved: "ชื่อนี้ถูกสงวนไว้",
      invalid: "ชื่อห้ามมี : * ? \" < > | หรืออักขระควบคุม ห้ามลงท้ายด้วยจุด และห้ามเป็นชื่อระบบ เช่น CON",
      tooLong: "ชื่อยาวเกินไป",
    },
    renameDialog: {
      title: (name) => `เปลี่ยนชื่อ “${name}”`,
      name: "ชื่อใหม่",
      rename: "เปลี่ยนชื่อ",
      cancel: "ยกเลิก",
      empty: "ตั้งชื่อก่อน",
      invalid: "ชื่อห้ามมี / หรือ \\",
      exists: "มีสิ่งที่ใช้ชื่อนี้อยู่แล้ว",
    },
    delete: "ลบ…", // REVIEW
    deleteDialog: {
      title: (name) => `ลบ “${name}” ใช่ไหม`, // REVIEW
      privatePage: (trash) => `หน้านี้จะย้ายไปที่${trash} คุณนำกลับมาจากที่นั่นได้`, // REVIEW
      privateFolder: (pages, trash) => `โฟลเดอร์นี้และทุกอย่างข้างใน${pages > 0 ? ` รวมถึง ${count(pages)} หน้า` : ""} จะย้ายไปที่${trash} คุณนำกลับมาจากที่นั่นได้`, // REVIEW
      workspacePage: (others) => (others > 0 ? `หน้านี้และอีก ${count(others)} หน้าข้างในจะถูกลบสำหรับทุกคนในเวิร์กสเปซนี้` : "หน้านี้จะถูกลบสำหรับทุกคนในเวิร์กสเปซนี้"), // REVIEW
      workspaceFolder: (others) => (others > 0 ? `โฟลเดอร์นี้และอีก ${count(others)} หน้าข้างในจะถูกลบสำหรับทุกคนในเวิร์กสเปซนี้` : "โฟลเดอร์นี้จะถูกลบสำหรับทุกคนในเวิร์กสเปซนี้"), // REVIEW
      inTrash: "รายการนี้จะอยู่ในถังขยะของเวิร์กสเปซ 30 วัน", // REVIEW
      delete: "ลบ", // REVIEW
      deleting: "กำลังลบ…", // REVIEW
      cancel: "ยกเลิก",
    },
    deleted: (name) => `ลบ ${name} แล้ว`, // REVIEW
    deleteFailed: (detail) => `ลบไม่ได้: ${detail}`, // REVIEW
    moveDialog: {
      title: (name) => `ย้าย “${name}” ไปที่…`,
      destination: "ย้ายเข้าไปใน",
      topLevel: "ระดับบนสุด",
      move: "ย้าย",
      cancel: "ยกเลิก",
    },
    duplicate: "ทำสำเนา", // REVIEW
    duplicateStructure: "ทำสำเนาเฉพาะโครงสร้าง", // REVIEW
    duplicateTo: "ทำสำเนาไปที่…", // REVIEW
    copyName: (title, n) => (n === 1 ? `${title} (สำเนา)` : `${title} (สำเนา ${n})`), // REVIEW
    duplicated: (title) => `ทำสำเนา ${title} แล้ว`, // REVIEW
    duplicateFailed: (detail) => `ทำสำเนาไม่ได้: ${detail} ไม่มีอะไรถูกคัดลอก`, // REVIEW
    duplicateQuota: (limit, current, adding) =>
      `ทำสำเนาไม่ได้เพราะเกินขีดจำกัด: เวิร์กสเปซนี้มีได้ไม่เกิน ${count(limit)} หน้า ตอนนี้ใช้อยู่ ${count(current)} หน้า และสำเนาต้องใช้อีก ${count(adding)} หน้า ไม่มีอะไรถูกคัดลอก`, // REVIEW
    duplicateDialog: {
      title: (name, pages) => (pages > 0 ? `ทำสำเนา ${name} และ ${count(pages)} หน้าข้างในใช่ไหม` : `ทำสำเนา ${name} ใช่ไหม`), // REVIEW
      copy: "สำเนาจะอยู่ใต้ต้นฉบับทันที มีหน้า โฟลเดอร์ และลำดับเหมือนเดิม โดยไม่คัดลอกเวอร์ชันก่อนหน้าและลิงก์แชร์", // REVIEW
      structure: "สำเนาจะมีหน้า โฟลเดอร์ และลำดับเหมือนเดิม แต่แต่ละหน้าจะเหลือแค่ชื่อ", // REVIEW
      everyone: "ต้นฉบับมองเห็นได้เฉพาะบางทีม สำเนาไม่มีการจำกัดทีม ทุกคนในเวิร์กสเปซนี้จึงจะมองเห็นสำเนา", // REVIEW
      below: "บางหน้าข้างในมองเห็นได้เฉพาะบางทีม สำเนาของหน้าเหล่านั้นไม่มีการจำกัดทีม ทุกคนในเวิร์กสเปซนี้จึงจะมองเห็นสำเนา", // REVIEW
      noLimits: "สำเนาไม่มีการจำกัดทีม", // REVIEW
      duplicate: "ทำสำเนา", // REVIEW
      duplicating: "กำลังทำสำเนา…", // REVIEW
      cancel: "ยกเลิก",
    },
    duplicateToDialog: {
      title: (name) => `ทำสำเนา “${name}” ไปที่…`, // REVIEW
      destination: "วางสำเนาไว้ใน", // REVIEW
      pages: (pages) => `${count(pages)} หน้าข้างในจะถูกคัดลอกด้วย`, // REVIEW
    },
    across: {
      copyTo: (name) => `คัดลอกไปที่ ${name}…`,
      moveTo: (name) => `ย้ายไปที่ ${name}…`,
      privateSpace: "Private Space",
      viewer: (workspace) => `คุณเป็นผู้ดูใน ${workspace}`,
      noTransfers: (server) => `${server} ไม่รับการโอนย้าย`,
      exportRestricted: (workspace) => `${workspace} ไม่อนุญาตให้คัดลอกหรือย้ายหน้าออกไป`,
      signedOut: (server) => `เข้าสู่ระบบ ${server} ก่อน`,
      copyKey: (mac) => (mac ? "⌥ คัดลอก" : "Alt คัดลอก"), // REVIEW
      moveInto: (name) => `ย้ายเข้า ${name}`, // REVIEW
      moveHere: "ย้ายมาที่นี่", // REVIEW
    },
  },

  // ลิงก์สาธารณะแบบอ่านอย่างเดียว (ADR-0023).
  share: {
    title: (name) => `แชร์ “${name}”`,
    intro: "ทุกคนที่มีลิงก์จะอ่านหน้านี้และหน้าย่อยข้างในได้ แต่แก้ไขหรือแสดงความคิดเห็นไม่ได้ และไม่ต้องลงชื่อเข้าใช้",
    expiry: "ลิงก์จะใช้ไม่ได้หลังจาก",
    days: (n) => `${n} วัน`,
    never: "ไม่มีกำหนด",
    create: "สร้างลิงก์",
    creating: "กำลังสร้าง…",
    newLink: "ลิงก์สาธารณะ",
    copy: "คัดลอกลิงก์",
    copied: "คัดลอกลิงก์แล้ว",
    copyFailed: "คัดลอกไม่ได้ เลือกลิงก์แล้วคัดลอกเอง",
    onlyOnce: "เครื่องนี้จำลิงก์ไว้ให้ คัดลอกอีกครั้งได้จากลิงก์ที่ใช้งานอยู่ แต่เครื่องอื่นจะแสดงลิงก์นี้ไม่ได้", // REVIEW
    active: "ลิงก์ที่ใช้งานอยู่",
    none: "ไม่มีลิงก์ที่ใช้งานอยู่",
    loading: "กำลังโหลดลิงก์…",
    created: (date) => `สร้างเมื่อ ${date}`,
    expires: (date) => `ใช้ได้ถึง ${date}`,
    neverExpires: "ใช้ได้ตลอด",
    ends: (date) => `ใช้ได้ถึง ${date}`, // REVIEW
    endsNever: "ใช้ได้ตลอด ไม่มีวันหมดอายุ", // REVIEW
    linkLabel: (date) => `ลิงก์ที่สร้างเมื่อ ${date}`, // REVIEW
    copyLabel: (date) => `คัดลอกลิงก์ที่สร้างเมื่อ ${date}`, // REVIEW
    revoke: "เพิกถอน",
    revokeLabel: (date) => `เพิกถอนลิงก์ที่สร้างเมื่อ ${date}`,
    revoked: "เพิกถอนลิงก์แล้ว ลิงก์นี้ใช้ไม่ได้อีก",
    failed: (detail) => `สร้างลิงก์ไม่ได้: ${detail}`,
    listFailed: (detail) => `โหลดลิงก์ไม่ได้: ${detail}`,
    revokeFailed: (detail) => `เพิกถอนลิงก์ไม่ได้: ${detail}`,
    done: "เสร็จ",
  },

  // REVIEW: the whole Trash block (ADR-0043).
  trash: {
    menuItem: "ถังขยะ…",
    title: (workspace) => `ถังขยะของ “${workspace}”`,
    introManage: "หน้าและโฟลเดอร์ที่ลบจะอยู่ที่นี่ 30 วัน แล้วจะหายไปถาวร คุณนำรายการใดกลับมาก็ได้ หรือลบถาวรเลยตอนนี้",
    introEditor: "หน้าและโฟลเดอร์ที่คุณลบจะอยู่ที่นี่ 30 วัน แล้วจะหายไปถาวร นำกลับมาเพื่อให้อยู่ที่เดิม",
    list: "หน้าที่ลบแล้ว",
    loading: "กำลังโหลดถังขยะ…",
    empty: "ถังขยะว่างเปล่า",
    line: (folder, below, by, deleted, until) => `${folder ? "โฟลเดอร์" : "หน้า"}${below > 0 ? ` มี ${count(below)} หน้าข้างใน` : ""} · ลบเมื่อ ${deleted}${by ? ` โดย ${by}` : ""} · นำกลับได้ถึง ${until}`,
    restore: "นำกลับ",
    restoreLabel: (name) => `นำ ${name} กลับ`,
    restored: (name) => `นำ ${name} กลับแล้ว`,
    restoreFailed: (detail) => `นำกลับไม่ได้: ${detail}`,
    purge: "ลบถาวร…",
    purgeLabel: (name) => `ลบถาวร: ${name}`,
    purgeTitle: (name) => `ลบ ${name} ถาวรไหม`,
    purgeBody: (below) => `${below > 0 ? `รายการนี้และ ${count(below)} หน้าข้างใน` : "รายการนี้"}จะหายไปถาวรพร้อมทุกเวอร์ชันก่อนหน้า ย้อนกลับไม่ได้`,
    purgeConfirm: "ลบถาวร",
    purged: (name) => `ลบ ${name} ถาวรแล้ว`,
    purgeFailed: (detail) => `ลบไม่ได้: ${detail}`,
    loadFailed: (detail) => `โหลดถังขยะไม่ได้: ${detail}`,
    cancel: "ยกเลิก",
    done: "เสร็จ",
  },
  members: {
    menuItem: "สมาชิก…",
    button: (workspace) => `สมาชิกของ ${workspace}`,
    workspaceMenu: (workspace) => `การทำงานของ ${workspace}`,
    title: (workspace) => `สมาชิกของ “${workspace}”`,
    intro: "ทุกคนในเวิร์กสเปซเห็นว่ามีใครอยู่บ้างและแต่ละคนมีบทบาทอะไร ไม่แสดงอีเมล",
    list: "สมาชิก",
    loading: "กำลังโหลดสมาชิก…",
    you: "คุณ",
    roles: { owner: "เจ้าของ", manager: "ผู้จัดการ" /* REVIEW */, editor: "ผู้แก้ไข", viewer: "ผู้ดู" },
    roleHints: { owner: "ทำได้ทุกอย่างที่ผู้จัดการทำ และตั้งเจ้าของ เปลี่ยนชื่อหรือลบเวิร์กสเปซได้" /* REVIEW */, manager: "จัดการสมาชิก ลิงก์เชิญ ทีม และถังขยะ เห็นทุกหน้า" /* REVIEW */, editor: "อ่านและแก้ไขหน้า", viewer: "อ่านหน้า" },
    roleOf: (name) => `บทบาทของ ${name}`,
    remove: "นำออก",
    removeLabel: (name) => `นำ ${name} ออกจากเวิร์กสเปซ`,
    confirmRemove: (name) => `นำ ${name} ออกไหม`,
    confirmRemoveBody: "เขาจะเข้าถึงไม่ได้ทันที และลิงก์สาธารณะที่เขาสร้างจะใช้ไม่ได้",
    removeConfirm: "นำสมาชิกออก",
    leave: "ออกจากเวิร์กสเปซ",
    confirmLeave: (workspace) => `ออกจาก ${workspace} ไหม`,
    confirmLeaveBody: "คุณจะเข้าถึงไม่ได้ทันที หากต้องการกลับมา เจ้าของหรือผู้จัดการต้องเชิญคุณใหม่", // REVIEW
    leaveConfirm: "ออก",
    cancel: "ยกเลิก",
    roleChanged: (name, role) => `ตอนนี้ ${name} เป็น${role}`,
    removed: (name) => `นำ ${name} ออกจากเวิร์กสเปซแล้ว`,
    lastOwner: "เวิร์กสเปซต้องมีเจ้าของอย่างน้อยหนึ่งคน ให้คนอื่นเป็นเจ้าของก่อน",
    failed: (detail) => `เปลี่ยนสมาชิกไม่ได้: ${detail}`,
    loadFailed: (detail) => `โหลดสมาชิกไม่ได้: ${detail}`,
    readOnlyNote: "เฉพาะเจ้าของและผู้จัดการเท่านั้นที่เปลี่ยนบทบาทและเชิญคนได้", // REVIEW
    ownersNote: "เฉพาะเจ้าของเท่านั้นที่ตั้งใครเป็นเจ้าของ หรือเปลี่ยนบทบาทหรือนำเจ้าของออกได้", // REVIEW
    invite: "เชิญคน",
    inviteIntro: "ทุกคนที่มีลิงก์จะลงชื่อเข้าใช้และเข้าร่วมด้วยบทบาทที่คุณเลือกได้ จนกว่าลิงก์จะใช้ไม่ได้",
    inviteRole: "เข้าร่วมในฐานะ",
    inviteExpiry: "ลิงก์จะใช้ไม่ได้หลังจาก",
    inviteUses: "จำนวนคนที่เข้าร่วมด้วยลิงก์นี้ได้",
    days: (n) => `${count(n)} วัน`,
    people: (n) => `${count(n)} คน`,
    noRoom: "เวิร์กสเปซนี้ไม่มีที่ว่างสำหรับสมาชิกเพิ่มแล้ว",
    create: (role) => `สร้างลิงก์เชิญสำหรับ${role}`,
    creating: "กำลังสร้าง…",
    newLink: "ลิงก์เชิญ",
    copy: "คัดลอกลิงก์",
    copied: "คัดลอกลิงก์แล้ว",
    copyFailed: "คัดลอกไม่ได้ เลือกลิงก์แล้วคัดลอกเอง",
    onlyOnce: "คัดลอกไว้ตอนนี้ ลิงก์จะแสดงเพียงครั้งนี้ครั้งเดียว สร้างลิงก์ใหม่ได้ทุกเมื่อ",
    active: "ลิงก์เชิญที่ใช้งานอยู่",
    none: "ไม่มีลิงก์เชิญที่ใช้งานอยู่",
    loadingLinks: "กำลังโหลดลิงก์…",
    linkLine: (role, left, date, by) => `${role} · เหลือ ${count(left)} ที่ · ใช้ได้ถึง ${date} · โดย ${by}`,
    revoke: "เพิกถอน",
    revokeLabel: (role, date) => `เพิกถอนลิงก์เชิญ${role}ที่ใช้ได้ถึง ${date}`,
    revoked: "เพิกถอนลิงก์เชิญแล้ว ลิงก์นี้ใช้ไม่ได้อีก",
    inviteFailed: (detail) => `สร้างลิงก์เชิญไม่ได้: ${detail}`,
    linksFailed: (detail) => `โหลดลิงก์เชิญไม่ได้: ${detail}`,
    revokeFailed: (detail) => `เพิกถอนลิงก์เชิญไม่ได้: ${detail}`,
    teams: "ทีม", // REVIEW
    teamsIntro: "เจ้าของและผู้จัดการจำกัดโฟลเดอร์ให้บางทีมเห็นได้ เจ้าของและผู้จัดการเห็นทุกอย่าง", // REVIEW
    noTeams: "ยังไม่มีทีม", // REVIEW
    loadingTeams: "กำลังโหลดทีม…", // REVIEW
    newTeam: "ชื่อทีมใหม่", // REVIEW
    createTeam: "สร้างทีม", // REVIEW
    teamName: (name) => `ชื่อของ ${name}`, // REVIEW
    renameTeam: "เปลี่ยนชื่อ", // REVIEW
    renameTeamLabel: (name) => `เปลี่ยนชื่อทีม ${name}`, // REVIEW
    deleteTeam: "ลบ", // REVIEW
    deleteTeamLabel: (name) => `ลบทีม ${name}`, // REVIEW
    teamMember: (person, team) => `${person} ใน ${team}`, // REVIEW
    teamMembers: (n) => `สมาชิก ${count(n)} คน`, // REVIEW
    teamCreated: (name) => `สร้างทีม ${name} แล้ว`, // REVIEW
    teamRenamed: (name) => `เปลี่ยนชื่อทีมเป็น ${name} แล้ว`, // REVIEW
    teamDeleted: (name) => `ลบทีม ${name} แล้ว โฟลเดอร์ที่จำกัดไว้ให้ทีมนี้เท่านั้นตอนนี้เห็นได้เฉพาะเจ้าของและผู้จัดการ`, // REVIEW
    confirmDeleteTeam: (name) => `ลบทีม ${name} ไหม`, // REVIEW
    deleteTeamChecking: "กำลังตรวจว่ามีโฟลเดอร์ใดจำกัดไว้ให้ทีมนี้…", // REVIEW
    deleteTeamNothing: "ไม่มีโฟลเดอร์ใดจำกัดไว้ให้ทีมนี้ หน้าต่าง ๆ ยังอยู่ที่เดิม", // REVIEW
    deleteTeamOnly: "รายการเหล่านี้จะเห็นได้เฉพาะเจ้าของและผู้จัดการ เพราะไม่มีทีมอื่นเห็น:", // REVIEW
    deleteTeamShared: "รายการเหล่านี้ทีมอื่นของมันยังเห็นได้:", // REVIEW
    deleteTeamConfirm: "ลบทีม", // REVIEW
    teamChanged: (name) => `เปลี่ยนสมาชิกของ ${name} แล้ว`, // REVIEW
    teamsFailed: (detail) => `เปลี่ยนทีมไม่ได้: ${detail}`, // REVIEW
    done: "เสร็จ",
  },

  workspaces: {
    newWorkspace: "เวิร์กสเปซใหม่…",
    newOn: (server) => `เวิร์กสเปซใหม่บน ${server}`,
    newTitle: "เวิร์กสเปซใหม่",
    newIntro: "คุณจะเป็นเจ้าของ เชิญคนอื่นได้จาก “สมาชิก…” หลังจากสร้างแล้ว",
    name: "ชื่อ",
    empty: "ตั้งชื่อก่อน",
    restrict: "ไม่อนุญาตให้คัดลอกหรือย้ายหน้าออกจากเวิร์กสเปซนี้",
    restrictHint: "สมาชิกจะคัดลอกหรือย้ายหน้าไปยังพื้นที่ส่วนตัวไม่ได้ และเปลี่ยนการตั้งค่านี้ภายหลังไม่ได้",
    count: (owned, limit) => `คุณเป็นเจ้าของ ${count(owned)} จาก ${count(limit)} เวิร์กสเปซที่เซิร์ฟเวอร์นี้อนุญาต`,
    countDeleted: (deleted) => `นับรวมเวิร์กสเปซที่เพิ่งลบ ${count(deleted)} รายการ ซึ่งยังนับอยู่จนกว่าจะลบถาวร`,
    atLimit: (limit) => `คุณเป็นเจ้าของครบ ${count(limit)} เวิร์กสเปซแล้ว ซึ่งเป็นจำนวนสูงสุดที่เซิร์ฟเวอร์นี้อนุญาต ลบเวิร์กสเปซหนึ่ง หรือลบถาวรจาก “ที่ลบไปเร็ว ๆ นี้” เพื่อเพิ่มที่ว่าง`,
    usage: (owned, limit) => `${count(owned)} จาก ${count(limit)} เวิร์กสเปซ`,
    tooManyToday: "วันนี้คุณสร้างเวิร์กสเปซครบตามที่เซิร์ฟเวอร์นี้อนุญาตแล้ว ลองใหม่พรุ่งนี้",
    create: "สร้างเวิร์กสเปซ",
    creating: "กำลังสร้าง…",
    created: (name) => `สร้าง ${name} แล้ว`,
    createFailed: (detail) => `สร้างเวิร์กสเปซไม่ได้: ${detail}`,
    cancel: "ยกเลิก",
    rename: "เปลี่ยนชื่อ…",
    renameLabel: (name) => `เปลี่ยนชื่อ ${name}`,
    renamed: (name) => `เปลี่ยนชื่อเป็น ${name} แล้ว`,
    renameFailed: (detail) => `เปลี่ยนชื่อเวิร์กสเปซไม่ได้: ${detail}`,
    delete: "ลบ…",
    deleteTitle: (name) => `ลบ “${name}” ไหม`,
    deleteBody: (people) =>
      `${people === 1 ? "คุณ" : `สมาชิกทั้ง ${count(people)} คน`}จะเข้าถึงไม่ได้ทันที และลิงก์แชร์กับลิงก์เชิญจะใช้ไม่ได้อีกเลย ภายใน 30 วัน เจ้าของกู้คืนเวิร์กสเปซพร้อมหน้าและสมาชิกได้จาก “ที่ลบไปเร็ว ๆ นี้” หลังจากนั้นจะถูกลบถาวร`,
    typeToConfirm: (name) => `พิมพ์ชื่อเวิร์กสเปซเพื่อยืนยัน: ${name}`,
    mismatch: "ชื่อไม่ตรงกัน",
    deleteConfirm: "ลบเวิร์กสเปซ",
    deleting: "กำลังลบ…",
    deleted: (name) => `ลบ ${name} แล้ว กู้คืนได้ภายใน 30 วันจาก “ที่ลบไปเร็ว ๆ นี้”`,
    deleteFailed: (detail) => `ลบเวิร์กสเปซไม่ได้: ${detail}`,
    recentlyDeleted: "ที่ลบไปเร็ว ๆ นี้…",
    recentlyDeletedCount: (n) => `ที่ลบไปเร็ว ๆ นี้ (${count(n)})`,
    recentlyDeletedOn: (server) => `ที่ลบไปเร็ว ๆ นี้บน ${server}`,
    deletedTitle: "เวิร์กสเปซที่ลบไปเร็ว ๆ นี้",
    deletedIntro: "เวิร์กสเปซที่คุณหรือเจ้าของคนอื่นลบในช่วง 30 วันที่ผ่านมา การกู้คืนจะนำหน้าและสมาชิกกลับมา แต่ลิงก์แชร์และลิงก์เชิญเดิมยังใช้ไม่ได้",
    loadingDeleted: "กำลังโหลด…",
    noneDeleted: "ไม่มีเวิร์กสเปซที่ถูกลบในช่วง 30 วันที่ผ่านมา",
    deletedLine: (deleted, until) => `ลบเมื่อ ${deleted} · กู้คืนได้ถึง ${until}`,
    restore: "กู้คืน",
    restoreLabel: (name) => `กู้คืน ${name}`,
    restored: (name) => `กู้คืน ${name} แล้ว`,
    restoreFailed: (detail) => `กู้คืนเวิร์กสเปซไม่ได้: ${detail}`,
    purge: "ลบถาวร…",
    purgeLabel: (name) => `ลบถาวร: ${name}`,
    purgeTitle: (name) => `ลบ “${name}” ถาวรไหม`,
    purgeBody: "หน้า ประวัติของหน้า และไฟล์แนบจะถูกลบทันที และจะไม่นับรวมในเวิร์กสเปซของคุณอีก ย้อนกลับไม่ได้",
    purgeConfirm: "ลบถาวร",
    purged: (name) => `ลบ ${name} ถาวรแล้ว`,
    purgeFailed: (detail) => `ลบเวิร์กสเปซถาวรไม่ได้: ${detail}`,
    loadDeletedFailed: (detail) => `โหลดเวิร์กสเปซที่ถูกลบไม่ได้: ${detail}`,
    done: "เสร็จ",
  },

  join: {
    title: "เข้าร่วมด้วยลิงก์เชิญ",
    intro: "วางลิงก์เชิญที่มีคนส่งให้ Thoth จะเพิ่มเซิร์ฟเวอร์ให้ถ้ายังไม่มี ขอให้คุณลงชื่อเข้าใช้ แล้วเข้าร่วมเวิร์กสเปซ",
    label: "ลิงก์เชิญ",
    join: "เข้าร่วม",
    joining: "กำลังเข้าร่วม…",
    notInvite: "นี่ไม่ใช่ลิงก์เชิญ ลิงก์เชิญจะมีหน้าตาแบบ https://server/i/…",
    signIn: (server) => `ลงชื่อเข้าใช้ ${server} เพื่อเข้าร่วม Thoth จะเข้าร่วมให้ทันทีหลังลงชื่อเข้าใช้`,
    joined: (workspace, role) => `คุณเข้าร่วม ${workspace} ในฐานะ${role}แล้ว เวิร์กสเปซอยู่ในแถบด้านข้าง`,
    already: (workspace, role) => `คุณเป็นสมาชิกของ ${workspace} อยู่แล้ว (${role}) ไม่มีอะไรเปลี่ยน`,
    gone: "ลิงก์เชิญนี้ใช้ไม่ได้ อาจพิมพ์ผิด หมดอายุ ใช้ครบแล้ว หรือถูกเพิกถอน",
    full: (detail) => `เวิร์กสเปซนี้เต็มแล้ว: ${detail}`,
    unsupported: "เซิร์ฟเวอร์นั้นไม่มีลิงก์เชิญ",
    failed: (detail) => `เข้าร่วมไม่ได้: ${detail}`,
  },

  limits: {
    pages: (n) => `${count(n)} หน้าต่อเวิร์กสเปซ`,
    members: (n) => `สมาชิก ${count(n)} คนต่อเวิร์กสเปซ`,
    workspaces: (n) => `${count(n)} เวิร์กสเปซต่อบัญชี`,
    attachmentsPerWorkspace: (size) => `ไฟล์แนบรวม ${size} ต่อเวิร์กสเปซ`,
    perAttachment: (size) => `ไฟล์แนบไม่เกิน ${size} ต่อไฟล์`,
    perPage: (size) => `ไม่เกิน ${size} ต่อหน้า`,
    retention: (n) => `เก็บฉบับเก่าของแต่ละหน้าไว้ ${count(n)} วัน`,
    inactiveAccounts: (n) => `บัญชีที่ไม่ได้ลงชื่อเข้าใช้ ${count(n)} วันจะถูกลบ พร้อมเวิร์กสเปซที่บัญชีนั้นเป็นเจ้าของเพียงผู้เดียว`, // REVIEW
    bytes: (n) => `${count(n)} ไบต์`,
  },

  /** ตัวเลือกธีม (การตั้งค่าบนเดสก์ท็อป, ส่วนบัญชีบนเว็บ) */
  settingsNav: "หัวข้อการตั้งค่า", // REVIEW
  settingsSearch: {
    label: "หาการตั้งค่า",
    placeholder: "หาการตั้งค่า",
    none: (query) => `ไม่พบการตั้งค่าที่ตรงกับ “${query}” ลองคำอื่น หรือกด Escape เพื่อล้างการค้นหา`, // REVIEW
    results: (n) => (n === 0 ? "ไม่พบการตั้งค่า" : `พบ ${count(n)} หัวข้อ`), // REVIEW
  },
  theme: { label: "ธีม", light: "สว่าง", dark: "มืด", system: "ตามระบบ" },

  /** รายการปุ่มลัด (Cmd/Ctrl+/) และพาเลตคำสั่ง (ADR-0016 ข้อ 7) */
  keyboard: {
    title: "ปุ่มลัด",
    intro: "ทุกคำสั่งใช้ได้ด้วยแป้นพิมพ์ กด Ctrl/Cmd+K แล้วพิมพ์ > เพื่อหาคำสั่งตามชื่อ",
    close: "ปิด",
    groups: { general: "ทุกที่", assistant: "ผู้ช่วย Thoth", tabs: "แท็บ", tree: "ต้นไม้หน้า", editor: "ตัวแก้ไข" },
    webDiffers: "บนแอปเดสก์ท็อปใช้ปุ่มอื่น",
    desktopDiffers: "บนเว็บใช้ปุ่มอื่น",
    webNote: "เบราว์เซอร์เก็บบางปุ่มไว้ใช้เอง (แท็บใหม่ ปิดแท็บ สลับแท็บ) เวอร์ชันเว็บจึงใช้ปุ่มเหล่านี้แทน หากต่างกัน จะแสดงปุ่มของแอปเดสก์ท็อปไว้ด้วย",
    desktopKeys: (keys) => `แอปเดสก์ท็อป: ${keys}`,
    webKeys: (keys) => `เว็บ: ${keys}`,
    searchOrCommands: "ค้นหาหน้า หรือพิมพ์ > เพื่อใช้คำสั่ง",
    palette: {
      hint: "พิมพ์ > เพื่อใช้คำสั่ง เช่น “> หน้าใหม่”",
      commands: "คำสั่ง",
      noCommands: "ไม่พบคำสั่งที่ตรงกัน",
    },
    commands: {
      newPage: "หน้าใหม่",
      pageFromTemplate: "หน้าใหม่จากแม่แบบ…",
      applyTemplate: "เริ่มหน้านี้จากแม่แบบ…",
      newPageIn: (workspace) => `หน้าใหม่ใน ${workspace}`,
      newFolder: "โฟลเดอร์ใหม่",
      newFolderIn: (workspace) => `โฟลเดอร์ใหม่ใน ${workspace}`,
      rename: "เปลี่ยนชื่อหน้า",
      moveTo: "ย้ายไปที่…",
      duplicate: "ทำสำเนาหน้า", // REVIEW
      moveUp: "ย้ายหน้าขึ้น",
      moveDown: "ย้ายหน้าลง",
      share: "แชร์หน้า…",
      copyToWorkspace: "คัดลอกหน้าไปยังเวิร์กสเปซอื่น…", // REVIEW
      moveToWorkspace: "ย้ายหน้าไปยังเวิร์กสเปซอื่น…", // REVIEW
      members: (workspace) => `สมาชิกของ ${workspace}…`,
      newWorkspace: "เวิร์กสเปซใหม่…",
      deletedWorkspaces: "เวิร์กสเปซที่ลบไปเร็ว ๆ นี้…",
      renameWorkspace: (workspace) => `เปลี่ยนชื่อเวิร์กสเปซ ${workspace}…`,
      deleteWorkspace: (workspace) => `ลบเวิร์กสเปซ ${workspace}…`,
      theme: (name) => `เปลี่ยนธีม: ${name}`,
      settings: "เปิดการตั้งค่า",
      ask: "ถามผู้ช่วย", // REVIEW
      assistantSize: "ย่อหรือขยายผู้ช่วย",
      assistantSettings: "เปิดการตั้งค่าผู้ช่วย",
      notifications: "แสดงการแจ้งเตือน",
      showWaiting: "ดูรายการที่รอให้คุณจัดการ",
      openToday: "เปิดหน้าของวันนี้", // REVIEW
      goHome: "ไปหน้าแรก", // REVIEW
      openTimeline: "เปิดไทม์ไลน์", // REVIEW
      openTasks: "เปิดมุมมองงาน", // Codex 2026-12-16
      leaveSpace: "กลับไปที่ Private Space", // REVIEW
      showTour: "แสดงทัวร์", // REVIEW
      hideSidebar: "ซ่อนแถบด้านข้าง",
      showSidebar: "แสดงแถบด้านข้าง",
      importPages: "นำเข้าจาก Notion หรือ Obsidian…", // REVIEW
      newTab: "แท็บใหม่",
      closeTab: "ปิดแท็บ",
      nextTab: "แท็บถัดไป",
      previousTab: "แท็บก่อนหน้า",
      goToTab: (label) => `ไปที่แท็บ: ${label}`,
      moveTabLeft: "ย้ายแท็บไปทางซ้าย",
      moveTabRight: "ย้ายแท็บไปทางขวา",
      moveTabToWindow: "ย้ายแท็บไปหน้าต่างใหม่",
      focusOtherPane: "ไปยังอีกฝั่งหนึ่ง", // REVIEW
      toggleMode: "สลับระหว่างโหมดบล็อกและโหมดข้อความล้วน",
      sendFeedback: "ส่งความคิดเห็น…", // REVIEW
      shortcuts: "แสดงปุ่มลัด",
      format: (style) => `จัดรูปแบบ: ${style}`,
      color: (name) => `สีข้อความ: ${name}`,
    },
    names: {
      "palette.open": "ค้นหาหน้า หรือพิมพ์ > เพื่อใช้คำสั่ง",
      "shortcuts.open": "แสดงปุ่มลัด",
      "settings.open": "เปิดการตั้งค่า",
      "page.new": "หน้าใหม่",
      "page.newFromTemplate": "หน้าใหม่จากแม่แบบ",
      "folder.new": "โฟลเดอร์ใหม่",
      "theme.cycle": "เปลี่ยนธีม (สว่าง มืด ตามระบบ)",
      "page.favorite": "เพิ่มหน้าที่เปิดอยู่ในรายการโปรด หรือเอาออก",
      "page.history": "เปิดประวัติของหน้า",
      "tab.new": "แท็บใหม่",
      "tab.close": "ปิดแท็บ",
      "tab.next": "แท็บถัดไป",
      "tab.previous": "แท็บก่อนหน้า",
      "tab.jump": "ไปยังแท็บที่ 1–9 (9 คือแท็บสุดท้าย)",
      "tab.openNew": "เปิดหน้าในแท็บใหม่",
      "tab.move": "ย้ายแท็บไปทางซ้ายหรือขวา",
      "tab.menu": "เปิดเมนูของแท็บ",
      "tab.pin": "ปักหมุดหรือเลิกปักหมุดแท็บปัจจุบัน",
      "tab.split": "แยกแท็บปัจจุบันไปทางขวา หรือย้ายไปอีกฝั่ง", // REVIEW
      "pane.focusOther": "ย้ายโฟกัสไปอีกฝั่ง", // REVIEW
      "region.next": "ย้ายโฟกัสระหว่างแถบด้านข้างกับหน้า", // REVIEW
      "tree.move": "เลื่อนระหว่างหน้าและโฟลเดอร์",
      "tree.expand": "เปิดหรือปิดโฟลเดอร์",
      "tree.open": "เปิดหน้า",
      "tree.rename": "เปลี่ยนชื่อ",
      "tree.reorder": "ย้ายหน้าขึ้นหรือลง",
      "tree.menu": "เปิดเมนูของหน้า",
      "tree.duplicate": "ทำสำเนาหน้าหรือโฟลเดอร์", // REVIEW
      "section.move": "ย้ายส่วนในแถบด้านข้างขึ้นหรือลง",
      "editor.save": "บันทึกทันที",
      "editor.mode": "สลับระหว่างโหมดบล็อกและโหมดข้อความล้วน",
      "editor.blockMenu": "เมนูบล็อก",
      "editor.blockMove": "ย้ายบล็อกขึ้นหรือลง",
      "style.bold": "ตัวหนา",
      "style.italic": "ตัวเอียง",
      "style.underline": "ขีดเส้นใต้",
      "style.strike": "ขีดฆ่า",
      "style.code": "โค้ดในบรรทัด",
      "style.highlight": "ไฮไลต์",
      "style.link": "ลิงก์",
      "style.toolbar": "ไปที่แถบเครื่องมือจัดรูปแบบ",
      "dialog.close": "ปิดกล่องโต้ตอบหรือเมนู",
      "assistant.ask": "ถาม Thoth (เปิดกล่องข้อความของผู้ช่วย)",
      "assistant.size": "ย่อหรือขยายผู้ช่วย",
      "today.open": "เปิดหน้าของวันนี้", // REVIEW
      "home.open": "กลับไปที่ Private Space (ปิด Private Space นี้ในหน้าต่างนี้)", // REVIEW
      "sidebar.toggle": "ซ่อนหรือแสดงแถบด้านข้าง",
    },
  },

  /** แท็บเหนือหน้า (ADR-0016 ข้อ 5) */
  sidebar: {
    resize: "ปรับความกว้างแถบด้านข้าง",
    resizeHint: "ลากเพื่อปรับขนาด ดับเบิลคลิกหรือกด Enter เพื่อคืนค่าเดิม",
    hide: "ซ่อนแถบด้านข้าง",
    show: "แสดงแถบด้านข้าง",
  },

  /** หน้าแรก (ADR-0029) */
  home: {
    title: "หน้าแรก", // REVIEW
    brand: "Thoth หน้าแรก", // REVIEW
    greeting: { morning: "สวัสดีตอนเช้า", afternoon: "สวัสดีตอนบ่าย", evening: "สวัสดีตอนเย็น" }, // REVIEW
    recent: "ล่าสุด",
    recentEmpty: "หน้าที่คุณเปิดจะแสดงที่นี่", // REVIEW
    favorites: "รายการโปรด",
    openToday: "เปิดหน้าของวันนี้", // REVIEW
    startToday: "เริ่มหน้าของวันนี้", // REVIEW
    todayFailed: (reason) => `สร้างหน้าของวันนี้ไม่ได้: ${reason}`, // REVIEW
    timeline: "ไทม์ไลน์", // REVIEW
    tonight: (phase) => `คืนนี้${phase}`, // REVIEW
    moonPhases: {
      new: "จันทร์ดับ", // REVIEW
      waxingCrescent: "จันทร์เสี้ยวข้างขึ้น", // REVIEW
      firstQuarter: "จันทร์ครึ่งดวงข้างขึ้น", // REVIEW
      waxingGibbous: "จันทร์ค่อนดวงข้างขึ้น", // REVIEW
      full: "จันทร์เต็มดวง", // REVIEW
      waningGibbous: "จันทร์ค่อนดวงข้างแรม", // REVIEW
      lastQuarter: "จันทร์ครึ่งดวงข้างแรม", // REVIEW
      waningCrescent: "จันทร์เสี้ยวข้างแรม", // REVIEW
    },
  },

  tasks: {
    title: "งาน", // owner 2026-12-16
  },
  timeline: {
    title: "ไทม์ไลน์", // REVIEW
    open: "เปิดไทม์ไลน์", // REVIEW
    lead: "หน้าของคุณเรียงตามวันที่ ล่าสุดอยู่บน", // REVIEW
    sortBy: "แสดงหน้าตาม", // REVIEW
    edited: "แก้ไขล่าสุด", // REVIEW
    editedHint: "เวลาที่แก้ไขหน้านี้ครั้งล่าสุด", // REVIEW
    dated: "ตามวันที่", // REVIEW
    datedHint: "วันที่ในหน้า: ช่อง date หรือชื่อของบันทึกประจำวัน", // REVIEW
    noDates: "ยังไม่มีหน้าไหนระบุวันที่ จึงเรียงตามเวลาที่แก้ไข หน้าจะมีวันที่เมื่อมีบรรทัดอย่าง date: 2026-11-09 ที่ด้านบนสุดของหน้า (ในโหมด Plain) หรือจากชื่อของบันทึกประจำวัน", // REVIEW
    tags: "กรองตามแท็ก", // REVIEW
    tagsHint: "หน้าที่มีแท็กที่เลือกครบทุกแท็ก", // REVIEW
    clearTags: "ล้างแท็ก", // REVIEW
    today: "วันนี้", // REVIEW
    yesterday: "เมื่อวาน", // REVIEW
    topLevel: "ระดับบนสุด", // REVIEW
    count: (n) => `แสดง ${count(n)} หน้า`, // REVIEW
    empty: "ยังไม่มีหน้า", // REVIEW
    emptyLead: "หน้าที่คุณเขียนจะแสดงที่นี่", // REVIEW
    emptyFiltered: "ไม่มีหน้าที่มีแท็กที่เลือกครบทุกแท็ก", // REVIEW
    emptyFilteredLead: "ปิดแท็กสักอันเพื่อดูหน้าเพิ่ม",
    loading: "กำลังโหลดหน้า…", // REVIEW
    noTags: "เซิร์ฟเวอร์นี้ไม่ได้ส่งแท็กหรือวันที่มา จึงเรียงหน้าตามเวลาที่แก้ไข เจ้าของเซิร์ฟเวอร์อัปเดตเป็น Thoth 0.7.0 ขึ้นไปได้", // REVIEW
    space: "พื้นที่", // REVIEW
    privateSpace: "Private Space",
  },

  connections: {
    title: "การเชื่อมโยง", // REVIEW
    links: "ลิงก์จากหน้านี้", // REVIEW
    noLinks: "หน้านี้ยังไม่ได้ลิงก์ไปหน้าอื่น", // REVIEW
    backlinks: "ลิงก์ย้อนกลับ",
    noBacklinks: "ยังไม่มีหน้าไหนลิงก์มาที่นี่",
    mentions: "ถูกพูดถึงแต่ยังไม่มีลิงก์", // REVIEW
    searching: "กำลังค้นหา…", // REVIEW
    noMentions: "ไม่มีหน้าไหนพูดถึงหน้านี้โดยไม่มีลิงก์", // REVIEW
    mentionsUnavailable: "ค้นหาการพูดถึงที่นี่ไม่ได้", // REVIEW
    mentionsCapped: "แสดงเฉพาะรายการแรก ๆ", // REVIEW
    titleTooShort: "ชื่อหน้านี้สั้นเกินกว่าจะค้นหาได้", // REVIEW
    matchedAlias: (name) => `ชื่อเรียกอื่น: ${name}`, // REVIEW
    mentionsFound: (n) => `พบ ${count(n)} ที่ที่พูดถึงโดยไม่มีลิงก์`, // REVIEW
    link: "ใส่ลิงก์", // REVIEW
    linkLabel: (page) => `ใส่ลิงก์ที่การพูดถึงใน ${page}`, // REVIEW
    linked: (page) => `ใส่ลิงก์ใน ${page} แล้ว`, // REVIEW
    linkChanged: (page) => `${page} เปลี่ยนไปแล้ว จึงยังไม่ได้เขียนอะไร ลองอีกครั้ง`, // REVIEW
    linkGone: (page) => `ไม่พบการพูดถึงใน ${page} แล้ว`, // REVIEW
    linkFailed: (page) => `เขียน ${page} ไม่สำเร็จ`, // REVIEW
  },

  // Notifications (ADR-0018).
  notifications: {
    bell: "การแจ้งเตือน",
    bellUnread: (n) => `การแจ้งเตือน ยังไม่ได้อ่าน ${count(n)} รายการ`,
    heading: "การแจ้งเตือน",
    empty: "ยังไม่มีการแจ้งเตือน งานของเอเจนต์ การคัดลอกหรือย้าย การนำเข้า และการบันทึกที่ขัดกันจะแสดงที่นี่",
    markAllRead: "ทำเครื่องหมายว่าอ่านแล้วทั้งหมด",
    clear: "ล้าง",
    unread: "ยังไม่ได้อ่าน",
    pages: (first, more) => (more === 0 ? first : `${first} และอีก ${count(more)} หน้า`),
    agentReview: "การแก้ไขพร้อมให้ตรวจแล้ว",
    agentFinished: "คำตอบพร้อมแล้ว",
    agentFailed: (reason) => `งานล้มเหลว: ${reason}`,
    failures: {
      notSignedIn: (agent) => `${agent} ยังไม่ได้ลงชื่อเข้าใช้`,
      billing: (agent) => `${agent} ต้องใช้แพ็กเกจแบบเสียเงินหรือเครดิต`,
      rateLimit: (agent) => `${agent} ใช้งานถึงขีดจำกัดแล้ว`,
      modelNotFound: (agent) => `${agent} ไม่รู้จักโมเดลนั้น`,
      error: (agent) => `${agent} หยุดทำงานเพราะเกิดข้อผิดพลาด`,
    },
    agentLimitTime: "งานหยุดเพราะถึงเวลาที่กำหนด",
    agentLimitBudget: "งานหยุดเพราะถึงวงเงินที่กำหนด",
    agentLimitReview: "ยังตรวจงานที่ทำไปแล้วได้",
    transferDone: (mode, where) => (mode === "copy" ? `คัดลอกไปที่ ${where} แล้ว` : `ย้ายไปที่ ${where} แล้ว`),
    transferFailed: (mode, where) => (mode === "copy" ? `คัดลอกไปที่ ${where} ไม่สำเร็จ` : `ย้ายไปที่ ${where} ไม่สำเร็จ`),
    privateSpace: "Private Space",
    importDone: "นำเข้าเสร็จแล้ว",
    importFailed: "นำเข้าเสร็จแล้ว แต่มีข้อผิดพลาด",
    importBody: (pages, folder) => `${count(pages)} หน้าใน ${folder}`,
    saveConflict: (page) => `${page} ถูกแก้ไขที่อื่นระหว่างที่คุณกำลังแก้ไข`,
    saveConflictBody: "เลือกฉบับที่จะเก็บไว้",
    update: (version) => `Thoth ${version} ออกแล้ว`,
    updateBody: "เปิดเพื่อดาวน์โหลด ดูว่ามีอะไรใหม่ หรือข้ามเวอร์ชันนี้",
    memories: (app, saved, forgot) =>
      saved > 0 && forgot > 0
        ? `${app} บันทึกความจำ ${count(saved)} รายการ และลืม ${count(forgot)} รายการ`
        : forgot > 0
          ? `${app} ลืมความจำ ${count(forgot)} รายการ`
          : `${app} บันทึกความจำ ${count(saved)} รายการ`, // REVIEW
    memoriesBody: "เปิดเพื่อดู หรือย้อนกลับ", // REVIEW
    backupStale: (space, days) => `สำรอง ${space} ครั้งล่าสุดเมื่อ ${count(days)} วันก่อน`,
    backupStaleBody: "เปิดการตั้งค่า → การสำรองข้อมูล เพื่อสำรองเลย",
  },

  download: {
    button: "ดาวน์โหลดเป็น Markdown", // REVIEW
    menu: "ดาวน์โหลดเป็น Markdown…", // REVIEW
    saved: (name) => `บันทึก ${name} แล้ว`, // REVIEW
    failed: (detail) => `ดาวน์โหลดไม่ได้: ${detail}`, // REVIEW
  },

  favorites: {
    section: "รายการโปรด",
    list: "รายการโปรด", // REVIEW
    button: "รายการโปรด",
    add: "เพิ่มในรายการโปรด",
    remove: "เอาออกจากรายการโปรด",
    added: (title: string) => `เพิ่ม ${title} ในรายการโปรดแล้ว`,
    removed: (title: string) => `เอา ${title} ออกจากรายการโปรดแล้ว`,
    menu: (title: string) => `รายการโปรด: ${title}`,
    openNewTab: "เปิดในแท็บใหม่",
    moveUp: "ย้ายขึ้น",
    moveDown: "ย้ายลง",
    moved: (title: string, position: number, total: number) => `ย้าย ${title} ไปตำแหน่งที่ ${position} จาก ${total}`,
    unavailable: "ใช้งานไม่ได้ในขณะนี้",
    showInSidebar: "แสดงในแถบด้านข้าง", // REVIEW
    folderName: (title: string) => `${title}, โฟลเดอร์`, // REVIEW
    missing: "ไม่พบ", // REVIEW
    missingFolder: "ไม่พบโฟลเดอร์", // REVIEW
    missingSaid: (title: string) => `ไม่พบ ${title} ใน Private Space นี้แล้ว เอาออกจากรายการโปรด หรือย้ายโฟลเดอร์กลับมาที่เดิม`, // REVIEW
    full: (max: number) => `รายการโปรดเก็บได้สูงสุด ${max} รายการ เอาออกหนึ่งรายการก่อนจึงจะเพิ่มได้`, // REVIEW
    failed: (reason: string) => `เปลี่ยนรายการโปรดไม่ได้: ${reason}`,
  },
  tabs: {
    list: "หน้าที่เปิดอยู่",
    new: "แท็บใหม่",
    close: "ปิดแท็บ",
    blank: "แท็บใหม่",
    settings: "การตั้งค่า",
    untitled: "ไม่มีชื่อ",
    loading: "กำลังโหลด…",
    menu: (label) => `แท็บ: ${label}`,
    moveLeft: "ย้ายแท็บไปทางซ้าย",
    moveRight: "ย้ายแท็บไปทางขวา",
    moveToWindow: "ย้ายแท็บไปหน้าต่างใหม่",
    movedTo: (label, position, total) => `ย้าย ${label} ไปลำดับที่ ${count(position)} จาก ${count(total)}`,
    movedToWindow: (label) => `ย้าย ${label} ไปหน้าต่างใหม่แล้ว`,
    releaseForWindow: "ปล่อยเพื่อเปิดในหน้าต่างใหม่",
    /** Pinned tabs (ADR-0027). */
    pin: "ปักหมุดแท็บ",
    unpin: "เลิกปักหมุดแท็บ",
    closeOthers: "ปิดแท็บอื่น",
    pinnedName: (label: string) => `${label}, ปักหมุดอยู่`,
    pinnedSaid: (label: string) => `ปักหมุด ${label} แล้ว`,
    unpinnedSaid: (label: string) => `เลิกปักหมุด ${label} แล้ว`,
    pinnedNoClose: "แท็บที่ปักหมุดไว้: เลิกปักหมุดก่อนจึงจะปิดได้",
    /** Split view (ADR-0030). REVIEW: "ฝั่ง" for a pane. */
    splitRight: "แยกไปทางขวา", // REVIEW
    moveToOtherPane: "ย้ายไปอีกฝั่ง", // REVIEW
    listLeft: "หน้าที่เปิดอยู่ ฝั่งซ้าย", // REVIEW
    listRight: "หน้าที่เปิดอยู่ ฝั่งขวา", // REVIEW
    dropHere: "ปล่อยเพื่อย้ายมาฝั่งนี้", // REVIEW
    dropSplit: "ปล่อยเพื่อแยกไปทางขวา", // REVIEW
    dropOpenNewTab: "เปิดในแท็บใหม่",
    dropOpenHere: "เปิดที่นี่", // REVIEW
    movedToPane: (label: string, right: boolean) => `ย้าย ${label} ไปฝั่ง${right ? "ขวา" : "ซ้าย"}แล้ว`, // REVIEW
    resizePanes: "ปรับขนาดสองฝั่ง", // REVIEW
    resizePanesHint: "ลาก หรือใช้ปุ่มลูกศร กด Enter หรือดับเบิลคลิกเพื่อให้เท่ากัน", // REVIEW
  },

  /** Copy and move pages between spaces (ADR-0006, ADR-0009): the transfer dialog, its preview and its result. */
  transfer: {
    select: "เลือกหน้า",
    selectDone: "เลือกเสร็จแล้ว",
    selectPage: (title) => `เลือก ${title}`,
    selected: (n) => `เลือกแล้ว ${count(n)} หน้า`,
    copyTo: "คัดลอกไปยังเวิร์กสเปซ…",
    moveTo: "ย้ายไปยังเวิร์กสเปซ…",
    copyHere: "คัดลอกมาที่ Private Space…",
    moveHere: "ย้ายมาที่ Private Space…",
    transfers: "การโอนย้าย",
    noWorkspaces: "เพิ่มเซิร์ฟเวอร์และเข้าสู่ระบบเวิร์กสเปซก่อน (การตั้งค่า → เซิร์ฟเวอร์)",
    // REVIEW: the workspace-to-workspace strings below are a first Thai draft.
    copyToOther: "คัดลอกไปยังเวิร์กสเปซอื่น…",
    toOther: "คัดลอกหรือย้ายไปยังเวิร์กสเปซอื่น…",
    moveToOther: "ย้ายไปยังเวิร์กสเปซอื่น…",
    noOtherWorkspaces: "ยังไม่มีเวิร์กสเปซอื่นที่คุณเพิ่มหน้าได้ เข้าร่วมเวิร์กสเปซ หรือเข้าสู่ระบบเซิร์ฟเวอร์อื่นก่อน",

    titleTo: (mode, n) => `${mode === "copy" ? "คัดลอก" : "ย้าย"} ${count(n)} หน้าไปยังเวิร์กสเปซ`,
    titleFrom: (mode, title) => `${mode === "copy" ? "คัดลอก" : "ย้าย"} “${title}” มาที่ Private Space`,
    titleBetween: (mode, title) => `${mode === "copy" ? "คัดลอก" : "ย้าย"} “${title}” ไปยังเวิร์กสเปซอื่น`, // REVIEW

    destination: "ปลายทาง",
    workspace: "เวิร์กสเปซ",
    chooseWorkspace: "เลือกเวิร์กสเปซ",
    parent: "วางหน้าไว้",
    topLevel: "ที่ระดับบนสุด",
    under: (title) => `ข้างใน “${title}”`,
    folder: "วางหน้าไว้ที่", // REVIEW
    folderHint: "หน้าที่เคยย้ายออกไปจาก Private Space นี้จะกลับไปที่เดิม ถ้าที่นั้นยังว่างอยู่",
    mode: "ต้นฉบับจะเป็นอย่างไร",
    copy: { title: "คัดลอก", hint: "ต้นฉบับอยู่ที่เดิม สำเนาจะมีตัวตนของตัวเอง" },
    moveToWs: { title: "ย้าย", hint: "ต้นฉบับจะถูกลบออกจาก Private Space หลังจากเวิร์กสเปซยืนยันครบทุกหน้าแล้ว หน้าที่คุณแก้ไขระหว่างนั้นจะยังเก็บไว้" },
    moveFromWs: { title: "ย้าย", hint: "หน้านี้จะถูกลบออกจากเวิร์กสเปซหลังจากอยู่ใน Private Space อย่างปลอดภัยแล้ว ถ้ามีคนแก้ไขระหว่างนั้น หน้าจะยังอยู่ในเวิร์กสเปซ" },
    // REVIEW
    moveBetween: { title: "ย้าย", hint: "หน้าจะถูกลบออกจากเวิร์กสเปซนี้หลังจากเวิร์กสเปซปลายทางยืนยันครบทุกหน้าแล้ว ถ้ามีคนแก้ไขหน้าใดระหว่างนั้น หน้านั้นจะยังอยู่ที่นี่" },
    attachments: "รวมไฟล์แนบที่หน้าเหล่านี้ลิงก์ถึง",

    checking: "กำลังตรวจดูว่าการโอนย้ายนี้จะทำอะไรบ้าง…",
    whoCanSee: "ใครเห็นได้บ้าง",
    visibleTo: (n) => (n === 1 ? "มีแค่คุณ ซึ่งเป็นสมาชิกคนเดียวของเวิร์กสเปซนี้" : `ทุกคนในเวิร์กสเปซนี้ (สมาชิก ${count(n)} คน) จะเห็นหน้าเหล่านี้`),
    membersHidden: (n) => `สมาชิก ${count(n)} คนจะเห็นหน้าเหล่านี้ เซิร์ฟเวอร์นี้ไม่แสดงรายชื่อ`,
    roles: { owner: "เจ้าของ", manager: "ผู้จัดการ" /* REVIEW */, editor: "ผู้แก้ไข", viewer: "ผู้ดู" },
    you: (role) => `บทบาทของคุณ: ${role}`,
    pagesHeading: "หน้า",
    attachmentsHeading: (n) => `จะอัปโหลดไฟล์แนบ ${count(n)} ไฟล์`,
    attachmentsCopied: (n) => `จะคัดลอกไฟล์แนบ ${count(n)} ไฟล์ไปด้วย`, // REVIEW
    fromWorkspace: (name) => `จาก ${name}`, // REVIEW
    linksHeading: "ลิงก์",
    links: {
      included: "ชี้ไปยังหน้าหรือไฟล์ในการโอนย้ายนี้ และจะถูกปรับให้ถูกต้อง",
      already_at_destination: "ชี้ไปยังหน้าที่อยู่ในเวิร์กสเปซแล้ว และจะถูกปรับให้ถูกต้อง",
      left_at_source: "ชี้ไปยังหน้าที่ไม่ได้ไปด้วย จึงคงเป้าหมายเดิมไว้",
      external: "เป็นลิงก์เว็บ และคงไว้ตามเดิม",
      unresolved: "ไม่ได้ชี้ไปยังสิ่งที่มีอยู่ จึงคงไว้ตามที่เขียน",
    },
    linksIn: "มองจากฝั่งเวิร์กสเปซ",
    flaggedTitle: "ลิงก์ที่จะใช้ไม่ได้ที่ปลายทาง",
    details: "รายละเอียด: สมาชิก หน้า และลิงก์", // REVIEW
    noLinks: "หน้าเหล่านี้ไม่มีลิงก์",
    nothingLeaves: "ยังไม่มีอะไรออกจากคอมพิวเตอร์เครื่องนี้",
    nothingLeavesFrom: "ยังไม่มีอะไรถูกเขียนลงใน Private Space",
    nothingLeavesBetween: (name) => `ยังไม่มีอะไรถูกเขียนลงใน ${name}`, // REVIEW

    problems: {
      server_unknown: "เซิร์ฟเวอร์นี้ไม่อยู่ในรายการของคุณแล้ว",
      unreachable: (detail) => `ติดต่อเซิร์ฟเวอร์ไม่ได้ ${detail}`,
      signed_out: "คุณออกจากระบบเซิร์ฟเวอร์นี้แล้ว เข้าสู่ระบบอีกครั้งที่ การตั้งค่า → เซิร์ฟเวอร์",
      incompatible: "เซิร์ฟเวอร์นี้ใช้โปรโตคอลเวิร์กสเปซคนละเวอร์ชัน",
      no_transfers: "เซิร์ฟเวอร์นี้ไม่รับการโอนย้าย จึงปิดการคัดลอกและย้ายหน้าสำหรับเซิร์ฟเวอร์นี้",
      workspace_not_found: "เวิร์กสเปซนี้ไม่มีแล้ว หรือคุณไม่ได้เป็นสมาชิกแล้ว",
      forbidden: (role) => `คุณเป็น${role}ในเวิร์กสเปซนี้ ซึ่งทำสิ่งนี้ไม่ได้`,
      export_restricted: "เวิร์กสเปซนี้ไม่อนุญาตให้คัดลอกหรือย้ายหน้าออกไป เจ้าของเปิดการจำกัดการส่งออกไว้ และเซิร์ฟเวอร์บังคับใช้ข้อจำกัดนี้",
      not_editable: (path) => `${path} ไม่ใช่ข้อความ UTF-8 จึงใส่รหัสถาวรที่การโอนย้ายต้องใช้ไม่ได้`,
      malformed_frontmatter: (path) => `${path} มี frontmatter ที่ Thoth อ่านได้ไม่ปลอดภัย จึงใส่รหัสถาวรที่การโอนย้ายต้องใช้ไม่ได้`,
      page_too_large: (path, size, limit) => `${path} มีขนาด ${size} เซิร์ฟเวอร์นี้รับหน้าได้ไม่เกิน ${limit}`,
      too_large_total: (size, limit) => `หน้าเหล่านี้รวมกันมีขนาด ${size} เกินกว่าที่ส่งได้ในครั้งเดียว (${limit}) เลือกให้น้อยลง`,
      quota: (limit, current, adding) => `เวิร์กสเปซมีอยู่ ${count(current)} หน้า จากที่รับได้สูงสุด ${count(limit)} หน้า จึงเพิ่มอีก ${count(adding)} หน้าไม่ได้`,
      bad_folder: "ใช้โฟลเดอร์นี้ใน Private Space ไม่ได้",
      nothing_selected: "เลือกอย่างน้อยหนึ่งหน้า",
      // REVIEW
      same_workspace: "หน้าเหล่านี้อยู่ในเวิร์กสเปซนี้อยู่แล้ว เลือกเวิร์กสเปซอื่น",
      source_workspace_not_found: "เวิร์กสเปซที่หน้าเหล่านี้อยู่ไม่มีแล้ว หรือคุณไม่ได้เป็นสมาชิกแล้ว",
      source_forbidden: (role) => `คุณเป็น${role}ในเวิร์กสเปซที่หน้าเหล่านี้อยู่ จึงคัดลอกได้แต่ย้ายไม่ได้`,
      page_gone: "หน้าที่เลือกไว้หน้าหนึ่งถูกลบไประหว่างนี้",
    },

    warnings: {
      unresolved_links: (n) => `มีลิงก์ ${count(n)} ลิงก์ที่ไม่ได้ชี้ไปยังสิ่งที่มีอยู่ จะคงไว้ตามที่เขียนทุกตัวอักษร`,
      left_at_source: (n) => `มีลิงก์ ${count(n)} ลิงก์ที่ชี้ไปยังหน้าที่ไม่ได้อยู่ในการโอนย้ายนี้ จึงจะเปิดไม่ได้ที่ปลายทาง`,
      attachments_unsupported: (n) => `เซิร์ฟเวอร์นี้ไม่รับไฟล์แนบ ไฟล์ที่ลิงก์ไว้ ${count(n)} ไฟล์จึงไม่ได้ไปด้วย`,
      attachment_too_large: (path, size, limit) => `${path} มีขนาด ${size} เกินขีดจำกัดต่อไฟล์ของเซิร์ฟเวอร์นี้ (${limit}) จึงไม่ได้ไปด้วย`,
      attachments_stay_in_workspace: (n) => `ไฟล์ที่ลิงก์ไว้ ${count(n)} ไฟล์ยังอยู่ในเวิร์กสเปซ การโอนย้ายจากเวิร์กสเปซมาที่ Private Space นำมาเฉพาะหน้า`,
      quota_near: (limit, current, adding) => `หลังจากนี้เวิร์กสเปซจะมี ${count(current + adding)} หน้า จากที่รับได้สูงสุด ${count(limit)} หน้า`,
    },

    cancel: "ยกเลิก",
    startCopy: "คัดลอก",
    startMove: "ย้าย",
    close: "ปิด",
    retry: "ลองอีกครั้ง",
    stop: "หยุดและย้อนกลับ",
    dismiss: "ซ่อน",
    openResult: "เปิด",

    working: "กำลังโอนย้าย…",
    states: {
      plan: "กำลังวางแผน",
      validate: "กำลังตรวจสิทธิ์และข้อจำกัด",
      stage: "กำลังเตรียมที่ปลายทาง",
      transfer: "กำลังส่ง",
      verify: "กำลังตรวจสอบ",
      commit_destination: "กำลังบันทึกที่ปลายทาง",
      finalize_source: "กำลังลบต้นฉบับ",
      done: "เสร็จแล้ว",
      destination_committed_source_cleanup_pending: "เสร็จแล้ว แต่ยังเก็บต้นฉบับไว้",
      failed: "ไม่ได้โอนย้าย",
      aborted: "หยุดแล้ว",
    },
    progressLabel: "ความคืบหน้าของการโอนย้าย",

    resultDone: (mode, n, where) => `${mode === "copy" ? "คัดลอก" : "ย้าย"} ${count(n)} หน้าไปยัง ${where} แล้ว ทุกหน้าได้รับการตรวจสอบที่ปลายทางแล้ว`,
    resultPending: (moved, kept, where) =>
      `ตอนนี้ ${count(moved)} หน้าอยู่ใน ${where} แล้ว แต่การย้ายยังไม่เสร็จ: เก็บต้นฉบับไว้ ${count(kept)} หน้า เพราะมีการแก้ไขหลังจากเริ่มโอนย้าย ไม่มีอะไรหาย ลองเทียบทั้งสองฉบับ แล้วลบฉบับที่ไม่ต้องการ`,
    resultFailed: (detail) => `ไม่มีอะไรถูกโอนย้าย และต้นฉบับไม่ได้เปลี่ยนแปลง ${detail}`,
    resultAborted: "หยุดและย้อนกลับการโอนย้ายแล้ว ปลายทางไม่มีอะไรเปลี่ยน และต้นฉบับไม่ได้เปลี่ยนแปลง",
    resultInterrupted: (detail) => `การโอนย้ายถูกขัดจังหวะ: ${detail} ต้นฉบับของคุณปลอดภัย ลองอีกครั้ง หรือหยุดและย้อนกลับ`,
    keptItems: "ต้นฉบับที่เก็บไว้",
    keptReason: {
      source_changed: "ถูกแก้ไขหลังเริ่มโอนย้าย",
      source_moved: "ถูกย้ายที่หลังเริ่มโอนย้าย",
      revision_conflict: "ถูกแก้ไขในเวิร์กสเปซหลังเริ่มโอนย้าย",
      hash_mismatch: "ตรวจสอบที่ปลายทางไม่ผ่าน",
      kept_with_others: "เก็บไว้เพราะมีหน้าอื่นในการย้ายนี้ที่ตรวจสอบไม่ผ่าน", // REVIEW
    },
    keptOther: "เก็บไว้เพื่อความปลอดภัย",
    conflictCopies: (n) => `มี ${count(n)} หน้าที่อยู่ที่นี่แล้วและมีการแก้ไขอื่น จึงบันทึกไว้ข้างต้นฉบับเป็นสำเนาที่ขัดแย้ง`,
    privateSpace: "Private Space ของคุณ",

    recoveredTitle: "การโอนย้ายที่ยังไม่เสร็จ",
    recoveredCompleted: (n) => `ทำการโอนย้าย ${count(n)} รายการที่ถูกขัดจังหวะเมื่อปิด Thoth ครั้งก่อนให้เสร็จแล้ว`,
    recoveredRolledBack: (n) => `ย้อนกลับการโอนย้าย ${count(n)} รายการที่ถูกขัดจังหวะก่อนบันทึกที่ปลายทางแล้ว ต้นฉบับไม่ได้เปลี่ยนแปลง`,
    recoveredWaiting: (n) => `ยังจัดการการโอนย้าย ${count(n)} รายการไม่ได้ เพราะติดต่อเซิร์ฟเวอร์ไม่ได้ Thoth จะลองใหม่ครั้งหน้า`,
    pendingList: "การย้ายที่ยังเก็บต้นฉบับไว้",
    pendingItem: (n, where) => `เก็บต้นฉบับไว้ ${count(n)} หน้า · ${where}`,
  },
  /** ส่งความคิดเห็น (ADR-0033) */
  feedback: {
    title: "ส่งความคิดเห็น", // REVIEW
    open: "ส่งความคิดเห็น…", // REVIEW
    intro: "บอกเราเกี่ยวกับปัญหา ไอเดีย หรือคำถาม", // REVIEW
    kind: "เรื่องอะไร", // REVIEW
    kinds: { problem: "ปัญหา", idea: "ไอเดีย", question: "คำถาม" },
    message: "ข้อความของคุณ",
    messageHint: (max: number) => `ไม่เกิน ${max.toLocaleString()} ตัวอักษร`,
    email: "อีเมลของคุณ (ไม่บังคับ)",
    emailHint: "ใส่เฉพาะเมื่อต้องการคำตอบ", // REVIEW
    include: "แนบเวอร์ชันของแอปและระบบ", // REVIEW
    includeHint: "สิ่งที่จะแนบไปมีเพียงเท่านี้:", // REVIEW
    privacy: "จะส่งเฉพาะสิ่งที่คุณพิมพ์ที่นี่ และรายละเอียดด้านบนหากคุณเปิดไว้ ไม่มีการส่งหน้า ชื่อหน้า หรือชื่อไฟล์ของคุณ", // REVIEW
    privacyLog: "จะส่งเฉพาะข้อความของคุณ รายละเอียดด้านบนหากคุณเปิดไว้ และรายงานของแอปที่แสดงด้านบนหากคุณเลือกส่ง ไม่มีการส่งเนื้อหาส่วนตัวของคุณ",
    includeLog: "แนบรายงานล่าสุดของแอป", // REVIEW
    logHint: "นี่คือทั้งหมดที่จะส่งไป ตำแหน่งไฟล์ ลิงก์ และอีเมลถูกลบออกแล้ว โปรดตรวจดูว่าไม่มีสิ่งส่วนตัวหลงเหลืออยู่", // REVIEW
    logLoading: "กำลังอ่านรายงานของแอป…", // REVIEW
    noLog: "ยังไม่มีรายงาน", // REVIEW
    logFailed: "อ่านรายงานของแอปไม่ได้ คุณยังส่งข้อความได้โดยไม่ส่งรายงาน",
    logRefused: "เซิร์ฟเวอร์นี้ยังไม่รองรับ เอาเครื่องหมายออกจาก “แนบรายงานล่าสุดของแอป” แล้วส่งอีกครั้ง",
    sendingTo: (server: string) => `ส่งไปที่ ${server}`,
    send: "ส่ง",
    sending: "กำลังส่ง…",
    cancel: "ยกเลิก",
    close: "ปิด",
    sent: "ขอบคุณ ส่งข้อความของคุณแล้ว",
    errors: {
      kind: "เลือกว่าเป็นเรื่องอะไร", // REVIEW
      message: "เขียนข้อความ",
      messageLong: (max: number) => `ไม่เกิน ${max.toLocaleString()} ตัวอักษร`,
      email: "ตรวจสอบอีเมล หรือเว้นว่างไว้", // REVIEW
    },
    busy: "ส่งข้อความมากเกินไปในตอนนี้ รอสักครู่ หรือเขียนถึงเราทางอีเมล", // REVIEW
    failed: (reason: string) => `ส่งไม่สำเร็จ: ${reason}`,
    looking: "กำลังหาที่ส่ง…", // REVIEW
    noServer: "ตอนนี้ยังไม่มีเซิร์ฟเวอร์ที่รับความคิดเห็นได้ เพิ่มเซิร์ฟเวอร์ทดลองใน การตั้งค่า → เซิร์ฟเวอร์ หรือเขียนถึงเราทางอีเมล", // REVIEW
    orEmail: "หรือเขียนถึงเราทางอีเมล", // REVIEW
    copyEmail: "คัดลอกที่อยู่",
    copied: "คัดลอกแล้ว",
  },

  web: {
    loading: "กำลังโหลด…",
    signInTitle: "เข้าสู่ระบบ Thoth",
    signInLead: "เขียนและแชร์หน้าต่าง ๆ ในเวิร์กสเปซบนเซิร์ฟเวอร์ทดลองของ Thoth",
    signInWith: (provider) => `เข้าสู่ระบบด้วย ${provider}`,
    signingIn: "กำลังเข้าสู่ระบบ…",
    noProviders: "เซิร์ฟเวอร์นี้ไม่เปิดให้เข้าสู่ระบบจากเบราว์เซอร์",
    signInFailed: {
      access_denied: "การเข้าสู่ระบบถูกยกเลิก หรือตอนนี้เซิร์ฟเวอร์ยังไม่รับบัญชีใหม่",
      state: "การเข้าสู่ระบบนี้ไม่ได้เริ่มจากหน้านี้ หรือใช้เวลานานเกินไป ลองใหม่อีกครั้ง",
      exchange: "เซิร์ฟเวอร์ไม่ยอมรับการเข้าสู่ระบบครั้งนี้ ลองใหม่อีกครั้ง",
      generic: "เข้าสู่ระบบไม่สำเร็จ ลองใหม่อีกครั้ง",
    },
    unreachable: "ติดต่อเซิร์ฟเวอร์ Thoth ไม่ได้ ตรวจดูการเชื่อมต่อแล้วลองใหม่",
    tryAgain: "ลองอีกครั้ง",
    signOut: "ออกจากระบบ",
    privacy: "ความเป็นส่วนตัว",
    cookieSettings: "ตั้งค่าคุกกี้",
    knownAs: " หรือ",
    signingOut: "กำลังออกจากระบบ…",
    signedInAs: (name) => `เข้าสู่ระบบในชื่อ ${name}`,
    caution: "เซิร์ฟเวอร์ทดลองใช้ฟรี มีข้อจำกัดการใช้งาน บัญชีที่ไม่ได้ใช้ 90 วันจะถูกลบ และอาจมีการล้างข้อมูลทั้งหมด จึงควรเก็บสำเนาของงานสำคัญไว้เสมอ",
    limitsTitle: "ข้อจำกัดของเซิร์ฟเวอร์นี้:",
    workspaces: "เวิร์กสเปซ",
    noWorkspaces: "คุณยังไม่ได้อยู่ในเวิร์กสเปซใดเลย",
    search: "ค้นหา",
    searchLabel: (workspace) => `ค้นหาใน ${workspace}`,
    searchPlaceholder: "ค้นหาหน้า",
    searchNone: "ไม่พบหน้าที่ตรงกัน",
    searchHint: "พิมพ์เพื่อค้นหาในเวิร์กสเปซนี้",
    language: "ภาษา",
    sessionEnded: "คุณออกจากระบบแล้ว การเข้าสู่ระบบอีกครั้งจะออกจากหน้านี้ หากมีข้อความที่ยังไม่ได้บันทึก ให้คัดลอกเก็บไว้ก่อน",
    signInAgain: "เข้าสู่ระบบอีกครั้ง",
    sidebar: "แถบด้านข้าง",
    pages: "หน้า",
    settingsView: {
      title: "การตั้งค่า",
      account: "บัญชี",
      appearance: "หน้าตา",
      themeHint: "สว่าง มืด หรือตามระบบของคุณ",
      languageHint: "ภาษาของเมนูและป้ายต่าง ๆ",
      keyboard: "แป้นพิมพ์",
      keyboardNote: "ทุกคำสั่งใช้ได้ด้วยแป้นพิมพ์ เบราว์เซอร์เก็บบางปุ่มไว้ใช้เอง เวอร์ชันเว็บจึงใช้ปุ่มอื่นแทน และรายการจะบอกไว้",
      showShortcuts: "แสดงปุ่มลัด",
      feedback: "ความช่วยเหลือและความคิดเห็น", // REVIEW
      feedbackNote: "เจอปัญหา มีไอเดีย หรือมีคำถาม ส่งถึงทีมของเซิร์ฟเวอร์นี้ได้ จะส่งเฉพาะสิ่งที่คุณพิมพ์ และรายละเอียดของเบราว์เซอร์หากคุณเปิดไว้", // REVIEW
    },
  },
  board: {
    title: "บอร์ด", // REVIEW
    overview: "ภาพรวม", // REVIEW
    newBoard: "บอร์ดใหม่", // REVIEW
    newBoardName: "ชื่อบอร์ด", // REVIEW
    newBoardPlaceholder: "งานวิจัย OCR", // REVIEW
    addNote: "เพิ่มโน้ต", // REVIEW
    linkTo: "ลิงก์ไปยัง…", // REVIEW
    pin: "ปักลงบอร์ด", // REVIEW
    unpin: "เอาออกจากบอร์ด", // REVIEW
    removed: (title) => `เอา “${title}” ออกจากบอร์ดแล้ว หน้านี้ยังอยู่`, // REVIEW
    hint: (link) => (link ? "ลากโน้ตเพื่อย้าย ลากหมุดไปวางบนโน้ตอื่นเพื่อลิงก์กัน" : "ลากโน้ตเพื่อย้าย"), // REVIEW
    open: "เปิด", // REVIEW
    openNewTab: "เปิดในแท็บใหม่", // REVIEW
    reveal: "แสดงในแถบด้านข้าง", // REVIEW
    listView: "มุมมองรายการ", // REVIEW
    zoom: "ซูม", // REVIEW
    zoomIn: "ซูมเข้า", // REVIEW
    zoomOut: "ซูมออก", // REVIEW
    zoomFit: "ซูมให้พอดี", // REVIEW
    zoomPercent: (percent) => `${percent}%`,
    allTags: "ทุกแท็ก", // REVIEW
    allFolders: "ทุกโฟลเดอร์", // REVIEW
    missing: "ไม่พบโน้ตนี้", // REVIEW
    suggested: "แนะนำ", // REVIEW
    empty: "ยังไม่มีโน้ต เพิ่มโน้ตเพื่อเริ่มบอร์ดนี้", // REVIEW
    emptyOverview: "ยังไม่มีหน้า", // REVIEW
    instructions: "กด Tab เพื่อไปยังโน้ตถัดไป Space เพื่อเลือกโน้ต Escape เพื่อยกเลิกการเลือก Enter เพื่อเปิด ปุ่มลูกศรเลื่อนโน้ตที่เลือก กด Shift ค้างเพื่อเลื่อนทีละมาก เลือกโน้ตจาง ๆ ที่แนะนำเพื่อปักลงบอร์ด ปุ่มเมนูหรือ Shift+F10 แสดงคำสั่งเพิ่ม บวก ลบ และ 0 ใช้ซูม", // REVIEW
    noteLabel: (title, excerpt, tags, links, state) =>
      state === "missing" ? `${title}, ไม่พบโน้ตนี้` : [title, ...(excerpt ? [excerpt] : []), ...(tags.length ? [tags.map((t) => `#${t}`).join(" ")] : []), `ลิงก์ ${count(links)} รายการ`, ...(state === "suggested" ? ["แนะนำ"] : [])].join(", "), // REVIEW
    menu: (title) => `โน้ต: ${title}`, // REVIEW
    linksOf: (title) => `ลิงก์ของ ${title}`, // REVIEW
    linked: "ลิงก์แล้ว", // REVIEW
    linkChanged: "หน้านี้เปลี่ยนไปแล้ว จึงไม่ได้เขียนอะไรลงไป", // REVIEW
    linkGone: "ไม่พบหน้านั้นแล้ว", // REVIEW
    undoLinkEdited: "บรรทัดลิงก์ถูกแก้ไขแล้ว จึงไม่ได้เอาออก", // REVIEW
    linkToTitle: (title) => `ลิงก์ ${title} ไปยัง…`, // REVIEW
    linkFilter: "ค้นหาโน้ตบนบอร์ดนี้", // REVIEW
    linkNone: "ไม่มีโน้ตอื่นที่ตรงกัน", // REVIEW
    linkFailed: "เพิ่มลิงก์ไม่สำเร็จ", // REVIEW
    nothingToLink: "ไม่มีโน้ตให้ลิงก์ตรงนี้",
    filterOff: "ปิดตัวกรองแล้ว เพื่อให้เห็นโน้ตใหม่",
    switcher: "บอร์ด", // REVIEW
    filterTag: "แท็ก", // REVIEW
    filterFolder: "โฟลเดอร์", // REVIEW
    searchTags: "ค้นหาแท็ก", // REVIEW
    searchFolders: "ค้นหาโฟลเดอร์", // REVIEW
    noMatch: "ไม่พบรายการที่ตรงกัน", // REVIEW
    create: "สร้าง", // REVIEW
    cancel: "ยกเลิก", // REVIEW
    addNoteFilter: "ค้นหาหน้า", // REVIEW
    addNoteNone: "ไม่มีหน้าที่ตรงกัน", // REVIEW
    gone: "ไม่พบบอร์ดนี้แล้ว อาจถูกย้ายหรือลบไป", // REVIEW
    invalid: "อ่านบอร์ดนี้ไม่ได้ Thoth จึงไม่แตะต้องไฟล์นี้", // REVIEW
    saveFailed: "บันทึกบอร์ดไม่สำเร็จ จึงอ่านบอร์ดใหม่อีกครั้ง", // REVIEW
    fromPage: "สร้างบอร์ดจากหน้านี้", // REVIEW
    openCommand: "เปิดบอร์ด", // REVIEW
    addNoteList: "หน้าที่ยังไม่อยู่บนบอร์ดนี้", // REVIEW
    deleteBoard: (trash) => `บอร์ดนี้จะย้ายไปที่${trash} หน้าบนบอร์ดยังอยู่ครบ คุณนำบอร์ดกลับมาจากที่นั่นได้`, // REVIEW
    alsoOnBoard: "สิ่งอื่นบนบอร์ดนี้", // REVIEW
    sky: {
      views: "มุมมองภาพรวม",
      sky: "ท้องฟ้า",
      notes: "โน้ต",
      list: "รายการ",
      instructions:
        "แต่ละหน้าคือดาวหนึ่งดวง หน้าที่แก้ไขล่าสุดอยู่ใกล้ดวงจันทร์ และแต่ละโฟลเดอร์คือกลุ่มดาว กด Tab เพื่อไปที่ดาว ใช้ปุ่มลูกศรเลื่อนไปยังดาวดวงอื่น Space หรือคลิกเพื่อเลือก Enter หรือคลิกอีกครั้งเพื่อเปิด Cmd หรือ Ctrl+Enter เพื่อเปิดในแท็บใหม่ Escape เพื่อยกเลิกการเลือก กด / เพื่อค้นหา บวกและลบใช้ซูม 0 แสดงทั้งหมด มุมมองรายการแสดงทุกหน้า",
      search: "ค้นหาหน้า",
      searchPlaceholder: "ค้นหาหน้า (/)",
      results: "หน้าที่พบ",
      noMatch: "ไม่มีหน้าที่ตรงกัน",
      levels: "ระดับการซูม",
      level: { sky: "ทั้งท้องฟ้า", stars: "ดวงดาว", scrolls: "แผ่นศิลา" },
      rings: { today: "วันนี้", week: "สัปดาห์ก่อน", month: "เดือนก่อน", quarter: "สามเดือนก่อน", year: "ปีก่อน", older: "เก่ากว่านั้น" },
      phases: ["จันทร์ดับ", "ข้างขึ้นเสี้ยว", "ข้างขึ้นครึ่งดวง", "ข้างขึ้นค่อนดวง", "จันทร์เต็มดวง", "ข้างแรมค่อนดวง", "ข้างแรมครึ่งดวง", "ข้างแรมเสี้ยว"],
      moonDay: (age, waxing) => (waxing ? `ขึ้น ${Math.floor(age) + 1} ค่ำ` : `แรม ${Math.min(15, Math.floor(age - 14.765) + 1)} ค่ำ`),
      pages: (n) => `${count(n)} หน้า`,
      links: (n) => `ลิงก์ ${count(n)} รายการ`,
      top: "ระดับบนสุด",
      ago: (unit, n) => (unit === "today" ? "วันนี้" : unit === "yesterday" ? "เมื่อวาน" : `${count(n)} ${unit === "days" ? "วัน" : unit === "months" ? "เดือน" : "ปี"}ก่อน`),
      edited: (ago) => `แก้ไข ${ago}`,
      starLabel: (title, excerpt, tags, links, ago) =>
        [title, ...(excerpt ? [excerpt] : []), ...(tags.length ? [tags.map((t) => `#${t}`).join(" ")] : []), `ลิงก์ ${count(links)} รายการ`, `แก้ไข ${ago}`].join(", "),
      linkedWith: "ลิงก์กับ",
      andMore: (n) => `และอีก ${count(n)} รายการ`,
      cardHint: "คลิกอีกครั้งหรือกด Enter เพื่อเปิด",
      open: "เปิด",
      folderHint: "คลิกเพื่อบินไปที่นั่น",
      mostLinked: "ลิงก์มากที่สุด",
      legend: "วันนี้อยู่ที่ดวงจันทร์ ดาวยิ่งอยู่ไกล ก็ยิ่งนานแล้วที่คุณไม่ได้แตะหน้านั้น",
      capped: (buttons, inView) => `มี ${count(inView)} หน้าและความจำในมุมมองนี้ มีปุ่ม ${count(buttons)} รายการ เริ่มจากที่ลิงก์มากที่สุด ค้นหาหรือมุมมองรายการเข้าถึงได้ทุกหน้า`,
      selected: (title) => `เลือก ${title} แล้ว กด Enter หรือคลิกอีกครั้งเพื่อเปิด`,
      gone: (title) => `${title} ไม่อยู่แล้ว จึงไม่ได้เปิด`,
      filterDate: "แก้ไขเมื่อ",
      date: { any: "ทุกช่วงเวลา", today: "แก้ไขวันนี้", week: "สัปดาห์นี้", month: "เดือนนี้", year: "ปีนี้", older: "เก่ากว่าหนึ่งปี" },
      emptyFiltered: "ไม่มีหน้าที่ตรงกับตัวกรอง",
    },
    memory: {
      kind: { profile: "โปรไฟล์", preference: "ความชอบ", work: "งาน", people: "คน", reference: "อ้างอิง", note: "โน้ต" }, // REVIEW
      cardLabel: (kind, title, agent, days, stale, past) =>
        [`ความจำประเภท ${kind}: ${title}`, `จาก ${agent}`, days < 1 ? "วันนี้" : `${count(days)} วันก่อน`, ...(past === "replaced" ? ["ถูกแทนที่"] : past === "ended" ? ["สิ้นสุดแล้ว"] : stale ? ["เกินเวลาที่ควรตรวจแล้ว"] : [])].join(", "),
      stated: "บอกเอง", // REVIEW
      check: "ควรตรวจ", // REVIEW
      replaced: "ถูกแทนที่", // REVIEW
      ended: "สิ้นสุดแล้ว",
      mentions: (memory, page) => `${memory} พูดถึง ${page} แต่ยังไม่ได้ลิงก์`, // REVIEW
      link: "ลิงก์", // REVIEW
      linkMention: (page) => `ลิงก์ ${page}`, // REVIEW
      badge: (agent, n) => `${agent}, ความจำ ${count(n)} รายการ`, // REVIEW
      others: "อื่น ๆ", // REVIEW
      showAgent: (agent) => `แสดงเฉพาะความจำจาก ${agent}`, // REVIEW
      allAgents: "ทุกเอเจนต์", // REVIEW
      area: (area, n) => `${area} · ความจำ ${count(n)} รายการ`, // REVIEW
      turnIntoPage: "ทำเป็นหน้า", // REVIEW
      turnIntoPageOf: (area) => `ทำเป็นหน้า: ${area}`, // REVIEW
      group: "ความจำ", // REVIEW
      groupOf: (kind) => `ความจำประเภท ${kind}`, // REVIEW
      mentionsOf: (title) => `หน้าที่ ${title} พูดถึง`, // REVIEW
      saved: (agent, title) => `${agent} บันทึกความจำ: ${title}`, // REVIEW
      savedMany: (n) => `เอเจนต์บันทึกความจำ ${count(n)} รายการ`, // REVIEW
      updated: (agent, title) => `${agent} อัปเดตความจำ: ${title}`, // REVIEW
      forgot: (agent, title) => `${agent} ลืมความจำ: ${title}`, // REVIEW
      undo: "เลิกทำ", // REVIEW
      undone: (title) => `เลิกทำแล้ว: ${title} อยู่ในถังขยะ`, // REVIEW
      undoFailed: (message) => `เลิกทำไม่ได้: ${message}`, // REVIEW
      mentionGone: "ความจำนี้ไม่ได้พูดถึงแล้ว จึงไม่ได้เขียนอะไร", // REVIEW
      inMyWords: "ในแบบของฉัน", // REVIEW
      fromMemories: "จากความจำ", // REVIEW
      turnedIntoPage: (page) => `สร้าง ${page} แล้ว เขียนด้วยคำของคุณเองได้เลย`, // REVIEW
      turnFailed: (message) => `สร้างหน้าไม่ได้: ${message}`, // REVIEW
    },
  },
  templates: {
    title: "เลือกแม่แบบ",
    filter: "ค้นหาแม่แบบ",
    yours: "แม่แบบของคุณ",
    starters: "แม่แบบเริ่มต้นของ Thoth",
    hide: "ซ่อนแม่แบบเริ่มต้น",
    show: "แสดงแม่แบบเริ่มต้นของ Thoth",
    edit: (name) => `แก้ไข ${name}`,
    none: "ไม่พบแม่แบบที่ตรงกัน",
    empty: "ยังไม่มีแม่แบบ เพิ่มหน้าในโฟลเดอร์ Templates หรือแสดงแม่แบบเริ่มต้นของ Thoth",
    use: (name) => `ใช้ ${name}`, // REVIEW
    keys: "↑ ↓ เลือกแม่แบบ · Enter ใช้ · Esc ปิด", // REVIEW
  },
  gettingReady: {
    progress: (pages, percent) => `กำลังเตรียมหน้าของคุณ ${pages.toLocaleString()} หน้า… ${percent}%`, // REVIEW
    waiting: "กำลังเตรียมหน้าของคุณ…", // REVIEW
    busy: "Thoth กำลังเตรียมหน้าของคุณ อีกสักครู่จะใช้ได้", // REVIEW
  },
};
