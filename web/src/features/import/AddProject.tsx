/**
 * Adding a project on one screen: where it is, one button, then live progress and the Overview. What most people never
 * need is folded under "More options". Used on /import and, for somebody who has no project yet, on the first page.
 */
import { useEffect, useState, type FormEvent } from 'react';
import { ShieldCheck } from 'lucide-react';
import type { AppSettings } from '@codeatlas/shared';
import { Button, ErrorState, Segmented, type SegmentOption } from '../../components/ui';
import { errorMessage } from '../../lib/api';
import { useSettings } from '../../lib/hooks';
import { aiIsOn } from '../ai/aiState';
import { applyServerLimits, uploadLimitFor } from '../project/folderAccess';
import { FolderSourceInput, ZipPicker } from '../project/sourceInputs';
import { EMPTY_DRAFT, whatIsMissing, type ProjectDraft, type SourceWay } from './draft';
import { GitHubSource } from './GitHubSource';
import { MoreOptions } from './MoreOptions';
import { PracticeProjects } from './PracticeProjects';
import { ReadingProgress } from './ReadingProgress';
import { useImport } from './useImport';
import './import.css';

const WAYS: SegmentOption<SourceWay>[] = [
  { value: 'folder', label: 'Folder' },
  { value: 'github', label: 'GitHub link' },
  { value: 'zip', label: 'ZIP file' },
  { value: 'path', label: 'Folder path' },
  { value: 'practice', label: 'Practice project' },
];

const PRIVACY: Record<SourceWay, string> = {
  folder: 'Everything stays on this computer. Nothing in your project is run or changed.',
  zip: 'Everything stays on this computer. Nothing in your project is run or changed.',
  path: 'Everything stays on this computer. Nothing in your project is run or changed.',
  github: 'A copy is downloaded to this computer and stays here. Nothing in it is run.',
  practice: 'They come with CodeAtlas. Nothing is downloaded or sent.',
};

/** a server that is not on the reader's own computer does not read paths */
const waysFor = (settings: AppSettings | undefined) => WAYS.filter((w) => w.value !== 'path' || settings?.allowLocalPathImport);

export function AddProject({ firstWay = 'folder' }: { firstWay?: SourceWay }) {
  const settings = useSettings();
  const limits = settings.data?.limits;
  useEffect(() => {
    applyServerLimits(limits);
  }, [limits]);
  const [draft, setDraft] = useState<ProjectDraft>({ ...EMPTY_DRAFT, way: firstWay });
  const change = (patch: Partial<ProjectDraft>) => setDraft((old) => ({ ...old, ...patch }));
  const reading = useImport();
  const aiOn = aiIsOn(settings.data);

  if (reading.started) return <ReadingProgress reading={reading} />;

  const { way } = draft;
  const missing = whatIsMissing(draft, uploadLimitFor(limits));
  // the drop area says itself what to do; the button follows once there is something to read
  const nothingYet = way === 'practice' || (way === 'folder' && !draft.folder) || (way === 'zip' && !draft.archive);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!missing) reading.start(draft, aiOn);
  };

  return (
    <form className="add-project" onSubmit={submit}>
      <Segmented label="Where the project is" options={waysFor(settings.data)} value={way} onChange={(next) => change({ way: next })} />
      <Source draft={draft} onChange={change} />
      {nothingYet ? null : (
        <>
          <MoreOptions draft={draft} onChange={change} />
          {aiOn ? (
            <label className="choice">
              <input type="checkbox" checked={draft.allowAi} onChange={(e) => change({ allowAi: e.target.checked })} />
              <span>
                <span className="choice-title">Let AI write about this project</span>
                <span className="add-hint">Short parts of its code are sent to Anthropic, and you pay for the texts. You can change this later in the project settings.</span>
              </span>
            </label>
          ) : null}
          {reading.error ? <ErrorState title="The project could not be added" {...errorMessage(reading.error)} /> : null}
          <div className="add-end">
            <Button type="submit" variant="primary" disabled={missing !== null}>
              Read the project
            </Button>
            {missing ? <span role="status">{missing}</span> : null}
          </div>
        </>
      )}
      <p className="add-privacy">
        <ShieldCheck size={16} aria-hidden /> {PRIVACY[way]}
      </p>
    </form>
  );
}

function Source({ draft, onChange }: { draft: ProjectDraft; onChange: (patch: Partial<ProjectDraft>) => void }) {
  switch (draft.way) {
    case 'folder':
      return <FolderSourceInput selection={draft.folder} onChange={(folder) => onChange({ folder })} onZip={(archive) => onChange({ way: 'zip', archive })} />;
    case 'zip':
      return <ZipPicker file={draft.archive} onChange={(archive) => onChange({ archive })} />;
    case 'github':
      return <GitHubSource draft={draft} onChange={onChange} />;
    case 'path':
      return (
        <label className="field">
          <span>Path of the project folder</span>
          <input className="input mono" value={draft.path} onChange={(e) => onChange({ path: e.target.value })} placeholder="C:\Users\me\my-project" spellCheck={false} autoComplete="off" aria-describedby="add-path-hint" />
          <span id="add-path-hint" className="add-hint">
            In Windows: open the folder, press the address line at the top and copy it. CodeAtlas can then read it again later by itself.
          </span>
        </label>
      );
    case 'practice':
      return <PracticeProjects />;
  }
}
