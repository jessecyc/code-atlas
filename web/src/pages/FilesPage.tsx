/** Files: every file and its job in one table; ?path= opens one with everything connected to it. */
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Code2 } from 'lucide-react';
import { BLUEPRINT_LAYERS, type BlueprintFile, type BlueprintFileResponse, type FileFunction } from '@codeatlas/shared';
import { Button, EmptyState, PageHead, Section, Skeleton } from '../components/ui';
import { ExplainPanel } from '../features/ask/ExplainPanel';
import { fileText } from '../features/blueprint/agentText';
import { pageUrl, useFile, type Shown, type Urls } from '../features/blueprint/data';
import { Job } from '../features/blueprint/FileCard';
import { CopyForAgent, NothingToDraw, VersionSwitch, WithBlueprint, type PageData } from '../features/blueprint/Frame';
import { LayerTag } from '../features/blueprint/layers';
import { callText, fileName, shortNames } from '../features/blueprint/names';
import { Relations } from '../features/blueprint/Relations';
import { errorMessage } from '../lib/api';
import { count } from '../lib/words';

export function FilesPage() {
  const [sp] = useSearchParams();
  const path = sp.get('path');
  return <WithBlueprint label="Opening the files">{(page) => (path ? <OneFile key={path} {...page} path={path} /> : <AllFiles {...page} />)}</WithBlueprint>;
}

const ends = (links: { from: string; to: string }[] | undefined, end: 'from' | 'to') => [...new Set((links ?? []).map((l) => l[end]))];

/** File names in a table cell: the first ones, and how many more there are. */
function Names({ paths, names, urls, max = 3 }: { paths: string[]; names: Map<string, string>; urls: Urls; max?: number }) {
  if (!paths.length) return <span className="muted">–</span>;
  return (
    <span className="bp-names">
      {paths.slice(0, max).map((p) => (
        <Link key={p} to={urls.file(p)}>
          {names.get(p) ?? fileName(p)}
        </Link>
      ))}
      {paths.length > max ? <span className="muted">+{paths.length - max}</span> : null}
    </span>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// All files
// ---------------------------------------------------------------------------------------------------------------

function AllFiles({ data, shown, urls }: PageData) {
  const [find, setFind] = useState('');
  const wanted = find.trim().toLowerCase();
  const files = shown.files.filter((f) => !wanted || `${f.path} ${f.job?.text ?? ''} ${f.main.join(' ')}`.toLowerCase().includes(wanted));
  // package.json and .env are files too: somebody who looks for them must not read that they are not there
  const others = wanted ? data.others.map((g) => ({ ...g, files: g.files.filter((p) => p.toLowerCase().includes(wanted)) })).filter((g) => g.files.length) : data.others;
  return (
    <div className="ui-page bp-wide">
      <PageHead title="Files" lede="Every file of your app, what it does and how it is connected." />
      <div className="bp-tools">
        <input
          className="input bp-find"
          type="search"
          placeholder="Find a file, a function or a word"
          aria-label="Find a file, a function or a word"
          value={find}
          onChange={(e) => setFind(e.target.value)}
        />
        <VersionSwitch data={data} />
      </div>
      {files.length || others.length ? null : wanted ? (
        <EmptyState title="No file matches">Try a part of its name, or a word from what it does.</EmptyState>
      ) : (
        <NothingToDraw data={data} urls={urls} />
      )}
      {BLUEPRINT_LAYERS.map((layer) => {
        const mine = files.filter((f) => f.layer === layer.id);
        return mine.length ? (
          <section key={layer.id} className="bp-group" aria-label={layer.label}>
            <h2>
              <LayerTag layer={layer.id} /> <span>{layer.means}</span>
            </h2>
            <FileTable files={mine} shown={shown} urls={urls} />
          </section>
        ) : null;
      })}
      <Others key={String(Boolean(wanted))} groups={others} urls={urls} open={Boolean(wanted)} />
    </div>
  );
}

const MAX_OTHERS = 60;

function FileTable({ files, shown, urls }: { files: BlueprintFile[]; shown: Shown; urls: Urls }) {
  const names = shortNames(shown.files.map((f) => f.path));
  return (
    <div className="bp-table-scroll">
      <table className="bp-table bp-files">
        <thead>
          <tr>
            <th scope="col">File</th>
            <th scope="col">What it does</th>
            <th scope="col">Main functions</th>
            <th scope="col">Used by</th>
            <th scope="col">Uses</th>
          </tr>
        </thead>
        <tbody>
          {files.map((f) => (
            <tr key={f.path}>
              <td>
                <Link to={urls.file(f.path)}>{f.name}</Link>
                <small>{f.folder}</small>
              </td>
              <td>
                <span lang="und">{f.job?.text ?? f.because}</span>
              </td>
              <td>
                {f.main.slice(0, 3).map((n) => (
                  <code key={n}>{callText(n)}</code>
                ))}
              </td>
              <td>
                <Names paths={ends(shown.usedBy.get(f.path), 'from')} names={names} urls={urls} />
              </td>
              <td>
                <Names paths={ends(shown.uses.get(f.path), 'to')} names={names} urls={urls} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** What is in the project besides, so that no file is left without a word. */
function Others({ groups, urls, open }: { groups: PageData['data']['others']; urls: Urls; open: boolean }) {
  if (!groups.length) return null;
  return (
    <Section title="Everything else in your project" note="These files are not in the drawing. Each group says why.">
      <div className="bp-table-scroll">
        <table className="bp-table">
          <tbody>
            {groups.map((g) => (
              <tr key={g.title}>
                <th scope="row">{g.title}</th>
                <td>
                  {g.why}
                  <details open={open}>
                    <summary>{count(g.files.length, 'file')}</summary>
                    <span className="bp-names">
                      {g.files.slice(0, MAX_OTHERS).map((p) => (
                        <Link key={p} to={urls.code(p)}>
                          {p}
                        </Link>
                      ))}
                      {g.files.length > MAX_OTHERS ? <span className="muted">and {g.files.length - MAX_OTHERS} more</span> : null}
                    </span>
                  </details>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// One file
// ---------------------------------------------------------------------------------------------------------------

function OneFile(page: PageData & { path: string }) {
  const { projectId, rev, data, shown, urls, path } = page;
  const [sp] = useSearchParams();
  const detail = useFile(projectId, rev, path);
  const back = (
    <Link className="bp-back" to={pageUrl(projectId, 'files', sp.toString())}>
      <ArrowLeft size={14} aria-hidden /> All files
    </Link>
  );
  if (!detail.data) {
    return (
      <div className="ui-page bp-wide">
        {back}
        {detail.isPending ? (
          <Skeleton lines={8} label="Opening the file" />
        ) : (
          <EmptyState title={fileName(path)} action={<Link className="btn" to={urls.code(path)}>Read it</Link>}>
            {errorMessage(detail.error).message}
          </EmptyState>
        )}
      </div>
    );
  }
  const { file } = detail.data;
  // a file of the other server version: its neighbours are in that version too
  const everything: Shown = file.version !== undefined && file.version !== page.version ? { ...shown, byPath: new Map(data.files.map((f) => [f.path, f])) } : shown;
  const names = shortNames([...everything.byPath.keys()]);
  const features = data.features.filter((f) => f.kind !== 'load' && f.kind !== 'display' && detail.data.features.includes(f.id));
  return (
    <div className="ui-page bp-wide">
      {back}
      <PageHead
        title={file.name}
        lede={file.path}
        actions={
          <>
            <CopyForAgent text={fileText(detail.data, features)} what="this file" />
            <Link className="btn" to={urls.code(file.path)}>
              <Code2 size={15} aria-hidden /> Read the code
            </Link>
          </>
        }
      />
      <div className="bp-about">
        <LayerTag layer={file.layer} />
        <Job file={file} />
        <p className="muted small">
          {file.because} {count(file.lines, 'line')}, {count(file.functions, 'function')}.
          {file.twin ? (
            <>
              {' '}
              The same job in the other server: <Link to={urls.file(file.twin)}>{file.twin}</Link>
            </>
          ) : null}
        </p>
        <ExplainPanel projectId={projectId} rev={rev} subject={{ type: 'node', nodeId: `file:${file.path}` }} title="Explain this file" />
      </div>
      <Section title="How it is connected" note="Point at a file or a function to see only its lines.">
        <Relations data={detail.data} shown={everything} names={names} urls={urls} />
      </Section>
      <IfYouChange detail={detail.data} features={features} names={names} urls={urls} />
      <Functions detail={detail.data} names={names} urls={urls} />
    </div>
  );
}

function IfYouChange({ detail, features, names, urls }: { detail: BlueprintFileResponse; features: PageData['data']['features']; names: Map<string, string>; urls: Urls }) {
  const direct = ends(detail.usedBy, 'from');
  if (!direct.length && !features.length) return null;
  return (
    <Section title="If you change this file" note="What can stop working, and what to try afterwards.">
      <div className="bp-table-scroll">
        <table className="bp-table">
          <tbody>
            <tr>
              <th scope="row">Files that use it directly</th>
              <td>
                <Names paths={direct} names={names} urls={urls} max={20} />
              </td>
            </tr>
            {detail.indirect.length ? (
              <tr>
                <th scope="row">Files that reach it through others</th>
                <td>
                  <Names paths={detail.indirect} names={names} urls={urls} max={10} />
                </td>
              </tr>
            ) : null}
            {features.length ? (
              <tr>
                <th scope="row">Features to try afterwards</th>
                <td>
                  <span className="bp-names">
                    {features.map((f) => (
                      <Link key={f.id} to={urls.feature(f.id)}>
                        {f.title}
                      </Link>
                    ))}
                  </span>
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

const MANY = 25;

function Functions({ detail, names, urls }: { detail: BlueprintFileResponse; names: Map<string, string>; urls: Urls }) {
  const [all, setAll] = useState(false);
  const { file, functions } = detail;
  if (!functions.length) return null;
  // what other files call comes first: that is what the file is there for
  const sorted = [...functions].sort((a, b) => Number(b.calledFrom.length > 0) - Number(a.calledFrom.length > 0) || a.line - b.line);
  const rows = all ? sorted : sorted.slice(0, MANY);
  return (
    <Section title="Its functions" note="A function is one job with a name. The ones other files call come first.">
      <div className="bp-table-scroll">
        <table className="bp-table bp-functions">
          <thead>
            <tr>
              <th scope="col">Function</th>
              <th scope="col">What it does</th>
              <th scope="col">Called by</th>
              <th scope="col">Calls</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((f) => (
              <FunctionRow key={`${f.name}${f.line}`} f={f} to={urls.code(file.path, f.line, f.endLine)} names={names} />
            ))}
          </tbody>
        </table>
      </div>
      {functions.length > MANY ? (
        <Button size="sm" onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${functions.length} functions`}
        </Button>
      ) : null}
    </Section>
  );
}

const MAX_CALLS = 4;

function FunctionRow({ f, to, names }: { f: FileFunction; to: string; names: Map<string, string> }) {
  const calls = (outside: FileFunction['calls'], inside: string[]) => {
    const all = [...outside.map((u) => `${names.get(u.path) ?? fileName(u.path)}${u.name ? ` · ${callText(u.name)}` : ''}`), ...inside.map(callText)];
    if (!all.length) return <span className="muted">–</span>;
    return `${all.slice(0, MAX_CALLS).join(', ')}${all.length > MAX_CALLS ? ` +${all.length - MAX_CALLS}` : ''}`;
  };
  return (
    <tr>
      <td>
        <Link to={to}>
          <code>{callText(f.name)}</code>
        </Link>
        <small>line {f.line}</small>
      </td>
      <td>
        {f.doc ? <span lang="und">{f.doc}</span> : null}
        {f.does.map((d) => (
          <div key={d}>{d.charAt(0).toUpperCase() + d.slice(1)}</div>
        ))}
        {!f.doc && !f.does.length ? <span className="muted">–</span> : null}
      </td>
      <td>{calls(f.calledFrom, f.calledHere)}</td>
      <td>{calls(f.calls, f.callsHere)}</td>
    </tr>
  );
}
