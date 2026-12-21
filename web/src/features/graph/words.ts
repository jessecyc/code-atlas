/** Plain words for the parts and connections of the detailed diagram. */
import type { ArchEdge, ArchNode, NodeKind } from '@codeatlas/shared';
import type { LineChoice, ViewLevel } from './types';

const KIND_WORDS: Record<NodeKind, string> = {
  system: 'This project',
  actor: 'Somebody who uses it',
  external: 'Outside service',
  client: 'Web page',
  service: 'Server',
  worker: 'Background job',
  cli: 'Program',
  library: 'Shared code',
  pipeline: 'Scheduled data job',
  notebook: 'Notebooks',
  datastore: 'Where data is kept',
  cache: 'Fast temporary storage',
  queue: 'Waiting list for jobs',
  'ai-service': 'Outside AI service',
  component: 'Folder',
  crosscutting: 'Folder',
  'test-suite': 'Tests',
  config: 'Settings files',
  deployment: 'Settings files',
  file: 'File',
  class: 'Class',
  function: 'Function',
  endpoint: 'Address it answers',
  job: 'Scheduled job',
};
export const kindWord = (kind: NodeKind): string => KIND_WORDS[kind] ?? 'Part';

export const SIZES: { value: ViewLevel; label: string; hint: string }[] = [
  { value: 'A1', label: 'Big parts', hint: 'Pages, servers, programs, databases and outside services' },
  { value: 'A2', label: 'Folders', hint: 'The folders inside each big part' },
  { value: 'A3', label: 'Files', hint: 'Every file; very full folders stay closed until you open them' },
];
export const LINES: { value: LineChoice; label: string }[] = [
  { value: 'all', label: 'All connections' },
  { value: 'data', label: 'Requests and data' },
  { value: 'code', label: 'Who uses whose code' },
];

/** verbs of the map, in the order in which they tell most about two parts */
const VERBS = ['opens', 'starts', 'runs', 'types commands for', 'asks for data', 'calls', 'reads and saves', 'saves', 'reads', 'sends messages to', 'gets messages from', 'uses', 'has the address of', 'uses code from', 'checks', 'packs or runs'];

function verbOf(e: ArchEdge, target: ArchNode | undefined): string {
  switch (e.kind) {
    case 'interacts':
    case 'uses':
      // the server names these two precisely: "opens", "starts", "has the address of"
      return VERBS.includes(e.label) ? e.label : 'uses';
    case 'schedules':
      return 'starts';
    case 'http':
      return target?.external ? 'calls' : 'asks for data';
    case 'invokes-ai':
      return 'calls';
    case 'reads':
      return 'reads';
    case 'writes':
      return 'saves';
    case 'publishes':
      return 'sends messages to';
    case 'consumes':
      return 'gets messages from';
    case 'tests':
      return 'checks';
    case 'deploys':
      return 'packs or runs';
    default:
      return 'uses code from';
  }
}

/** What some connections between the same two parts do, without repeating: reading and saving is one thing. */
export function verbsOf(edges: ArchEdge[], target: ArchNode | undefined): string[] {
  const verbs = new Set(edges.map((e) => verbOf(e, target)));
  if (verbs.has('reads') && verbs.has('saves')) {
    verbs.delete('reads');
    verbs.delete('saves');
    verbs.add('reads and saves');
  }
  // "calls Claude" already says that it uses the library for it
  if (verbs.size > 1) verbs.delete('uses');
  return VERBS.filter((v) => verbs.has(v));
}
