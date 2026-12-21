/** The name of the project, when and from where it was read, what is different now, and how its author describes it. */
import { Link } from 'react-router-dom';
import type { HomeResponse, ProjectAbout } from '@codeatlas/shared';
import { PageHead, Quote } from '../../components/ui';
import { placeUrl, projectBase } from '../../lib/nav';
import { count, whenText } from '../../lib/words';
import { readFrom } from './model';

export function OverviewHead({ home, pinnedRev }: { home: HomeResponse; pinnedRev: string | null }) {
  const { project, revision, about, changed } = home;
  const from = readFrom(project.source, revision);
  return (
    <PageHead
      title={<span lang="und">{about?.title ?? project.name}</span>}
      lede={
        <>
          Read {whenText(revision.importedAt)} from{' '}
          {from.link ? (
            <a href={from.link} target="_blank" rel="noopener noreferrer">
              {from.text}
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          ) : (
            from.text
          )}
          {from.detail ? ` (${from.detail})` : ''}.
          {changed ? <WhatChanged projectId={project.id} changed={changed} revisionId={revision.id} pinnedRev={pinnedRev} /> : null}
        </>
      }
    />
  );
}

function WhatChanged({ projectId, changed, revisionId, pinnedRev }: { projectId: string; changed: NonNullable<HomeResponse['changed']>; revisionId: string; pinnedRev: string | null }) {
  const address = new URLSearchParams({ from: changed.previousRevisionId, to: revisionId, ...(pinnedRev ? { rev: pinnedRev } : {}) });
  return (
    <>
      {' '}
      {changed.files ? `${count(changed.files, 'file')} changed since version ${changed.previousNumber}.` : `No file changed since version ${changed.previousNumber}.`}{' '}
      {changed.files ? (
        <Link className="ui-link" to={`${projectBase(projectId)}/changes?${address}`}>
          See what changed
        </Link>
      ) : null}
    </>
  );
}

/** README sections shown before the rest is folded */
const SECTIONS_SHOWN = 6;

/** The author's own description, and what else the README explains. */
export function AuthorWords({ about, projectId, pinnedRev }: { about: ProjectAbout; projectId: string; pinnedRev: string | null }) {
  const { readmePath, readmeSections } = about;
  // the reader's language, when the author wrote a paragraph in it
  const words = about.inEnglish ?? about.authorWords;
  return (
    <div className="ov-author">
      {words ? (
        <Quote quote={words} from="In the author’s words" />
      ) : (
        <p className="ov-quiet">{readmePath ? 'No file of the project says in one sentence what it is.' : 'The project has no README, and no file says in one sentence what it is.'}</p>
      )}
      {readmeSections.length ? (
        <nav className="ov-readme" aria-label="Sections of the README">
          <span>The README explains</span>
          {readmeSections.slice(0, SECTIONS_SHOWN).map((s) => (
            <Link key={`${s.ref.line} ${s.title}`} lang="und" to={placeUrl(projectId, s.ref, pinnedRev)}>
              {s.title}
            </Link>
          ))}
          {readmeSections.length > SECTIONS_SHOWN ? (
            <Link to={placeUrl(projectId, readmeSections[SECTIONS_SHOWN].ref, pinnedRev)}>and {readmeSections.length - SECTIONS_SHOWN} more</Link>
          ) : null}
        </nav>
      ) : null}
    </div>
  );
}
