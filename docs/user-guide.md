# CodeAtlas user guide

CodeAtlas reads the files of a software project and shows what it is, what it can do and how it works. This guide describes every page. The app has a shorter version of it under the gear, **Help**.

**New to all this?** Start with the [README](../README.md): it covers installing, starting and the first five minutes without assuming any technical knowledge.

**On this page:** [What you can rely on](#1-what-you-can-rely-on) · [Adding a project](#2-adding-a-project) · [The pages](#3-the-pages-of-a-project) · [The menus](#4-the-two-menus) · [Reading again and versions](#5-reading-again-and-versions) · [With AI](#6-with-ai) · [Settings](#7-settings) · [Keyboard](#8-keyboard) · [Questions](#9-questions)

## 1. What you can rely on

Every sentence about your project is one of these, and the page says which:

| What you see | What it is |
|---|---|
| A line that ends in a place, such as `server/store.js:42` | Found in the code. Press the place to see the line. |
| **In the author's words**, or text in quotation marks | Copied exactly from the project, in its own language: the README, a comment, the help text of a command. |
| Ideas in **Learn** | General knowledge, written and checked by people. It's true for any project; the places beside it say where this project uses it. |
| Texts marked as written by **AI** | Only when you turned AI on. They name the places they're based on. Quotes that don't match your code are taken out. |

There is no fifth kind. CodeAtlas doesn't guess. Where a judgement would be needed, for example what a project is *for* in plain words, you see **Available with AI**.

Some words have a fixed meaning:

- **Can …** ("Can contact GitHub"): it happens only under a condition. Without "can", it happens every time, unless an error stops it first. Where the code says which, the condition is shown: "Redis when `CACHE_BACKEND` is redis".
- **Could not be followed**: the code decides this only while it runs.
- **Left closed**: the file was not opened. The reason is next to it.
- **Not found**, "There is no …": every file that was read was searched.

CodeAtlas never runs your project. So it can't know which way the program takes when it runs, what an outside service does after it was asked, or whether everything works with your real data.

## 2. Adding a project

Press **Add a project** on *Your projects* and choose a way:

| Way | Good to know |
|---|---|
| **Folder** | Drop the folder on the page or choose it. Chrome and Edge remember the folder if you allow it, so reading it again is one click. Firefox and Safari read it once; choose it again next time. |
| **GitHub link** | Any link to a public project: its page, a folder, a branch or a commit. For private projects, see [GitHub access](#7-settings). |
| **ZIP file** | It's unpacked in memory on this computer. |
| **Folder path** | For people who'd rather paste a path. Not offered when CodeAtlas is reachable from other computers. |
| **Practice project** | TaskBoard (a small to-do list) or FilingQA (answers questions about reports, in Python). |

**More options** has the name, the version (a branch, tag or commit), "only one folder inside it", and files to skip, one per line (the syntax of `.gitignore`).

**What is left out by itself:** downloaded libraries, build results, and files that usually hold passwords. Your `.gitignore` and a file called `.codeatlasignore` are respected. Values in the form of a password or key are taken out before anything is stored.

**While it's being read** you see the four steps with real counts, and you can stop it. Large projects take several minutes. If it fails, the page says why and offers **Try again**.

On *Your projects*, the **⋯** on a card renames, archives or deletes a project. Deleting says exactly what goes and what stays. Your own files are never touched.

## 3. The pages of a project

### Overview: what is this?

- The author's own description, and links to what the README explains. If a README is mostly in another language but has an English paragraph, that paragraph is quoted.
- **A plain summary** (with AI).
- **What you can do with it**, in the author's words when the project lists it, otherwise the most important things found in the code.
- **How its parts fit together**, a small version of the map.
- **Good to know**: how to start it, what it needs, where it opens, what it runs as, who it talks to, where it keeps data, what it does on your computer, its settings, its size, tests and licence. The name of each line leads to the full list on *Facts*.
- **Check-up**: the first things worth fixing or good to know.
- **Your first steps**, each ticked off when you open the page it names.
- How many files were read, and which were left closed.

### Map: what are its parts?

Boxes in up to five groups (people, what you see, what does the work, what it stores, outside services) and arrows with a verb, such as "asks for data".

- Choose a box to see what it is, what it works with, what starts there, what's inside, and what uses it directly. That last list is where to look first when you change the part.
- **Look inside** shows its folders and files.
- **As a list** shows the same as text.
- **Also in this project** lists what's not on the map, such as tests, and why.
- **Detailed diagram** is for the curious: every folder and file as nested boxes. Choose *Big parts*, *Folders* or *Files*, which *Connections* to draw, and whether to show *Tests and settings*. You can find a folder or file, open boxes, and give a part your own name (it's shown as yours and changes nothing in the project).

### What it can do: what happens when …?

Every way into the project, in groups: **On screen** (what a person can press or fill in), **Addresses** (what pages and other programs can ask the server), **Commands**, notebooks, and what happens **by itself**, such as timers. Each line shows its most important effects, such as "Saves data" or "Can ask Claude".

Open one to see:

- **In short**: what starts it, who answers, what's checked first, what it reads, saves, deletes, contacts and starts.
- **What happens, step by step**, as a list or as a picture. **Next** and **Back** go through it, with the code beside each step. A step can show under which condition it happens (in words where that's possible, with the exact code beside it), that only one of several ways is taken, what can follow in an AI pipeline, and where it can stop with an error.
- When a project contains the same server twice, a switch shows the steps in either version.

**Left out of the list** at the end says what was found but isn't something the project does for you, and how many of each.

### Facts: what does it need, use and keep?

One section per question, each line with its place. The field at the top searches all of them.

| Section | What it lists |
|---|---|
| Start it | How to start it, what you need first, ports, all commands, other programs it starts |
| Before you run it | What it does on your computer: what it starts or installs, whether it updates itself and how to switch that off, what it saves and deletes, who it contacts, who can reach it (also with Docker), whether its page can ask for the microphone or camera, what its helper scripts do, passwords and keys found in its files (only where, never the value), and what the project itself says about security. The short answers come first; every line behind them can be opened. CodeAtlas can't tell whether a program is safe; these are the facts to look at. |
| Settings | Every setting the code reads, what happens without it, and which document mentions it |
| Ways in | Everything that starts something, in one list |
| Data | Databases and their tables, files it writes and reads, what it keeps in the browser |
| Outside services | Who it contacts, from where and under which condition, and what its page loads from other sites |
| AI | Where a language model is called, and which one |
| Libraries | What it uses, what's listed but not used, and versions |
| Size and shape | Languages, biggest files, tests, licence |
| Check-up | Things worth fixing and things good to know, each a fact, never an opinion |
| What was read | Every file, and why a file was left closed |

**A brief for your AI** at the top is a short text with the facts of the project: its parts and how they connect, the ways in, settings, data and services, each with its place, and where the author describes what it's for. Copy it into any AI chat with your question, so it doesn't have to guess. It's at most about 6,000 tokens (roughly 4,500 words) and says what was left out. Your notes are never in it.

### Code: where is it written?

Every file as it was read, with passwords and keys hidden. Without an open file you see a few good files to open first, with their author's first words.

- The tree lists files by folder or by kind and works with the arrow keys. The field above it searches names and text.
- Beside the code you see what was found in the file: what starts it, the addresses it answers, the settings it reads, what uses it. Choose a line to see what concerns that line.
- **Find in this file** has *Match capitals* and *Whole words*.

### Learn: how do I get to know it?

- **Guided tour**: a few short stops, the same route for every project, filled with its own facts.
- **Ideas in this project**: the general ideas its code uses, only those with a place in the code. Each has three levels: **In plain words**, **How it works** and **In depth**, plus what's often misunderstood, a question to think about, and related ideas. With AI, you can explain it in your own words and get feedback.
- **My progress**: the tour, the ideas you opened, tried and know. An idea whose questions you answered comes back after 1, 3, 7, 14, 30 and 60 days so that you don't forget it. You can say "I know this already", or start over. Nothing is graded.

### Ask: my own question

**Ask** at the top right opens beside any page.

- **Answered from the files**: the questions most people have, such as "How do I start it?", "Is it safe to run?" and "Where is its data kept?". No AI is needed.
- **Find a name or a word** searches all files.
- Opened from a line of code, it first shows what was **found on this line**, such as a setting it reads or an address it answers.
- **Questions in your own words** need AI. The answer names its places. It starts with what you have open: a part, a step or a line.

## 4. The two menus

**Behind the name of the project** (top left): where it came from, **Read again**, **What changed**, **Save this place**, **Saved places and notes**, **Brief and report**, **Note a mistake**, **Project settings**, its versions, and your other projects.

- **Save this place** keeps the exact page you're on, including what's open.
- **Brief and report** offers the brief, and a report to download: a document (Markdown), the map as a drawing (Mermaid) or data (JSON). You choose what goes in. Short pieces of code are included only if you say so.
- **Note a mistake** keeps a remark about something that's wrong, on this computer only.

**Behind the gear** (top right): AI, appearance, privacy, GitHub access, all settings, Help and keyboard shortcuts.

## 5. Reading again and versions

**Read again** reads the project from where it came from. If nothing changed, it says so. If something did, that's a new version, and the older one is kept. You can look at an older version from the menu behind the name; a line at the top reminds you.

**What changed** compares two versions: facts such as settings, addresses and libraries, what works differently, and every changed line. To see it at work, open TaskBoard, choose **Read again** and pick its version 2.

**After an update of CodeAtlas**, projects are read again by themselves when you open them, from the copy that was kept. Your notes and saved places stay. If you stop that, the page says "Reading it again was stopped" and offers **Read again**. A version read by an older CodeAtlas can only be compared file by file, because the differences would otherwise be those between two CodeAtlas versions.

## 6. With AI

AI is off until you set it up. [The AI guide](ai-setup.md) goes through it step by step. It adds:

- a plain summary of the project, and one sentence for each part;
- what a part or one thing it can do is for;
- explanations of a line of code, a step, a part or a connection;
- answers to your own questions, and feedback on ideas in your own words.

What is sent, to whom and what it costs is said before you agree. Each project is allowed separately. A text is written once and kept, so reading it again costs nothing, and it stays readable when AI is off. When the code it was written from has changed, it says so. **Write it again** replaces it. A summary you delete isn't written again by itself.

## 7. Settings

For all projects (gear, **All settings**):

- **AI**: on or off, the key, the model (Opus 5.5, Sonnet 5.5, Haiku 5.5 or another), a monthly limit ($20 at first), the language it writes in (English or Traditional Chinese), whether the summary is written by itself, which projects may use it, and what this month cost.
- **GitHub access**: an access key (token) for private projects. The page explains how to make one that can only read the projects you pick. It's stored on this computer, not encrypted, and sent only to GitHub.
- **Appearance**: light or dark, less motion, and how explanations are written.
- **Privacy and data**: what is kept and where, what leaves the computer, remembered folders, and how to delete everything. After an update, it names the copy of your data that was made before.

For one project (menu behind its name, **Project settings**): its name, AI, files to skip, versions, and deleting it.

## 8. Keyboard

| Keys | What it does |
|---|---|
| `Ctrl K` (`⌘ K` on a Mac) or `/` | Find anything: pages, parts, files, names, addresses, settings, ideas |
| `?` | Show all keys |
| `g` then `p` / `s` | All projects / Settings |
| `g` then `o` `m` `d` `t` `c` `l` | Overview, Map, What it can do, Facts, Code, Learn |
| `g` then `w` / `x` | Saved places and notes / What changed |
| `Shift A` | Ask about what is selected |
| `↑` `↓` `Enter` `Esc` | Move, open and close in menus, lists and panels |

## 9. Questions

- **Why are some files left closed?** Pictures, PDFs, large data and programs can't be read as text, downloaded libraries aren't the project, and files with passwords shouldn't be copied. *Facts, What was read* lists every file with its reason. Documents such as PDFs are named there, so you can open them from the project folder.
- **Why is there no summary?** A true summary needs a judgement, and facts alone can't make one. Instead of guessing, CodeAtlas shows the author's words and offers the summary with AI.
- **Is this what really happens when it runs?** It's what the code says, in order. Which way the program takes depends on what happens while it runs.
- **Python files show little.** Install Python 3.8 or newer and read the project again. Without it, only names, imports and addresses are found in them.
- **Does anything leave my computer?** Not without AI, except the download when you add a project from GitHub. See [Security and privacy](security-privacy.md).
