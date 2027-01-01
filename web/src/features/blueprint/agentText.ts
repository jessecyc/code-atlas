/**
 * What to paste into the AI that writes the code: the file or feature by its exact names, and everything that hangs on
 * it. Agents break things mostly because nobody told them who else uses what they change.
 */
import type { BlueprintFileResponse, Feature, FeatureResponse } from '@codeatlas/shared';
import { addressText, callText } from './names';

const GOAL = 'What I want: <write here what should change>';
const flat = (s: string) => s.replace(/\s+/g, ' ').trim();

export function fileText({ file, functions, usedBy, uses, indirect }: BlueprintFileResponse, features: Feature[]): string {
  const out = [`I want to change the file \`${file.path}\`.`, GOAL, ''];
  if (file.job) out.push(`What the file is for: ${flat(file.job.text)}`, '');
  if (usedBy.length) {
    out.push('These files use it. Check that they still work after the change:');
    for (const l of usedBy) out.push(`- \`${l.from}\`${l.names.length ? `: ${l.names.map(callText).join(', ')}` : ''}`);
    if (indirect.length) out.push(`- and ${indirect.length} more files through these`);
    out.push('');
  }
  if (uses.length) {
    out.push('It uses:');
    for (const l of uses) out.push(`- \`${l.to}\`${l.names.length ? `: ${l.names.map(callText).join(', ')}` : ''}`);
    out.push('');
  }
  if (features.length) out.push(`Features that run through it: ${features.map((f) => f.title).join(', ')}`, '');
  const open = functions.filter((f) => f.calledFrom.length);
  if (open.length) {
    out.push('Its functions that other files call:');
    for (const f of open.slice(0, 20)) out.push(`- ${callText(f.name)} in line ${f.line}${f.doc ? `: ${flat(f.doc).slice(0, 140)}` : ''}`);
  }
  return `${out.join('\n').trim()}\n`;
}

export function featureText({ feature, stops, helpers }: FeatureResponse): string {
  const out = [`I want to change the feature "${feature.title}" of my app.`, GOAL, ''];
  if (feature.triggers.length) {
    const from = feature.triggers.slice(0, 5).map((t) => `"${flat(t.label)}" (\`${t.ref.path}${t.ref.line ? `:${t.ref.line}` : ''}\`)`);
    out.push(`It starts with: ${from.join(', ')}`, '');
  }
  out.push('It runs through these files, in this order:');
  stops.forEach((s, i) => {
    const runs = s.runs.map((r) => `${callText(r.name)} in line ${r.line}`).join(', ');
    const does = s.does.map((d) => `${d.kind === 'asks-ai' ? 'asks' : d.kind === 'other' ? '' : d.kind} ${d.text}`.trim()).join(', ');
    out.push(`${i + 1}. \`${s.path}\`${s.via?.includes(' /') ? ` (asked with ${addressText(s.via)})` : ''}${runs ? `: ${runs}` : ''}${does ? `; ${does}` : ''}`);
  });
  if (helpers.length) out.push('', `Shared helpers it also uses: ${helpers.map((h) => `\`${h}\``).join(', ')}`);
  return `${out.join('\n').trim()}\n`;
}
