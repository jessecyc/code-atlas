/**
 * The start map as a Mermaid flowchart. Labels are cleaned: names from the project are data, never Mermaid syntax.
 * A name the user gave to a part is followed by its name in the project, so the two are not mixed up.
 */
import type { MapBox, NodeAlias, StartMap } from '@codeatlas/shared';
import { MAP_COLUMNS } from '@codeatlas/shared';

const MAX_LABEL_CHARS = 60;

export function mermaidLabel(text: string): string {
  const t = text
    .replace(/["\\`<>{}[\]|#;&()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_LABEL_CHARS);
  return t || 'unnamed';
}

function boxLabel(box: MapBox, aliases: ReadonlyMap<string, NodeAlias>): string {
  const own = box.nodeIds.map((id) => aliases.get(id)).find(Boolean);
  return own ? `${mermaidLabel(own.alias)} · ${mermaidLabel(box.title)}` : mermaidLabel(box.title);
}

/** people are rounded, stores are cylinders, outside services have pointed ends */
function shape(id: string, box: MapBox, label: string): string {
  switch (box.column) {
    case 'people':
      return `${id}(["${label}"])`;
    case 'store':
      return `${id}[("${label}")]`;
    case 'outside':
      return `${id}{{"${label}"}}`;
    default:
      return `${id}["${label}"]`;
  }
}

export function mapMermaid(map: StartMap, aliases: ReadonlyMap<string, NodeAlias> = new Map()): string {
  const ids = new Map(map.boxes.map((b, i) => [b.id, `n${i + 1}`]));
  const columns = MAP_COLUMNS.map((c, i) => ({ ...c, id: `c${i + 1}`, boxes: map.boxes.filter((b) => b.column === c.id) })).filter((c) => c.boxes.length > 0);
  return [
    'flowchart LR',
    ...columns.flatMap((c) => [`  subgraph ${c.id}["${c.label}"]`, ...c.boxes.map((b) => `    ${shape(ids.get(b.id)!, b, boxLabel(b, aliases))}`), '  end']),
    ...map.arrows.flatMap((a) => (ids.has(a.from) && ids.has(a.to) ? [`  ${ids.get(a.from)} -->|${mermaidLabel(a.verb)}| ${ids.get(a.to)}`] : [])),
  ].join('\n');
}
