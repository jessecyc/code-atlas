# Turn on AI answers, step by step

CodeAtlas works without AI. If you connect it to Claude, an AI made by a company called Anthropic, the answers read more naturally and you can ask follow-up questions. This costs a little money, which you pay to Anthropic.

You'll get a key first. Then there are four steps inside CodeAtlas, and it shows the same four as a checklist and ticks them off as you go:

1. Add your key.
2. Agree to what gets sent to Anthropic.
3. Switch the AI on.
4. Choose which of your projects may use it.

You can stop at any point, and you can switch the AI off again whenever you like.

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

## Step 1: Add your key

1. Start CodeAtlas the way you always do (double-click **start-codeatlas**; on a Mac, use the Terminal steps in the [README](../README.md#step-3-start-it)).
2. Click the **gear** at the top right, then **AI provider**.
3. Scroll to **Step 1**, paste the key into the box and click **Save key**. CodeAtlas won't show it to you again. That's normal.
4. Click **Test connection**. You should see the word **Working**. The test costs a fraction of a cent. If it fails, the message tells you why and what to do.

Your key is saved on this computer, inside the CodeAtlas folder, and it is **not encrypted**. Don't share that folder, and don't do this on a computer other people use.

## Step 2: Agree to what is sent

Scroll to **Step 2**, read it, and tick **I understand what is sent, to whom and why.**

In short: your question and the pieces of code needed to answer it go to Anthropic, and to nobody else. So do short pieces of code when you import or refresh a project (to write summaries), and the answers you type in Learn exercises (to give you feedback). Passwords and keys that CodeAtlas spots are hidden first. Files that usually hold secrets are never sent.

## Step 3: Switch it on

Under **Step 3**, turn on **Use AI for explanations and answers**.

## Step 4: Choose your projects

Under **Step 4** you'll see a list of your projects. Click **Allow AI** next to one, then tick **Allow AI explanations for this project**. Do this for each project you want to use it with.

When you import a new project, you'll find the same choice on the second screen.

## Try it

Open a project you allowed, click **Ask**, and try *What does this app do?* An answer written by Claude has an **AI** label and links to the exact lines of code. If it still says **Offline**, the note under the label tells you which step is missing.

The **Explain** buttons use Claude now too. You can ask for a *Simpler* or *Deeper* version of any explanation.

---

## What does it cost?

It depends on the question and the size of the code, so try one question and look: click the gear, then **Usage**. The amount there is an estimate. The exact one is in your Anthropic account.

- CodeAtlas stops when its estimate reaches **$20** in a month. You can change that on the **AI provider** page, under **Model and limits**. After any change there, click **Save model and limits**.
- To spend less, choose a cheaper model under **Model and limits**. **Claude Haiku 5.5** is the cheapest, **Claude Sonnet 5.5** is in between, and **Claude Opus 5.5**, the one you start with, gives the best answers.
- When you import or refresh a project that may use AI, Claude also writes short summaries of its main parts. To switch that off, set **Max AI calls per analysis** to 0 under **Model and limits**.
- Opening the same explanation again is free.

## Switching it off

- **Pause it:** turn off **Use AI for explanations and answers**. Everything keeps working without AI.
- **Remove the key:** click **Remove saved key** on the same page.
- **Worried that someone else has your key?** Delete it in the Claude Console. That makes it useless everywhere.

## If something goes wrong

| What you see | What to do |
|---|---|
| Answers still say **Offline** | Check the four steps on the **AI provider** page. The one people miss most is Step 4, allowing AI for the project. |
| *No Anthropic API key is configured* | Do Step 1. |
| *The API key was rejected* | Part of the key may be missing, or the key was deleted or has expired. Create a new one in the Console and save it again. |
| *This API key belongs to the whole organization* | Create a new key and choose a workspace under **Scope**. |
| *Your credit balance is too low* | Add credit in the Console, under **Billing**. |
| *Rate limited* or *Overloaded* | Claude is busy. Wait a minute and try again. |
| *Model not found* | Choose one of the listed models under **Model and limits**, then click **Test connection**. |
| *Monthly spend cap reached* | Raise the limit under **Model and limits**, or wait for next month. |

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
3. Restart CodeAtlas. In **Settings → AI provider**, step 1 now says the key comes from the environment / `.env`. Click **Test connection**.

`.env` is git-ignored, and `npm run scan:secrets` reports it if it is ever about to be committed. A key saved in the app takes precedence over `.env`. To remove this key, delete the line and restart.

**Where a key saved in the app goes:** the local database `data/codeatlas.db`, git-ignored and not encrypted. The field is write-only: no API ever returns the key.

**What is sent:** your question or explanation request; answers you write in Learn exercises; relevant analysis facts (component names, relationships, flow steps); and bounded excerpts of already-**redacted** source code from that project. It goes only to `https://api.anthropic.com`. Excluded files (such as `.env` or private keys), detected secret values and the API key itself are never part of the content.

**Limits:** the monthly spend cap defaults to $20 and accepts any amount or *No monthly cap*. *Max AI calls per analysis* defaults to 50 (up to 500) and only covers the optional summaries written during an import or refresh. Usage is metered per call under **Settings → Usage**, by project, with cache hits; these are estimates from token counts. Explanations are cached by subject, depth and variant.

**Citations:** every code citation in an AI answer is checked against your snapshot, and invalid ones are removed.

**Errors:** 401 rejected key · 404 model not found · 429 rate limited · 529 overloaded. CodeAtlas retries twice before it reports the last two.

</details>
