/** Beside the drawing: what the chosen file does and how it is connected, or where to start when none is chosen. */
import { Link } from 'react-router-dom';
import { ArrowRight, X } from 'lucide-react';
import type { BlueprintFile, BlueprintResponse, Feature, FileLink } from '@codeatlas/shared';
import { Button } from '../../components/ui';
import { count } from '../../lib/words';
import { filesOf, type Shown, type Urls } from './data';
import { LARGE } from './LayerDiagram';
import { LayerTag } from './layers';
import { callText, shortNames } from './names';

export function FileCard({ file, data, shown, version, urls, onSelect }: { file: BlueprintFile; data: BlueprintResponse; shown: Shown; version: number; urls: Urls; onSelect: (path: string | null) => void }) {
  const names = shortNames(shown.files.map((f) => f.path));
  const features = data.features.filter((f) => f.kind !== 'load' && f.kind !== 'display' && filesOf(f, version).includes(file.path));
  return (
    <aside className="bp-side is-file" aria-label={file.name}>
      <div className="bp-side-top">
        <LayerTag layer={file.layer} />
        <Button variant="ghost" size="sm" icon onClick={() => onSelect(null)} aria-label="Close">
          <X size={15} aria-hidden />
        </Button>
      </div>
      <h2>{file.name}</h2>
      <p className="bp-path">{file.path}</p>
      <Job file={file} />
      <Link className="btn primary sm" to={urls.file(file.path)}>
        Open this file <ArrowRight size={14} aria-hidden />
      </Link>
      <LinkList title="Used by" empty="No other file loads it." links={shown.usedBy.get(file.path) ?? []} end="from" names={names} onSelect={onSelect} />
      <LinkList title="Uses" empty="It uses no other file of the app." links={shown.uses.get(file.path) ?? []} end="to" names={names} onSelect={onSelect} />
      {features.length ? (
        <>
          <h3>Features that run through it</h3>
          <ul className="bp-chips">
            {features.slice(0, 8).map((f) => (
              <li key={f.id}>
                <Link to={urls.feature(f.id)}>{f.title}</Link>
              </li>
            ))}
            {features.length > 8 ? <li className="muted">and {features.length - 8} more</li> : null}
          </ul>
        </>
      ) : null}
    </aside>
  );
}

export function Job({ file }: { file: BlueprintFile }) {
  if (!file.job) return <p className="bp-job muted">{file.because}</p>;
  return (
    <p className="bp-job" lang="und" title={file.job.from === 'author' ? `Written at the top of the file, line ${file.job.ref.line ?? 1}` : 'Found in the file'}>
      {file.job.text}
    </p>
  );
}

function LinkList({ title, empty, links, end, names, onSelect }: { title: string; empty: string; links: FileLink[]; end: 'from' | 'to'; names: Map<string, string>; onSelect: (path: string) => void }) {
  return (
    <>
      <h3>
        {title} {links.length ? <span>{links.length}</span> : null}
      </h3>
      {links.length ? (
        <ul className="bp-links">
          {links.map((l) => (
            <li key={`${l[end]}${l.kind}`}>
              <button type="button" onClick={() => onSelect(l[end])}>
                {names.get(l[end])}
              </button>
              <span>{l.names.length ? `${l.kind === 'asks' ? 'asks ' : ''}${l.names.slice(0, 3).map(callText).join(', ')}${l.names.length > 3 ? ` +${l.names.length - 3}` : ''}` : l.kind === 'asks' ? 'asks it for data' : 'loads it'}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">{empty}</p>
      )}
    </>
  );
}

/** Nothing is chosen: how to read the drawing, and the files most of the app runs through. */
export function StartHere({ shown, feature, onSelect }: { shown: Shown; feature: Feature | null; onSelect: (path: string) => void }) {
  const names = shortNames(shown.files.map((f) => f.path));
  const busiest = shown.files
    .map((f) => ({ f, users: new Set((shown.usedBy.get(f.path) ?? []).map((l) => l.from)).size, uses: new Set((shown.uses.get(f.path) ?? []).map((l) => l.to)).size }))
    .filter((x) => x.f.layer !== 'helpers' && x.users + x.uses > 2)
    .sort((a, b) => b.users + b.uses - (a.users + a.uses))
    .slice(0, 6);
  return (
    <aside className="bp-side" aria-label="How to read the drawing">
      <h2>How to read it</h2>
      <p className="bp-job">
        Each card is a file{shown.files.length > LARGE ? ', and each stack is a folder: press it to see its files' : ''}.{' '}
        {feature ? (
          <>
            The numbers show the way of one feature, <strong>{feature.title}</strong>, through your files.{' '}
          </>
        ) : null}
        Point at a card to see what it uses and who uses it.
      </p>
      <ul className="bp-legend">
        <li>
          <i className="out" /> files it uses
        </li>
        <li>
          <i className="in" /> files that use it
        </li>
        <li>
          <i className="dashed" /> asked over the network
        </li>
      </ul>
      {busiest.length ? (
        <>
          <h3>Start with these files</h3>
          <p className="small muted">They have the most connections.</p>
          <ul className="bp-links">
            {busiest.map(({ f, users, uses }) => (
              <li key={f.path}>
                <button type="button" onClick={() => onSelect(f.path)}>
                  {names.get(f.path)}
                </button>
                <span>
                  used by {users}, uses {count(uses, 'file')}
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </aside>
  );
}
