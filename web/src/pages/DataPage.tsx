/** Data: where the app keeps things, which files write them and which read them, and how tables belong together. */
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Database, FileJson, Globe, KeyRound, type LucideIcon } from 'lucide-react';
import type { BlueprintResponse, BlueprintStore, StoreUse } from '@codeatlas/shared';
import { Button, EmptyState, PageHead, Section } from '../components/ui';
import type { Urls } from '../features/blueprint/data';
import { VersionSwitch, WithBlueprint, type PageData } from '../features/blueprint/Frame';
import { across, bow, Lines, street, useMeasured, type Box, type Line } from '../features/blueprint/lines';
import { callText, groupBy, shortNames } from '../features/blueprint/names';

const KINDS: { kind: BlueprintStore['kind']; title: string; note: string; Icon: LucideIcon }[] = [
  { kind: 'table', title: 'Tables of the database', note: 'Each table is a list; its fields are the columns.', Icon: Database },
  { kind: 'files', title: 'Files the app works with', note: 'A * stands for any name: one file for each thing that is saved.', Icon: FileJson },
  { kind: 'browser', title: 'Kept in the browser', note: 'Only on the computer of whoever uses the app.', Icon: Globe },
];

export function DataPage() {
  return <WithBlueprint label="Looking up the data">{(page) => <Data {...page} />}</WithBlueprint>;
}

function Data(page: PageData) {
  const { data, shown } = page;
  const here = (u: StoreUse) => shown.byPath.has(u.path);
  const stores = data.stores
    .map((s) => ({ ...s, writers: s.writers.filter(here), readers: s.readers.filter(here) }))
    .filter((s) => s.writers.length || s.readers.length || s.kind === 'table');
  return (
    <div className="ui-page bp-wide">
      <PageHead title="Data" lede="Where your app keeps things, and which code writes and reads them." />
      {data.versions.length > 1 ? (
        <div className="bp-tools">
          <VersionSwitch data={data} />
        </div>
      ) : null}
      {stores.length ? null : <EmptyState title="No stored data was found">CodeAtlas looked for databases, files that are saved and browser storage.</EmptyState>}
      {data.relations.length ? (
        <Section title="How the tables belong together" note={`The arrow after a column names the table it points to.${data.relations.length > FEW_RELATIONS ? ' Point at a table to see its lines: green to the tables it needs, brown from the tables that need it.' : ''}`}>
          <TableMap data={data} />
        </Section>
      ) : null}
      {KINDS.map(({ kind, title, note, Icon }) => {
        const mine = stores.filter((s) => s.kind === kind);
        return mine.length ? (
          <Section key={kind} title={title} note={note}>
            <Stores stores={mine} Icon={Icon} page={page} />
          </Section>
        ) : null;
      })}
    </div>
  );
}

const MANY = 8;

function Stores({ stores, Icon, page: { data, shown, urls } }: { stores: BlueprintStore[]; Icon: LucideIcon; page: PageData }) {
  const [all, setAll] = useState(false);
  const names = shortNames(shown.files.map((f) => f.path));
  const titles = new Map(data.features.map((f) => [f.id, f.title]));
  return (
    <>
      <div className="bp-stores">
        <div className="bp-store-row head" aria-hidden>
          <span>Written by</span>
          <span />
          <span>What is stored</span>
          <span />
          <span>Read by</span>
        </div>
        {(all ? stores : stores.slice(0, MANY)).map((s) => (
          <div key={s.id} className="bp-store-row">
            <div>
              <span className="bp-store-word">Written by</span>
              <Uses list={s.writers} none="No code was found that writes it" names={names} urls={urls} />
            </div>
            <ArrowRight size={18} aria-hidden className={s.writers.length ? '' : 'off'} />
            <div className="bp-store">
              <strong>
                <Icon size={15} aria-hidden /> {s.name}
              </strong>
              {s.fields.length ? <small>{s.fields.map((f) => f.name).join(', ')}</small> : null}
              <ForFeatures ids={s.features} titles={titles} urls={urls} />
            </div>
            <ArrowRight size={18} aria-hidden className={s.readers.length ? '' : 'off'} />
            <div>
              <span className="bp-store-word">Read by</span>
              <Uses list={s.readers} none="No code was found that reads it" names={names} urls={urls} />
            </div>
          </div>
        ))}
      </div>
      {stores.length > MANY ? (
        <Button size="sm" onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${stores.length}`}
        </Button>
      ) : null}
    </>
  );
}

function Uses({ list, none, names, urls }: { list: StoreUse[]; none: string; names: Map<string, string>; urls: Urls }) {
  if (!list.length) return <span className="muted small">{none}</span>;
  return [...groupBy(list, (u) => u.path)].map(([path, uses]) => (
    <div key={path} className="bp-use">
      <Link to={urls.file(path)}>{names.get(path)}</Link>
      <span>
        {[...new Map(uses.filter((u) => u.fn).map((u) => [u.fn!, u]))].map(([fn, u]) => (
          <Link key={fn} to={urls.code(path, u.ref.line)}>
            {callText(fn)}
          </Link>
        ))}
      </span>
    </div>
  ));
}

const MAX_FEATURES = 4;

function ForFeatures({ ids, titles, urls }: { ids: string[]; titles: Map<string, string>; urls: Urls }) {
  if (!ids.length) return null;
  return (
    <small className="feat">
      For{' '}
      {ids.slice(0, MAX_FEATURES).map((id, i) => (
        <span key={id}>
          {i ? ', ' : ''}
          <Link to={urls.feature(id)}>{titles.get(id)}</Link>
        </span>
      ))}
      {ids.length > MAX_FEATURES ? ` and ${ids.length - MAX_FEATURES} more` : ''}
    </small>
  );
}

const MAX_FIELDS = 10;
/** with more than these, all lines at once would be a tangle */
const FEW_RELATIONS = 8;

/** The tables as cards with their fields, and a line for every field that names a row of another table. */
function TableMap({ data }: { data: BlueprintResponse }) {
  const root = useRef<HTMLDivElement>(null);
  const target = new Map(data.relations.map((r) => [`${r.from}.${/^\w+/.exec(r.label)?.[0]}`, r.to]));
  const linked = new Set(data.relations.flatMap((r) => [r.from, r.to]));
  const tables = data.stores.filter((s) => s.kind === 'table' && linked.has(s.name));
  const measured = useMeasured(root, tables.map((t) => t.name).join());
  const [pointed, setPointed] = useState<string | null>(null);
  const few = data.relations.length <= FEW_RELATIONS;
  /** as high as the highest card beside it, so that a line below the row runs below all of them */
  const inRow = (b: Box): Box => ({ ...b, h: Math.max(...[...measured.at.values()].filter((o) => Math.abs(o.y - b.y) < 2).map((o) => o.h)) });
  const lines = data.relations.flatMap((r, i): Line[] => {
    const [a, b] = [measured.at.get(r.from), measured.at.get(r.to)];
    if (!a || !b || r.from === r.to) return [];
    if (!few) {
      if (pointed !== r.from && pointed !== r.to) return [];
      const whole = { x: 0, y: 0, w: measured.width, h: measured.height };
      return [{ id: `${i}`, d: street(inRow(a), inRow(b), whole, whole), look: r.from === pointed ? 'out' : 'in', arrow: true }];
    }
    const apart = a.x + a.w <= b.x || b.x + b.w <= a.x;
    const d = !apart ? bow(a, b) : a.x < b.x ? across(a, b) : across(b, a);
    return [{ id: `${i}`, d, look: 'strong', color: 'var(--layer-data)' }];
  });
  return (
    <div className="bp-tables" ref={root}>
      <Lines lines={lines} measured={measured} />
      {tables.map((t) => (
        <div key={t.name} className="bp-table-card" data-at={t.name} onMouseEnter={() => setPointed(t.name)} onMouseLeave={() => setPointed(null)}>
          <strong>
            <Database size={14} aria-hidden /> {t.name}
          </strong>
          <ul>
            {t.fields.slice(0, MAX_FIELDS).map((f) => (
              <li key={f.name}>
                {f.key ? <KeyRound size={11} aria-label={f.key === 'primary' ? 'names the row' : 'names a row of another table'} className={f.key} /> : null}
                {f.name} {target.has(`${t.name}.${f.name}`) ? <b>→ {target.get(`${t.name}.${f.name}`)}</b> : <span>{f.type}</span>}
              </li>
            ))}
            {t.fields.length > MAX_FIELDS ? <li className="muted">and {t.fields.length - MAX_FIELDS} more</li> : null}
          </ul>
        </div>
      ))}
    </div>
  );
}
