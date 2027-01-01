# CodeAtlas user guide

CodeAtlas is for people who build with AI and want to understand what was built. It reads the files of your project and draws how they work together. This guide describes every page. The app has a shorter version of it under the gear, **Help**.

**New to all this?** Start with the [README](../README.md): it covers installing, starting and the first five minutes without assuming any technical knowledge.

**On this page:** [The four pages](#1-the-four-pages) · [Copy for your coding AI](#2-copy-for-your-coding-ai) · [Code, Find and Ask](#3-code-find-and-ask) · [Where it all comes from](#4-where-it-all-comes-from) · [Adding a project](#5-adding-a-project) · [Reading again and versions](#6-reading-again-and-versions) · [With AI](#7-with-ai) · [Settings](#8-settings) · [Keyboard](#9-keyboard) · [Questions](#10-questions)

## 1. The four pages

Everything is linked: a file, a function or a feature leads to its own view, wherever you see its name.

### Architecture: how is my project built?

Every file that runs is a card in the layer it belongs to. The layers go from what people see down to what is stored, which is the way a request travels.

| Layer | What's in it |
|---|---|
| Screens | What people see and press |
| Behind the screens | Code the screens are built with. It runs in the browser too. |
| Ways in | Requests and commands arrive here first and are passed on |
| Logic | Decides what happens |
| AI and outside services | Prepares questions for other services and asks them |
| Data | Loads and saves what the app remembers |
| Shared helpers | Small tools that files of several layers use |
| Starting the app | Runs before the app and gets it going |

A project only has the layers it needs. Below the data layer you see what is outside the code: the files and tables it keeps, and the services it talks to.

- **The numbers** follow one feature through the files. Choose another one at the top, or **Nothing: show every connection** to see all lines at once.
- **Point at a card** to see its lines: green for what it uses, brown for what uses it, dashed for a request over the network.
- **Click a card** to keep it. On the right you see what the file does, who uses it with which functions, what it uses, and the features that run through it.
- **In a project with more than 80 files** each folder is one card, drawn as a stack. Click it to see its files. Lines to a file in a closed folder end at the folder.
- **Start with these files** lists the ones with the most connections. If you want to read only a few, read these.
- **How the layers work together**, below the drawing, says for each pair of layers which files connect them.

### Features: what runs when I press this?

On the left is everything that sets something off: what people can press or fill in, commands, what runs by itself, requests for which no caller was found in the project, what a page loads, and other buttons (those that only change the screen, as far as the code shows).

- Open one to see its way through the files. Each step is a file, in the column of its layer, with the functions that run in it and what it saves, reads, asks or contacts. Going right means deeper into the app, going left means coming back.
- **sometimes** marks what runs only under a condition. Point at it to see the condition.
- **Where to change what** tells you which file to open for which kind of change.
- **What each file does here** lists the functions of this feature, file by file.
- **What could not be followed** appears when CodeAtlas lost the way somewhere. More may happen there than the page shows; the link leads to the line.
- **All features and files** shows a table of every feature against every file. A full column is a file that many features depend on: change it with care.

### Files: what does this file do, and what breaks if it changes?

One line for every file: what it does, its main functions, who uses it and what it uses. The field at the top finds files, functions and words. **Everything else in your project** at the end names the files that aren't in the drawings, such as tests, setup files and documents, and says why.

Open a file to see:

- **How it is connected**: the files that use it on the left, its functions in the middle, what it uses on the right.
- **If you change this file**: which files use it directly, which reach it through others, which features run through it, which data it writes, and what to try out afterwards.
- **Its functions**: what each one is for, who calls it, and where it's written.

### Data: where is everything kept?

Every database table, saved file and browser storage. On the left of each is the code that writes it, on the right the code that reads it, and in it the features that need it. If tables point to each other, a drawing shows how they belong together; the arrow after a column names the table it points to.

### The same server twice

Some projects contain the same server in two languages. A switch on every page chooses which one is shown.

## 2. Copy for your coding AI

A feature and a file each have this button. It copies a short text with

- the exact files and functions, in order,
- for a file: everything that uses it, so your AI can check that it still works,
- a line for you to fill in: *What I want: <write here what should change>*.

Paste it into Claude Code, Cursor or any other tool. AI tools often break things because nobody told them what else depends on the code they change. This text does.

## 3. Code, Find and Ask

**Code** shows every file as it was read, with passwords and keys hidden. Function names and places on the other pages lead to the right lines. It's also in the menu behind the name of the project. **How it is connected** leads back.

**Find anything** (`Ctrl K`) finds features, files, functions, and any text in the files.

**Ask** answers questions in your own words, about the whole project, one file or the lines you selected. It needs [AI](#7-with-ai).

## 4. Where it all comes from

| What you see | What it is |
|---|---|
| A line between two files | One of them calls a function of the other, loads it, or sends it a request that it answers. It's in the code. |
| What a file does, as its author wrote it | The first sentence at the top of the file. Your AI usually writes one. |
| What a file does, without such a sentence | Put together from what was found in it, such as "People use it to: Create task" |
| The layer of a file | From what's in it: something to see, an address, a call to an AI, a table that is saved. Where that leaves it open, its name or folder decides. The file's page says why. |
| Texts marked as written by AI | Only after you asked for them. They name the places they're based on. |

CodeAtlas never runs your project. A connection the code decides only while it runs, such as a file name put together from pieces, can be missing. **No code was found that writes it** means that every file that was read was searched.

## 5. Adding a project

Press **Add a project** on *Your projects* and choose a way:

| Way | Good to know |
|---|---|
| **Folder** | Drop the folder on the page or choose it. Chrome and Edge remember the folder if you allow it, so reading it again is one click. Firefox and Safari read it once; choose it again next time. |
| **GitHub link** | Any link to a public project: its page, a folder, a branch or a commit. For private projects, see [GitHub access](#8-settings). |
| **ZIP file** | It's unpacked in memory on this computer. |
| **Folder path** | For people who'd rather paste a path. Not offered when CodeAtlas is reachable from other computers. |
| **Practice project** | TaskBoard (a small to-do list) or FilingQA (answers questions about reports, in Python). |

**More options** has the name, the version (a branch, tag or commit), "only one folder inside it", and files to skip, one per line (the syntax of `.gitignore`).

**What is left out by itself:** downloaded libraries, build results, and files that usually hold passwords. Your `.gitignore` and a file called `.codeatlasignore` are respected. Values in the form of a password or key are taken out before anything is stored.

**While it's being read** you see the four steps with real counts, and you can stop it. Large projects take several minutes. If it fails, the page says why and offers **Try again**.

On *Your projects*, the **⋯** on a card renames, archives or deletes a project. Deleting says exactly what goes and what stays. Your own files are never touched.

## 6. Reading again and versions

After your AI has changed something, choose **Read again** in the menu behind the name of the project. If nothing changed, it says so. If something did, that's a new version, and the older one is kept. You can look at an older version from the same menu; a line at the top reminds you.

To see it at work, open TaskBoard, choose **Read again** and pick its version 2.

**After an update of CodeAtlas**, a project is read again by itself when that is needed, from the copy that was kept. If you stop that, the page says "Reading it again was stopped" and offers **Read again**.

## 7. With AI

AI is off until you set it up. [The AI guide](ai-setup.md) goes through it step by step. It adds:

- **Explain this file**, and an explanation of any lines you select, in plain words, how it works, or in depth;
- **Ask**: answers to your own questions about how your project is built.

What is sent, to whom and what it costs is said before you agree. Each project is allowed separately, and nothing is sent until you press or ask. An explanation is written once and kept, so reading it again costs nothing, and it stays readable when AI is off. When the code it was written from has changed, it says so.

## 8. Settings

For all projects (gear, **All settings**):

- **AI**: on or off, the key, the model (Opus 5.5, Sonnet 5.5, Haiku 5.5 or another), a monthly limit ($20 at first), the language it writes in (English or Traditional Chinese), which projects may use it, and what this month cost.
- **GitHub access**: an access key (token) for private projects. The page explains how to make one that can only read the projects you pick. It's stored on this computer, not encrypted, and sent only to GitHub.
- **Appearance**: light or dark, less motion, and how explanations are written.
- **Privacy and data**: what is kept and where, what leaves the computer, remembered folders, and how to delete everything. After an update, it names the copy of your data that was made before.

For one project (menu behind its name, **Project settings**): its name, AI, files to skip, versions, and deleting it.

## 9. Keyboard

| Keys | What it does |
|---|---|
| `Ctrl K` (`⌘ K` on a Mac) or `/` | Find anything |
| `?` | Show all keys |
| `g` then `a` `f` `i` `d` `c` | Architecture, Features, Files, Data, Code |
| `g` then `p` / `s` | All projects / Settings |
| `Shift A` | Ask about what is selected |
| `↑` `↓` `Enter` `Esc` | Move, open and close in menus, lists and panels |

## 10. Questions

- **A file isn't in the drawing.** Look at the end of *Files*. Tests, setup files, documents and files that nothing loads are listed there with the reason.
- **A connection is missing.** Connections are found in JavaScript, TypeScript and Python. For other languages only the names inside the files are known. What the code decides while it runs can't be seen from the files.
- **What a file does sounds wrong.** If it's the sentence at the top of the file, it may be out of date. That's worth fixing: your AI reads it too.
- **Where are my notes, the map and the facts of the earlier version?** Those pages are gone, because they didn't help to understand how a project is built. Notes you had written are still stored in the `data` folder, but no page shows them.
- **Python files show little.** Install Python 3.8 or newer and read the project again. Without it, only names, imports and addresses are found in them.
- **Does anything leave my computer?** Not without AI, except the download when you add a project from GitHub. See [Security and privacy](security-privacy.md).
