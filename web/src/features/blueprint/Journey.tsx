/**
 * One feature as a drawing: each stop is a file, in the column of its layer and in the order in which it is reached. It
 * reads from top to bottom; going right means deeper into the app, going left means coming back.
 */
import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Cloud, CornerDownLeft, Eye, Save, Trash2, type LucideIcon } from 'lucide-react';
import { BLUEPRINT_LAYERS, type FeatureResponse, type JourneyStop } from '@codeatlas/shared';
import { Breakable } from '../../components/Breakable';
import { Button } from '../../components/ui';
import type { Shown, Urls } from './data';
import { LAYER_LOOK, layerOf } from './layers';
import { hop, Lines, useMeasured, type Box, type Line } from './lines';
import { addressText, callText, fileName, isAddress } from './names';

const FIRST = 14;
const MAX_FUNCTIONS = 4;

const DOES: Record<JourneyStop['does'][number]['kind'], { word: string; Icon: LucideIcon | null }> = {
  saves: { word: 'saves', Icon: Save },
  reads: { word: 'reads', Icon: Eye },
  deletes: { word: 'deletes', Icon: Trash2 },
  'asks-ai': { word: 'asks', Icon: Cloud },
  contacts: { word: 'contacts', Icon: Cloud },
  answers: { word: 'answers', Icon: CornerDownLeft },
  checks: { word: 'checks', Icon: null },
  other: { word: '', Icon: null },
};

/**
 * Where each step begins, in rows. Every step is two rows high and the next one begins halfway down when it is in another
 * column: the way goes down like a staircase, and a whole feature fits on a screen.
 */
export function rowsOf(lanes: string[]): number[] {
  const rows: number[] = [];
  lanes.forEach((lane, i) => rows.push(i === 0 ? 2 : rows[i - 1] + (lane === lanes[i - 1] ? 2 : 1)));
  return rows;
}

/** the address a request goes to; when the function there has no name of its own, the address leads to it */
const answerTo = (s: JourneyStop) => s.runs.find((r) => r.name === `answer to ${s.via}`);
const runsOf = (s: JourneyStop) => s.runs.filter((r) => r !== answerTo(s));
function ViaAddress({ stop, urls }: { stop: JourneyStop; urls: Urls }) {
  const answer = answerTo(stop);
  const text = addressText(stop.via ?? '');
  return <code className="bp-via">{answer ? <Link to={urls.code(stop.path, answer.line)}>{text}</Link> : text}</code>;
}

export function Journey({ data, shown, names, urls }: { data: FeatureResponse; shown: Shown; names: Map<string, string>; urls: Urls }) {
  const root = useRef<HTMLDivElement>(null);
  const [all, setAll] = useState(false);
  const stops = all ? data.stops : data.stops.slice(0, FIRST);
  /** what a file is for is said where the way comes to it first */
  const first = new Map<string, number>();
  stops.forEach((s, i) => first.has(s.path) || first.set(s.path, i));
  const lanes = useMemo(() => BLUEPRINT_LAYERS.filter((l) => data.stops.some((s) => s.layer === l.id)), [data]);
  const measured = useMeasured(root, `${data.feature.id}|${data.version}|${stops.length}`);
  const rows = rowsOf(stops.map((s) => s.layer));
  const boxes = stops.map((_, i) => measured.at.get(`stop-${i}`));
  const lines = stops.slice(1).flatMap((s, i): Line[] => {
    const [a, b] = [boxes[i], boxes[i + 1]];
    return a && b ? [{ id: `${i}`, d: hop(a, b, boxes.filter((o) => o !== undefined && o !== a && o !== b) as Box[]), look: 'strong', arrow: true, dashed: Boolean(s.via && isAddress(s.via)), color: LAYER_LOOK[s.layer].color }] : [];
  });
  return (
    <>
      <div className="bp-journey-scroll">
        <div className="bp-journey" ref={root} style={{ '--lanes': lanes.length } as React.CSSProperties}>
          <Lines lines={lines} measured={measured} />
          {lanes.map((l, i) => {
            const { Icon, color } = LAYER_LOOK[l.id];
            return (
              <div key={l.id} className="bp-lane" style={{ '--column': i + 1, '--end': (rows.at(-1) ?? 0) + 2, '--layer': color } as React.CSSProperties}>
                <h3>
                  <Icon size={14} aria-hidden /> {l.label}
                </h3>
              </div>
            );
          })}
          {stops.map((s, i) => (
            <article key={i} className="bp-stop" data-at={`stop-${i}`} style={{ '--column': lanes.findIndex((l) => l.id === s.layer) + 1, '--row': rows[i], '--layer': LAYER_LOOK[s.layer].color } as React.CSSProperties} aria-label={`${i + 1}. ${layerOf(s.layer).label}: ${names.get(s.path)}`}>
              <span className="bp-nr">{i + 1}</span>
              <span className="bp-stop-layer">{layerOf(s.layer).label}</span>
              {s.via && isAddress(s.via) ? <ViaAddress stop={s} urls={urls} /> : null}
              <Link to={urls.file(s.path)}>
                <Breakable text={names.get(s.path) ?? fileName(s.path)} />
              </Link>
              {first.get(s.path) === i && shown.byPath.get(s.path)?.job ? (
                <span className="bp-stop-job" lang="und">
                  {shown.byPath.get(s.path)!.job!.text}
                </span>
              ) : null}
              {runsOf(s).slice(0, MAX_FUNCTIONS).map((r) => (
                <Link key={`${r.name}${r.line}`} className="bp-run" to={urls.code(s.path, r.line)} title={[r.doc, r.when ? `Only when ${r.when}` : ''].filter(Boolean).join('\n') || undefined}>
                  <span>
                    <Breakable text={callText(r.name)} />
                  </span>
                  {r.when ? <em>sometimes</em> : null}
                </Link>
              ))}
              {runsOf(s).length > MAX_FUNCTIONS ? <span className="bp-run-more">and {runsOf(s).length - MAX_FUNCTIONS} more functions</span> : null}
              {s.does.map((d, j) => {
                const { word, Icon } = DOES[d.kind];
                return (
                  <span key={j} className={`bp-does ${d.kind}`} title={d.when ? `Only when ${d.when}` : undefined}>
                    {Icon ? <Icon size={12} aria-hidden /> : null}
                    <span>
                      {word} <Breakable text={d.text} />
                    </span>
                  </span>
                );
              })}
            </article>
          ))}
        </div>
      </div>
      {data.stops.length > FIRST ? (
        <Button size="sm" onClick={() => setAll(!all)}>
          {all ? 'Show the first steps only' : `Show all ${data.stops.length} steps`}
        </Button>
      ) : null}
    </>
  );
}
