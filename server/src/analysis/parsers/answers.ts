/**
 * What an address answers: status code and literal message, also when a helper writes the answer
 * (`return refused(404, "Not found")`).
 */
import type { ParsedResponse } from '@codeatlas/shared';
import { collapse, isStatusCode } from './common.js';
import { followToCallers, type Project, type Reading } from './callers.js';
import type { AnswerSite } from './linkTypes.js';
import { openPlace, type Place, type Val, type ValueReader } from './values.js';

interface Answer extends Reading {
  status: number | null;
  message: string | null;
}

/** Properties that carry a text for the reader, in the order they are looked for. */
const MESSAGE_KEYS = ['error', 'message', 'detail', 'msg', 'reason', 'title'];
const MAX_MESSAGE = 300;

export function settleAnswers(project: Project): void {
  const sites = project.files.flatMap((file) =>
    file.link.answers.map((origin) => ({ file, scope: origin.scope, origin, read: (at: Place) => readAnswer(project.quotes, origin, at) })),
  );
  const passedOn = new Set<string>();
  followToCallers(project, sites, (call, site, value) => {
    if (site.scope) passedOn.add(site.scope.id);
    if (value.open || value.status === null) return;
    add(call.file.pf, { status: value.status, message: value.message, line: call.meta.call.line, fromSymbolId: call.meta.call.fromSymbolId });
  });
  for (const site of sites) {
    const value = site.read(openPlace(site.file.link, site.scope));
    // the helper's own entry says nothing its callers do not say better
    if (value.open && site.scope && passedOn.has(site.scope.id)) continue;
    add(site.file.pf, { status: value.status, message: value.message, line: site.origin.line, fromSymbolId: site.scope?.id ?? null });
  }
  for (const { pf } of project.files) pf.responses?.sort((a, b) => a.line - b.line);
}

function add(pf: Project['files'][number]['pf'], fact: ParsedResponse): void {
  pf.responses ??= [];
  if (!pf.responses.some((r) => r.line === fact.line && r.status === fact.status && r.message === fact.message)) pf.responses.push(fact);
}

function readAnswer(values: ValueReader, a: AnswerSite, at: Place): Answer {
  const status = values.number(a.status, at);
  const body = messageOf(values, a.body, at, 0);
  return {
    open: values.resolve(a.status, at).val.k === 'param' || body.open,
    status: isStatusCode(status) ? status : null,
    message: body.text,
  };
}

function messageOf(values: ValueReader, val: Val, at: Place, depth: number): { text: string | null; open: boolean } {
  const r = values.resolve(val, at);
  if (r.val.k === 'param') return { text: null, open: true };
  if (r.val.k === 'object' && depth < 3) {
    for (const key of MESSAGE_KEYS) {
      const inner = values.property(r.val, key, r.at);
      if (inner.val.k !== 'none' && inner.val.k !== 'unknown') return messageOf(values, inner.val, inner.at, depth + 1);
    }
    return { text: null, open: false };
  }
  if (r.val.k === 'list') {
    return argumentMessage(values, r.val.items, r.at, depth);
  }
  const t = values.render(r.val, r.at);
  const readable = t?.literal && /\p{L}/u.test(t.text) && !/^\s*[<{[]/.test(t.text);
  return { text: readable ? collapse(t.text, MAX_MESSAGE) : null, open: t?.beforeParam === '' && !t.literal };
}

/** `new ApiError(404, 'not_found', 'Project not found')`: the first argument that reads like a sentence. */
function argumentMessage(values: ValueReader, items: Val[], at: Place, depth: number): { text: string | null; open: boolean } {
  const read = items.map((i) => ({ ...messageOf(values, i, at, depth + 1), decided: values.resolve(i, at).val.k !== 'unknown' }));
  const open = read.some((i) => i.open);
  const sentence = read.findIndex((i) => i.text !== null && /\s|\p{Script=Han}/u.test(i.text));
  // an argument in front of it that is only known while running is the message then, and this one a hint
  const before = read.slice(0, sentence < 0 ? read.length : sentence);
  if (open || before.some((i) => !i.decided)) return { text: null, open };
  return { text: sentence < 0 ? read.filter((i) => i.text !== null).pop()?.text ?? null : read[sentence].text, open };
}
