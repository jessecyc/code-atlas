/** Features: what happens in the code when somebody uses the app. One feature as a way through the files, or all in a table. */
import { Link, useSearchParams } from 'react-router-dom';
import type { Feature, FeatureResponse } from '@codeatlas/shared';
import { EmptyState, ErrorState, PageHead, Section, Segmented, Skeleton } from '../components/ui';
import { featureText } from '../features/blueprint/agentText';
import { filesOf, useFeature, type Shown, type Urls } from '../features/blueprint/data';
import { changePlaces } from '../features/blueprint/changePlaces';
import { CopyForAgent, VersionSwitch, WithBlueprint, type PageData } from '../features/blueprint/Frame';
import { Journey } from '../features/blueprint/Journey';
import { LayerTag } from '../features/blueprint/layers';
import { Matrix } from '../features/blueprint/Matrix';
import { callText, fileName, groupBy, shortNames } from '../features/blueprint/names';
import { errorMessage } from '../lib/api';
import { count } from '../lib/words';

const GROUPS: { kind: Feature['kind']; label: string }[] = [
  { kind: 'screen', label: 'On screen' },
  { kind: 'command', label: 'Commands' },
  { kind: 'automatic', label: 'By itself' },
  { kind: 'request', label: 'Requests, no caller found' },
  { kind: 'load', label: 'Loads data' },
  { kind: 'display', label: 'Other buttons' },
];

export function FeaturesPage() {
  return <WithBlueprint label="Following the features">{(page) => <Features {...page} />}</WithBlueprint>;
}

function Features(page: PageData) {
  const { data, shown, version, urls } = page;
  const [sp, setSp] = useSearchParams();
  const table = sp.get('view') === 'table';
  const chosen = data.features.find((f) => f.id === sp.get('id')) ?? data.features[0];
  if (!chosen) {
    return (
      <div className="ui-page">
        <PageHead title="Features" />
        <EmptyState title="No feature was found">CodeAtlas looked for buttons, addresses and commands, and found none in this project.</EmptyState>
      </div>
    );
  }
  const switchTo = (view: string) =>
    setSp((before) => {
      const next = new URLSearchParams(before);
      next.delete('view');
      if (view === 'table') next.set('view', view);
      return next;
    });
  return (
    <div className="ui-page bp-wide">
      <PageHead
        title="Features"
        lede="What happens in the code when somebody uses your app, and which files take part."
        actions={
          <Segmented
            label="View"
            options={[
              { value: 'one', label: 'One feature' },
              { value: 'table', label: 'All features and files' },
            ]}
            value={table ? 'table' : 'one'}
            onChange={switchTo}
          />
        }
      />
      {data.versions.length > 1 ? (
        <div className="bp-tools">
          <VersionSwitch data={data} />
        </div>
      ) : null}
      {table ? (
        <Section title="Which feature uses which file" note="The number is the place of the file on the feature's way. A full column is a file that many features depend on: change it with care.">
          <Matrix features={data.features.filter((f) => f.kind !== 'load' && f.kind !== 'display' && filesOf(f, version).length > 1)} shown={shown} version={version} urls={urls} />
        </Section>
      ) : (
        <div className="bp-with-list">
          <FeatureList features={data.features} chosen={chosen} version={version} urls={urls} />
          <OneFeature key={`${chosen.id}${version}`} {...page} feature={chosen} />
        </div>
      )}
    </div>
  );
}

function FeatureList({ features, chosen, version, urls }: { features: Feature[]; chosen: Feature; version: number; urls: Urls }) {
  return (
    <nav className="bp-list" aria-label="Features">
      {GROUPS.map(({ kind, label }) => {
        const items = features.filter((f) => f.kind === kind);
        return items.length ? (
          <div key={kind}>
            <h2>{label}</h2>
            <ul>
              {items.map((f) => (
                <li key={f.id}>
                  <Link to={urls.feature(f.id)} aria-current={f === chosen ? 'true' : undefined}>
                    <span>{f.title}</span>
                    <small>{count(filesOf(f, version).length, 'file')}</small>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ) : null;
      })}
    </nav>
  );
}

function OneFeature({ projectId, rev, feature, shown, version, urls }: PageData & { feature: Feature }) {
  const detail = useFeature(projectId, rev, feature.id, Math.min(version, feature.files.length - 1));
  const names = shortNames(shown.files.map((f) => f.path));
  return (
    <div className="bp-feature">
      <div className="bp-feature-head">
        <div>
          <h2>{feature.title}</h2>
          <Trigger feature={feature} />
        </div>
        <div className="ui-actions">
          {detail.data ? <CopyForAgent text={featureText(detail.data)} what="this feature" /> : null}
          <Link className="btn" to={urls.architecture(feature.id)}>
            Show in the architecture
          </Link>
        </div>
      </div>
      {detail.isPending ? <Skeleton lines={8} label="Following the feature through the files" /> : null}
      {detail.error ? <ErrorState title="The feature could not be followed" {...errorMessage(detail.error)} onRetry={() => void detail.refetch()} /> : null}
      {detail.data ? (
        <>
          {feature.kind === 'display' ? <p className="muted">No saving, no request and no AI was found behind this button.</p> : null}
          <Journey data={detail.data} shown={shown} names={names} urls={urls} />
          <OpenEnds feature={feature} urls={urls} />
          <WhereToChange data={detail.data} names={names} urls={urls} />
          <FilesInIt data={detail.data} shown={shown} names={names} urls={urls} />
        </>
      ) : null}
    </div>
  );
}

function Trigger({ feature }: { feature: Feature }) {
  if (feature.about) return <p lang="und">{feature.about}</p>;
  if (feature.kind === 'load') return <p>Runs when a screen opens, or when another program asks for the data.</p>;
  if (feature.kind === 'request') return <p>No code of this project was found that asks for it. Another program may, or a screen in a way that CodeAtlas cannot follow.</p>;
  const [first, ...rest] = feature.triggers;
  if (!first) return null;
  return (
    <p>
      Starts with <span lang="und">“{first.label}”</span>
      {rest.length ? <span title={rest.map((t) => t.label).join(', ')}> and {rest.length} more</span> : null} in <code>{fileName(first.ref.path)}</code>
    </p>
  );
}

/** Where the way could not be followed to its end. Without this, a missing step would look like nothing happens. */
function OpenEnds({ feature, urls }: { feature: Feature; urls: Urls }) {
  if (!feature.open.length) return null;
  return (
    <Section title="What could not be followed" note="Something more may happen here. The line in the code shows where to look.">
      <ul className="bp-open">
        {feature.open.map(({ text, ref }) => (
          <li key={text}>
            {text}{' '}
            <Link to={urls.code(ref.path, ref.line)}>
              {fileName(ref.path)}
              {ref.line ? `, line ${ref.line}` : ''}
            </Link>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** Before asking an AI for a change, or making one: the file where it belongs. */
function WhereToChange({ data, names, urls }: { data: FeatureResponse; names: Map<string, string>; urls: Urls }) {
  const places = changePlaces(data.stops);
  if (places.length < 2) return null;
  return (
    <Section title="Where to change what">
      <dl className="bp-places">
        {places.map(({ what, files }) => (
          <div key={what}>
            <dt>{what}</dt>
            {files.map(({ path, runs }) => (
              <dd key={path}>
                <Link to={urls.file(path)}>{names.get(path) ?? fileName(path)}</Link>
                {runs.map((r) => (
                  <Link key={`${r.name}${r.line}`} className="bp-place-fn" to={urls.code(path, r.line)}>
                    {callText(r.name)}
                  </Link>
                ))}
              </dd>
            ))}
          </div>
        ))}
      </dl>
    </Section>
  );
}

const DOES_WORD: Record<string, string> = { saves: 'Saves', reads: 'Reads', deletes: 'Deletes', 'asks-ai': 'Asks', contacts: 'Contacts' };

function FilesInIt({ data, shown, names, urls }: { data: FeatureResponse; shown: Shown; names: Map<string, string>; urls: Urls }) {
  const parts = [...groupBy(data.stops, (s) => s.path)].map(([path, stops]) => ({
    path,
    file: shown.byPath.get(path),
    runs: [...new Map(stops.flatMap((s) => s.runs).map((r) => [`${r.name}${r.line}`, r])).values()],
    does: [...new Set(stops.flatMap((s) => s.does.filter((d) => DOES_WORD[d.kind]).map((d) => `${DOES_WORD[d.kind]} ${d.text}`)))],
  }));
  return (
    <Section title="What each file does here" note={data.helpers.length ? `It also uses ${data.helpers.map(fileName).join(', ')}, which many features share.` : undefined}>
      <div className="bp-table-scroll">
        <table className="bp-table">
          <thead>
            <tr>
              <th scope="col">File</th>
              <th scope="col">Its functions in this feature</th>
              <th scope="col">Data and services</th>
            </tr>
          </thead>
          <tbody>
            {parts.map(({ path, file, runs, does }) => (
              <tr key={path}>
                <td>
                  <Link to={urls.file(path)}>{names.get(path) ?? fileName(path)}</Link>
                  {file ? <LayerTag layer={file.layer} /> : null}
                </td>
                <td>
                  <ul className="bp-fns">
                    {runs.map((r) => (
                      <li key={`${r.name}${r.line}`}>
                        <Link to={urls.code(path, r.line)}>
                          <code>{callText(r.name)}</code>
                        </Link>
                        {r.doc ? <span lang="und">{r.doc}</span> : null}
                      </li>
                    ))}
                  </ul>
                </td>
                <td>
                  {does.map((d) => (
                    <div key={d}>{d}</div>
                  ))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}
