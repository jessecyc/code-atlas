/** Architecture: how the app is built. One drawing of all files in layers, and a table of who works with whom. */
import { Link, useSearchParams } from 'react-router-dom';
import { BLUEPRINT_LAYERS, type BlueprintLayer, type Feature, type FileLink } from '@codeatlas/shared';
import { EmptyState, PageHead, Section } from '../components/ui';
import { filesOf, type Shown, type Urls } from '../features/blueprint/data';
import { FileCard, StartHere } from '../features/blueprint/FileCard';
import { VersionSwitch, WithBlueprint, type PageData } from '../features/blueprint/Frame';
import { LayerDiagram } from '../features/blueprint/LayerDiagram';
import { LayerTag } from '../features/blueprint/layers';
import { callText, shortNames } from '../features/blueprint/names';
import { count } from '../lib/words';

export function ArchitecturePage() {
  return <WithBlueprint label="Drawing the architecture">{(page) => <Architecture {...page} />}</WithBlueprint>;
}

function Architecture({ data, shown, version, urls }: PageData) {
  const [sp, setSp] = useSearchParams();
  const selected = shown.byPath.get(sp.get('file') ?? '') ?? null;
  const long = data.features.filter((f) => f.kind !== 'load' && filesOf(f, version).length > 1);
  // without a choice the first feature is followed: one real way through the layers says more than every line at once
  const everything = sp.get('feature') === ALL;
  const feature = everything ? null : (long.find((f) => f.id === sp.get('feature')) ?? long.find((f) => isShort(filesOf(f, version))) ?? long[0] ?? null);
  const show = (key: 'file' | 'feature', value: string | null) =>
    setSp(
      (before) => {
        const next = new URLSearchParams(before);
        next.delete('file');
        next.delete('feature');
        if (value) next.set(key, value);
        return next;
      },
      { replace: true, preventScrollReset: true },
    );
  if (!shown.files.length) {
    return (
      <div className="ui-page">
        <PageHead title="Architecture" />
        <EmptyState title="There is no code to draw">CodeAtlas looked for JavaScript, TypeScript, Python and other code. This project holds only documents or data.</EmptyState>
      </div>
    );
  }
  const route = feature ? filesOf(feature, version).filter((p) => shown.byPath.has(p)) : null;
  const layers = new Set(shown.files.map((f) => f.layer)).size;
  return (
    <div className="ui-page bp-wide">
      <PageHead title="Architecture" lede={`How your app is built: ${count(shown.files.length, 'file')} in ${count(layers, 'layer')}, from what people see down to what is stored.`} />
      <div className="bp-tools">
        <VersionSwitch data={data} />
        <FollowFeature features={long} value={feature?.id ?? ALL} onChange={(id) => show('feature', id)} />
        {feature ? (
          <Link className="ui-link" to={urls.feature(feature.id)}>
            See it step by step
          </Link>
        ) : null}
      </div>
      <div className="bp-with-side">
        <LayerDiagram data={data} shown={shown} version={version} selected={selected?.path ?? null} onSelect={(p) => show('file', p)} route={route} drawn={!route || route.length <= MAX_DRAWN} touches={feature?.effects.map((e) => e.what) ?? []} />
        {selected ? (
          <FileCard file={selected} data={data} shown={shown} version={version} urls={urls} onSelect={(p) => show('file', p)} />
        ) : (
          <StartHere shown={shown} feature={feature} onSelect={(p) => show('file', p)} />
        )}
      </div>
      <WhoWithWhom shown={shown} urls={urls} />
    </div>
  );
}

/** a way through more files than this is told by its numbers alone: its lines would cross the whole drawing */
const MAX_DRAWN = 8;
const isShort = (files: string[]) => files.length > 2 && files.length <= MAX_DRAWN;

/** the choice that draws every connection instead of one feature */
const ALL = 'all';

function FollowFeature({ features, value, onChange }: { features: Feature[]; value: string; onChange: (id: string) => void }) {
  if (!features.length) return null;
  return (
    <label className="bp-follow">
      The numbers follow
      <select className="select" value={value} onChange={(e) => onChange(e.target.value)}>
        {features.map((f) => (
          <option key={f.id} value={f.id}>
            {f.title}
          </option>
        ))}
        <option value={ALL}>Nothing: show every connection</option>
      </select>
    </label>
  );
}

const PAIRS = 3;
const order = BLUEPRINT_LAYERS.map((l) => l.id);

const example = (l: FileLink) =>
  l.names.length ? `${l.names.slice(0, 2).map(callText).join(', ')}${l.names.length > 2 ? ` +${l.names.length - 2}` : ''}` : l.kind === 'asks' ? 'asks it for data' : 'loads it';

function WhoWithWhom({ shown, urls }: { shown: Shown; urls: Urls }) {
  const layer = (path: string): BlueprintLayer => shown.byPath.get(path)!.layer;
  const names = shortNames(shown.files.map((f) => f.path));
  const rows = order.flatMap((from) =>
    order.flatMap((to) => {
      const links = from === to ? [] : shown.links.filter((l) => layer(l.from) === from && layer(l.to) === to).sort((a, b) => b.names.length - a.names.length);
      return links.length ? [{ from, to, links }] : [];
    }),
  );
  if (!rows.length) return null;
  return (
    <Section title="How the layers work together" note="Which files connect one layer with another, and through which functions or addresses.">
      <div className="bp-table-scroll">
        <table className="bp-table">
          <thead>
            <tr>
              <th scope="col">From</th>
              <th scope="col">To</th>
              <th scope="col">Through</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ from, to, links }) => (
              <tr key={`${from}${to}`}>
                <td>
                  <LayerTag layer={from} />
                </td>
                <td>
                  <LayerTag layer={to} />
                </td>
                <td>
                  <ul className="bp-pairs">
                    {links.slice(0, PAIRS).map((l) => (
                      <li key={`${l.from}${l.to}${l.kind}`}>
                        <Link to={urls.file(l.from)}>{names.get(l.from)}</Link> → <Link to={urls.file(l.to)}>{names.get(l.to)}</Link> <code>{example(l)}</code>
                      </li>
                    ))}
                    {links.length > PAIRS ? <li className="muted">and {count(links.length - PAIRS, 'more connection', 'more connections')}</li> : null}
                  </ul>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}
