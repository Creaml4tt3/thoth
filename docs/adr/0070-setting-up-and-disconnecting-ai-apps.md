# ADR-0070: Setting up and disconnecting AI apps

- **Status:** Accepted. The owner approved the scope on 2026-12-26
  (`docs/superpowers/specs/2026-12-26-0.21.0-ready-in-a-minute-design.md`); the details are this ADR's.
- **Date:** 2026-12-28
- **Deciders:** project owner (the screen after the first Private Space, Disconnect, `thoth connect`, the wiki skill); the
  details are this ADR's.
- **Refines:** ADR-0052 rule 10 (the setup cards become one list), ADR-0064 (an eleventh command), ADR-0058 (Thoth's own
  skills), ADR-0021 (an app is still allowed only by its own first request).

## Context

A new person had to find Settings → Connected apps, switch it on, tick the Private Space, set up each app and add the
instructions, each on its own. Most never got that far. And there was no way back: taking Thoth out of an app meant
editing its settings by hand.

## Decision

1. **One list of AI apps, one press each.** The same list shows after the person's very first Private Space and in
   Settings → Connected apps, and Home has at most one card that leads to it. **Set up** switches Connected apps on, shares
   this Private Space, adds the Thoth entry, the memory instructions (Claude Code, Codex) and the skills. Each part can be
   repeated safely, so Try again is the whole press again. Codex and ChatGPT are one row: they read the same file.
2. **Setting up never allows an app.** The app's first request still asks (ADR-0021 rule 2), in its row or on the card.
3. **"What changes" names every file before anything is written,** and says which get a backup.
4. **Thoth's own skill pages are written without a review.** They come with the app and go in when the person shares a
   Private Space or presses Set up, as "What changes" says. A page the person changed is never replaced, and one they
   deleted does not come back. Skills from agents stay proposals (ADR-0052 rule 7).
5. **Disconnect takes out only what Thoth added.**
   - In a file Thoth edits itself, the backup goes back byte for byte when adding Thoth's entry to it gives the file there
     now. Otherwise only Thoth's lines go; an older entry that Update replaced does not come back. Claude Code's own
     `claude` command adds and removes its entry.
     No file is deleted; one that held only Thoth's lines is left empty (`{}` for JSON).
   - There is no record of what was written, which could go stale: when adding Thoth to the backup gives the file there
     now, the backup is what to put back.
   - The app is forgotten, so it has to ask again. One that was denied stays denied.
   - Skill links go once neither Claude Code nor Codex is set up. Pages, memories, proposals and sharing stay.
   - One part that fails does not stop the others.
6. **What a person changed by hand is never replaced or removed.** The host tells apart this Thoth's entry, exactly what
   another copy of Thoth writes (which Update replaces), and everything else, which is the person's.
7. **A settings file is read again just before it is written,** so what the app wrote meanwhile stays. A read-only file is
   left alone. A backup has its file's permissions.
8. **Codex's `config.toml` is edited as text and checked as TOML.** The edit keeps comments and layout. Then the whole file is
   parsed before and after, and written only when nothing but the `thoth` server means something else. A form the edit does
   not expect is refused, never guessed. This makes `toml`, which Tauri's build already used, a direct dependency.
9. **What `claude` prints is never shown.** Claude Code's settings can hold keys. The person gets the command to run instead.
10. **`thoth connect [app]`** calls the same host code, also with Thoth closed. It names the files, asks `[y/N]`, and changes
    nothing without a terminal to ask in. There is no `--yes`. It never shares a Private Space or allows an app.
11. **`thoth-build-wiki`** is a skill like `thoth-import-memories`: only instructions. Every page it makes is a proposal, at
    most 20 at a time. It has no rights of its own.

## Consequences

- Positive: a new person gets from opening Thoth to an answer from their notes without opening Settings, and can go back.
- Negative: in a few very unusual Codex settings files, Set up or Disconnect refuses, and the person edits the file.
- Negative: Thoth matches an app to its row by the name it gives when it connects. Until a name has been seen from the real
  app, its row stays at "Added" and the app shows under Apps by its own name.
- Negative: an agent with a shell could answer `thoth connect`'s question. It could also edit those files itself; what
  protects the notes is that sharing and Allow happen only in the app.

## Alternatives considered

- **Tick several apps, then one Connect button.** One failure among several is hard to show.
- **Each app's own installer or marketplace.** Different for each, and a clean removal could not be promised.
- **Replace the whole Codex file from parsed TOML.** It would lose the person's comments and layout.
- **`thoth disconnect`.** Left out until someone needs it: Settings does it.
