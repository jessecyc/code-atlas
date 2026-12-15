# Step-by-step: publish CodeAtlas to your own GitHub repository

This guide pushes the project from your computer to a new GitHub repository, safely. Commands are for **PowerShell on Windows**; macOS/Linux commands are the same unless noted. Everything runs in the project folder (`code-atlas`).

What is already prepared for you:
- **Ignored, never committed:** `.gitignore` excludes `node_modules/`, `data/` (your database, saved keys, imported code), `.env`, `web/dist/`, `eval-results/`, logs and editor junk.
- **Line endings:** `.gitattributes` normalises them to LF.
- **CI** (`.github/workflows/ci.yml`): on every push and pull request it runs typecheck, build, a secret scan and `npm audit`, with read-only permissions.
- **Security scanning:** CodeQL (`codeql.yml`) and Dependabot (`dependabot.yml`).
- **Project files:** `SECURITY.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, issue and PR templates.
- `npm run scan:secrets` checks every file that would be committed.

> **Tests stay on your computer.** `fixtures/`, the test folders and the evaluation are git-ignored, because people who download CodeAtlas do not need them. `npm run check` still runs them for you. Git does not back them up any more, so keep a copy of the project folder somewhere safe.

---

> **Why `npm.cmd` and not `npm`?** Windows PowerShell blocks script files by default, and plain `npm` then fails with *"running scripts is disabled on this system"* (已停用指令碼執行). `npm.cmd` is the same npm and is not blocked, so no security setting has to change. In Command Prompt, macOS or Linux, type `npm`.

## Step 0 — Prerequisites (once)

1. **Git:** run `git --version`. If it is missing, install Git for Windows from <https://git-scm.com/download/win>. It includes *Git Credential Manager*, which handles GitHub sign-in in your browser.
2. **A GitHub account:** <https://github.com/signup>.
3. **Your commit identity** (once per computer). To keep your email private, use your GitHub *no-reply* address: on GitHub, open *Settings → Emails*, tick **Keep my email addresses private**, and copy the address that looks like `12345678+you@users.noreply.github.com`.
   ```powershell
   git config --global user.name "Your Name"
   git config --global user.email "12345678+you@users.noreply.github.com"
   ```

## Step 1 — Pre-flight checks (in the project folder)

```powershell
cd C:\Users\User\Desktop\TestIdeas\code-atlas
npm.cmd run check
```

`npm run check` runs typecheck, all tests (about 2,000), the production build and the secret scan. It must end without errors.

## Step 2 — License (already done: MIT)

The project is MIT-licensed. `LICENSE` is in the project folder and every `package.json` says `"license": "MIT"`, so there is nothing to add on GitHub.

The copyright line reads `Copyright (c) 2026 CodeAtlas contributors`. If you want your own name there, edit that one line in `LICENSE` before you commit.

## Step 3 — Create an EMPTY repository on GitHub

1. Go to <https://github.com/new>.
2. **Repository name:** e.g. `code-atlas`. Choose **Public** or **Private**.
3. **Important:** do **not** tick *Add a README*, *.gitignore* or *license*. The repository must be empty, otherwise your first push is rejected.
4. Click **Create repository** and keep the page open; it shows your repository URL, e.g. `https://github.com/<you>/code-atlas.git`.

`git push` does **not** create the repository for you. If you skip this step, the push fails with *"Repository not found"* (see Step 5).

## Step 4 — Create the local repository and the first commit

```powershell
git init -b main
git add -A
git status
```

Check the `git status` list before committing:
- You should **not** see `data/`, `node_modules/`, `.env` (except `.env.example` files), `fixtures/`, `web/dist/` or `eval-results/`.
- About 460 files are expected.
- Warnings like *"LF will replace CRLF"* are expected and harmless; `.gitattributes` normalises line endings.

If something private shows up, unstage it with `git restore --staged <path>`, add it to `.gitignore`, and run `git add -A` again.

Run the secret scan once more (it now uses git's file list) and commit:

```powershell
npm.cmd run scan:secrets
git commit -m "Initial commit: CodeAtlas"
```

## Step 5 — Connect to GitHub and push

Replace `<you>` with your GitHub username:

```powershell
git remote add origin https://github.com/<you>/code-atlas.git
git push -u origin main
```

The first push opens a **browser sign-in** (Git Credential Manager). Sign in to GitHub and approve.
- **Never** put a token or password inside the remote URL.
- If you use the GitHub CLI instead, run `gh auth login` once before pushing.

### If it says "Repository not found"

```
remote: Repository not found.
fatal: repository 'https://github.com/<you>/code-atlas.git/' not found
```

Nothing is wrong with your files; your commit is safe on your computer. GitHub has no repository at that address that you are allowed to see. Check in this order:

1. **The repository does not exist yet** (the usual reason). Open `https://github.com/<you>/code-atlas` in your browser while signed in. If you get a 404 page, do Step 3, then run `git push -u origin main` again.
2. **The name is different.** Compare the address on the GitHub page with the one git uses:
   ```powershell
   git remote -v
   ```
   If they differ, correct it, then push again:
   ```powershell
   git remote set-url origin https://github.com/<you>/code-atlas.git
   ```
3. **You are signed in to git as someone else.** GitHub also says "not found" when the repository is private and the signed-in account has no access. In Windows, open **Credential Manager → Windows Credentials**, remove the entry `git:https://github.com`, push again, and sign in with the right account.

## Step 6 — If GitHub blocks the push because of a "secret" (push protection)

GitHub may stop the push with *"push declined due to repository rule violations / secret detected"* and list file paths with an unblock link.

**Stop and look at each listed path.** The test data with fake secrets is not published any more, so treat anything GitHub finds as real:

1. Remove it from the commit: `git rm --cached <file>`, add it to `.gitignore`, then `git commit --amend --no-edit`.
2. **Revoke or rotate that secret** with its provider.
3. Push again.

Use the unblock link only when you are certain that the value is made up.

## Step 7 — Check that CI passes

On GitHub, open your repository → **Actions**. Two workflows start:
- **CI:** a few minutes.
- **CodeQL:** the security analysis.

Both should finish with a green check. If CI fails, click the failed step to see the log. The same checks run locally with `npm run check`.

## Step 8 — Turn on GitHub's security features (recommended)

In the repository, open **Settings → Advanced Security** (sometimes called *Code security*):
1. **Dependabot alerts** and **Dependabot security updates:** enable. Version updates are already configured in `.github/dependabot.yml`.
2. **Secret Protection / secret scanning** and **Push protection:** enable (free for public repositories).
3. **Private vulnerability reporting:** enable. `SECURITY.md` tells people to report vulnerabilities privately through it.
4. **Code scanning:** the repository already contains an *advanced* CodeQL workflow (`.github/workflows/codeql.yml`). Do **not** also enable CodeQL **default setup**; GitHub cannot run both.

Optional — protect `main` (*Settings → Rules → Rulesets → New branch ruleset*): target `main`, require a pull request before merging, require status checks *"Typecheck and build"* and *CodeQL*, and block force pushes.

## Step 9 — Finishing touches

- **CI badge:** add it at the top of `README.md` (replace `<you>`), then commit and push:
  ```markdown
  [![CI](https://github.com/<you>/code-atlas/actions/workflows/ci.yml/badge.svg)](https://github.com/<you>/code-atlas/actions/workflows/ci.yml)
  ```
- **Repository details:** in the *About* panel (gear icon on the repository page), add a description and topics (`code-visualization`, `learning`, `static-analysis`, `typescript`).

## Day-to-day after the first push

```powershell
npm.cmd run check                 # before every push
git add -A
git status                    # review what will be committed
git commit -m "Describe your change"
git push
```

**Things that must never be committed:**
- `data/`: your projects, analyses, saved keys.
- `.env`: your API key.
- Any real credential.

`npm run scan:secrets` and GitHub push protection help, but always review `git status` first. If a key ever reaches GitHub, **revoke it immediately** (Anthropic Console, GitHub token settings) — deleting the commit is not enough.

## Starting over with a clean history

Removing a file in a new commit does not erase it: anyone can still open the older versions. To erase them, replace the history.

1. Make one fresh commit from the current files. Your files are not touched, and the old history stays on your computer as `refs/backup/before-cleanup`:
   ```powershell
   git update-ref refs/backup/before-cleanup HEAD
   git checkout --orphan clean
   git add -A
   git commit -m "CodeAtlas"
   git branch -M clean main
   ```
2. On GitHub, open the repository's **Settings → General**, scroll to **Danger Zone**, and click **Delete this repository**. This also deletes its issues, pull requests and settings, and it cannot be undone.
3. Create it again, empty (Step 3), and run `git push -u origin main`.

A forced push (`git push --force`) is not enough when the repository has pull requests, including automatic ones from Dependabot: GitHub keeps their commits. If the repository has forks, or issues you want to keep, ask GitHub Support to remove the old commits instead.

If a **real** secret was in the history, revoke it first. Someone may already have copied it.
