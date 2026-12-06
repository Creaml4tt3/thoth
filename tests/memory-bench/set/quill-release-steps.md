---
kind: work
title: "Quill release steps"
source: Claude Code
created: 2026-09-10T10:00:00+07:00
updated: 2026-09-10T10:00:00+07:00
updated_by: Claude Code
topic: notes-app/release
tags: [notes-app, release]
certainty: stated
---
To release Quill: bump the version in package.json, update CHANGELOG.md and CHANGELOG.th.md, run pnpm build:release, notarize the macOS build, tag vX.Y.Z and upload the installers to GitHub Releases. Then post in Discord #announcements. Details: [[quill-notarization]].
