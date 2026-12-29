/** What CodeAtlas stores, what it sends and to whom, and how to delete it: shown in Settings with today's counts. */
import type { AiAccessInfo, GitHubAccessSettings, PrivacyResponse } from '@codeatlas/shared';
import { upgradeCopies } from '../db/index.js';
import type { AppContext } from './types.js';

const WHAT_IS_SENT =
  'For an explanation or a question: the README of the project, facts read from the code (such as its parts, what it can do, and the names of its settings, services and libraries) and ' +
  'excerpts of the files it is about, with file names and line numbers. With a question, also what you wrote and the last questions and answers of the same conversation. ' +
  'Likely secrets are replaced before a file is stored and once more before anything is sent. Files that CodeAtlas left closed and your API key are never part of it.';

function aiStatus({ state, message }: AiAccessInfo): string {
  if (state === 'ready') return '**AI is currently on.** It is used only for projects where you allowed it.';
  if (state === 'off' || state === 'no-key') return '**AI is currently off.** Nothing is sent to Anthropic.';
  return `**AI is on, but cannot be used right now.** ${message}`;
}

function githubStatus({ tokenSource }: GitHubAccessSettings): string {
  if (tokenSource === 'settings') return '**A GitHub token is saved in Settings.**';
  if (tokenSource === 'env') return '**A GitHub token comes from the environment variable `CODEATLAS_GITHUB_TOKEN`.**';
  return 'There is no GitHub token, so only public repositories can be imported.';
}

function countStored(app: AppContext): PrivacyResponse['stored'] {
  const { db, workspaceId } = app.repos;
  const inProjects = (table: string) => db.count(`SELECT COUNT(*) AS n FROM ${table} t JOIN projects p ON p.id = t.project_id WHERE p.workspace_id = ?`, workspaceId);
  const inWorkspace = (table: string) => db.count(`SELECT COUNT(*) AS n FROM ${table} WHERE workspace_id = ?`, workspaceId);
  return {
    projects: inWorkspace('projects'),
    revisions: inProjects('revisions'),
    files: inProjects('files'),
    notes: inWorkspace('notes'),
    // with at least one answer written by AI; an earlier CodeAtlas also kept answers it put together without AI
    conversations: db.count(
      `SELECT COUNT(DISTINCT c.id) AS n FROM conversations c JOIN answers a ON a.conversation_id = c.id
       WHERE c.workspace_id = ? AND CASE WHEN json_valid(a.json) THEN json_extract(a.json, '$.mode') END = 'ai'`,
      workspaceId,
    ),
    aiTexts: inProjects('ai_content'),
  };
}

export function buildPrivacy(app: AppContext): PrivacyResponse {
  const access = app.settings.access();
  const stored = countStored(app);
  const { host, loopback, dataDir } = app.opts;
  const copies = upgradeCopies(dataDir);

  const markdown = `# How CodeAtlas handles your data

CodeAtlas runs **on this computer**, for one person. ${
    loopback
      ? 'Other computers cannot reach it.'
      : `It answers at the address \`${host}\`, so **other computers in your network may reach it**. Importing a folder by its path is switched off for that reason.`
  }

CodeAtlas never runs the code you import, never installs anything for it and never changes it.

## What is stored

Everything is in one folder: \`${dataDir}\`. On macOS and Linux, other accounts on this computer (except an administrator) cannot open the files in it.

- **Database (\`codeatlas.db\`):**
  - your projects and their versions, with a copy of every text file that was read. Likely secrets are replaced in this copy, but finding all of them is never guaranteed;
  - what CodeAtlas found in the code;
  - texts written by AI (${stored.aiTexts} right now): the explanations you asked for, and summaries an earlier CodeAtlas had written;
  - your questions with their answers;
  - what you kept with an earlier CodeAtlas, if you did: notes, saved places, names for parts, and what you learned. No page shows them any more;
  - settings, what AI has cost, and counts of what was used in the app. These counts never contain code, questions or texts.
- **Copies from before an upgrade (named like \`codeatlas.before-format-6.db\`):** before a newer CodeAtlas changes the form of the database, it writes a copy of it here, with the same kind of content. Your saved API key and GitHub token are left out. ${
    copies.length ? `There ${copies.length === 1 ? 'is one' : `are ${copies.length}`} right now.` : 'There is none right now.'
  } Delete a copy when you no longer want to go back to the CodeAtlas it belongs to.
- **Uploads (\`uploads/\`):** a ZIP file or folder you upload is written here **as it is** while it is read. It is deleted as soon as an analysis of it succeeds. If reading fails or you cancel it, the upload stays so that you can try again, until a later try succeeds or you delete the project. Folder uploads never write files that are secret-bearing by name (such as \`.env\` and private keys); only their name and size are noted. A ZIP file is kept whole, including such files, until it is deleted.
- **Anthropic API key:** a key you enter in Settings is in the database, not encrypted. CodeAtlas never shows it again and never writes it to a log. A key from the environment variable \`ANTHROPIC_API_KEY\` is not stored.
- **GitHub token (only for private repositories):** a token you enter in Settings is in the database, not encrypted, and is never shown again or written to a log. It is used before a token from the environment variable \`CODEATLAS_GITHUB_TOKEN\`, which is not stored. Removing it in Settings deletes it. Use a token that can only read, and only the repositories you want to import.
- **Private repositories** are stored like any other project. The download itself is deleted right after the import.

Files that usually hold secrets (\`.env\`, private keys, passwords) and folders with installed or built files stay closed. You can add your own rules for each project.

## What is sent, and to whom

- **Anthropic, for AI:** ${aiStatus(access)}
  Something is sent only when AI is on, a key is there, you accepted this, **and** you allowed AI for the project. This is checked again before every request. ${WHAT_IS_SENT}
  CodeAtlas writes nothing by itself: something is sent only when you press a button or ask a question. The monthly limit you set applies to all of it. Testing your key sends one fixed sentence and no code. Anthropic decides how long it keeps what was sent; CodeAtlas cannot take it back.
- **GitHub, for importing:** CodeAtlas downloads the repository you asked for from \`api.github.com\` and \`codeload.github.com\`. It never changes anything there. ${githubStatus(app.settings.githubSettings())}
  The token is sent only to \`api.github.com\`: to find branches, to see whether a repository is private and whom the token belongs to, to list repositories when you open the list, and to ask for the download of a private repository. The download then comes from a short-lived link, without the token.
- **Nobody else.** CodeAtlas has no usage reports and contacts no other service.

## How long it stays, and how to delete it

- Older versions of a project stay until you delete them.
- Texts written by AI stay when the code changes, when you switch the model and when you turn AI off. You can delete them for each project.
- **Deleting a project** deletes its versions, file copies, results, uploads, texts written by AI, questions and answers, and what you kept about it with an earlier CodeAtlas (notes, saved places, names, what you learned). The database overwrites the deleted parts.
- **What stays after that:** what an earlier CodeAtlas kept about what you learned in general, and what AI has cost (without the name of the project), so that the monthly limit stays right.
- CodeAtlas cannot delete what was already sent to Anthropic, files you downloaded from CodeAtlas, or your own copies of the folder.
- A copy made before an upgrade keeps everything but your saved keys as it was then, also projects you deleted later. Delete such a copy yourself in the folder above.
`;
  return {
    markdown,
    dataDir,
    upgradeCopies: copies,
    stored,
    externalCalls: {
      enabled: access.state === 'ready',
      provider: app.settings.get().ai.provider === 'none' ? 'none' : 'Anthropic',
      model: access.model,
      sentDataDescription: WHAT_IS_SENT,
    },
  };
}
