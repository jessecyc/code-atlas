/**
 * What was found on the lines a question is about: a setting that is read there, an address, a button, stored data, a
 * service. The sentences are those of the Facts page, so the same fact reads the same in both places.
 */
import {
  aiModelText,
  browserText,
  connectText,
  databaseText,
  entryText,
  fileText,
  knownProgram,
  portText,
  reachText,
  serverText,
  settingText,
  type Door,
  type FactRef,
  type FactText,
  type InsightTarget,
  type ProjectFacts,
} from '@codeatlas/shared';
import type { Lines } from '../code/fileFacts';

export interface LineFact {
  text: FactText;
  /** where the whole fact is shown */
  target: InsightTarget;
}

export function factsOnLines(path: string, lines: Lines, doors: Door[], facts: ProjectFacts | null | undefined): LineFact[] {
  const isHere = (refs: (FactRef | null | undefined)[]) => refs.some((r) => r && r.path === path && r.line !== null && r.line <= lines.end && (r.endLine ?? r.line) >= lines.start);
  // an address or a button is on the line that names it; the work behind it can be many lines long
  const startsHere = (refs: (FactRef | null | undefined)[]) => refs.some((r) => r && r.path === path && r.line !== null && r.line >= lines.start && r.line <= lines.end);
  const out: LineFact[] = [];
  const add = (section: Extract<InsightTarget, { type: 'facts' }>['section'], text: FactText | null, refs: (FactRef | null | undefined)[]) => {
    if (text && isHere(refs)) out.push({ text, target: { type: 'facts', section } });
  };
  for (const d of doors) {
    if ((d.hidden === null || d.hidden === 'static-file' || d.hidden === 'fallback') && startsHere([d.labelRef, d.writtenAt, ...d.answeredBy.map((a) => a.ref), ...d.usedBy.map((u) => u.ref)])) out.push({ text: entryText(d), target: { type: 'door', doorId: d.id } });
  }
  if (!facts) return out;
  const { settings, start, servers, data, services, ai, checks, before } = facts;
  for (const s of settings.items) add('settings', ['Reads a setting. ', ...settingText(s)], [...s.readAt, ...s.setAt, s.documentedAt]);
  for (const p of start.ports) add('start', portText(p), [p.ref]);
  for (const p of start.programsStarted.items) add('start', ['It starts ', { strong: p.name }, knownProgram(p.name) ? `, which ${knownProgram(p.name)}.` : '.'], p.refs);
  for (const s of servers.items) {
    add('doors', serverText(s), [s.ref]);
    add('doors', reachText(s), [s.reach.ref]);
  }
  for (const d of data.databases) for (const p of d.places) add('data', databaseText(d, p), [p.ref]);
  for (const t of data.tables) {
    add('data', ['The table ', { strong: t.name }, ' is described here.'], [t.ref]);
    add('data', ['It writes to the table ', { strong: t.name }, '.'], t.writtenAt);
    add('data', ['It reads the table ', { strong: t.name }, '.'], t.readAt);
  }
  for (const f of data.files.items) {
    const here = { ...f, orInside: null, readAt: f.readAt.filter((r) => isHere([r])), writtenAt: f.writtenAt.filter((r) => isHere([r])), deletedAt: f.deletedAt.filter((r) => isHere([r])) };
    const refs = [...here.readAt, ...here.writtenAt, ...here.deletedAt];
    if (refs.length) add('data', fileText(here), refs);
  }
  for (const b of data.browser) add('data', browserText(b), [...b.readAt, ...b.writtenAt]);
  for (const c of services.connects) add('services', connectText(c), c.proof.map((p) => p.ref));
  for (const m of ai.models) add('ai', aiModelText(m), [m.ref]);
  for (const c of ai.calls) add('ai', ['The AI of ', { strong: c.provider }, ' is asked here.'], [c.ref]);
  if (before) add('before', ['A value in the form of a password or key stands here. CodeAtlas does not show it.'], before.secretPlaces);
  for (const c of checks) if (c.group !== 'fine') add('check', [c.text], c.refs);
  return out;
}
