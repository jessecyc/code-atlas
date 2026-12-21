/**
 * What is in one file, as proven facts with their lines: what it answers, what starts it, what it saves, whom it
 * contacts, and the files on both ends. Pure functions over what the server found; nothing is worked out here.
 */
import type { Door, FactRef, NodeDetailResponse, ProjectFacts, SymbolInfo } from '@codeatlas/shared';

export interface Lines {
  start: number;
  end: number;
}

/** One fact of a file. */
export interface FileFact {
  text: string;
  note?: string;
  /** places in this file, in order; empty when the whole file is the fact */
  lines: Lines[];
  /** the thing it can do that this line belongs to */
  doorId?: string;
  /** a file name, command or address is shown as it is written in the code */
  literal?: boolean;
}
export interface FileFactGroup {
  id: 'starts' | 'answers' | 'controls' | 'itself' | 'data' | 'outside' | 'settings';
  title: string;
  facts: FileFact[];
  /** of the same kind, but not counted with them: folded below, each list with its own sentence */
  aside?: { text: string; facts: FileFact[] }[];
}

function linesIn(path: string, refs: (FactRef | null)[]): Lines[] {
  const found = refs.flatMap((r) => (r && r.path === path && r.line ? [{ start: r.line, end: Math.max(r.line, r.endLine ?? r.line) }] : []));
  return [...new Map(found.map((l) => [l.start, l])).values()].sort((a, b) => a.start - b.start);
}

export function fileFacts(path: string, doors: Door[], facts: ProjectFacts | null | undefined): FileFactGroup[] {
  const groups: FileFactGroup[] = [
    { id: 'starts', title: 'Started with', facts: startFacts(path, doors, facts) },
    { id: 'answers', title: 'Answers these addresses', facts: doorFacts(path, doors.filter((d) => !UNCOUNTED.has(d.hidden)), ['address']), aside: uncountedAddresses(path, doors) },
    { id: 'controls', title: 'Puts on the screen', facts: doorFacts(path, doors, ['action']) },
    { id: 'itself', title: 'Runs by itself', facts: doorFacts(path, doors, ['schedule', 'message']) },
    { id: 'data', title: 'Stored data', facts: facts ? dataFacts(path, facts) : [] },
    { id: 'outside', title: 'Contacts outside services', facts: facts ? outsideFacts(path, facts) : [] },
    { id: 'settings', title: 'Reads these settings', facts: facts ? settingFacts(path, facts) : [] },
  ];
  return groups.filter((g) => g.facts.length || g.aside?.length);
}

function startFacts(path: string, doors: Door[], facts: ProjectFacts | null | undefined): FileFact[] {
  const own = (facts?.start.starts ?? []).filter((s) => s.ref.path === path && s.kind !== 'npm' && s.kind !== 'make');
  const commands = doorFacts(path, doors, ['command']);
  const known = new Set(commands.map((c) => c.text));
  return [
    ...own
      .filter((s) => !known.has(s.command))
      .map((s): FileFact => (s.kind === 'double-click' ? { text: 'A double-click', note: s.os ? systemsText(s.os) : undefined, lines: [] } : { text: s.command, lines: [], literal: true })),
    ...commands,
  ];
}

const SYSTEMS = { windows: 'Windows', mac: 'Mac', linux: 'Linux' } as const;
const systemsText = (os: (keyof typeof SYSTEMS)[]): string => `on ${os.map((o) => SYSTEMS[o]).join(' and ')}`;

/** reasons that keep a door out of the main list, although it is really there in the file */
const STILL_THERE = new Set<Door['hidden']>([null, 'fallback', 'static-file', 'screen-only', 'tooling']);

/** addresses that only hand out files, or answer what no other address answers: everywhere else they are not counted */
const UNCOUNTED = new Map<Door['hidden'], [one: string, many: string]>([
  ['static-file', ['only hands out files', 'only hand out files']],
  ['fallback', ['answers what no other address does', 'answer what no other address does']],
]);

function uncountedAddresses(path: string, doors: Door[]): FileFactGroup['aside'] {
  const aside = [...UNCOUNTED].flatMap(([reason, [one, many]]) => {
    const facts = doorFacts(path, doors.filter((d) => d.hidden === reason), ['address']);
    return facts.length ? [{ text: `${facts.length} more ${facts.length === 1 ? one : many}`, facts }] : [];
  });
  return aside.length ? aside : undefined;
}

function doorFacts(path: string, doors: Door[], kinds: Door['kind'][]): FileFact[] {
  return doors
    .filter((d) => kinds.includes(d.kind) && STILL_THERE.has(d.hidden))
    .flatMap((d) => {
      const lines = linesIn(path, d.kind === 'action' ? [d.labelRef, ...d.answeredBy.map((a) => a.ref), ...d.usedBy.map((u) => u.ref)] : d.answeredBy.map((a) => a.ref));
      const literal = d.kind === 'address' || d.kind === 'command';
      return lines.length ? [{ text: literal ? d.literal : d.label, lines, doorId: d.id, literal }] : [];
    })
    .sort((a, b) => a.lines[0].start - b.lines[0].start);
}

function dataFacts(path: string, { data }: ProjectFacts): FileFact[] {
  const fact = (text: string, refs: FactRef[], literal = false): FileFact[] => {
    const lines = linesIn(path, refs);
    return lines.length ? [{ text, lines, literal }] : [];
  };
  return [
    ...data.databases.flatMap((d) => fact(`Opens the ${d.name} database`, d.places.map((p) => p.ref))),
    ...data.tables.flatMap((t) => [...fact(`Defines the table ${t.name}`, [t.ref]), ...fact(`Writes to the table ${t.name}`, t.writtenAt), ...fact(`Reads the table ${t.name}`, t.readAt)]),
    ...data.files.items.flatMap((f) => [...fact(`Saves ${f.place}`, f.writtenAt), ...fact(`Reads ${f.place}`, f.readAt), ...fact(`Deletes ${f.place}`, f.deletedAt)]),
    ...data.browser.flatMap((b) => [...fact(`Remembers ${b.key} in the browser`, b.writtenAt), ...fact(`Looks up ${b.key} in the browser`, b.readAt)]),
  ];
}

function outsideFacts(path: string, { services }: ProjectFacts): FileFact[] {
  return services.connects.flatMap((s) => {
    const lines = linesIn(path, s.proof.map((p) => p.ref));
    return lines.length ? [{ text: s.name, lines }] : [];
  });
}

function settingFacts(path: string, { settings }: ProjectFacts): FileFact[] {
  return settings.items.flatMap((s) => {
    const lines = linesIn(path, s.readAt);
    return lines.length ? [{ text: s.name, lines, literal: true }] : [];
  });
}

// ---------------------------------------------------------------------------------------------------------------
// The files on both ends
// ---------------------------------------------------------------------------------------------------------------

export interface FileLinkGroup {
  title: string;
  /** for files that use this one, the line where they do; else the other file */
  files: FactRef[];
}

const LINK_TITLES: Record<string, [inward: string, outward: string]> = {
  imports: ['Its code is used in', 'Uses code from'],
  http: ['Asked for data by', 'Asks for data from'],
};

/** Files that use this one, then files it uses. Connections without a line that proves them are left out. */
export function fileLinks(path: string, detail: Pick<NodeDetailResponse, 'incoming' | 'outgoing'> | undefined): FileLinkGroup[] {
  const groups = new Map<string, FactRef[]>();
  const add = ({ edge, node }: NodeDetailResponse['incoming'][number], inward: boolean) => {
    if (!node.id.startsWith('file:') || edge.evidence.status !== 'source-confirmed') return;
    const other = node.id.slice('file:'.length);
    const proof = edge.evidence.refs.find((r) => r.path === (inward ? other : path) && r.startLine);
    if (!proof) return;
    const title = LINK_TITLES[edge.kind]?.[inward ? 0 : 1] ?? (inward ? 'Also used by' : 'Also uses');
    groups.set(title, [...(groups.get(title) ?? []), { path: other, line: inward ? (proof.startLine ?? null) : null }]);
  };
  detail?.incoming.forEach((end) => add(end, true));
  detail?.outgoing.forEach((end) => add(end, false));
  return [...groups].map(([title, files]) => ({ title, files }));
}

// ---------------------------------------------------------------------------------------------------------------
// Functions and classes
// ---------------------------------------------------------------------------------------------------------------

const NAMED_KINDS = new Set<SymbolInfo['kind']>(['function', 'class', 'method', 'component']);

/** What a person would look for by name: functions and classes the author named, in the order of the file. */
export function namedSymbols(symbols: SymbolInfo[]): SymbolInfo[] {
  return symbols.filter((s) => NAMED_KINDS.has(s.kind) && !s.name.includes(' ')).sort((a, b) => a.startLine - b.startLine || b.endLine - a.endLine);
}

/** An entry of the table of contents beside a file. */
export interface OutlineEntry extends Lines {
  name: string;
  /** what the author wrote about it */
  note: string | null;
  inner: boolean;
}

export function functionsOutline(symbols: SymbolInfo[]): OutlineEntry[] {
  return namedSymbols(symbols).map((s) => ({
    name: s.name,
    // a line of dashes above a function divides the file, it does not describe the function
    note: s.doc && !/^[-=*#~_/]{3}/.test(s.doc) ? s.doc : null,
    inner: s.kind === 'method',
    start: s.startLine,
    end: s.endLine,
  }));
}

/** The headings of a document written in Markdown. */
export function headingsOutline(text: string): OutlineEntry[] {
  let inCode = false;
  return text.split(/\r?\n/).flatMap((line, i): OutlineEntry[] => {
    if (/^\s*(```|~~~)/.test(line)) inCode = !inCode;
    const heading = inCode ? null : /^(#{1,3})\s+(.+?)\s*#*$/.exec(line);
    return heading ? [{ name: plainHeading(heading[2]), note: null, inner: heading[1].length > 2, start: i + 1, end: i + 1 }] : [];
  });
}

/** "**Start** with [npm](x)" -> "Start with npm": as a page shows it */
function plainHeading(markdown: string): string {
  return markdown.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*`]/g, '').trim();
}

/** The innermost function or class around a line. */
export function symbolAtLine(symbols: SymbolInfo[], line: number): SymbolInfo | null {
  return symbols
    .filter((s) => s.startLine <= line && s.endLine >= line)
    .reduce<SymbolInfo | null>((best, s) => (best && best.endLine - best.startLine <= s.endLine - s.startLine ? best : s), null);
}
