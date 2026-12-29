# ADR-0071: Approve all changes from one app

- **Status:** Accepted (owner, 2026-12-30: "add new feature to have setting for Approve all for each agents"; "notifications
  don't work"). The details are this ADR's.
- **Date:** 2026-12-30
- **Deciders:** project owner (the setting, per app); the exceptions and the flow were decided while implementing it.
- **Amends:** ADR-0048 rule 4 ("There is no mode that applies without review"), ADR-0045 (which had rejected an "apply
  directly" mode for trusted apps), ADR-0018 (what gets a system notification).

## Context

Every change from a connected app waited for the user's Apply. Someone who works in their agent's app all day has to go to
Thoth for each one. They also did not hear about it: a question or a proposal showed only on a card and under the bell, so
nothing appeared outside Thoth's window, which is where the user is at that moment.

## Decision

1. **"Approve all changes", per app, off by default.** Settings → Connected apps shows it under "May propose changes", only
   while that is on. Turning it on asks first and says what it means; turning it off acts at once. It ends with the
   permission it belongs to: turning off "May propose changes", revoking or removing the app turns it off too.
2. **A proposal is still made, then applied by a window.** The host keeps it, asks a window of that Private Space to apply
   it (`apply_proposal`) with the same compare-and-swap as Apply, and answers the app `status: "applied"`. While that runs
   it is not listed, so nobody is asked about it. Right before writing, the window asks the host whether it still may: not
   after the wait is over, or once the user turned off the switch, the app or Connected apps.
3. **What still waits for review:**
   - `Skills/`: a skill is instructions for every agent (ADR-0052 rule 7);
   - the memory folder (`Memory` until one is recorded), while the user has memories from that app wait for review (ADR-0052 rule 5);
   - a page that changed after the app read it. The window saves what the user is typing first, so a page they are writing
     in counts as changed. When they write in another window on the same page, that window asks which version to keep, as
     for any change made elsewhere;
   - anything the window could not apply or answer in time, and proposals that already waited when the switch went on.
4. **The user can see and take back what was written.** The bell lists the pages per app, in the list only, as for
   memories. Page history says the app wrote it and keeps the text from before (ADR-0059).
5. **What waits on a card gets a system notification** (ADR-0018 rule 3: only in the background, only while system
   notifications are on): an app's question to read, to propose changes or which memory folder to use, and proposed
   changes. It waits for the user, so it has no switch of its own. It is not added to the list, where the card already
   counts. One window shows it when several are open, and an app's further proposals tell again after a minute at the
   earliest while its earlier ones still wait.

## Security model

- Apps name themselves (ADR-0021). With the switch on, any program of this user that gives that name can change pages in
  the shared Private Spaces without a review. Such a program can already write those files directly; the question before
  the switch goes on says this. Limits, path checks and the request log are as for every proposal.
- An app cannot turn the switch on: only a window can, through `mcp.mayPropose`.
- Notes an agent reads may hold instructions that mislead it. Reviewing each change was the guard against that, and this
  switch gives it up for one app; skills stay reviewed so that such a change cannot become an instruction for all agents.

## Alternatives considered

- **One switch for every app.** Rejected: the owner asked for it per agent, and trust differs per app.
- **Let the host write the file.** Rejected: every write goes through the window's Vault (ADR-0008), which also keeps an
  open editor right.
- **An Undo on each applied change.** Not now: page history restores any version.
- **The same for Thoth's own assistant.** Not part of this: its runs are reviewed as before (ADR-0007).
