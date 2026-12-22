/**
 * The plain-facts surfaces of one analysis (shared/src/insight.ts): built last, from the finished architecture
 * build, and stored in bundle.insight. Order matters: the map names the boxes, the doors point at boxes, the
 * facts point at doors, the overview quotes the author and links to doors, the reading report counts files.
 */
import type { AnalysisBundle, ManifestInfo, ParsedFile, ProjectFacts, StartMap } from '@codeatlas/shared';
import type { RawSnapshot } from '../../import/types.js';
import type { BuildContext } from '../build/context.js';
import { buildAbout } from '../build/about.js';
import { buildReading } from '../build/reading.js';
import { buildStartMap } from '../build/startmap.js';
import { buildDoors } from '../doors/index.js';
import { KnownPlaces } from '../doors/places.js';
import { buildFacts } from '../facts/index.js';

export interface InsightInput {
  ctx: BuildContext;
  bundle: AnalysisBundle;
  /** redacted text of every file that was opened */
  contents: Map<string, string>;
  parsed: ParsedFile[];
  manifests: ManifestInfo[];
  /** language -> parser that ran */
  parsers: Record<string, string>;
  snapshot: RawSnapshot;
  signal: AbortSignal;
}

export async function buildInsight(input: InsightInput): Promise<NonNullable<AnalysisBundle['insight']>> {
  const map = buildStartMap(input);
  const { doors: found, twins } = buildDoors(input, map);
  const facts = await buildFacts(input, { map, doors: found, twins });
  // the facts know the names of files and tables that a door only knows by line
  const places = new KnownPlaces(facts);
  const doors = found.map((d) => ({ ...d, effects: places.effects(d.effects) }));
  markConditions(map, facts);
  const about = buildAbout(input, doors);
  const { reading, files } = buildReading(input, doors);
  return { about, map, doors, twins, facts, reading, files };
}

/** A store or service that only a setting turns on says so in its box. The facts name the setting and its value. */
function markConditions(map: StartMap, { data, services }: ProjectFacts): void {
  const conditional = new Set([...data.databases, ...services.connects].filter((x) => x.onlyWhen).map((x) => x.name));
  for (const box of map.boxes) if ((box.column === 'store' || box.column === 'outside') && conditional.has(box.title)) box.sub = 'when a setting turns it on';
}
