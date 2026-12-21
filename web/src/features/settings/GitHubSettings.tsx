/** Read access to private projects on GitHub. Public ones need nothing. */
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ExternalLink } from 'lucide-react';
import type { GitHubStatusResponse } from '@codeatlas/shared';
import { Button, ErrorState, Section, Skeleton } from '../../components/ui';
import { errorMessage } from '../../lib/api';
import { GITHUB_STATUS_KEY, useGitHubStatus } from '../project/GitHubRepoPicker';
import { checkGitHubToken } from '../project/githubUrl';
import { ConfirmButton } from './ConfirmButton';
import { useSaveSettings } from './saveSettings';
import { Setting, SettingList } from './Setting';

const NEW_KEY_URL = 'https://github.com/settings/personal-access-tokens/new';

export function GitHubSettings() {
  const status = useGitHubStatus();
  return (
    <Section id="github" title="GitHub access" note="Only needed for private projects on GitHub.">
      {status.data ? (
        <Access status={status.data} />
      ) : status.error ? (
        <ErrorState title="GitHub access could not be checked" {...errorMessage(status.error)} onRetry={() => void status.refetch()} />
      ) : (
        <Skeleton lines={3} label="Asking GitHub" />
      )}
    </Section>
  );
}

function Access({ status }: { status: GitHubStatusResponse }) {
  const qc = useQueryClient();
  const save = useSaveSettings();
  const askAgain = () => {
    void qc.invalidateQueries({ queryKey: GITHUB_STATUS_KEY });
    void qc.invalidateQueries({ queryKey: ['github-repos'] });
  };
  const change = (token: string | null) => save.mutate({ github: { token } }, { onSuccess: askAgain });
  return (
    <>
      {status.error ? (
        <div className="settings-problem">
          <ErrorState title="GitHub did not accept the access key" message={status.error.message} recovery={status.error.recovery} onRetry={askAgain} />
        </div>
      ) : null}
      <SettingList label="GitHub access">
        <Setting
          title={accessText(status)}
          note={accessNote(status)}
          control={
            status.source === 'settings' ? (
              <ConfirmButton question="Remove the access key?" confirm="Remove" busy={save.isPending} onConfirm={() => change(null)}>
                Remove
              </ConfirmButton>
            ) : null
          }
        />
        <Setting title={status.configured ? 'Use another access key' : 'Give CodeAtlas an access key'} note="GitHub calls it a token. It is saved on this computer only, not encrypted, and is sent to nobody but GitHub.">
          <KeyForm key={`${status.source}:${status.login}`} busy={save.isPending} onSave={change} />
          <HowToGetOne />
          {save.error ? <ErrorState title="It could not be saved" {...errorMessage(save.error)} /> : null}
        </Setting>
      </SettingList>
    </>
  );
}

export function accessText({ configured, error, login }: GitHubStatusResponse): string {
  if (!configured) return 'Private projects cannot be read yet';
  if (error) return 'Private projects cannot be read right now';
  return login ? `Private projects of ${login} can be read` : 'Your private projects can be read';
}

function accessNote({ configured, source }: GitHubStatusResponse): string {
  if (!configured) return 'Public projects can be added without anything.';
  return source === 'env'
    ? 'The access key comes from CODEATLAS_GITHUB_TOKEN, a setting of this computer. Change it there and start CodeAtlas again.'
    : 'CodeAtlas only reads. It changes nothing on GitHub.';
}

function KeyForm({ busy, onSave }: { busy: boolean; onSave: (token: string) => void }) {
  const [token, setToken] = useState('');
  const { error, warning } = checkGitHubToken(token);
  return (
    <form
      className="setting-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (token.trim() && !error) onSave(token.trim());
      }}
    >
      <input
        className="input mono"
        type="password"
        aria-label="GitHub access key"
        placeholder="github_pat_…"
        value={token}
        onChange={(e) => setToken(e.target.value)}
        autoComplete="off"
        spellCheck={false}
        data-1p-ignore
        data-lpignore="true"
        maxLength={300}
        aria-invalid={Boolean(error) || undefined}
      />
      <Button type="submit" loading={busy} disabled={!token.trim() || Boolean(error)}>
        Save
      </Button>
      {error ? <span className="setting-error">{error}</span> : warning ? <span>{warning}</span> : null}
    </form>
  );
}

function HowToGetOne() {
  return (
    <details className="small">
      <summary>How to get one (about 2 minutes)</summary>
      <ol className="setting-steps">
        <li>
          Open{' '}
          <a href={NEW_KEY_URL} target="_blank" rel="noopener noreferrer">
            a new token on GitHub <ExternalLink size={12} aria-hidden />
            <span className="sr-only"> (opens in a new tab)</span>
          </a>{' '}
          and sign in. Give it any name and an end date.
        </li>
        <li>
          Under <strong>Repository access</strong> choose <strong>Only select repositories</strong>, then pick the ones CodeAtlas may read.
        </li>
        <li>
          Under <strong>Permissions</strong> add <strong>Contents</strong> with <strong>Read-only</strong>. Nothing else is needed.
        </li>
        <li>
          Press <strong>Generate token</strong>, copy it, and paste it above. GitHub shows it only once.
        </li>
      </ol>
      <p>For repositories of a company or a team, an owner there may have to approve it.</p>
    </details>
  );
}
