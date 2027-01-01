# CodeAtlas

**Your AI built the app, and it works. But could you say how it is built? CodeAtlas draws it for you: which files there are, what each one does, how they work together, and what runs when someone presses a button.**

It's for people who build with AI tools such as Claude Code, Cursor or Lovable, and who want to really understand their own project. You don't need to know how to code. If you can install a program and click around a website, you can do this.

**New here? Start with [Get it running](#get-it-running).** It takes about 15 minutes, once. A practice app is included, so you can try everything before you go looking for your own code.

![Everything that runs when somebody adds a task: seven steps through five files, from the screen to the database and back](docs/images/feature.png)

You already know what your app does, because you asked for it. CodeAtlas answers what comes after that:

| Your question | The page | What you see |
|---|---|---|
| **How is my project built?** | Architecture | Every file as a card, sorted into layers, from what people see down to what is stored, with lines for who uses whom |
| **What runs when I press this?** | Features | The files behind each button, in the order they run, with the functions in them and what gets saved |
| **What does this file do, and what breaks if it changes?** | Files | One line for every file. Open one to see who uses it, what it uses, and which features depend on it |
| **Where is everything kept?** | Data | Every database table and saved file, with the code that writes it and the code that reads it |

**And then?** Before you ask your AI for a change, open the feature or the file and press **Copy for your coding AI**. You get a short text with the exact files, functions and everything that depends on them. Your AI starts in the right place, and knows what not to break.

**Why not just ask the AI how it works?** You can. But a chat gives you one answer at a time, may guess, and may miss files without telling you. CodeAtlas reads every file, draws only connections that are in the code, and takes you to the line when you click. When something can't be told from the files, it says so.

It's free, it runs on your own computer, and it only ever reads your code. It never changes it or runs it.

**On this page:** [Get it running](#get-it-running) · [Your first five minutes](#your-first-five-minutes) · [Look at your own app](#look-at-your-own-app) · [Explanations by AI](#explanations-by-ai-optional) · [Closing, reopening, updating, removing](#closing-reopening-updating-removing) · [What it can't do](#what-it-cant-do) · [Privacy](#is-it-private) · [Help, it didn't work](#help-it-didnt-work) · [Word list](#word-list)

---

## Get it running

You'll need a Windows or Mac computer, an internet connection and about 500 MB of free space.

### Step 1: Install Node.js

Node.js is a free program that CodeAtlas needs in order to run, a bit like needing a video player before you can watch a film. You install it once and then forget about it.

1. Go to **<https://nodejs.org/en/download>**.
2. Ignore the box full of code at the top. That's for programmers. Scroll down past it and click the button for your computer: **Windows Installer (.msi)** or **macOS Installer (.pkg)**.
3. Open the file you just downloaded and keep clicking **Next** (or **Continue**). When it shows you a licence, tick the box to accept it (on a Mac, click **Agree**). You don't need to change anything else.
4. Click **Install**, and say yes if your computer asks whether that's OK. Click **Finish** (or **Close**) at the end.

### Step 2: Download CodeAtlas

1. Scroll to the top of this page and click the green **Code** button.
2. In the small menu that opens, click **Download ZIP**.
3. Find the file in your Downloads folder. A ZIP is a folder squashed into one file, so you need to unpack it first:
   - **Windows:** right-click it, choose **Extract All…**, then **Extract**.
   - **Mac:** double-click it. If you only see a folder, your Mac has already unpacked it for you.

You now have a folder called **code-atlas-main**. If there's another folder with the same name inside it, open that one too. You're in the right place when you can see a file called **start-codeatlas**.

Keep this folder. CodeAtlas runs from it and saves your projects inside it. If you tend to empty your Downloads, move the folder somewhere safe now, such as your Desktop.

### Step 3: Start it

**On Windows**

1. Double-click **start-codeatlas**.
2. Windows may stop and warn you, because the file came from the internet. That's normal for small free programs. If you see "Windows protected your PC", click **More info**, then **Run anyway**. If you see a security warning with a **Run** button, click **Run**.

**On a Mac**

1. Open the app called **Terminal**. (Press `Command` + `Space`, type `Terminal`, press `Return`.) It's a window where you type instructions instead of clicking.
2. Type `cd` and then a space. Don't press Return yet.
3. Drag the folder that has **start-codeatlas** in it from Finder into the Terminal window. Its location fills itself in. Now press `Return`.
4. Copy this line, paste it in, and press `Return`:

   ```
   node scripts/launch.mjs
   ```

**What happens next**

A plain window with text appears. The first time, it downloads a few things, which can take a few minutes. Dots appear while it's working. When it says **"CodeAtlas is ready"**, your web browser opens and shows this page:

![The first page of CodeAtlas, with the ways to add a project](docs/images/welcome.png)

If your computer uses dark mode, the page will be dark instead of light. Everything is in the same place.

Leave the text window open while you use CodeAtlas. It's the engine. Closing it switches CodeAtlas off.

> **The browser didn't open?** The text window shows an address, usually `http://127.0.0.1:4317`. Type it into your browser's address bar and press Enter. That address means "this computer", so it only works on your own machine.

---

## Your first five minutes

CodeAtlas comes with a small app to practise on: a to-do list called TaskBoard. Nothing you click can break anything.

**1. Open the practice app.** On the first page, click **Practice project**, then **TaskBoard**. After a few seconds you'll see its **Architecture**.

**2. Look at the layers.** Each card is one file. At the top are the files people see, at the bottom the ones that store things. The numbers and the line follow one feature through the files. You can choose another one at the top.

![The files of the to-do app in their layers, with one feature followed through them](docs/images/architecture.png)

**3. Click a card,** for example `taskService.js`. Lines show what it uses and what uses it. On the right it says the same in words. **Open this file** shows even more: each function in it, who calls it, and what to try out after you change it.

![One file with the files that use it, its functions, and what it uses](docs/images/file.png)

**4. Follow a button.** Click **Features** at the top, then **Create task**. This is what happens between someone pressing "Add" and their task being saved: seven steps through five files. Going right means deeper into the app, going left means coming back with the answer. (It's the first picture on this page.)

**5. See where things are kept.** Click **Data**. The app has two tables, `tasks` and `activity`. On the left is the code that writes them, on the right the code that reads them.

![The two tables of the to-do app, what writes them and what reads them](docs/images/data.png)

**6. Copy something for your AI.** Go back to **Features** and press **Copy for your coding AI**. Paste it anywhere to see what's in it.

**Want to see the code itself?** Any function name or address you click takes you to its lines. And the gear at the top right has **Help**, with a list of the words CodeAtlas uses.

---

## Look at your own app

**"I have no idea where my code is."** If you built your app with an AI tool on the web, look for a button called *Export*, *Download code* or *Connect to GitHub*. If you built it on your own computer, it's the folder you opened when you were working on it.

Once you know, click the CodeAtlas sign at the top left to go to your projects, then click **Add a project**. Choose where your code is:

| Your code is… | Do this |
|---|---|
| **in a folder on this computer** | Choose **Folder**, then drop the main folder of your app on the page, or click **Choose a folder**. Pick the one that holds everything. Your browser will ask if CodeAtlas may view (or "upload") the files. Say yes: they only go to CodeAtlas on this same computer. |
| **on GitHub** (a website where people store code) | Choose **GitHub link** and paste the address of the project's page, for example `https://github.com/someone/their-app`. Then click **Read the project**. |
| **in a ZIP file** | Choose **ZIP file** and drop the file on the page. You don't need to unpack it. |

A small app takes seconds. A big one can take several minutes. The Architecture page opens by itself.

**Is your GitHub project private?** (GitHub shows the word *Private* next to its name.) CodeAtlas can't open it from the address alone. The easy way round: sign in to GitHub, open your project, click the green **Code** button and then **Download ZIP**. In CodeAtlas, choose **ZIP file** and use that file. If you'd rather connect CodeAtlas to GitHub directly, click the gear at the top right, then **GitHub access**, and follow the short instructions there.

**Did your AI change something since then?** Click the name of your app at the top left, then **Read again**. The drawings show the new state, and the older version stays in the same menu.

**What kinds of apps does it understand?** It works best with three programming languages: JavaScript, TypeScript and Python. You don't need to know which one your app uses; just try it. With other languages it can still show you the files and the names of what's inside, but not how they work together. If your app turns out to be written in Python, also install [Python](https://www.python.org/downloads/) (free) and start CodeAtlas again before you import it. Without it, CodeAtlas finds much less in Python files.

---

## Explanations by AI (optional)

Everything above works without AI and costs nothing.

If you'd like explanations in plain words, you can connect CodeAtlas to Claude, an AI made by a company called Anthropic. Then **Explain this file** tells you how a file works, you can select lines of code and have them explained, and **Ask** answers any question about your project. Every answer names the places it's based on, and quotes that don't match your code are taken out.

You need an account with Anthropic, and you add a few dollars to it in advance. This is separate from a Claude subscription, so having one doesn't cover it. CodeAtlas keeps an estimate of what you've spent and stops when it reaches $20 in a month, unless you change that.

You'll also need an **API key**, which is a long password that lets CodeAtlas use Claude on your behalf. Treat it like a bank card number and never share it.

**[Follow the step-by-step AI guide →](docs/ai-setup.md)**

---

## Closing, reopening, updating, removing

**To stop:** close the text window.

**To start again another day:** double-click **start-codeatlas** (on a Mac, repeat Step 3). It takes a few seconds from now on, and your projects will still be there.

**To move it:** close CodeAtlas, then move the folder wherever you like. The next start takes a few minutes again and needs the internet.

**To update to a newer version:**

1. Close CodeAtlas.
2. Rename the folder that has **start-codeatlas** in it to **code-atlas-old**, so you don't mix them up.
3. Download and unpack the new version (Step 2).
4. Open **code-atlas-old**, copy the folder called **data**, and paste it into the new folder, next to **start-codeatlas**. Your projects are in there. (Copy it, don't move it, so the old one still works if you want to go back.)
5. Start the new one. The first start takes a few minutes again. When you open a project, the new version reads it again by itself, if that is needed to show you something new. Once you're happy, you can delete **code-atlas-old**.

**To remove it:** delete the CodeAtlas folder. This also deletes your projects in CodeAtlas, but never your original code. You can uninstall Node.js the way you'd uninstall any other program.

---

## What it can't do

CodeAtlas reads your code the way you'd read a recipe: it can tell you what the recipe says, but it isn't in the kitchen watching. So there are things it can't know:

- Which way your app takes when it runs. A function that runs only under a condition is marked **sometimes**.
- Connections your code makes up while it's running, for example a file name put together from pieces. They can be missing from a drawing.
- **"No code was found that reads it"** means exactly that: every file was searched. Something outside your project may still use it.

What a file does is quoted from the first sentence at the top of it, which your AI usually writes. If that sentence is out of date, so is the quote. Without one, CodeAtlas says what it found in the file.

It won't fix or write code for you, and it doesn't look for bugs.

---

## Is it private?

Yes. CodeAtlas runs on your computer and your code stays there. There's no account, and nobody is tracking you.

It only goes online for three things: to download its own parts the first time, to fetch a project from GitHub when you ask it to, and to ask Claude if you've turned the AI on.

If you do turn the AI on, CodeAtlas sends short parts of the code a text is about, and your own questions, to Anthropic. You have to agree to this first, and you choose which projects it may use. Nothing is sent until you press a button or ask a question.

CodeAtlas also looks for passwords and secret keys in your code and hides them. It catches the common kinds, but no tool catches everything, so don't rely on that alone.

The full details are in [Security and privacy](docs/security-privacy.md).

---

## Help, it didn't work

| What you see | What to do |
|---|---|
| **"CodeAtlas needs a free program called Node.js"** (Windows) or **"command not found: node"** (Mac) | Do Step 1. If you've just done it, restart your computer (on a Mac, just close Terminal and open it again) and repeat Step 3. |
| **"Your Node.js is too old"** | Do Step 1 again. The new version replaces the old one. |
| **"CodeAtlas cannot find its own files"** | You're still looking inside the ZIP. Go back to Step 2 and unpack it first. |
| **"Cannot find module"** and **"launch.mjs"** (Mac) | Terminal is looking in the wrong folder. Repeat Step 3 and drag in the folder that has **start-codeatlas** directly inside it. |
| **The dots stopped, or the window seems frozen** | You probably clicked inside the window, which pauses it. Click it once more and press the `Esc` key. |
| **"The download did not finish"** | Check your internet connection and start CodeAtlas again. On a work or school computer, the network may be blocking it; try from home. |
| **"Preparing the pages failed"** or **"CodeAtlas could not start"** | Close the window and start CodeAtlas once more. It sets itself up again, and your projects are kept. |
| **"The problem is the file in which CodeAtlas keeps your projects"** | Starting again won't help here. Read the lines below that sentence: they say what to do. Nothing was deleted. |
| **Windows won't let you run the file at all** | Open the CodeAtlas folder, click once in the address bar at the top of the window, type `cmd` and press Enter. In the black window, type `node scripts\launch.mjs` and press Enter. |
| **The browser says "can't reach this page"** | CodeAtlas isn't running, or the address is different today. Look at the text window: it shows the address to use. If the window is closed, start CodeAtlas again. |
| **A line says some files could not be read** | Click it. It names the files and the reason. You can still use all the rest. |
| **"Reading it again was stopped"** | Click **Read again** next to it whenever you like. |

**Still stuck?** Click **Issues** at the top of this page, then **New issue**, and choose **Bug report**. Say what you did and what you saw; a picture of the window helps a lot. For *Area*, pick **Other** if you're not sure, and leave any box empty that isn't marked as required. (You'll need a free GitHub account. Anyone can read issues, so don't include passwords or keys.)

The starter has been tested on Windows 11. The Mac steps use the same starter but haven't been tried on a real Mac yet, so if something looks different there, please say so.

---

## Word list

| Word | What it means |
|---|---|
| **Code** | The written instructions that make an app work |
| **File** or **script** | One page of those instructions. An app has anything from a few to hundreds. |
| **Function** | A piece of code with a name that does one job, such as `createTask()`. Files work together by calling each other's functions. |
| **Layer** | Files with the same kind of job, such as all files that show something, or all files that store something |
| **Screens** | What people see and press |
| **Behind the screens** | Code that also runs in the browser, but isn't a screen itself |
| **Ways in** | Where requests and commands arrive first, before they're passed on |
| **Logic** | The code that decides what happens |
| **Address** | Something a screen can ask the server for, such as `/api/tasks` |
| **Server** | The part of an app that does the work behind the scenes |
| **Database**, **table** | Where an app keeps its information. A table is one list in it, such as all tasks. |
| **GitHub** | A website where people store and share code. You're probably reading this page on it. |
| **Browser** | The program you use to visit websites, such as Chrome, Edge or Safari |
| **`server/index.js:31`** | A place in the code: the file **index.js** in the folder **server**, line 31 |
| **API key** | A long password that lets one program use another |

---

<details>
<summary><b>For developers</b></summary>

<br>

A local-first TypeScript monorepo: Fastify server on `127.0.0.1`, React SPA, SQLite through `node:sqlite`. Static analysis only; imported code is never executed. Needs Node.js 22.13 or newer. Python 3.8 or newer is optional and gives full-fidelity Python analysis through the standard `ast` module.

```bash
npm ci
npm run build
npm start          # http://127.0.0.1:4317
npm run dev        # hot reload, http://127.0.0.1:5173
npm run check      # typecheck + build + secret scan; run before every push
```

In Windows PowerShell, use `npm.cmd` if scripts are disabled. Settings go in `.env` (copy `.env.example`).

| Read this | For |
|---|---|
| [User guide](docs/user-guide.md) | Every page, way to add a project, and shortcut |
| [Installation and settings](docs/installation.md) | Configuration, limits, troubleshooting |
| [Architecture](docs/architecture.md) · [Decisions](docs/decisions.md) | How it's built and why |
| [What it can analyse](docs/capability-matrix.md) | Support by language and file type |
| [Security and privacy](docs/security-privacy.md) · [Reporting a vulnerability](SECURITY.md) | Threat model, data handling |
| [Contributing](CONTRIBUTING.md) | Workflow, all commands, conventions |
| [Publishing your own copy](docs/publish-to-github.md) | Step-by-step push guide |
| [Requirements](CodeAtlas_BRD.md) · [Traceability](docs/requirements-traceability.md) · [Plan](PLAN.md) · [Progress](PROGRESS.md) | What was asked for and what's done |

**Third-party licenses:** CodeAtlas relies on other open-source packages, each under its own license. All of them are permissive.

</details>

## License

[MIT](LICENSE): use it, change it and share it freely, as long as you keep the license notice.
