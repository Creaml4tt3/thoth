---
kind: preference
title: "Electron security settings"
source: Claude Code
created: 2026-04-09T10:00:00+07:00
updated: 2026-04-09T10:00:00+07:00
updated_by: Claude Code
topic: notes-app/electron-security
tags: [notes-app, safety]
certainty: stated
---
Keep contextIsolation on and nodeIntegration off in every Quill window. Remote content never gets the preload bridge.
