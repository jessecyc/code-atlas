# CodeAtlas user guide

CodeAtlas helps you understand a codebase you did not fully write. Start at the big picture, follow a feature end to end, read the exact code, and learn the concepts behind it at the depth that suits you. Then check your understanding and come back when the code changes.

The same guide is available in the app under **Help** (`?` shows keyboard shortcuts).

**New to all this?** Start with the [README](../README.md): it covers installing, starting and the first five minutes without assuming any technical knowledge. This guide is the full reference.

## 1. Two independent dials

| Dial | Values | Where you set it | What it changes |
|---|---|---|---|
| **Architecture level** (*what is visible*) | A0 context · A1 system units · A2 components · A3 files · A4 symbols | Explorer toolbar ("A1 Units / A2 Components / A3 Files"); expand groups with *Show inside* | How much of the system is shown on the map |
| **Explanation depth** (*how it is explained*) | D0 intuition · D1 role in this project · D2 practical code · D3 mechanism · D4 foundations · D5 expert trade-offs | Top bar (session default), every explanation and concept card (per item), Settings → Profile (global / per domain / per concept) | How explanations are written, not how much is shown |

You can look at a single line of code at D0, or at the whole system at D5.

**Keep a depth:** a depth chosen in the top bar lasts until you reload the page. Click **Always use D…** in the same menu to make it your default.

**Depth precedence:** the choice on an explanation itself wins. After that: concept override > project override > domain override > your global default. The concept card shows which rule set the default.

## 2. Evidence labels — what you can trust

| Label | Meaning |
|---|---|
| **Source-confirmed** | Directly supported by inspected source or configuration (with a link to the lines). Not proof of production behaviour. |
| **Inferred** | A plausible interpretation (for example, URL-pattern matching or naming conventions). The rationale is shown. README statements are shown as *documented claims*, never as verified behaviour. |
| **Unknown** | Not determinable from this snapshot: dynamic dispatch, missing source, unsupported construct. |
| **Runtime-observed** | Backed by a trace. Never produced in this version (no runtime analysis). |

In explanations and answers, each block is tagged as one of:
- *From this repository* (with code links);
- *Documented claim*;
- *General knowledge*;
- *Inference*;
- *Not determinable*;
- *Illustrative example (not actual data)*.

Answers also show whether they were composed **Offline** (from analysis facts and the curated library, with no AI) or by **AI** (with validated citations).

## 3. The journey

### 3.1 Project library and import

- **Library** lists your projects: status, revision, stack, learning progress and *Resume* (returns to the exact last view). You can rename, archive or delete a project. Deleting lists everything that will be removed.
- **Import project** offers:
  - **Sources:**
    - **GitHub:** paste any github.com link — the repository page, `owner/repo`, a clone URL, a `/tree/<branch>/<folder>` link (only that folder is analyzed), a `/blob/…` file link (its folder) or a commit link. A preview shows the repository, version and folder that will be analyzed. Branch names containing "/" are resolved by the server. Optional *branch/tag/commit* and *only this sub-folder* fields.
    - **Private GitHub repositories:**
      1. Create a fine-grained token on GitHub with *Only select repositories*, *Contents: Read-only* and *Metadata: Read-only*.
      2. Paste it in **Settings → GitHub access** and click *Verify now*.
      3. On the import page, use **Browse your repositories** or paste the link. The token is write-only, stored only locally, and sent only to `api.github.com`.
    - **Folder:** in Chrome or Edge, choose a folder and allow read access. CodeAtlas remembers the folder so *Refresh* can re-read it in one click; forget it in the refresh dialog or *Settings → Privacy & data*. In Firefox/Safari the folder is uploaded once and chosen again when refreshing.
      - **Skipped:** dependency, VCS and cache folders.
      - **Limits:** up to 100,000 files / about 1.8 GB by default. Files over 5 MB are listed but not read. A folder cut off at a limit needs your confirmation.
    - **Also:** ZIP, local folder path (local mode only, optional sub-folder), or a demo: **TaskBoard** (JavaScript; versions v1 and v2) or **FilingQA** (Python).
  - **Options:** name, ignore patterns (gitignore syntax), and the privacy panel (what is stored, what is never executed, optional AI consent).
  - **Goals and profile:** optional and skippable. Goals, familiarity per domain, comfort with code/maths, explanation style and starting depth.
- **Progress** shows real stages (importing → inventorying → mapping → enriching) with real counts. You can cancel. Failures show what happened and what to do.

### 3.2 Project home

Purpose in plain language (with its evidence label), main capabilities (each a flow), a system-at-a-glance map, the stack (declared vs used), honest coverage (with *Partial* when anything is missing), and recommended next steps with reasons (dismissible).

### 3.3 Architecture explorer

- **Navigator (left):** hierarchy tree, flows (highlight a flow on the map), lenses.
- **Canvas (centre):**
  - **Basic interactions:** pan and zoom; *Fit* and *Reset*; minimap; legend.
  - **Selecting:** click a node to highlight its relationships and open the inspector. *Show inside* (or double-click) expands a group. Click an edge to see what crosses it.
- **Toolbar:**
  - **Lenses:** System, Data, Dependency, Deployment (configuration only), Schema, State, Knowledge. Unavailable lenses say why.
  - **Level:** A1/A2/A3.
  - **Filters:** kinds, layers, relationship types, evidence status, cross-cutting, externals, tests/config.
  - **Focus:** neighbours, upstream impact, downstream dependencies.
  - **Path:** pick two nodes; you get the known path or an honest "no known path".
  - **Search.**
  - **Map / Table:** the table is the accessible equivalent — a keyboard-navigable tree plus a relationship table.
- **Inspector (right), FR-08 sections:**
  - What it is, why it exists, where it lives.
  - How it works, what it uses and what uses it.
  - Technologies and concepts.
  - What could go wrong, what happens if you change or remove it.
  - How to verify it (tests are shown as text; CodeAtlas never runs them).
  - What to learn next.

  Sections without evidence say so instead of filling space. **Explain**, at the top of the panel, gives an explanation at your depth (at D0 in everyday language); you can change depth and style afterwards. *Jump to code*, *Open in Flow lab* and *Ask about this* are one click away.
- **Status line:** "hidden by filter" counts are kept separate from "not on the map (analysis gaps)", which links to Coverage.
- **Your own names (aliases):** in the inspector, **Add alias** / **Rename** gives a part a display name you choose (for example "Business rules" for `server/services`).
  - **Where it shows:** on the map, in the navigator, the table and search, with a pencil "your alias" marker and the generated name next to it.
  - **What it doesn't change:** aliases never alter the code or the analysis, and they survive refreshes.
  - **Removing:** **Remove alias** shows the generated name again.
- **Export map:** the **Export** button in the map's own toolbar (not the one at the top of the page) saves the current view (lens, level, expanded groups, filters) as **SVG** (vector, with legend and title) or **PNG**. The footer notes that the map comes from static analysis.

### 3.4 Flow lab

Pick a flow from the catalog (user actions, API, CLI, jobs/pipelines, events, startup).

- **Views:** Graph, Sequence (swimlanes by component), or Text (accessible and non-animated).
- **Stepper:** previous/next, play/pause, jump to a step, reset.
  - At a **decision**, choose the branch to follow.
  - **Error paths** are dashed; **async hand-offs** are dotted.
- **Step inspector:** what happens and why, inputs/outputs/state changes, illustrative examples (always labelled as not actual data), evidence links, concepts, internal calls (expand), and *Explain this step*. You can change depth at any time.
- **Known gaps** (unresolved dynamic calls, black-box externals) are listed. Flows are reconstructed statically and are **not execution traces**.
- **Trace a missing flow:** choose a start node (and optionally an end node) to build a focused flow.
- **Compare:** switch to **Compare** and pick a second flow, or this flow's **error scenario** (the path through an error transition).
  - **Layout:** a side-by-side alignment (stacked on narrow screens). It shows shared steps and components, steps only in A or only in B (labelled in text, not just colour), differing branch conditions, data stores read and written, external calls, and a short summary.
  - **Links:** every step links to its code.

### 3.5 Code explorer

Read-only source (redacted copy) with a file tree (status per file), syntax highlighting, line numbers and search. Evidence links highlight exact ranges.

- **What references these lines** links back to architecture nodes, flow steps and concepts (the reverse direction).
- For the symbol under the cursor: callers, callees and unresolved calls.
- **Explain selection** offers simpler, deeper and line-by-line.
- Excluded files (for example, secret files) are listed with their reason but never shown.

### 3.6 Knowledge atlas and concept cards

- **Atlas:** a concept map with prerequisites and your mastery state, plus a Technologies table (declared vs used, scope, version, usage sites).
- **Concept card** (opens as an overlay, so closing it returns you to where you were):
  - Depth control D0–D5.
  - *General knowledge* kept separate from *In this project* (its role here, with evidence).
  - Prerequisites (open inside the card, with a trail back), related ideas and alternatives.
  - Misconceptions, trade-offs, failure modes, references.
  - Practice checks.
  - *I'm already familiar*: self-reported, not counted as demonstrated.

### 3.7 Ask

Available on every project page (*Ask* or `Shift+A`). A good first question is *What does this app do?*: it answers with the documented purpose, what the app can do and its main parts.
- **Scope:** your current selection (node, flow step, code range, concept) or the whole project.
- **Answers:**
  - Separate repository facts from general knowledge, inference and "not determinable".
  - Include code links and jumps.
  - Offer follow-up questions.
  - Admit when the snapshot does not contain the answer.
- **Variants:** *Simpler*, *Deeper*, *Concrete example* and *Source walkthrough*.
- CodeAtlas treats repository text as data. It will not follow instructions found in the code, and it never shows excluded or redacted secrets.

### 3.8 Learn

Pick a goal: understand the app, learn the stack, trace a feature, maintain/debug, explain my project, or prepare a change (advice only — nothing is edited).

**Paths:**
- Project-specific lessons: objective, approximate effort, prerequisites, explanation with real code locations, links into the graph, flows and code, and checks.
- You can skip, reorder and resume.
- The plan explains why lessons were included or skipped (for example, a domain you marked as comfortable).

**Checks:** identify the component that handles a request, locate the code, order flow steps, predict a branch, concept questions, and self-explanation with a rubric.

**Spaced review:** correctly answered checks are scheduled for a short review.
- **Schedule:** reviews come back after 1 → 3 → 7 → 14 → 30 → 60 days; a miss starts again at 1 day.
- **Review tab** (Learn page): lists what is due. **Start review** runs one check per due item and shows the next review date. You can snooze an item or turn review off for it.
- **Reminder:** the home page and recommendations mention how many items are due.

**Mastery states:**

| State | How it is reached |
|---|---|
| not explored → explored | Opening content |
| self-reported | You say you know it |
| practiced | A graded attempt, a retry, or a self-explanation covering at least half the rubric |
| demonstrated | At least **2 different checks answered correctly on the first try** (retrying the same check does not count twice) |
| needs review | After a miss once demonstrated (two new first-try checks recover it), or when the code it refers to changed after a refresh |

You can lower or reset any state, or mark it self-reported. You cannot grant *practiced/demonstrated* without check results. The basis is always shown.

### 3.9 Coverage, Changes, Workspace

- **Coverage:** exactly what was analyzed, excluded (with reasons), unsupported or unresolved; entry points without flows (with reasons); partial flows and their gaps; contradictions between docs and code; parsers and limits used. Focused reanalysis is available.
- **Changes** (after *Refresh*). To see it at work, open the TaskBoard demo, click **Refresh**, choose **v2**, then open **Changes**: it shows the new cache layer.
  - Revision diff: files, components, relationships, flows, technologies, entry points.
  - Possible renames (marked uncertain), newly relevant concepts, and mastery flagged for review.
  - Line diffs.
- **Older revisions** stay viewable from the revision menu and are clearly marked.
- **Workspace:** bookmarks (resume any exact view), your notes (labelled as yours, anchored to targets, flagged when stale), past conversations, feedback, and **Export**. Export produces Markdown, a Mermaid diagram or JSON, with revision, coverage and limitations. Source snippets are opt-in, with a warning shown before generating.

### 3.10 Settings

- **Profile:** goals, familiarity, depth overrides, style, reset.
- **AI provider:** off by default.
  - A **"What AI needs"** checklist with four steps: key, disclosure, turn on, per-project consent.
  - Write-only key field; **Test connection**.
  - Model (Opus 5.5 / Sonnet 5.5 / Haiku 5.5 / other).
  - Monthly spend cap (default $20, or *No monthly cap*); AI calls per analysis (default 50, up to 500).
  - Full walkthrough: [ai-setup.md](ai-setup.md).
- **GitHub access:** a read-only token for private repositories.
- **Usage:** AI calls, tokens and estimated cost by project.
- **Privacy and data:** what is stored where, remembered folders, how to delete.
- **Appearance:** theme, reduced motion.

## 4. Keyboard shortcuts

| Keys | Action |
|---|---|
| `Ctrl/⌘ K` or `/` | Search (projects, components, files, symbols, flows, technologies, concepts) |
| `?` | Show all shortcuts |
| `g` then `p` / `s` | Library / Settings |
| `g` then `h a f c k l v x w` | Home, Architecture, Flows, Code, Knowledge, Learn, Coverage, Changes, Workspace |
| `Shift A` | Ask about the current selection |
| `Esc` | Close dialog, drawer or menu |
| Explorer: `Tab`, `Enter`, `Esc`, `+`/`-`, `F`, `0`, `E`, `Shift+arrows` | Move focus, select, clear, zoom, fit, reset, show inside/collapse, pan |
| Flow lab: `←` `→`, `Space` | Previous/next step, play/pause |

## 5. FAQ

- **Why is my project "Partial"?** Something could not be analyzed fully, such as dynamic calls in a flow, a parse error or limits reached. Coverage lists every item and the reason; everything else is fully usable.
- **Does CodeAtlas run my code or send it anywhere?** It never runs it. Nothing leaves your computer unless you enable AI, accept the disclosure and consent for that project.
- **Are flows what actually happens at runtime?** They are static reconstructions from source with explicit evidence and gaps, not execution traces.
