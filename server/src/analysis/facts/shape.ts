/** How big the project is, which files many others use, what exists twice, and the licence. */
import { createHash } from 'node:crypto';
import type { FactRef, InventoryFile, ShapeFacts } from '@codeatlas/shared';
import { UNKNOWN_LICENSE } from '@codeatlas/shared';
import { fileKind } from '../inventory/kinds.js';
import { depthOf, groupBy, isCodeLanguage, nameOf, usersOf, type FactsContext } from './context.js';

const TOP = 10;
const MIN_COPIED_LINES = 7;
const MIN_SAME_FILE_CHARS = 200;

const LANGUAGE_NAMES: Record<string, string> = {
  typescript: 'TypeScript', javascript: 'JavaScript', html: 'HTML', csharp: 'C#', fsharp: 'F#', cpp: 'C++', php: 'PHP', vbnet: 'Visual Basic', 'objective-c': 'Objective-C', ocaml: 'OCaml',
};

export function buildShape(ctx: FactsContext): ShapeFacts {
  // the same files as "Program code", "Notebooks" and "Tests" under "What was read"
  const code = ctx.paths.filter((p) => ctx.isOwn(p) && ctx.contents.has(p) && isCode(ctx.files.get(p)!));
  const app = code.filter((p) => !ctx.isTest(p));
  const lines = (paths: string[]) => paths.reduce((sum, p) => sum + ctx.codeLines(p), 0);
  return {
    codeFiles: app.length,
    codeLines: lines(app),
    testFiles: code.length - app.length,
    languages: [...groupBy(code, (p) => ctx.files.get(p)!.language!)]
      .map(([id, paths]) => ({ name: LANGUAGE_NAMES[id] ?? id[0].toUpperCase() + id.slice(1), files: paths.length, lines: lines(paths) }))
      .sort((a, b) => b.lines - a.lines || a.name.localeCompare(b.name)),
    biggest: app
      .map((path) => ({ path, lines: ctx.codeLines(path) }))
      .sort((a, b) => b.lines - a.lines || a.path.localeCompare(b.path))
      .slice(0, TOP),
    mostUsed: mostUsed(ctx),
    copies: copiedFunctions(ctx),
    identicalFiles: identicalFiles(ctx),
    license: license(ctx),
    ...licenseField(ctx),
  };
}

function isCode(f: InventoryFile): boolean {
  const kind = f.language === null ? null : fileKind(f);
  return kind === 'code' || kind === 'notebook' || (kind === 'test' && isCodeLanguage(f.language));
}

function mostUsed(ctx: FactsContext): ShapeFacts['mostUsed'] {
  return [...usersOf(ctx)]
    .filter(([path]) => ctx.isApp(path))
    .map(([path, users]) => ({ path, usedBy: users.filter((u) => ctx.isApp(u)).length }))
    .filter((f) => f.usedBy > 1)
    .sort((a, b) => b.usedBy - a.usedBy || a.path.localeCompare(b.path))
    .slice(0, TOP);
}

interface Body {
  path: string;
  name: string;
  start: number;
  end: number;
  text: string;
}

/** functions of at least seven lines whose text is the same in two files (spaces do not count) */
function copiedFunctions(ctx: FactsContext): ShapeFacts['copies'] {
  const bodies = ctx.parsed
    .filter((p) => ctx.isApp(p.path) && !p.path.endsWith('.ipynb'))
    .flatMap((p): Body[] => {
      const file = ctx.lines(p.path);
      return p.symbols
        .filter((s) => (s.kind === 'function' || s.kind === 'method') && s.endLine - s.startLine + 1 >= MIN_COPIED_LINES)
        .map((s) => {
          const text = file.slice(s.startLine - 1, s.endLine).join('\n').replace(/\s+/g, ' ');
          return { path: p.path, name: s.name, start: s.startLine, end: s.endLine, text: text.slice(text.indexOf('(')) };
        });
    });
  const copies = [...groupBy(bodies, (b) => b.text).values()].filter((same) => new Set(same.map((b) => b.path)).size > 1);
  return copies
    .filter((same) => !copies.some((other) => other !== same && liesInside(same, other)))
    .map((same) => ({ name: same[0].name, lines: same[0].end - same[0].start + 1, refs: same.map((b): FactRef => ({ path: b.path, line: b.start, endLine: b.end })) }))
    .sort((a, b) => b.lines - a.lines || a.name.localeCompare(b.name));
}

/** a copied function that is part of a larger copied one is already counted there */
const liesInside = (inner: Body[], outer: Body[]): boolean =>
  inner.every((b) => outer.some((o) => o.path === b.path && o.start <= b.start && o.end >= b.end && o.end - o.start > b.end - b.start));

function identicalFiles(ctx: FactsContext): string[][] {
  const texts = ctx.ownTexts(/./).filter(({ path, text }) => !ctx.isTest(path) && text.trim().length >= MIN_SAME_FILE_CHARS);
  const fingerprint = (text: string) => createHash('sha1').update(text.replace(/\r\n/g, '\n').trim()).digest('hex');
  return [...groupBy(texts, ({ text }) => fingerprint(text)).values()].filter((same) => same.length > 1).map((same) => same.map((x) => x.path));
}

/** sentences that only the named licence contains */
const LICENSES: [RegExp, string][] = [
  [/GNU AFFERO GENERAL PUBLIC LICENSE/i, 'GNU AGPL'],
  [/GNU LESSER GENERAL PUBLIC LICENSE/i, 'GNU LGPL'],
  [/GNU GENERAL PUBLIC LICENSE\s+Version 3/i, 'GNU GPL 3'],
  [/GNU GENERAL PUBLIC LICENSE\s+Version 2/i, 'GNU GPL 2'],
  [/Apache License\s+Version 2\.0/i, 'Apache License 2.0'],
  [/Mozilla Public License,? (?:Version|v\.?)\s*2\.0/i, 'Mozilla Public License 2.0'],
  [/Permission is hereby granted, free of charge, to any person obtaining a copy[\s\S]*The above copyright notice and this permission notice/i, 'MIT License'],
  [/Permission to use, copy, modify, and\/or distribute this software for any purpose with or without fee/i, 'ISC License'],
  [/Redistribution and use in source and binary forms[\s\S]*Neither the name/i, 'BSD 3-Clause License'],
  [/Redistribution and use in source and binary forms/i, 'BSD 2-Clause License'],
  [/This is free and unencumbered software released into the public domain/i, 'The Unlicense'],
  [/CC0 1\.0 Universal/i, 'CC0 1.0'],
];

function license(ctx: FactsContext): ShapeFacts['license'] {
  const path = ctx.paths.find((p) => depthOf(p) === 1 && /^(licen[cs]e|copying|unlicense)([-_.][\w.-]+)?$/i.test(nameOf(p)) && ctx.contents.has(p));
  if (!path) return null;
  const text = ctx.contents.get(path)!.slice(0, 20_000);
  return { name: LICENSES.find(([is]) => is.test(text))?.[1] ?? UNKNOWN_LICENSE, ref: { path, line: 1 } };
}

/** `"license": "MIT"` in package.json, `license = "MIT"` in pyproject.toml, of the project folder itself */
function licenseField(ctx: FactsContext): Pick<ShapeFacts, 'licenseField'> {
  for (const path of ['package.json', 'pyproject.toml', 'Cargo.toml']) {
    const line = ctx.contents.has(path) ? ctx.lineOf(path, /^\s*"?license"?\s*[:=]/) : null;
    const name = line && /^\s*"?license"?\s*[:=]\s*(?:\{\s*text\s*=\s*)?["']([^"']+)["']/.exec(ctx.lines(path)[line - 1])?.[1].trim();
    if (name && !/^(unlicensed|see license in\b.*)$/i.test(name)) return { licenseField: { name, ref: { path, line } } };
  }
  return {};
}
