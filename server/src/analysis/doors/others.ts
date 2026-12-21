/** What starts without anybody clicking or typing: schedules, timers and messages; and notebooks, which are run by hand. */
import type { EntryPoint } from '@codeatlas/shared';
import { basename, dirname } from '../build/util.js';
import { refOf, type DoorContext } from './context.js';
import type { UnrankedDoor } from './rank.js';

export function scheduleDoors(cx: DoorContext): UnrankedDoor[] {
  return cx.entryPoints
    .filter((ep) => ep.kind === 'job')
    .map((ep) => {
      const job = cx.handlers.job(ep);
      const isTimer = job?.framework === 'timer';
      return door(cx, ep, {
        kind: 'schedule',
        label: job?.name ?? ep.name,
        labelFrom: 'literal',
        literal: job?.schedule ? `${job.name}, ${job.schedule}` : ep.name,
        area: isTimer ? basename(ep.ref.path) : 'schedule',
        hidden: cx.isTooling(ep.ref.path) ? 'tooling' : isTimer ? 'timer' : null,
      });
    });
}

export function messageDoors(cx: DoorContext): UnrankedDoor[] {
  return cx.entryPoints
    .filter((ep) => ep.kind === 'event-consumer')
    .map((ep) => {
      const channel = cx.handlers.consumer(ep)?.channel;
      return door(cx, ep, { kind: 'message', label: channel ?? 'incoming messages', labelFrom: 'literal', literal: channel ? `message "${channel}"` : `messages in ${basename(ep.ref.path)}`, area: 'messages', hidden: cx.isTooling(ep.ref.path) ? 'tooling' : null });
    });
}

/** a notebook is called by its own first heading */
export function notebookDoors(cx: DoorContext): UnrankedDoor[] {
  return cx.entryPoints
    .filter((ep) => ep.kind === 'notebook')
    .map((ep) => {
      const title = cx.ctx.parsedByPath.get(ep.ref.path)?.moduleDoc?.split('\n')[0].trim();
      return door(cx, ep, {
        kind: 'notebook',
        label: title || basename(ep.ref.path),
        labelFrom: title ? 'author-text' : 'literal',
        labelHint: title ? 'title of the notebook' : null,
        literal: ep.ref.path,
        area: dirname(ep.ref.path) || 'notebooks',
        hidden: cx.isTooling(ep.ref.path) ? 'tooling' : null,
      });
    });
}

type Named = Pick<UnrankedDoor, 'kind' | 'label' | 'labelFrom' | 'literal' | 'area' | 'hidden'> & Partial<Pick<UnrankedDoor, 'labelHint'>>;

function door(cx: DoorContext, ep: EntryPoint, named: Named): UnrankedDoor {
  const { reach } = cx.behindOf(ep);
  return {
    id: `${named.kind}:${ep.ref.path}#${named.literal}${cx.entryPoints.some((o) => o !== ep && o.kind === ep.kind && o.ref.path === ep.ref.path && o.name === ep.name) ? `:${ep.ref.startLine}` : ''}`,
    labelHint: null,
    labelRef: refOf(ep.ref),
    ...named,
    answeredBy: [cx.answeredBy(ep)],
    usedBy: [],
    asks: [],
    guards: [],
    effects: reach.effects,
    answers: [],
    notFollowed: reach.notFollowed,
  };
}
