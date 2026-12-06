---
kind: reference
title: "macOS notarization for Quill"
source: Claude Code
created: 2026-09-10T10:00:00+07:00
updated: 2026-09-10T10:00:00+07:00
updated_by: Claude Code
topic: notes-app/notarization
tags: [notes-app, macos]
certainty: stated
---
macOS builds must be notarized with xcrun notarytool using the keychain profile quill-notary. If it fails with 'invalid credentials', see [[apple-id-app-password]].
