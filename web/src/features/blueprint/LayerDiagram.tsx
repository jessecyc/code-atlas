/**
 * How the app is built, as one drawing: every file as a card in its layer, with lines to the files it uses. The layers
 * go from what people see down to what is stored, which is the way a request travels. One feature is followed through
 * them, with numbers; choosing a file shows its own lines instead. All lines at once are one choice away.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { BLUEPRINT_LAYERS, type BlueprintFile, type BlueprintLayer, type BlueprintResponse, type FileLink } from '@codeatlas/shared';
import { Cloud, HardDrive } from 'lucide-react';
import { Breakable } from '../../components/Breakable';
import type { Shown } from './data';
import { LAYER_LOOK, layerOf } from './layers';
import { count } from '../../lib/words';
import { bow, Lines, street, useMeasured, type Box, type Line } from './lines';
import { groupBy, shortFolder } from './names';

/** more files than this in one folder are folded: the most used ones stay in sight */
const FOLD_AT = 14;
const SHOWN_WHEN_FOLDED = 10;
/** in a project with more files than this every folder is one card until it is opened: the picture is what matters first */
export const LARGE = 80;
const NAMED = 3;

/** All layers have the same columns, so the free space between the cards runs straight through the drawing. */
const CARD_WIDTH = 150;
const CARD_SPACE = 18;
function useColumns(root: RefObject<HTMLElement | null>): number {
  const [columns, setColumns] = useState(5);
  useLayoutEffect(() => {
    const cards = root.current?.querySelector<HTMLElement>('.bp-folders');
    if (!cards) return;
    const measure = () => setColumns(Math.max(1, Math.floor((cards.clientWidth + CARD_SPACE) / (CARD_WIDTH + CARD_SPACE))));
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(cards);
    return () => watch.disconnect();
  }, [root]);
  return columns;
}

interface Props {
  data: BlueprintResponse;
  shown: Shown;
  version: number;
  selected: string | null;
  onSelect: (path: string | null) => void;
  /** files a feature runs through, in order; null draws every connection */
  route: string[] | null;
  /** false: the way is too long for lines, its numbers say enough */
  drawn: boolean;
  /** the data and services this feature works with */
  touches: string[];
}

export function LayerDiagram({ data, shown, version, selected, onSelect, route, drawn, touches }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [open, setOpen] = useState<string[]>([]);
  const layers = useMemo(() => layersOf(shown, new Set([...(route ?? []), ...(selected ? [selected] : [])]), open), [shown, route, selected, open]);
  const ends = useMemo(() => endsOf(data, shown), [data, shown]);
  const columns = useColumns(root);
  const measured = useMeasured(root, `${columns}|${version}|${open.join()}|${selected}|${route?.join()}|${shown.files.length}`);
  // a file chosen by a link or beside the drawing can be far down in it
  useEffect(() => {
    const card = selected && root.current?.querySelector(`[data-at="${CSS.escape(selected)}"]`);
    if (!card) return;
    const { top, bottom, left } = card.getBoundingClientRect();
    // on a narrow page what is said about the file lies over the lower part of the drawing
    const panel = root.current?.parentElement?.querySelector('.is-file')?.getBoundingClientRect();
    const covered = panel && panel.left <= left;
    if (top < 100 || bottom > (covered ? panel.top : window.innerHeight)) card.scrollIntoView({ block: covered ? 'start' : 'center' });
  }, [selected]);
  const focus = hovered ?? selected;
  const near = useMemo(() => (focus ? neighbours(focus, shown.links, ends) : null), [focus, shown.links, ends]);
  const onRoute = useMemo(() => new Map((route ?? []).map((p, i) => [p, i + 1])), [route]);
  const onWay = useMemo(() => new Set(ends.filter((e) => touches.includes(e.name)).map((e) => e.end)), [ends, touches]);

  const lines = useMemo((): Line[] => {
    const at = measured.at;
    const layer = (p: string) => shown.byPath.get(p)?.layer;
    const boxOf = (p: string) => at.get(p) ?? at.get(moreKey(shown.byPath.get(p)));
    const lineAt = new Set<string>();
    const twice = (a: Box, b: Box, look: string) => {
      const key = `${a.x},${a.y},${b.x},${b.y},${look}`;
      return a === b || lineAt.has(key) || !lineAt.add(key);
    };
    const draw = (from: string, to: string, rest: Omit<Line, 'id' | 'd'>, id = `${from}>${to}`): Line[] => {
      const [a, b] = [boxOf(from), boxOf(to)];
      return a && b && !twice(a, b, `${rest.look}${rest.dashed}`) ? [{ id, d: bow(a, b), ...rest }] : [];
    };
    // the same line through the space between the cards; for a few lines this is easier to follow
    const walk = (from: string, to: string, rest: Omit<Line, 'id' | 'd'>, id = `${from}>${to}`, shift = 0): Line[] => {
      const [a, b, inA, inB] = [boxOf(from), boxOf(to), at.get(`layer:${layer(from) ?? 'outside'}`), at.get(`layer:${layer(to) ?? 'outside'}`)];
      return a && b && inA && inB && !twice(a, b, `${rest.look}${rest.dashed}`) ? [{ id, d: street(a, b, inA, inB, shift), ...rest }] : [];
    };
    if (focus) {
      return [
        ...shown.links.filter((l) => l.from === focus || l.to === focus).flatMap((l) => walk(l.from, l.to, { look: l.from === focus ? 'out' : 'in', dashed: l.kind === 'asks', arrow: true }, `${l.from}>${l.to}${l.kind}`)),
        ...ends.filter((e) => e.path === focus || e.end === focus).flatMap((e) => walk(e.path, e.end, { look: 'out', arrow: true })),
      ];
    }
    if (route && !drawn) return [];
    if (route) {
      const between = (from: string, to: string) => shown.links.filter((l) => l.from === from && l.to === to);
      const asks = (from: string, to: string) => between(from, to).length > 0 && between(from, to).every((l) => l.kind === 'asks');
      const steps = route.slice(1).flatMap((to, i) => walk(route[i], to, { look: 'strong', dashed: asks(route[i], to), arrow: true }, `r${i}`, ((i % 3) - 1) * 6));
      return [...steps, ...ends.filter((e) => onWay.has(e.end) && onRoute.has(e.path)).flatMap((e) => walk(e.path, e.end, { look: 'strong', dashed: true, arrow: true }, undefined, 11))];
    }
    return [
      // lines to shared helpers would cross everything and tell nothing: nearly every file has them
      ...shown.links.filter((l) => layer(l.to) !== 'helpers' && layer(l.from) !== 'helpers').flatMap((l) => draw(l.from, l.to, { look: 'quiet', dashed: l.kind === 'asks', color: LAYER_LOOK[layer(l.from)!].color }, `${l.from}>${l.to}${l.kind}`)),
      ...ends.flatMap((e) => draw(e.path, e.end, { look: 'quiet' })),
    ];
  }, [measured, focus, route, drawn, shown, ends, onWay, onRoute]);

  const cardState = (key: string): string => {
    if (focus) return key === focus ? ' chosen' : near!.has(key) ? ' near' : ' away';
    return onRoute.has(key) || (route && onWay.has(key)) ? ' near' : '';
  };
  const hover = (key: string) => ({ onMouseEnter: () => setHovered(key), onMouseLeave: () => setHovered(null), onFocus: () => setHovered(key), onBlur: () => setHovered(null) });

  const under = layers.findLastIndex((l) => l.id !== 'helpers' && l.id !== 'start') + 1;
  const inOrder = ends.length ? [...layers.slice(0, under), 'outside' as const, ...layers.slice(under)] : layers;
  return (
    <div className="bp-diagram" ref={root} style={{ '--columns': columns } as React.CSSProperties}>
      <Lines lines={lines} measured={measured} />
      {inOrder.map((layer) => {
        if (layer === 'outside') return <Outside key="outside" ends={ends} state={cardState} hover={hover} />;
        const { id, folders } = layer;
        const { Icon, color } = LAYER_LOOK[id];
        const { label, means } = layerOf(id);
        return (
          <section key={id} data-at={`layer:${id}`} className="bp-layer" style={{ '--layer': color } as React.CSSProperties} aria-label={label}>
            <header>
              <h2>
                <Icon size={16} aria-hidden /> {label}
              </h2>
              <p>{means}</p>
              <LayerLinks from={id} shown={shown} />
            </header>
            <div className="bp-folders">
              {folders.map((f) => (
                <div key={f.folder} className="bp-folder" style={{ gridColumn: `span ${Math.min(columns, f.files.length + (f.hidden.length || open.includes(`${id}/${f.folder}`) ? 1 : 0))}` }}>
                  <div className="bp-folder-name" title={f.folder || undefined}>
                    {f.files.length + (f.hidden.length ? 1 : 0) > 1 ? f.folder || 'top folder' : shortFolder(f.folder) || 'top folder'}
                  </div>
                  <div className="bp-cards">
                    {f.files.map((file) => (
                      <button key={file.path} type="button" data-at={file.path} className={`bp-card${cardState(file.path)}`} aria-pressed={selected === file.path} onClick={() => onSelect(selected === file.path ? null : file.path)} {...hover(file.path)}>
                        {onRoute.has(file.path) ? <span className="bp-nr">{onRoute.get(file.path)}</span> : null}
                        <strong>
                          <Breakable text={file.name} />
                        </strong>
                        <span lang="und">{file.job?.text ?? file.because}</span>
                      </button>
                    ))}
                    {f.hidden.length ? (
                      <button type="button" data-at={`more:${id}/${f.folder}`} className={`bp-card bp-more${focus ? (f.hidden.some((h) => near!.has(h.path)) ? ' near' : ' away') : ''}`} onClick={() => setOpen((o) => [...o, `${id}/${f.folder}`])}>
                        <strong>{f.files.length ? `${f.hidden.length} more` : count(f.hidden.length, 'file')}</strong>
                        <span>
                          <Breakable text={f.hidden.slice(0, NAMED).map((h) => h.name).join(', ') + (f.hidden.length > NAMED ? ' …' : '')} />
                        </span>
                      </button>
                    ) : open.includes(`${id}/${f.folder}`) ? (
                      <button type="button" className="bp-fewer" onClick={() => setOpen((o) => o.filter((x) => x !== `${id}/${f.folder}`))}>
                        Show fewer
                      </button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

/** Not code: what the app keeps, and other companies' services it talks to. */
function Outside({ ends, state, hover }: { ends: End[]; state: (key: string) => string; hover: (key: string) => object }) {
  return (
    <section data-at="layer:outside" className="bp-layer ends" aria-label="Stored data and outside services">
      <header>
        <h2>
          <HardDrive size={16} aria-hidden /> Outside the code
        </h2>
        <p>What it keeps, and who it talks to.</p>
      </header>
      <div className="bp-cards">
        {[...new Map(ends.map((e) => [e.end, e])).values()].map((e) => (
          <div key={e.end} data-at={e.end} className={`bp-end ${e.kind}${state(e.end)}`} {...hover(e.end)}>
            {e.kind === 'service' ? <Cloud size={14} aria-hidden /> : <HardDrive size={14} aria-hidden />}
            <span>
              <Breakable text={e.name} />
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

/** Which layers this one turns to: "asks Ways in", "uses Data". */
function LayerLinks({ from, shown }: { from: BlueprintLayer; shown: Shown }) {
  const layer = (p: string) => shown.byPath.get(p)!.layer;
  const out = shown.links.filter((l) => layer(l.from) === from && layer(l.to) !== from);
  const targets = BLUEPRINT_LAYERS.flatMap(({ id, label }) => {
    const links = out.filter((l) => layer(l.to) === id);
    return links.length ? [{ id, label, asks: links.every((l) => l.kind === 'asks') }] : [];
  });
  if (!targets.length) return null;
  return (
    <ul className="bp-layer-links">
      {targets.map((t) => (
        <li key={t.id}>
          {t.asks ? 'asks' : 'uses'} <b style={{ color: LAYER_LOOK[t.id].color }}>{t.label}</b>
        </li>
      ))}
    </ul>
  );
}

interface Folder {
  folder: string;
  files: BlueprintFile[];
  /** behind the last card, the most used ones first */
  hidden: BlueprintFile[];
}

const moreKey = (f: BlueprintFile | undefined) => (f ? `more:${f.layer}/${f.folder}` : '');

function layersOf(shown: Shown, always: Set<string>, open: string[]): { id: BlueprintLayer; folders: Folder[] }[] {
  const uses = (f: BlueprintFile) => (shown.usedBy.get(f.path)?.length ?? 0) + (shown.uses.get(f.path)?.length ?? 0);
  const large = shown.files.length > LARGE;
  return BLUEPRINT_LAYERS.map(({ id }) => {
    const byFolder = groupBy(
      shown.files.filter((f) => f.layer === id),
      (f) => f.folder,
    );
    const folders = [...byFolder].map(([folder, files]): Folder => {
      if (files.length <= (large ? 1 : FOLD_AT) || open.includes(`${id}/${folder}`)) return { folder, files, hidden: [] };
      const byUse = [...files].sort((a, b) => uses(b) - uses(a));
      const top = new Set(byUse.slice(0, large ? 0 : SHOWN_WHEN_FOLDED));
      const inSight = (f: BlueprintFile) => top.has(f) || always.has(f.path);
      return { folder, files: files.filter(inSight), hidden: byUse.filter((f) => !inSight(f)) };
    });
    return { id, folders };
  }).filter((l) => l.folders.length);
}

interface End {
  path: string;
  end: string;
  name: string;
  kind: 'store' | 'service';
}
const MAX_STORES = 8;

/** What lies outside the code: the data most files work with, and the services. */
function endsOf(data: BlueprintResponse, shown: Shown): End[] {
  const stores = data.stores.filter((s) => s.kind !== 'browser' && [...s.writers, ...s.readers].some((u) => shown.byPath.has(u.path)));
  const kept = stores.filter((s) => s.writers.length || s.kind === 'table').slice(0, MAX_STORES);
  return [
    ...kept.flatMap((s) => [...new Set([...s.writers, ...s.readers].map((u) => u.path))].filter((p) => shown.byPath.has(p)).map((path): End => ({ path, end: s.id, name: s.name, kind: 'store' }))),
    ...data.services.flatMap((s) => [...new Set(s.usedBy.map((u) => u.path))].filter((p) => shown.byPath.has(p)).map((path): End => ({ path, end: `service:${s.name}`, name: s.name, kind: 'service' }))),
  ];
}

function neighbours(key: string, links: FileLink[], ends: End[]): Set<string> {
  return new Set([...links.flatMap((l) => (l.from === key ? [l.to] : l.to === key ? [l.from] : [])), ...ends.flatMap((e) => (e.path === key ? [e.end] : e.end === key ? [e.path] : []))]);
}
