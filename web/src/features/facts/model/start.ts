import { needText, portText, PROGRAMS_STARTED_TITLE, programStartedText, type FactText, type StartFact, type StartFacts } from '@codeatlas/shared';
import { count } from '../../../lib/words';
import { groupsWithContent, type FactGroup, type FactItem } from './types';

/** one list per way of starting something; commands with the same tool stay together */
const WAYS: { title: string; kinds: StartFact['kind'][] }[] = [
  { title: 'Start files', kinds: ['double-click', 'script'] },
  { title: 'npm commands', kinds: ['npm'] },
  { title: 'make commands', kinds: ['make'] },
  { title: 'Python commands', kinds: ['python-command', 'python-file'] },
  { title: 'Docker', kinds: ['docker'] },
  { title: 'Notebooks', kinds: ['notebook'] },
];
const SYSTEMS = { windows: 'Windows', mac: 'Mac', linux: 'Linux' } as const;

/** The command is the line; below it the author's words, or else what it runs. */
function startItem(s: StartFact): FactItem {
  const on: FactText = s.os?.length ? [` (${s.os.map((o) => SYSTEMS[o]).join(', ')})`] : [];
  const where: FactText = s.folder && s.kind !== 'notebook' ? [' in the folder ', { code: s.folder }] : [];
  const note: FactText = s.authorNote ? [{ quote: s.authorNote }] : s.runs ? ['Runs ', { code: s.runs }] : [];
  return {
    id: `${s.kind}:${s.folder}:${s.command}`,
    text: [{ code: s.command }, ...on, ...where],
    ...(note.length ? { note } : {}),
    refs: [s.ref],
  };
}

/** where the version stands, and where a start file installs the program */
function needItem(n: StartFacts['needs'][number]): FactItem {
  const installs = n.canInstall?.map((c) => c.ref) ?? [];
  return { id: n.program, text: needText(n), refs: [n.ref, ...installs], ...(installs.length ? { uses: [{ label: 'Version', refs: [n.ref] }, { label: 'Installed here', refs: installs }] } : {}) };
}

export function startGroups(start: StartFacts): FactGroup[] {
  return groupsWithContent([
    { id: 'needs', title: 'What you need first', items: start.needs.map(needItem) },
    {
      id: 'first',
      title: 'Before the first start, type this once',
      items: (start.first ?? []).map((f) => ({
        id: f.command,
        text: [{ code: f.command }, ...(f.folder ? [' in the folder ', { code: f.folder }] : [])],
        ...(f.note ? { note: [{ quote: f.note }] } : {}),
        refs: [f.ref],
      })),
    },
    { id: 'notes', title: 'What the author says about starting it', items: (start.notes ?? []).map((q) => ({ id: q.text, text: [{ quote: q.text }], refs: [q.ref] })) },
    { id: 'ports', title: start.ports.length === 1 ? 'Port' : 'Ports', items: start.ports.map((p) => ({ id: String(p.port), text: portText(p), refs: [p.ref] })) },
    ...WAYS.map(({ title, kinds }) => ({ id: kinds[0], title, items: start.starts.filter((s) => kinds.includes(s.kind)).map(startItem) })),
    {
      id: 'programs',
      title: PROGRAMS_STARTED_TITLE,
      items: start.programsStarted.items.map((p) => ({ id: p.name, text: programStartedText(p.name), refs: p.refs })),
      gaps: start.programsStarted.gaps,
    },
  ]);
}

export const startCount = (start: StartFacts) => ({ count: start.starts.length, countText: count(start.starts.length, 'way to start something', 'ways to start something') });
