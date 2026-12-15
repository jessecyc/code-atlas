# CodeAtlas

**Got an app you don't fully understand? Maybe an AI built it for you. CodeAtlas draws you a map of it and explains, in plain words, what each piece does.**

It's for anyone who has an app's code (the files the app is made of) and wants to understand it. You don't need to know how to code. If you can install a program and click around a website, you can do this.

**New here? Start with [Get it running](#get-it-running).** It takes about 15 minutes, once. A practice app is included, so you can try everything before you go looking for your own code.

![A map of a small to-do app: a box for each part, arrows between them, and an explanation of the selected part on the right](docs/images/map.png)

*A map of a small to-do app. Don't worry about the small print. The steps below tell you what to click and what you can ignore.*

What you can do with it:

- **See the whole app as a map.** Click any box to find out what it is and why it's there.
- **Follow one action step by step.** For example, what really happens when someone presses "Save"?
- **Ask questions** like "What does this app do?" and get an answer that points to the exact place in the code.
- **Learn as you go**, starting with everyday comparisons and going as deep as you like.

It's free, it runs on your own computer, and it only ever reads your code. It never changes it or runs it.

**On this page:** [Get it running](#get-it-running) · [Your first five minutes](#your-first-five-minutes) · [Look at your own app](#look-at-your-own-app) · [Better answers with AI](#better-answers-with-ai-optional) · [Closing, reopening, updating, removing](#closing-reopening-updating-removing) · [What it can't do](#what-it-cant-do) · [Privacy](#is-it-private) · [Help, it didn't work](#help-it-didnt-work) · [Word list](#word-list)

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

![The CodeAtlas welcome page, with the buttons Import your project and Try a demo](docs/images/welcome.png)

If your computer uses dark mode, the page will be dark instead of light. Everything is in the same place.

Leave the text window open while you use CodeAtlas. It's the engine. Closing it switches CodeAtlas off.

> **The browser didn't open?** The text window shows an address, usually `http://127.0.0.1:4317`. Type it into your browser's address bar and press Enter. That address means "this computer", so it only works on your own machine.

---

## Your first five minutes

CodeAtlas comes with a small app to practise on: a to-do list called TaskBoard. Nothing you click can break anything.

**1. Open the practice app.** On the welcome page, click **Try a demo**. Find the **TaskBoard** card and click **Open demo**. After a few seconds you'll see a page describing the app.

**2. Switch to plain language.** At the top right there's a button that says **D1 default**. Click it, choose **D0**, then click **Always use D0**. This sets how simply CodeAtlas explains things:

| Setting | What you get |
|---|---|
| **D0** | Everyday language and comparisons. Start here. |
| **D1 – D2** | What it does in this app, and how |
| **D3 – D5** | How it works underneath, for the curious and the experts |

You can change it whenever you like.

**3. Look at the map.** Click **Architecture** in the row of tabs. Each box is one part of the app, and each arrow means "this part uses that part". If you see **Fit all** at the bottom of the map, click it so that every box is in view.

Now click the box called **Server**. A panel on the right tells you about it. Click the green **Explain** button near the top of the panel, then scroll down in the panel until you see the purple heading **Illustrative example**. It says that a server is *"like a kitchen that takes order tickets, prepares the dish and sends it back out"*. Further down, the panel is written for programmers. You can skip that part.

**4. Follow an action.** Click **Flows**, then **Submit the task form** in the list on the left. Now press **Next** a few times. You're watching what happens between someone pressing the button and their task being saved.

![A walkthrough of what happens when someone submits the task form, one step at a time](docs/images/walkthrough.png)

You'll see red labels that say **Error path**. Nothing is broken. They mean the walkthrough also shows what the app does when something goes wrong, for example when a task has no name.

**5. Ask something.** Click the green **Ask** button at the top. If you see **Ask about the whole project instead**, click that first. Then type a question such as *What does this app do?* and click the **Ask** button below the box.

![The question "What does this app do?" and an answer listing what the app is, what it can do and its main parts](docs/images/ask.png)

The green underlined bits are links to the exact lines of code an answer is based on, so you (or a developer friend) can check that it's true. The blue **Offline** label doesn't mean your internet is down. It means the answer was made without AI. Click the **X** at the top of the panel when you're done.

Some answers use technical words. Skip what you don't need, or look for the names: they're usually the same ones you saw on the map.

**Want to be guided?** Click **Learn** and pick **Understand the app**. You'll get a list of lessons, each with a rough time. Do as many as you like, skip any you don't need, and stop whenever you want.

---

## Look at your own app

**"I have no idea where my code is."** If you built your app with an AI tool on the web, look for a button called *Export*, *Download code* or *Connect to GitHub*. If you built it on your own computer, it's the folder you opened when you were working on it.

Once you know, click **CodeAtlas** at the top left to go back to your list of projects, then click **Import project**. Choose where your code is:

| Your code is… | Do this |
|---|---|
| **on GitHub** (a website where people store code) | Choose **GitHub URL** and paste the address of the project's page, for example `https://github.com/someone/their-app` |
| **in a folder on this computer** | Choose **Folder**, click **Choose a folder…** (in Safari or Firefox, the button under **Project folder**) and pick the main folder of your app, the one that holds everything. Your browser will ask if CodeAtlas may view (or "upload") the files. Say yes: they only go to CodeAtlas on this same computer. |
| **in a ZIP file** | Choose **ZIP file** and pick the file. You don't need to unpack it. |

Then:

1. Click **Next**.
2. The second screen has settings you can leave alone. Scroll down and click **Next** again.
3. The third screen asks about you. Answer the questions and click **Save and continue**, or just click **Skip**.
4. Click **Start analysis**.

A small app takes seconds. A big one can take a few minutes.

**Is your GitHub project private?** (GitHub shows the word *Private* next to its name.) CodeAtlas can't open it from the address alone. The easy way round: sign in to GitHub, open your project, click the green **Code** button and then **Download ZIP**. In CodeAtlas, choose **ZIP file** and pick that file. If you'd rather connect CodeAtlas to GitHub directly, click the gear at the top right, then **GitHub access**. Those steps are more technical.

**What kinds of apps does it understand?** It works best with three programming languages: JavaScript, TypeScript and Python. You don't need to know which one your app uses; just try it. With other languages it can still show you the files and the main pieces, but not the step-by-step walkthroughs. If your app turns out to be written in Python, also install [Python](https://www.python.org/downloads/) (free) and start CodeAtlas again before you import it. Without it, the walkthroughs will be almost empty.

---

## Better answers with AI (optional)

Everything above works without AI and costs nothing. Those answers are put together from what CodeAtlas finds in the code, so they can be short and a bit technical.

If you'd like longer, more natural answers, you can connect CodeAtlas to Claude, an AI made by a company called Anthropic. You need an account with Anthropic, and you add a few dollars to it in advance. This is separate from a Claude subscription, so having one doesn't cover it. CodeAtlas keeps an estimate of what you've spent and stops when it reaches $20 in a month, unless you change that.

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
4. Open **code-atlas-old**, copy the folder called **data**, and paste it into the new folder, next to **start-codeatlas**. Your projects are in there.
5. Start the new one. The first start takes a few minutes again. Once you can see your projects, you can delete **code-atlas-old**.

**To remove it:** delete the CodeAtlas folder. This also deletes your projects and notes in CodeAtlas, but never your original code. You can uninstall Node.js the way you'd uninstall any other program.

---

## What it can't do

CodeAtlas reads your code the way you'd read a recipe: it can tell you what *should* happen, but it isn't in the kitchen watching. When it's sure of something it says so and shows you where it looked. When it's working something out, it says **Inferred**. When it can't tell, it says that too. It can still get things wrong, so check anything important.

It won't fix or write code for you, and it can't promise to find every bug.

---

## Is it private?

Yes. CodeAtlas runs on your computer and your code stays there. There's no account, and nobody is tracking you.

It only goes online for three things: to download its own parts the first time, to fetch a project from GitHub when you ask it to, and to ask Claude if you've turned the AI on.

If you do turn the AI on, CodeAtlas sends your question and the relevant pieces of code to Anthropic. The same goes for answers you type in Learn exercises. It also sends short pieces of code when you import or refresh a project, so that Claude can write summaries. You have to agree to this first, and you choose which projects it may use. You can switch the automatic summaries off.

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
| **Windows won't let you run the file at all** | Open the CodeAtlas folder, click once in the address bar at the top of the window, type `cmd` and press Enter. In the black window, type `node scripts\launch.mjs` and press Enter. |
| **The browser says "can't reach this page"** | CodeAtlas isn't running, or the address is different today. Look at the text window: it shows the address to use. If the window is closed, start CodeAtlas again. |
| **Your project says "Partial"** | CodeAtlas understood most of it but not everything, and it would rather tell you than guess. You can still use all the rest. |

**Still stuck?** Click **Issues** at the top of this page, then **New issue**, and choose **Bug report**. Say what you did and what you saw; a picture of the window helps a lot. For *Area*, pick **Other** if you're not sure, and leave any box empty that isn't marked as required. (You'll need a free GitHub account. Anyone can read issues, so don't include passwords or keys.)

The starter has been tested on Windows 11. The Mac steps use the same starter but haven't been tried on a real Mac yet, so if something looks different there, please say so.

---

## Word list

| Word | What it means |
|---|---|
| **Code** | The written instructions that make an app work |
| **Project** or **repository** | All the files that make up one app |
| **GitHub** | A website where people store and share code. You're probably reading this page on it. |
| **Browser** | The program you use to visit websites, such as Chrome, Edge or Safari |
| **Import** | Letting CodeAtlas read a project so it can draw the map |
| **Architecture** | How the parts of an app fit together. In CodeAtlas, it's the map. |
| **Flow** | Everything that happens, in order, after one action such as pressing a button |
| **Server** | The part of an app that does the work behind the scenes |
| **Database** | Where an app keeps its information, like a very strict filing cabinet |
| **Source-confirmed** | CodeAtlas found this directly in the code |
| **Inferred** | CodeAtlas worked this out from clues. It's likely, but not certain. |
| **Offline** | This answer was made without AI. Your internet is fine. |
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
| [User guide](docs/user-guide.md) | Every screen, import option and shortcut |
| [Installation and settings](docs/installation.md) | Configuration, limits, troubleshooting |
| [Architecture](docs/architecture.md) · [Decisions](docs/decisions.md) | How it's built and why |
| [What it can analyse](docs/capability-matrix.md) | Support by language and file type |
| [Security and privacy](docs/security-privacy.md) · [Reporting a vulnerability](SECURITY.md) | Threat model, data handling |
| [Contributing](CONTRIBUTING.md) | Workflow, all commands, conventions |
| [Publishing your own copy](docs/publish-to-github.md) | Step-by-step push guide |
| [Requirements](CodeAtlas_BRD.md) · [Traceability](docs/requirements-traceability.md) · [Plan](PLAN.md) · [Progress](PROGRESS.md) | What was asked for and what's done |

**Third-party licenses:** CodeAtlas relies on other open-source packages, each under its own license. Nearly all are permissive. The map layout engine, `elkjs`, is EPL-2.0, so if you hand out a *built* copy of the web app (`web/dist`), include the elkjs license notice.

</details>

## License

[MIT](LICENSE): use it, change it and share it freely, as long as you keep the license notice.
