# Second-brain methods, agent memory, and importing agents' memories into Thoth

Research note, 2026-11-24. The owner wants Thoth to be "a fast, reliable and smart second brain, more advanced than a
regular one" (`docs/superpowers/specs/2026-11-19-second-brain-roadmap.md:5`). Two questions: what the established
methods and agent-memory designs teach, with new methods proposed for Thoth (Part 1), and where each agent keeps its
memory and how it maps into Thoth (Part 2). The draft skill is in `2026-11-import-memories-SKILL.draft.md`.

**Labels.** "(source)" means a cited source says it. **"(my reasoning)"** marks my own judgement. When only secondary
sources exist, the citation says so.

## Summary (7 lines)

1. All the human methods (Luhmann, Forte, Ahrens, Matuschak, Milo, GTD, Bush) agree on one loop: capture fast, rewrite in your own words, link, then review and use. Notes only pay off when they are reworked and used, not when they are stored.
2. The cognitive evidence is strong for retrieval practice, spacing and generating in your own words. It is weak for highlighting and rereading. Studies on note-taking methods as such (Zettelkasten, PARA) do not exist; I found none.
3. Agent memory from Anthropic, OpenAI and the papers has converged on small typed facts, an always-loaded summary, and a background consolidation step that merges, updates and drops facts. The main ways it fails: retrieving the wrong memory, embellishing, staleness and unbounded growth.
4. Thoth already has the strongest base for human curation of agent memory: plain files, six kinds, stated/inferred, check ages, review for Team memory, and Undo. What it lacks is consolidation, links from memories to pages, and import.
5. Import is cheap and unblocks everything else. Claude Code and Codex keep memory as local Markdown an agent can read. ChatGPT, Claude.ai and Cursor need the user to export or paste.
6. Two Thoth gaps limit any import. `remember` cannot set a memory's original date, so an imported memory looks new and its check age restarts. It cannot set `source` either, which is always the calling app.
7. Most of the proposals below can ship as skills that run on the user's own agents, with no new app code. That fits ADR-0052 and the "Smart" phase's plan to use the user's own agent.

## Ranked recommendations

Ranked by value divided by cost. Each one is detailed in §1c.

| # | Proposal | Cost | Needs code? |
|---|---|---|---|
| 1 | **Ship `import-memories`** (Part 2), as a built-in skill served by Thoth | S | Small (serve one built-in skill); the skill itself is text |
| 2 | **Let `remember` keep provenance**: an optional original date and an "imported from" note, so imported memories keep their age | S | Yes: two optional fields in `remember` (ADR-0052 amendment) |
| 3 | **Link memories to pages**: agents write `[[Page]]` links in a memory's text, and recall shows backlinks | S | No for writing (instructions only); small to show in recall |
| 4 | **`tidy-memories` skill**: finds duplicates, contradictions and stale memories; asks the user; merges only with a yes | S–M | No at first (skill); later a "Needs a look" list in the Memories view |
| 5 | **Weekly review (coach) skill**: proposes a review section in the daily note (GTD's Reflect step) | S as a skill, M scheduled | No at first; scheduling is the Smart phase |
| 6 | **Promote memories to evergreen pages**: a cluster of memories on one topic becomes a proposed page the user rewrites | M | No (`propose_create_page`); a view later |
| 7 | **Inbox → page with the user's own one-line takeaway** | M | Yes, with the Capture phase |
| 8 | **Staleness by use**: "still true" confirms a memory and restarts its check age; recall prefers memories that are confirmed and used | M | Yes |
| 9 | **Opt-in retrieval practice** on pages the user marks for learning | M–L | Yes |
| 10 | **Trust levels per agent** | — | Defer: app names are self-reported (ADR-0052 `:33`), so trust cannot be enforced yet |

---

# Part 1a: Established methods, from their primary sources

## Luhmann's Zettelkasten

- **What it is (source):** about 90,000 slips, almost all handwritten and undated, in two largely separate
  collections (Niklas Luhmann-Archiv, https://niklas-luhmann-archiv.de/nachlass/zettelkasten). The finding aid gives
  ZK I as about 23,000 slips (1952–1961) and ZK II as about 67,000 slips (1961 to early 1997)
  (https://niklas-luhmann-archiv.de/assets/NL-Findbuch.pdf). A 2018 Bielefeld talk counts about 20,000 internal
  cross-references in ZK I and about 30,000 in ZK II, and a keyword register of about 1,250 entries for ZK I (J.
  Schmidt,
  https://www.uni-bielefeld.de/einrichtungen/bits/ueber-uns/knowledge-transfer/2018/2018-04-19_Vortrag_Das_Digitalisierungsprojekt_Luhmann-Zettelkasten.pdf).
  I took these figures from a search summary of those pages and did not open the PDFs.
- **Core idea, in his own words** ("Kommunikation mit Zettelkästen", 1981; English translation by Manfred Kuehn,
  https://luhmann.surge.sh/communicating-with-slip-boxes). The page gives no original publication details, so I could
  not confirm the 1981 venue from it.
  - **Fixed place, no topical order (§II):** "we decide against the systematic ordering in accordance with topics and
    sub-topics and choose instead a firm fixed place". Internal branching works like this: "A slip with number 57/12
    can then be continued with 57/13 … supplemented … by 57/12a".
  - **Links (§II.2):** "Since all papers have fixed numbers, you can add as many references to them as you may
    want." He also advises "recording back links in the slips that are being linked to".
  - **Keyword register (§II.3):** "we need a register of keywords that we constantly update."
  - **A partner that surprises (§I, §III):** "the partners can mutually surprise each other". The box is "an alter
    ego with who we can constantly communicate".
- **Problem it solves:** ideas outgrow any planned hierarchy. A fixed address plus links lets the collection grow in any
  direction, and lets one note sit in many contexts without being copied.
- **Where it fails:** Luhmann himself says it "needs a number of years in order to reach critical mass. Until then, it
  functions as a mere container" (§III). I found no empirical study of the method; the evidence is one exceptional user.
  **(my reasoning)** The cost is up front and the payoff is late, so most people stop before the payoff. Software can
  shorten that gap by doing the linking and indexing.

## Sönke Ahrens, *How to Take Smart Notes* (2017)

- **Core idea:** fleeting notes, literature notes and permanent notes, plus project notes. Fleeting notes "are there for
  capturing ideas quickly while you are busy doing something else" (p. 43). They are processed within a day or two,
  then thrown away. Permanent notes are written in "your own words" (pp. 23–24, 37). **Secondary:** these page
  references come from summaries (https://zettelkasten.de/posts/concepts-sohnke-ahrens-explained/,
  https://fortelabs.com/blog/how-to-take-smart-notes/), not from my reading of the book.
- **Problem it solves:** it turns Luhmann's practice into a daily routine for students and writers.
- **Where it fails:** the "within a day or two" processing step. **(my reasoning)** Fleeting notes pile up when the
  daily pass is skipped. Thoth's planned Inbox (`docs/superpowers/specs/2026-11-19-second-brain-roadmap.md:24`) will
  meet the same problem.

## Tiago Forte: Building a Second Brain, CODE, PARA, progressive summarization

- **Second brain (source):** "an external, centralized, digital repository for the things you learn". His premise is
  "our brains are for having ideas, not storing them". CODE stands for Capture, Organize, Distill, Express. He says
  "Think of your Second Brain not as a warehouse … but as a factory" (https://fortelabs.com/blog/basboverview/, updated
  2023-11-23).
- **PARA (source):** Projects are "short-term efforts … with a certain goal in mind". Areas "require ongoing
  attention". Resources are "topics you're interested in". Archives hold anything "no longer active". He organises "by
  actionability", not by subject: sorting by school-style subjects "makes zero sense in your post-academic career"
  (https://fortelabs.com/blog/para/, updated 2026-04-15).
- **Progressive summarization (source):** layer 0 is the source, layer 1 the capture, layer 2 bold, layer 3
  highlight, layer 4 a summary in your own words, and layer 5 a remix. The method is "opportunistic compression": add a
  layer "only … when I'm already reviewing the note anyway". The aim is "designing a product for … Future You"
  (https://fortelabs.com/blog/progressive-summarization-a-practical-technique-for-designing-discoverable-notes/).
- **Problem it solves:** knowledge that is never used. Actionability decides where a note lives.
- **Where it fails:**
  - Highlighting rates as "low utility" for *learning* (Dunlosky et al. 2013, *Psychological Science in the Public
    Interest* 14(1):4–58, doi:10.1177/1529100612453266). Forte's layers aim at *finding* notes, not learning, so this
    criticises only a misuse.
  - I found no study of PARA.
  - **(my reasoning)** PARA needs the user to move items as projects end. Without a review habit, Projects becomes a
    second Archive.

## Andy Matuschak: evergreen notes

- **Core idea (source):** notes "written and organized to evolve, contribute, and accumulate over time, across
  projects". They should be atomic, concept-oriented and densely linked; one should "prefer associative ontologies to
  hierarchical taxonomies" and "write notes for yourself by default"
  (https://notes.andymatuschak.org/Evergreen_notes).
- **Where it fails (his diagnosis):** "Most people use notes as a bucket for storage or scratch thoughts". Such notes
  "won't have added up to anything", and "Knowledge work should accrete"
  (https://notes.andymatuschak.org/Most_people_take_only_transient_notes).
- **Why it matters for Thoth (my reasoning):** agent memories are transient notes in this sense: many small facts that
  never accrete. Proposal 6 turns them into evergreen pages.

## Nick Milo: Linking Your Thinking, Maps of Content

- **Core idea:** at the "mental squeeze point", when unsorted notes overwhelm you, "gather links to all of the stuff
  you're worried about losing" into a Map of Content (MOC). MOCs are places "to develop ideas", not only indexes.
  **Partly secondary:** the quotes come from a search summary of his own page
  (https://www.linkingyourthinking.com/ideaverse/youre-already-doing-it-sort-of); the MOC page I tried returned 404.
- **Problem it solves:** structure appears when it is needed, bottom-up, not planned top-down.
- **Where it fails (my reasoning):** MOCs need upkeep, like any index. In Thoth, a memory topic or tag is already a
  cheap MOC for agent memories.

## GTD (David Allen)

- **Core idea (source):** Capture, Clarify ("Is it actionable?"), Organize, Reflect ("Review frequently") and Engage,
  using a "trusted system". The slogan is "Your mind is for having ideas, not holding them"
  (https://gettingthingsdone.com/what-is-gtd/). The Weekly Review is named there only as a trademark. Its steps are in
  the book, which I did not read.
- **Evidence:**
  - Heylighen & Vidal (2008), *Long Range Planning* 41(6):585–605, doi:10.1016/j.lrp.2008.09.004, argue from cognitive
    science that GTD uses the environment as external memory. It is a theory paper, not a trial.
  - Masicampo & Baumeister (2011), *JPSP* 101(4):667–683, doi:10.1037/a0024192, found that making a plan for an
    unfulfilled goal removes its intrusive cognitive effects. That supports the capture step.
- **Where it fails (my reasoning):** the review is the step people drop, and without it the inbox becomes untrusted.

## Vannevar Bush, "As We May Think" (*The Atlantic*, July 1945)

- **Core idea (source, text from https://web.mit.edu/STS.035/www/PDFs/think.pdf):**
  - The memex is "a device in which an individual stores all his books, records, and communications … an enlarged
    intimate supplement to his memory".
  - The mind "operates by association".
  - Associative indexing is "a provision whereby any item may be caused at will to select immediately and
    automatically another. This is the essential feature of the memex. The process of tying two items together is the
    important thing."
  - He foresees "a new profession of trail blazers".
- **For Thoth (my reasoning):** trails are shareable paths through notes. Agents can be the trail blazers if they write
  links (proposal 3).

## Commonplace books (Locke)

- **Core idea:** a personal book of excerpts under "heads", found through a two-page index keyed on each head's first
  letter and first vowel. The method was published in French in 1686 and in English in 1706 as *A New Method of Making
  Common-Place-Books*. **Secondary:** the details come from https://www.historyofinformation.com/detail.php?id=3291 and
  from the Würzburg article (https://www.medizingeschichte.uni-wuerzburg.de/publikationen/locke_early_science_and_medicine.pdf),
  which I saw only in search results.
- **Where it fails:** the period's criticism was that unrelated subjects share pages, held together only by their
  initial letters (same secondary sources). In modern terms, an index without meaning.

## Spaced repetition (Ebbinghaus, Wozniak/SuperMemo)

- **Ebbinghaus:** *Über das Gedächtnis* (Leipzig, 1885). The forgetting curve was replicated by Murre & Dros (2015),
  *PLOS ONE* 10(7):e0120644, doi:10.1371/journal.pone.0120644, with a jump at the 24-hour point.
- **Wozniak, "Twenty rules of formulating knowledge" (1999)**
  (https://www.supermemo.com/en/blog/twenty-rules-of-formulating-knowledge):
  - Rule 1: "Do not learn if you do not understand".
  - Rule 4: the minimum information principle.
  - "use cloze deletion!"
  - "usually you spend 50% of your time repeating just 3-5% of the learned material".
- **Evidence:** Cepeda et al. (2006), *Psychological Bulletin* 132(3):354–380, doi:10.1037/0033-2909.132.3.354, review
  839 assessments in 317 experiments. Spacing helps, and the best gap grows with how long the material must be
  remembered.
- **Where it fails (my reasoning; I found no adherence study):** writing good cards takes effort (rules 1 and 4 exist
  for that reason), and people stop reviewing.

## How it works in memory: the cognitive papers

| Effect | Primary source | Finding | For Thoth |
|---|---|---|---|
| Retrieval practice | Roediger & Karpicke (2006), *Psych. Science* 17(3):249–255, doi:10.1111/j.1467-9280.2006.01693.x | Restudying wins at 5 min. Testing wins after 2 days and 1 week. Restudying raised confidence, not retention. | Rereading notes feels good but does little. Recalling them helps. |
| Retrieval vs concept mapping | Karpicke & Blunt (2011), *Science* 331:772–775, doi:10.1126/science.1199327 | Retrieval practice beat elaborative concept mapping, even on a concept-map test. A comment and reply followed (doi:10.1126/science.1203698). | Building a graph is not the same as learning it. |
| Generation effect | Slamecka & Graf (1978), *JEP:HLM* 4(6):592–604, doi:10.1037/0278-7393.4.6.592; Bertsch et al. (2007), *Mem. & Cognition* 35(2):201–210, doi:10.3758/BF03193441 | Generating beats reading by about 0.40 SD (meta-analysis of 86 studies). | Supports "in your own words" (Ahrens, Forte layer 4). An AI-written summary forgoes it. |
| Desirable difficulties | Bjork (1994), in *Metacognition* (MIT Press), pp. 185–205 | What speeds learning in training can hurt long-term retention, and the reverse. | Frictionless capture is fine. Frictionless *understanding* is not. |
| Spacing | Cepeda et al. (2006), above | Spaced beats massed study. | Reviews should be spaced. |
| Longhand vs laptop | Mueller & Oppenheimer (2014), *Psych. Science* 25(6):1159–1168, doi:10.1177/0956797614524581; Morehead, Dunlosky & Rawson (2019), *Ed. Psych. Review* 31:753–780, doi:10.1007/s10648-019-09468-2 | The original found verbatim laptop notes hurt; the replication was mixed. | Weak evidence. Do not build on it. |
| Cognitive offloading | Risko & Gilbert (2016), *Trends Cogn. Sci.* 20(9):676–688, doi:10.1016/j.tics.2016.07.002 | Defines offloading as using physical action to reduce cognitive demand. | A second brain *is* offloading, which is the point. |
| "Google effect" | Sparrow, Liu & Wegner (2011), *Science* 333:776–778, doi:10.1126/science.1207745 | People remember *where* rather than *what*. Experiment 1 **failed to replicate** (Camerer et al. 2018, *Nat. Hum. Behav.* 2:637–644, doi:10.1038/s41562-018-0399-z). | Do not cite it as settled. |
| AI and "cognitive debt" | Kosmyna et al. (2025), arXiv:2506.08872 | 54 participants. The LLM group showed lower EEG engagement and less sense of owning their essays. **A preprint, not peer reviewed.** | A caution, not proof. Let the human write the takeaway. |

**What this means for Thoth (my reasoning).** Offloading *storage* to Thoth and agents is safe and useful. Offloading
*understanding* is not: generation, retrieval and spacing are what make knowledge stick. So agents should file, link,
find duplicates and remind. The human should write the one-line "what I think" and do the occasional recall.

---

# Part 1b: Agent memory as first parties and papers design it

## Claude Code (https://code.claude.com/docs/en/memory)

- Two systems, as the docs table puts them. CLAUDE.md: "Who writes it: You … Instructions and rules … Loaded into:
  Every session". Auto memory: "Claude … Learnings and patterns … up to the first 200 lines or 25KB of MEMORY.md".
- Auto memory types, kept in a `type` frontmatter field: `user`, `feedback` ("corrections you give Claude and
  approaches you confirm"), `project` ("ongoing work, deadlines, and decisions that Claude can't derive from the code
  or git history") and `reference`. "Claude skips anything it can derive from the codebase … It also skips anything
  your CLAUDE.md files already say."
- Layout: `~/.claude/projects/<project>/memory/`, with a `MEMORY.md` index of "one line per memory" and one topic file
  per memory. Topic files load on demand. `<project>` "is derived from the git repository". `autoMemoryDirectory` moves
  the folder.
- Upkeep: near the limit, Claude Code reminds Claude to "merge or drop stale entries". It writes a `modified` ISO
  timestamp into the frontmatter. The files are "plain markdown you can edit or delete at any time".
- **Lesson:** an index loaded every session, detail on demand, and a pressure-driven tidy-up. Thoth's `About me` plus
  `recall` follows the same pattern.

## Codex memories (docs, plus source at openai/codex `96681d8`)

- **Docs** (https://learn.chatgpt.com/docs/customization/memories.md?surface=app):
  - Off by default. A fresh home uses `$CODEX_HOME/memories_v2/`; an existing `memories/` stays in use.
  - Codex "redacts secrets from generated memory fields".
  - "Treat these files as generated state."
  - "Treat memories as a helpful recall layer, not as the only source for rules that must always apply."
- **Pipeline** (`codex-rs/memories/README.md:29-137`):
  - Phase 1 extracts `raw_memory` and `rollout_summary` per idle chat and redacts secrets.
  - Phase 2 ranks the stage-1 outputs by `usage_count` and recency, drops those unused for `max_unused_days`, and runs
    a consolidation sub-agent "with no approvals, no network, and local write access only" over a git-tracked
    workspace diff.
- **v2 format** (`codex-rs/memories/write/templates/memories/consolidation_v2.md:1-52`): one `memory_summary.md`,
  under 10,000 bytes, injected at the start of every session. It begins with `v1`, then `## User Profile`,
  `## User preferences`, `## General Tips` and `## What's in Memory`. Pointers to `rollout_summaries/` are grouped by
  project and date. "Never invent preferences, user decisions, or provenance; redact secrets".
- **User edits** (`codex-rs/ext/memories/templates/memories/read_path_v2.md:17-20`): for an explicit remember, forget
  or correction, the agent appends a note under `extensions/ad_hoc/notes/`, which "consolidation applies". "Memory is
  not proof of current behavior."
- **Importing other agents' memory** is being built: feature `external_agent_memory_import` is "UnderDevelopment",
  default off (`codex-rs/features/src/lib.rs:1549-1553`). It copies Claude Code project memory files into
  `extensions/external_agent_import/resources/<project>/` and tells consolidation to read `MEMORY.md` first and to
  "Never invent rollout paths, thread IDs, timestamps" (`codex-rs/external-agent-migration/src/memory_import.rs:14-34`).
- **Lesson:** usage-ranked selection, consolidation by a sandboxed agent, user corrections as notes the consolidator
  must apply, and an import path from other agents' memory.

## ChatGPT memory (https://help.openai.com/en/articles/8590148-memory-faq)

- There are two kinds. Saved memories are "details that you explicitly ask ChatGPT to remember or that ChatGPT saves
  as useful context". Reference chat history is derived and "can change".
- They are managed in Settings → Personalization → Memory.
- "Deleting the original chat does not automatically delete a separate saved memory".
- Deleted memories' logs may be kept "for up to 30 days".
- **Lesson:** explicit and derived memory are kept apart. Only explicit memory is something the user can audit.

## Claude.ai and Claude Desktop (https://support.claude.com/en/articles/11817273)

- Claude "saves memory as a set of individual topics as you chat".
- Each project has its own memory.
- Topics can be viewed and edited under Settings → Your Claude → Manage.
- It can "import memories from other AI assistants or export your Claude memory for backup or migration (experimental)".
- "All memory data is included in data exports."
- The import page (https://claude.com/import-memory) works by "Copy and paste the provided prompt into a chat with any
  AI provider", then pasting the answer back. The prompt text is not shown on the page.

## MemGPT / Letta (Packer et al. 2023, arXiv:2310.08560)

- Memory is tiered like an OS (§2.1).
  - Main context holds read-only system instructions, a fixed-size *working context* that is "writeable only via
    MemGPT function calls" and holds "key facts, preferences … about the user", and a FIFO queue headed by a recursive
    summary.
  - External context is recall storage (all messages) and archival storage.
- Memory pressure (§2.2): at a "warning token count (e.g. 70% of the context window)", the model gets a "memory
  pressure" warning so it can save what matters. At the flush count, the queue is evicted and the summary rewritten.
- **Lesson:** the agent edits its own memory through tools, and a hard budget forces it to choose what to keep. Thoth's
  4 KB and 8 KB limits play the same role.

## Generative Agents (Park et al., UIST '23, arXiv:2304.03442)

- **Retrieval (§4.1):** score = α·recency + α·importance + α·relevance, each min-max normalised, all α = 1.
  - Recency decays by 0.995 per game hour since the memory was last *retrieved*.
  - Importance is an LLM rating from 1 to 10 at creation ("brushing teeth" low, "a break up" high).
  - Relevance is the cosine similarity of embeddings.
- **Reflection (§4.2):** it runs when the summed importance of recent events passes 150, about 2–3 times a day. The
  LLM asks "3 most salient high-level questions" over the latest 100 records, retrieves for each, and writes insights
  that "cite the particular records that served as evidence". Reflections are memories too.
- **Evidence (§6.5):** the full architecture was best (TrueSkill μ = 29.89). Without reflection it fell to 26.88;
  without memory, planning and reflection, to 21.21.
- **Failures:** agents "fail to retrieve the correct instances", retrieve "an incomplete memory fragment", and
  "hallucinated embellishments" (p. 15).
- **Lesson:** consolidation (reflection) with evidence links is what makes memory *useful*, not storage. Embellishment
  is the risk any consolidation must guard against.

## Mem0 (Chhikara et al. 2025, arXiv:2504.19413)

- **Update phase (p. 4):** for each candidate fact, retrieve the top s = 10 similar memories, then let the LLM choose
  "ADD … UPDATE for augmentation … DELETE for removal of memories contradicted by new information; and NOOP".
- **Results (overall table):**
  - Mem0 J = 66.88%, Mem0 with graph 68.44%, OpenAI memory 52.90%, A-Mem 48.38%.
  - **Full context scored 72.90%**, at a p95 latency of 17.1 s against Mem0's 1.44 s.
- **Lesson (my reasoning):** extraction with merge-on-write beats chat-product memory and saves cost. It does *not*
  beat keeping everything in context, so its gain is speed and cost, not accuracy. Automatic DELETE on contradiction
  would break Thoth's rule that stated memories are never replaced without asking (ADR-0052 rule 4).

## A-MEM (Xu et al., NeurIPS 2025, arXiv:2502.12110)

- It explicitly follows "the basic principles of the Zettelkasten method".
  - **Notes (§3.1):** each atomic note has LLM-written keywords, tags and a "contextual description".
  - **Link generation (§3.2):** a new note is linked to similar notes.
  - **Memory evolution (§3.3):** neighbouring notes' context, keywords and tags are rewritten when a new note arrives.
- **Ablation (§4.4):** without both link generation and memory evolution, performance fell most on multi-hop
  questions. Link generation alone recovered part of it.
- Mem0's own benchmark ranks A-Mem low (48.38%). Each paper reports its own setup, so the two are not directly
  comparable.
- **Lesson:** links between memories help multi-hop questions. Rewriting old notes automatically is the part that needs
  a human check in Thoth (my reasoning).

---

# Part 1c: New methods for Thoth: proposals and judgement

**What exists in Thoth today** (all repo paths):

- The memory folder, six kinds, frontmatter, topics and check ages (`docs/adr/0052-agent-memory-and-skills.md:39-82`;
  `packages/local-store/src/memory.ts:34-39`).
- Stated vs inferred, the conflict order, and the `STATED` refusal (ADR `:84-92`; `memory.ts:424`).
- Writes without review are limited to 100 per app per day, check for secrets, and keep 30-day history with Undo (ADR
  `:94-108`; `crates/thoth-host/src/mcp/memory.rs:14-18`).
- `forget` remembers the topic and text hash (`memory.ts:405-415`).
- Team memory needs review (ADR `:128-140`).
- Skills are only ever proposed (ADR `:122-126`).
- Planned: an Inbox and a weekly coach whose suggestions wait for approval (roadmap `:24-25`).
- Open: tidy-up and import (ADR `:199-200`; `docs/backlog.md:29`).

Each proposal lists the problem, its fit with Thoth, cost, risk and evidence. **All judgements are my reasoning unless
cited.**

### 1. Import skill (`import-memories`)

- **Problem:** two memories split facts between them, and the client's own memory loads first. Users should get their
  old memories into Thoth before they turn the client's off (`docs/design/research/2026-11-agents-use-thoth-memory.md:298-321`).
- **Fit:** uses only `recall`, `remember` and `list_memories`. The mapping is already ADR rule 3. Details are in Part 2.
- **Cost:** S. **Risk:** imported memories look new (see 2), and over 100 memories need more than one day.
- **Evidence:** Claude and Codex both built importers (Claude's import page; Codex `external_agent_memory_import`).
  Users switching agents is a real need.

### 2. Provenance fields on `remember` (original date, "imported from")

- **Problem:** `remember` takes no date and no source (`crates/thoth-mcp/src/tools.rs:237-255`). `source` is always the
  calling app (`crates/thoth-host/src/mcp/tools.rs:388`; `packages/platform/src/ipc.ts:618`). An imported 8-month-old
  `work` memory therefore gets `created` = today, and its 30-day check age (`memory.ts:39`) never warns.
- **Fit:** two optional fields, for example `observed` (an ISO date, not in the future, which sets `created` and
  `updated`) and `origin` (free text such as "Claude Code auto memory"). Old files still parse, because missing fields
  default (ADR `:64-65`).
- **Cost:** S. It needs an ADR-0052 amendment (rule 2's field list).
- **Risk:** an agent could backdate a memory. That is harmless, since an older date only makes Thoth *more* cautious.
- **Evidence:** Claude Code writes a `modified` timestamp because "the timestamp shows how current the fact is" (memory
  docs). Codex's importer is told never to invent timestamps (`memory_import.rs:31`).
- **Until then:** the draft skill puts the original date in the memory's text and asks before importing old `work`
  memories.

### 3. Link memories to the pages they came from

- **Problem:** memories are islands. Luhmann's links, Bush's trails and A-MEM's link generation all find the value in
  connections (sources above).
- **Fit:** a memory's body is Markdown in the Private Space, so `[[Projects/Plan]]` links are indexed like any page's,
  and `backlinks` already exists (`tools.rs:111`). Phase 1 is instructions only: one line in the server instructions
  and `Memory/README.md` ("link the page a memory is about"). Phase 2 has `recall` return a memory's linked pages, and
  a page's Connections panel show the memories that link to it.
- **Cost:** S.
- **Risk:** agents may link pages that don't exist, which are easy to spot.
- **Evidence:** A-MEM §4.4 (links help multi-hop questions); Generative Agents (reflections that cite evidence).

### 4. `tidy-memories` skill: duplicates, contradictions, staleness

- **Problem:** the complaints about agent memory are stale memories, unbounded growth and memories saved but ignored
  (ADR `:34-35`). Claude Code, Codex, Mem0 and Generative Agents all run a consolidation step.
- **Fit (my design):** a skill the user runs, for example "tidy my memory".
  1. `list_memories` by kind.
  2. Cluster by topic, tags and words (meaning-based "Related" later, from the Smart phase).
  3. For each cluster:
     - **Duplicates:** propose one merged text. Write it with `update_memory` only after a yes. `forget` the others
       only after a yes, since forget is for when the user asks (`tools.rs` description).
     - **Contradictions:** show both with their dates and certainty. Never pick a winner silently. Stated beats
       inferred (ADR rule 4), but two stated memories need the user.
     - **Stale** (past the check age): ask "still true?" Yes → update (which also restarts the age). No → forget on the
       user's word.
  4. Report what changed. Undo covers 30 days.
- **Cost:** S as a skill. Later, M for a "Needs a look" list in the Memories view.
- **Risk:** the LLM merges away nuance or embellishes, as Park et al. §6.5.2 observed. The guard: show the before and
  after, and keep the user in the loop.
- **Evidence:** Mem0's ADD/UPDATE/DELETE/NOOP; Codex Phase 2; Generative Agents reflection.
- **Judgement:** Thoth's difference is that the human approves merges, where Mem0 deletes automatically. That costs a
  little friction and gains trust, and it matches the owner's "reliable" goal.

### 5. Weekly review / coach skill

- **Problem:** GTD's Reflect step and Forte's opportunistic distillation both depend on a review that people skip.
- **Fit:** the roadmap already plans "a weekly coach (the user's own Claude or Codex) whose suggestions wait for
  approval" (roadmap `:25`). As a skill: read the week's daily notes, new Inbox pages, memories saved this week and
  memories past their check age. Then `propose_append` with `today: true` to add a short "Weekly review" with three
  questions to the user, not answers.
- **Cost:** S as a skill the user triggers. M when scheduled.
- **Risk:** nagging, and the token cost on the user's own account.
- **Evidence:** Masicampo & Baumeister 2011 (plans close open loops); Heylighen & Vidal 2008 (theory only).

### 6. Promote memories to evergreen pages

- **Problem:** memories are "transient notes" that never accrete (Matuschak).
- **Fit:** when a topic or tag has several memories (my guess: 5 or more), the tidy or weekly skill proposes a page
  (`propose_create_page`). The page links each memory, has an empty "In my words" section for the user, and has
  `Memory/` items link back to it.
- **Cost:** M.
- **Risk:** AI-written pages remove the generation benefit (Bertsch et al. 2007; the Kosmyna preprint as a caution).
  The design should leave the claim for the user to write.
- **Evidence:** Generative Agents reflection; Codex writes `skills/` from memories (`consolidation.md:30`).

### 7. Inbox → page with the user's own takeaway

- **Problem:** Ahrens' fleeting notes must be processed within a day or two.
- **Fit:** the Capture phase's Inbox. An agent can file an Inbox item (title, folder, links, tags) but asks the user for
  one line in their own words before it proposes the page.
- **Cost:** M, built with the Inbox.
- **Risk:** the friction may make people skip it, so the line should be optional.
- **Evidence:** the generation effect (d ≈ 0.40).

### 8. Staleness by use

- **Problem:** age alone is a weak signal. A preference used every week is not stale at 6 months.
- **Fit:** record when `recall` last returned a memory and whether the user confirmed it, in the app data folder, not
  in the memory file (writing on read would churn files and history). Recall ranking then favours memories that are
  confirmed and recently used.
- **Cost:** M.
- **Risk:** the ranking feeds on itself, so memories that are never shown never get used.
- **Evidence:** Codex selects by `usage_count` and `last_usage` (`README.md:89-94`); Generative Agents' recency decays
  from last retrieval.

### 9. Opt-in retrieval practice for the human

- **Problem:** reading your notes again gives the illusion of knowing (Roediger & Karpicke 2006).
- **Fit:** pages tagged, for example, `#learn` get a short "Recall" prompt in the daily note on a spaced schedule. It
  asks a question generated from the user's own page and shows the page after the answer.
- **Cost:** M–L.
- **Risk:** it is not what most users came for, and nagging. It must be off by default.
- **Evidence:** the strongest of any proposal (Roediger & Karpicke 2006; Karpicke & Blunt 2011; Cepeda et al. 2006). Its
  product fit is unknown.

### 10. Trust per agent

- **Problem:** one agent's memories become another's context, a prompt-injection risk (ADR `:168-169`).
- **Judgement:** app names are self-reported (ADR `:33`), so trust levels would rest on a name any app can claim.
  Better now: a per-app filter in the Memories view (`list_memories` already takes `source`) and an "Undo all from this
  app this week" action. Revisit when connections carry a verified identity.

**Rejected:** automatic deletion on contradiction (Mem0's DELETE). It conflicts with ADR-0052 rule 4 and with the
"reliable" goal.

---

# Part 2a: Where each agent keeps its memory

| Agent | Where | Format | Agent can read it? | Source |
|---|---|---|---|---|
| **Claude Code: auto memory** | `~/.claude/projects/<project>/memory/` per git repo; or `autoMemoryDirectory` (any settings scope); or `<config dir>/projects/<name>` with `CLAUDE_CONFIG_DIR` and `CLAUDE_CODE_PROJECT_DIR_NAME` | `MEMORY.md` index (one line per memory) plus one `.md` per memory, YAML frontmatter with `type` (`user`, `feedback`, `project`, `reference`) and a `modified` timestamp | Yes, as files | https://code.claude.com/docs/en/memory "Storage location", "How it works" |
| **Claude Code: instructions** | Managed `CLAUDE.md`; `~/.claude/CLAUDE.md`; `./CLAUDE.md` or `./.claude/CLAUDE.md`; `./CLAUDE.local.md`; `~/.claude/rules/*.md`, `.claude/rules/*.md` | Free Markdown: "Instructions and rules" | Yes | same page, "Choose where to put CLAUDE.md files" |
| **Codex: memories** | `$CODEX_HOME/memories_v2/` (fresh homes) or `$CODEX_HOME/memories/` (v1); default `~/.codex` | v2: `memory_summary.md` (`v1`, then User Profile, User preferences, General Tips, What's in Memory); `rollout_summaries/*.md`; `extensions/ad_hoc/notes/*.md` (user's explicit remember, forget and correct notes). v1 adds `MEMORY.md` task-group handbooks, `raw_memories.md` and `skills/`. A git baseline lives in the root. | Yes, as files ("generated state") | memories doc; `codex-rs/protocol/src/memory_version.rs:15-22`; `consolidation_v2.md:23-38`; `read_path_v2.md:17-20`; `codex-rs/memories/README.md:96-137` |
| **Codex: instructions** | `$CODEX_HOME/AGENTS.md` (or `AGENTS.override.md`), then `AGENTS.md` from the repo root down | Free Markdown | Yes | https://developers.openai.com/codex/guides/agents-md (now redirects to learn.chatgpt.com); `2026-11-agents-use-thoth-memory.md:121-126` |
| **ChatGPT saved memories** | OpenAI's servers; Settings → Personalization → Memory | A list of short sentences. The data export certainly has `conversations.json`. **Whether saved memories are in the export is unconfirmed**: the FAQ is silent, and secondary sources disagree. | No. The user copies the list or pastes an answer. | Memory FAQ (above); export: https://help.openai.com/en/articles/7260999 (only seen through secondary sources) |
| **Claude.ai / Claude Desktop** | Anthropic's servers; Settings → Your Claude → Manage; per project | "Topics" | No. The user copies the topics, or uses Claude's memory export (experimental), or the data export ("All memory data is included") | https://support.claude.com/en/articles/11817273 |
| **Cursor** | Memories' UI "intentionally removed starting from version 2.1.x". "Export memories" in the command palette writes an `.mdc` file. Rules live in `.cursor/rules/*.mdc` and, since 2.1, `~/.cursor/rules`. | `.mdc` rules files | Only after the user exports | Forum staff reply https://forum.cursor.com/t/are-my-memories-gone/144057 (not a doc page); changelog https://cursor.com/changelog/2-1 |
| **Notion** | A "Memories" database typed Profile, Preference, Work, People, Notes | Database rows | Not checked: I did not research Notion's export of it | ADR-0052 `:19-22` |

# Part 2b: Mapping into Thoth

**The Thoth side:** `remember(text, kind, title?, topic?, tags?, certainty?, space?)` (`tools.rs:237-255`).

- The six kinds come from ADR rule 3 (`:67-82`).
- `source` is set to the calling app (`crates/thoth-host/src/mcp/tools.rs:388`). The importing agent cannot set it to
  the original agent, so the original goes in the text and in a `from-<agent>` tag.
- The date is set to now (gap 2 above).

| From | Thoth kind | Certainty | Tags | Notes |
|---|---|---|---|---|
| Claude Code `user` | `profile` (role, expertise, languages, goals) or `preference` (working style) | `stated` only when the file quotes or plainly records the user saying it; else `inferred` | `imported`, `from-claude-code` | ADR rule 3 mapping (`:78-79`) |
| Claude Code `feedback` | `preference` | as above | add `correction` | ADR `:78-79` |
| Claude Code `project` | `work` | `inferred` unless the user stated the decision | add the project's short name | If `modified` is over 30 days old, ask whether it still holds before importing |
| Claude Code `reference` | `reference` | as above | | Never a secret or token URL |
| Claude Code file without a `type` | `note` | `inferred` | | ADR `:79-80` |
| Codex `memory_summary.md` → `## User Profile` | `profile` | `inferred` (a consolidation model wrote it) | `from-codex` | One memory per fact, not per section |
| Codex `memory_summary.md` → `## User preferences` | `preference` | `inferred`; `stated` only for a quoted user sentence the user confirms | `from-codex` | Codex keeps here only what is "clearly reusable" (`consolidation_v2.md:13-17`) |
| Codex `extensions/ad_hoc/notes/*.md` | the kind that fits | `stated` (the user asked for it explicitly) | `from-codex` | A note asking to *forget* or *correct* something means: do not import the old version |
| Codex `General Tips`, `What's in Memory`, `MEMORY.md` task groups, `rollout_summaries/`, `raw_memories.md`, `skills/` | — | — | — | **Skip.** Task and repo routing, which is project-file facts and temporary progress. Codex's `skills/` could become proposed Thoth skills, but that is a separate step, not memory import |
| ChatGPT saved memories (pasted) | `note`, per ADR `:79-80` | `inferred` | `from-chatgpt` | ADR rule: systems without kinds come in as `note`. **(my reasoning)** Revisit: the agent could choose a kind, since the list is mostly profile and preference facts |
| Claude.ai topics (pasted or exported) | `note` (no kinds) | `inferred` | `from-claude-ai` | as above |
| Cursor exported memories (`.mdc`) | `note` | `inferred` | `from-cursor` | |
| Notion Memories | Profile → `profile`, Preference → `preference`, Work → `work`, People → `people`, Notes → `note` | `inferred` | `from-notion` | Not verified against a real export |
| CLAUDE.md, AGENTS.md, Cursor rules | **not memories** | | | Rules followed every time are skills (ADR `:81`). Offer to propose a Thoth skill instead. Project files are already in the project (ADR `:69`, docs/user/agents.md `:69`) |

**Never import** (ADR-0052; `docs/user/agents.md:69`; tool description `tools.rs:239`):

- secrets, passwords, keys, tokens, or URLs carrying credentials (Thoth refuses them with `LOOKS_LIKE_SECRET` anyway);
- code;
- what is already in a project's files (architecture, file paths, build commands, debugging fixes);
- temporary progress ("working on X right now", task status);
- small talk;
- anything the user had Thoth forget (`FORGOTTEN`, `memory.ts:413-415`).

**Ask first:** very personal information (health, money, relationships, beliefs, exact address) (MCP instructions; ADR
rule 5 intent).

**Avoiding duplicates:**

1. Before each save, `recall` with the memory's key words.
2. If a memory says the same thing, skip it.
3. If it adds to one, `remember` with *that* memory's `topic` (an update, `memory.ts:422-433`). An inferred update of a
   stated memory is refused (`STATED`); leave it and list it for the user.
4. If it contradicts one, do not save. List it for the user.

Give every new import a stable `topic` (`<area>/<subject>`) so a second run updates instead of adding.

**Limits:** 100 writes without review per app per day (`memory.rs:18`, refused with `BUSY` at
`crates/thoth-host/src/mcp/mod.rs:1146-1149`). Import profile and preference first, stop at `BUSY`, and report what is
left. If the user reviews memories first, each `remember` is a pending proposal; count those.

**How users would trigger the skill, and whether to ship it built in.**

- **Claude Code:** a skill folder under `~/.claude/skills/<name>/` becomes `/<name>`
  (https://code.claude.com/docs/en/skills). Thoth links `Skills/<name>/` there (`crates/thoth-host/src/mcp/skills.rs:1-25`),
  so a page at `Skills/import-memories/SKILL.md` gives `/import-memories`. An MCP prompt would also become
  `/thoth:import-memories` with no file (`2026-11-agents-use-thoth-memory.md:93-94`).
- **Codex:** `$import-memories` or `/skills`, from `~/.agents/skills` (https://learn.chatgpt.com/docs/build-skills).
- **Claude Desktop, Cursor and others:** "import my memories into Thoth" → `list_skills` → `get_skill`. Claude Desktop
  cannot read local files without a file tool, so it uses the paste path.

**Built-in or proposed page? (my reasoning)** Ship it **built in**: Thoth serves it from `list_skills`/`get_skill`,
read-only and versioned with the app. Add a "Copy into my Skills" action for people who want the `/import-memories`
command.

- The skill encodes Thoth's own format, kinds, limits and error codes. A user's copy would go stale when ADR-0052
  changes.
- A proposed page also needs a review before first use, which is friction for a one-time job.
- Cost: serving one built-in skill is a small host change.
- The cheapest fallback, with no code: publish the text in `docs/user/` and let an agent propose it as a page.

---

## Not checked

- I did not read Forte's or Ahrens' books or Allen's book; I cited the authors' own sites, and summaries for page
  numbers.
- I did not open the Luhmann finding aid PDF or the Bielefeld slides; the figures come from a search summary.
- OpenAI's export help page (only seen through secondary sources).
- Claude's import prompt text (not shown on the page).
- Where a Claude Code subagent's own `memory` directory lives.
- Notion's memory export.
- Generative Agents' DOI in the ACM library (I cited arXiv).

No owner memory file was opened.
