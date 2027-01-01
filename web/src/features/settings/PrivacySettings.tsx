/** What is kept on this computer, what leaves it, and how to delete it. */
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import type { PrivacyResponse } from '@codeatlas/shared';
import { Markdown } from '../../components/Markdown';
import { ErrorState, Section, Skeleton } from '../../components/ui';
import { api, errorMessage, getJson } from '../../lib/api';
import { count, listText } from '../../lib/words';
import { RememberedFolders } from './RememberedFolders';
import { Setting, SettingList } from './Setting';

export function PrivacySettings() {
  const privacy = useQuery({ queryKey: ['privacy'], queryFn: ({ signal }) => getJson<PrivacyResponse>(api.privacy(), signal) });
  return (
    <Section id="privacy" title="Privacy and data">
      {privacy.data ? (
        <WhatIsKept privacy={privacy.data} />
      ) : privacy.error ? (
        <ErrorState title="This could not be loaded" {...errorMessage(privacy.error)} onRetry={() => void privacy.refetch()} />
      ) : (
        <Skeleton lines={6} label="Loading" />
      )}
    </Section>
  );
}

const ONLY_GITHUB = 'Nothing. Only when you add a project from GitHub, CodeAtlas downloads it from there.';
const GITHUB_AND_AI =
  'Parts of the code of projects that may use AI, and your questions about them, go to Anthropic. When you add a project from GitHub, CodeAtlas downloads it from there. Nothing else is sent.';

function WhatIsKept({ privacy }: { privacy: PrivacyResponse }) {
  return (
    <>
      <SettingList label="Privacy and data">
        <Setting
          title="What is kept"
          note={
            <>
              {storedText(privacy.stored)} It is all in one folder: <span className="mono">{privacy.dataDir}</span>
            </>
          }
        />
        {privacy.upgradeCopies.length ? <UpgradeCopies files={privacy.upgradeCopies} /> : null}
        <Setting title="What leaves this computer" note={privacy.externalCalls.enabled ? GITHUB_AND_AI : ONLY_GITHUB} />
        <RememberedFolders />
        <Setting
          title="Deleting"
          note={
            <>
              Every project has its own Delete, on <Link to="/">your projects</Link> and in its settings. To delete everything, close CodeAtlas and delete the folder above. What was sent to Anthropic before cannot be called back
              from here.
            </>
          }
        />
      </SettingList>
      <details className="settings-details">
        <summary>All of it in detail</summary>
        {/* the section already has a title */}
        <Markdown>{privacy.markdown.replace(/^#\s.*\n/, '')}</Markdown>
      </details>
    </>
  );
}

/** Full copies of the database that CodeAtlas wrote before it upgraded the database to a newer form. */
function UpgradeCopies({ files }: { files: string[] }) {
  return (
    <Setting
      title={files.length === 1 ? 'Copy from before an upgrade' : 'Copies from before an upgrade'}
      note={
        <>
          {files.length === 1 ? 'A newer CodeAtlas copied the database before it changed its form. The copy is' : 'A newer CodeAtlas copied the database before it changed its form. The copies are'} in the same folder:{' '}
          {files.map((file, i) => (
            <span key={file}>
              {i ? ', ' : null}
              <span className="mono">{file.split(/[\\/]/).pop()}</span>
            </span>
          ))}
          . {files.length === 1 ? 'It keeps' : 'They keep'} everything but your saved keys as it was then, also projects you deleted later. Delete {files.length === 1 ? 'it' : 'them'} when you no longer want to go back.
        </>
      }
    />
  );
}

/** "Copies of 663 files from 5 projects, with passwords and keys taken out, 3 notes and 12 texts written by AI." */
export function storedText(s: PrivacyResponse['stored']): string {
  if (!s.projects) return 'Nothing yet.';
  const versions = s.revisions > s.projects ? ` in ${count(s.revisions, 'version')}` : '';
  const others = [
    s.notes ? count(s.notes, 'note') : '',
    s.conversations ? `${count(s.conversations, 'conversation')} with the AI` : '',
    s.aiTexts ? count(s.aiTexts, 'text written by AI', 'texts written by AI') : '',
  ].filter(Boolean);
  const copies = `Copies of ${count(s.files, 'file')} from ${count(s.projects, 'project')}${versions}, without the passwords and keys that were found.`;
  return others.length ? `${copies} Also ${listText(others)}.` : copies;
}
