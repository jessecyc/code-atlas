# Turn on AI, step by step

CodeAtlas works without AI: every drawing and table comes straight from your code. If you connect it to Claude, an AI made by a company called Anthropic, it can also explain a file or some lines of code in plain words, and answer your own questions about how your project is built. This costs a little money, which you pay to Anthropic.

You'll need a key first. Then it's one window in CodeAtlas. You can switch the AI off again whenever you like.

---

## Before you start: get a key

An **API key** is a long password that lets one program use another. This one lets CodeAtlas use Claude, and you pay for what it uses.

1. Go to the **Claude Console**: <https://platform.claude.com>. Sign up or sign in. This account is separate from a Claude subscription, so having one doesn't cover it.
2. Open **Billing** and add some credit. You pay in advance, and a few dollars is plenty to try it out.
3. Open **API keys** and click **Create key**. If it first offers other ways to connect, click **Continue with an API key** or **Somewhere else**. Then fill in:
   - **Name:** anything you'll recognise, for example `CodeAtlas`.
   - **Expires:** how long the key will work. After that you make a new one.
   - **Linked account:** your own name, the one marked **(you)**.
   - **Scope:** choose a workspace. Don't choose **Organization**; CodeAtlas can't use those keys.
4. **Copy the key now.** It starts with `sk-ant-` and is shown only once. Treat it like a bank card number: don't send it to anyone, and don't let it appear in a screenshot.

> **Want an extra safety net?** In the Console you can also set a spending limit. Anthropic enforces that one, on top of the limit in CodeAtlas.

## Set it up

1. Start CodeAtlas the way you always do (double-click **start-codeatlas**; on a Mac, use the Terminal steps in the [README](../README.md#step-3-start-it)).
2. Open the project you want to use it with, click **Ask** at the top right, and then **Set up AI**. (The gear at the top right, then **AI**, has the same button.)
3. Read the three lines: what is sent, to whom, and what it costs.
4. Paste your key into **Your key**.
5. Tick **I understand what is sent, to whom, and that it costs money.**
6. Tick **Use AI for** followed by the name of your project. Other projects stay as they are.
7. Click **Turn on AI**. The connection is tried once, which costs less than a cent. If something is wrong, the message says what to do.

That's all. Ask your first question, for example "Why is the code split up into these files?"

Your key is saved on this computer, inside the CodeAtlas folder, and it is **not encrypted**. CodeAtlas won't show it to you again. Don't share that folder, and don't do this on a computer other people use.

**What is sent, in short:** short parts of the code and the README that an answer is about, and your own questions, go to Anthropic, and to nobody else. Passwords and keys that CodeAtlas finds are taken out first. Files that usually hold secrets, such as `.env`, are never sent.

**For another project:** click **Allow AI** where the text would be, or open the gear, **AI**, and switch it on in the list of projects.

## What you get

| Where | What you get |
|---|---|
| **Files**, on the page of a file | **Explain this file**: what it's for and how it works |
| **Code** | An explanation of the file or of the lines you select, also line by line |
| **Ask** | Answers to questions in your own words, about the whole project, one file or the selected lines |

Each explanation comes at three levels: in plain words, how it works, and in depth. Nothing is written, and nothing is sent, until you press the button or ask.

Every text names the places it's based on. Quotes that don't match your code are taken out before you see it. AI can still be wrong, so check what matters.

An explanation is written once and kept. Opening it again is free, even when AI is off. When the code it was written from has changed, it says so.

---

## What does it cost?

It depends on the text and the size of the code, so try one and look: click the gear, then **AI**. The sum of this month is there. It's an estimate; the exact one is in your Anthropic account.

- CodeAtlas stops when its estimate reaches **$20** in a month. You can change that under **AI** in Settings.
- To spend less, choose a cheaper model there. **Claude Haiku 5.5** is the cheapest, **Claude Sonnet 5.5** is in between, and **Claude Opus 5.5**, the one you start with, gives the best answers.
- Turning AI on, changing a setting or allowing a project costs nothing, apart from the one connection test of less than a cent.

## Switching it off

- **Pause it:** gear, **AI**, then switch **AI is on** to off. Nothing is sent any more. What was written stays readable.
- **For one project only:** switch it off in the list there, or in the project's own settings.
- **Remove the key:** click **Remove** next to **Your key**.
- **Worried that someone else has your key?** Delete it in the Claude Console. That makes it useless everywhere.

## If something goes wrong

When AI can't be used, Settings says why in one sentence, with the button that fixes it.

| What you see | What to do |
|---|---|
| **Available with AI** on a project, although AI is on | This project isn't allowed yet. Click **Allow AI**. |
| *The API key was rejected* | Part of the key may be missing, or the key was deleted or has expired. Create a new one in the Console and save it with **Replace**. |
| *This API key belongs to the whole organization* | Create a new key and choose a workspace under **Scope**. |
| *Your credit balance is too low* | Add credit in the Console, under **Billing**. |
| *Rate limited* or *Overloaded* | Claude is busy. Wait a minute and try again. |
| *Model not found* | Choose one of the listed models in Settings, then click **Try it**. |
| The monthly limit is used up | Raise it in Settings, or wait for next month. |

---

<details>
<summary><b>For developers: the key in a .env file, and the details</b></summary>

<br>

**Keep the key out of the database.** Put it in a `.env` file instead of saving it in the app:

1. In the project folder, copy the template: `Copy-Item .env.example .env` (Windows PowerShell) or `cp .env.example .env` (macOS/Linux).
2. Open `.env`, find the line `# ANTHROPIC_API_KEY=`, remove the `#`, and paste your key after the `=`:
   ```
   ANTHROPIC_API_KEY=sk-ant-...your key...
   ```
3. Restart CodeAtlas. In Settings, **Your key** now says that it comes from `ANTHROPIC_API_KEY`. Click **Try it**. You still have to agree once and allow each project.

`.env` is git-ignored, and `npm run scan:secrets` reports it if it is ever about to be committed. A key saved in the app takes precedence over `.env`. To remove this key, delete the line and restart.

**Where a key saved in the app goes:** the local database `data/codeatlas.db`, git-ignored and not encrypted. The field is write-only: no API ever returns the key.

**What is sent:** the request, relevant facts of the analysis (files, connections, steps, places), bounded excerpts of already-**redacted** source code from that project, and your question. It goes only to `https://api.anthropic.com`. Files left closed (such as `.env` or private keys), detected secret values and the API key itself are never part of the content.

**When requests are made:** only after a press or a question. Without a key, without agreement or for a project that isn't allowed, every AI route answers with an error and nothing is sent. Permission is checked before every request.

**Limits:** the monthly limit defaults to $20 and accepts any amount or none. Usage is metered per request from token counts.

**Explanations** are stored per project with the fingerprints of the files they were written from, so CodeAtlas can tell when that code has changed.

**Quotes:** every quote and place in an AI text is checked against the copy of your project, and what doesn't match is removed.

**Errors:** 401 rejected key · 404 model not found · 429 rate limited · 529 overloaded. CodeAtlas retries twice before it reports the last two.

</details>
