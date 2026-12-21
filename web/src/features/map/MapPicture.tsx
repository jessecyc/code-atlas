/**
 * The map as a picture. Boxes and words are ordinary text on top of a drawing of the arrows, so they wrap, zoom and can
 * be read aloud. Pointing at a box or reaching it with the keyboard picks out its arrows.
 */
import { useId, useMemo, useState, type CSSProperties, type KeyboardEvent } from 'react';
import type { MapArrow, MapBox, StartMap } from '@codeatlas/shared';
import { whatItDoes } from './arrowWords';
import { BoxIcon } from './boxIcons';
import { pictureOf, type ArrowShape, type BoxLines, type MapPicture as Picture } from './route';

interface Props {
  map: StartMap;
  width: number;
  small: boolean;
  selectedId: string | null;
  onSelect?: (boxId: string | null) => void;
}

export function MapPicture({ map, width, small, selectedId, onSelect }: Props) {
  const picture = useMemo(() => pictureOf(map, width, small), [map, width, small]);
  const [pointed, setPointed] = useState<string | null>(null);
  const ids = useId();
  // an arrow when one is pointed at, else the box pointed at, else the one that is open
  const arrow = pointed ? map.arrows.find((a) => a.id === pointed) : undefined;
  const box = arrow ? null : (pointed ?? selectedId);
  const isOn = (a: MapArrow) => (arrow ? a === arrow : a.from === box || a.to === box);
  const picked = Boolean(arrow || box);
  const near = new Set(map.arrows.filter(isOn).flatMap((a) => [a.from, a.to]));
  if (box) near.add(box);

  return (
    <div className={picture.tight ? 'map-picture tight' : 'map-picture'} style={{ width: picture.width, height: picture.height }} role="group" aria-label="The parts and how they work together">
      {picture.zones.map((z) => (
        <div key={z.column} className="map-zone" style={{ left: z.x, top: z.y, width: z.w, height: z.h }} />
      ))}
      <Arrows picture={picture} isOn={isOn} picked={picked} onPoint={onSelect ? setPointed : undefined} />
      {picture.zones.map((z) => (
        <div key={z.column} className="map-group" role="group" aria-label={z.label}>
          <p className="map-zone-name" style={{ left: z.x, top: z.y, width: z.w }} aria-hidden>
            {z.label}
          </p>
          {picture.boxes
            .filter((b) => b.box.column === z.column)
            .map(({ box: b, text, x, y, w, h }) => {
              const props = { className: ['map-box', b.column, b.id === selectedId ? 'open' : '', picked && !near.has(b.id) ? 'apart' : ''].filter(Boolean).join(' '), style: { left: x, top: y, width: w, height: h } };
              if (!onSelect) {
                return (
                  <div key={b.id} {...props}>
                    <BoxText box={b} text={text} />
                  </div>
                );
              }
              return (
                <button
                  key={b.id}
                  type="button"
                  {...props}
                  data-box={b.id}
                  aria-pressed={b.id === selectedId}
                  aria-describedby={`${ids}-${b.id}`}
                  onClick={() => onSelect(b.id === selectedId ? null : b.id)}
                  onKeyDown={(e) => moveFocus(e, picture, b.id)}
                  onMouseEnter={() => setPointed(b.id)}
                  onMouseLeave={() => setPointed(null)}
                  onFocus={(e) => e.currentTarget.matches(':focus-visible') && setPointed(b.id)}
                  onBlur={() => setPointed(null)}
                >
                  <BoxText box={b} text={text} />
                </button>
              );
            })}
        </div>
      ))}
      <Words arrows={picture.arrows} isOn={isOn} picked={picked} />
      <ul className="sr-only">
        {map.boxes.map((b) => {
          const does = whatItDoes(map, b.id);
          return (
            <li key={b.id} id={`${ids}-${b.id}`}>
              {does ? `${b.title}: ${does}.` : `${b.title}.`}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function BoxText({ box, text }: { box: MapBox; text: BoxLines }) {
  const clamp = (lines: number): CSSProperties => ({ WebkitLineClamp: lines });
  return (
    <>
      <BoxIcon box={box} />
      <span className="map-box-text">
        <span className="map-box-title" style={clamp(text.titleLines)}>
          {box.title}
        </span>
        {text.note ? (
          <span className="map-box-note" style={clamp(text.noteLines)}>
            {text.note}
          </span>
        ) : null}
        {text.facts ? (
          <span className="map-box-note" style={clamp(1)}>
            {text.facts}
          </span>
        ) : null}
      </span>
    </>
  );
}

/** Drawn under the boxes; the arrows picked out come last, so they lie on top of the others. */
function Arrows({ picture, isOn, picked, onPoint }: { picture: Picture; isOn: (a: MapArrow) => boolean; picked: boolean; onPoint?: (id: string | null) => void }) {
  const sorted = picked ? [...picture.arrows].sort((a, b) => Number(isOn(a.arrow)) - Number(isOn(b.arrow))) : picture.arrows;
  return (
    <svg className="map-arrows" width={picture.width} height={picture.height} aria-hidden>
      {sorted.map(({ arrow, path, head }) => (
        <g key={arrow.id} className={picked ? (isOn(arrow) ? 'on' : 'off') : undefined} onMouseEnter={onPoint && (() => onPoint(arrow.id))} onMouseLeave={onPoint && (() => onPoint(null))}>
          {onPoint ? <path d={path} className="map-arrow-hit" /> : null}
          <path d={path} className="map-arrow" />
          <path d={head} className="map-arrow-head" />
        </g>
      ))}
    </svg>
  );
}

function Words({ arrows, isOn, picked }: { arrows: ArrowShape[]; isOn: (a: MapArrow) => boolean; picked: boolean }) {
  return (
    <div aria-hidden>
      {arrows.map(({ arrow, word, wordOnDemand }) => {
        const on = picked && isOn(arrow);
        if (!word || (picked ? !on : wordOnDemand)) return null;
        return (
          <span key={arrow.id} className={on ? 'map-word on' : 'map-word'} style={{ left: word.x, top: word.y }}>
            {arrow.verb}
          </span>
        );
      })}
    </div>
  );
}

/** Arrow keys go to the next box in that direction; Tab goes through all of them; Enter opens; Escape is the page's. */
function moveFocus(e: KeyboardEvent<HTMLButtonElement>, { boxes }: Picture, id: string): void {
  const way = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (!way) return;
  e.preventDefault();
  const at = boxes.find((b) => b.box.id === id)!;
  const ahead = boxes
    .map((b) => ({ b, along: (b.x - at.x) * way[0] + (b.y - at.y) * way[1], aside: Math.abs(way[0] ? b.y - at.y : b.x - at.x) }))
    .filter(({ along, aside }) => along > 0 && (way[0] !== 0 || aside === 0))
    .sort((a, b) => a.along - b.along || a.aside - b.aside)[0];
  const group = e.currentTarget.closest('.map-picture');
  if (ahead) [...(group?.querySelectorAll<HTMLButtonElement>('button[data-box]') ?? [])].find((el) => el.dataset.box === ahead.b.box.id)?.focus();
}
