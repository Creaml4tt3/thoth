---
kind: reference
title: "What to do when the Mac runs out of disk space during a build, which folders are safe to delete and which ones must never be touched because they hold the notes app data"
source: Claude Code
created: 2026-08-21T10:00:00+07:00
updated: 2026-08-21T10:00:00+07:00
updated_by: Claude Code
topic: tools/disk-space
tags: [tools]
certainty: stated
---
Safe to delete: ~/Library/Caches, node_modules in old projects, Xcode DerivedData. Never delete ~/Library/Application Support/Quill.
