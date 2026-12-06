---
kind: reference
title: "Quill search finds Thai by substring"
source: Claude Code
created: 2026-04-04T10:00:00+07:00
updated: 2026-04-04T10:00:00+07:00
updated_by: Claude Code
topic: notes-app/search
tags: [notes-app, search, thai]
certainty: stated
---
Quill's search uses SQLite FTS5 with a trigram table, so Thai text, which has no spaces, is found by substring.
