/**
 * Architecture map export (BRD FR-18 P1): a self-contained SVG built from the CURRENT layout positions
 * (what is drawn: lens, level, expanded groups, filters, isolation) - not a screenshot of the DOM.
 *  - nodes as rounded rects with name, kind/layer and markers; open groups as containers;
 *  - relationships as paths with arrowheads and the same stroke patterns as the canvas
 *    (solid = confirmed, dashed = inferred/unknown, dotted = asynchronous, double = writes data);
 *  - title (project, revision, lens, level, date), legend and a static-analysis footer;
 *  - colors are concrete values resolved from the current theme (no CSS variables), fonts are system fonts,
 *    there are no external references, scripts or event handlers, and every text is XML-escaped.
 * Pure module (no DOM): the browser-only helpers (palette resolution, PNG rasterising, download) live in
 * ExportMapMenu.tsx.
 */
import type { EvidenceStatus, Layer } from '@codeatlas/shared';
import { EVIDENCE_LABEL, LAYER_LABEL, edgeMeta, edgePattern, kindMeta, type EdgeTone } from './meta';
import { contentsLabel, isExternalNode } from './model';
import type { AliasMap } from './aliasModel';
import type { GraphData, LayoutBox, LayoutDirection, VisibleGraph, VisibleNode } from './types';

// ---------------------------------------------------------------------------
// palette
// ---------------------------------------------------------------------------

export interface SvgPalette {
  canvas: string;
  surface: string;
  surface2: string;
  border: string;
  borderStrong: string;
  text: string;
  text2: string;
  text3: string;
  accent: string;
  evInferred: string;
  evUnknown: string;
  layers: Record<Layer, string>;
}

const LAYERS: Layer[] = ['actor', 'interface', 'application', 'domain', 'data', 'ai', 'infrastructure', 'external', 'crosscutting', 'test', 'tooling'];

/** light theme tokens (web/src/styles/tokens.css) - used when a token cannot be resolved */
export const DEFAULT_PALETTE: SvgPalette = {
  canvas: '#f3f1eb',
  surface: '#fffefb',
  surface2: '#faf8f3',
  border: '#e2ddd2',
  borderStrong: '#cfc8ba',
  text: '#1d2a33',
  text2: '#4a5761',
  text3: '#606970',
  accent: '#0f766e',
  evInferred: '#975c07',
  evUnknown: '#606970',
  layers: {
    actor: '#7c5cbf',
    interface: '#266ea5',
    application: '#0f766e',
    domain: '#3a7536',
    data: '#9a5a0c',
    ai: '#a43f8c',
    infrastructure: '#5b6b7a',
    external: '#8a8f94',
    crosscutting: '#82651d',
    test: '#6b7f2a',
    tooling: '#6a6f75',
  },
};

/** CSS custom property behind each palette entry */
const TOKEN: Record<Exclude<keyof SvgPalette, 'layers'>, string> = {
  canvas: '--canvas-bg',
  surface: '--surface',
  surface2: '--surface-2',
  border: '--border',
  borderStrong: '--border-strong',
  text: '--text',
  text2: '--text-2',
  text3: '--text-3',
  accent: '--accent',
  evInferred: '--ev-inferred',
  evUnknown: '--ev-unknown',
};

interface Rgb {
  r: number;
  g: number;
  b: number;
  a: number;
}

/** Parse #rgb, #rgba, #rrggbb, #rrggbbaa, rgb() and rgba(); anything else (var(), url(), names, …) is refused. */
export function parseColor(value: string): Rgb | null {
  const v = value.trim().toLowerCase();
  let m = /^#([0-9a-f]{3,4})$/.exec(v);
  if (m) {
    const [r, g, b, a = 'f'] = m[1].split('');
    return { r: parseInt(r + r, 16), g: parseInt(g + g, 16), b: parseInt(b + b, 16), a: parseInt(a + a, 16) / 255 };
  }
  m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/.exec(v);
  if (m) {
    const n = parseInt(m[1], 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: m[2] ? parseInt(m[2], 16) / 255 : 1 };
  }
  m = /^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*(?:[,/]\s*([\d.]+%?)\s*)?\)$/.exec(v);
  if (m) {
    const ch = (x: string) => Math.max(0, Math.min(255, Math.round(Number(x))));
    let a = 1;
    if (m[4] !== undefined) a = m[4].endsWith('%') ? Number(m[4].slice(0, -1)) / 100 : Number(m[4]);
    if (![m[1], m[2], m[3]].every((x) => Number.isFinite(Number(x))) || !Number.isFinite(a)) return null;
    return { r: ch(m[1]), g: ch(m[2]), b: ch(m[3]), a: Math.max(0, Math.min(1, a)) };
  }
  return null;
}

function hex(c: Rgb): string {
  const h = (n: number) => Math.round(n).toString(16).padStart(2, '0');
  return `#${h(c.r)}${h(c.g)}${h(c.b)}`;
}

/** concrete, attribute-safe color (#rrggbb); falls back when the value is not a plain color */
export function safeColor(value: string | null | undefined, fallback: string): string {
  const c = value ? parseColor(value) : null;
  return c ? hex(c) : fallback;
}

/** `t` parts of `a` mixed into `b` (like CSS color-mix(in srgb, a t, b)) */
export function mix(a: string, b: string, t: number): string {
  const x = parseColor(a);
  const y = parseColor(b);
  if (!x || !y) return a;
  return hex({ r: x.r * t + y.r * (1 - t), g: x.g * t + y.g * (1 - t), b: x.b * t + y.b * (1 - t), a: 1 });
}

/** Resolve the palette from CSS custom properties (e.g. getComputedStyle(el).getPropertyValue). */
export function resolvePalette(get: (cssVar: string) => string | null | undefined): SvgPalette {
  const out = { ...DEFAULT_PALETTE, layers: { ...DEFAULT_PALETTE.layers } };
  for (const k of Object.keys(TOKEN) as (keyof typeof TOKEN)[]) out[k] = safeColor(get(TOKEN[k]), DEFAULT_PALETTE[k]);
  for (const l of LAYERS) out.layers[l] = safeColor(get(`--layer-${l}`), DEFAULT_PALETTE.layers[l]);
  return out;
}

// ---------------------------------------------------------------------------
// text safety
// ---------------------------------------------------------------------------

/**
 * Drop characters that are invalid in XML 1.0 or could disguise text: C0/C1 controls (except tab/newline),
 * lone surrogates, U+FFFE/U+FFFF, zero-width and bidirectional formatting characters.
 */
export function cleanText(s: string): string {
  let out = '';
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    const xmlOk = c === 0x9 || c === 0xa || c === 0xd || (c >= 0x20 && c <= 0xd7ff) || (c >= 0xe000 && c <= 0xfffd) || c >= 0x10000;
    if (!xmlOk) continue;
    if (c >= 0x7f && c <= 0x9f) continue;
    if ((c >= 0x200b && c <= 0x200f) || (c >= 0x2028 && c <= 0x202e) || (c >= 0x2060 && c <= 0x2069) || c === 0xfeff) continue;
    out += ch;
  }
  return out;
}

/** escape for XML text content and attribute values (both quote styles) */
export function xmlEscape(s: string): string {
  return cleanText(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

/** shorten to at most `max` characters (code points, never splitting a surrogate pair), with an ellipsis */
export function truncate(s: string, max: number): string {
  const chars = Array.from(cleanText(s).replace(/\s+/g, ' ').trim());
  if (chars.length <= max) return chars.join('');
  return chars.slice(0, Math.max(1, max - 1)).join('') + '…';
}

function fitChars(widthPx: number, pxPerChar: number): number {
  return Math.max(3, Math.floor(widthPx / pxPerChar));
}

function num(n: number): string {
  return Number.isFinite(n) ? String(Math.round(n * 10) / 10) : '0';
}

// ---------------------------------------------------------------------------
// builder
// ---------------------------------------------------------------------------

export interface MapSvgMeta {
  project: string;
  /** e.g. "r3 · v1.2 · 0123abc" */
  revision: string;
  lens: string;
  level: string;
  /** export date (ISO string or Date) */
  generatedAt: string | Date;
  /** extra context lines, e.g. hidden-by-filter counts */
  notes?: string[];
}

export interface MapSvgInput {
  layout: { vg: VisibleGraph; boxes: Map<string, LayoutBox>; absolute: Map<string, { x: number; y: number }>; direction: LayoutDirection };
  data?: GraphData | null;
  aliases?: AliasMap;
  palette?: SvgPalette;
  meta: MapSvgMeta;
}

export interface MapSvgResult {
  svg: string;
  width: number;
  height: number;
  nodes: number;
  edges: number;
}

export const FOOTER_TEXT = 'Generated by CodeAtlas — static analysis, not runtime-observed';
const FONT = "'Segoe UI', system-ui, -apple-system, 'Helvetica Neue', Arial, sans-serif";
const MONO = "'Cascadia Mono', Consolas, ui-monospace, Menlo, monospace";
const PAD = 32;
const HEADER_H = 86;
const LEGEND_H = 118;
const FOOTER_H = 44;
const MIN_W = 960;
const TONES: EdgeTone[] = ['flow', 'data', 'async', 'dep'];
/** lucide "pencil" outline (24x24), drawn as the "your alias" marker */
const PENCIL = 'M21.17 6.81a1 1 0 0 0-3.99-3.99L3.84 16.17a2 2 0 0 0-.5.83l-1.32 4.35a.5.5 0 0 0 .62.62l4.35-1.32a2 2 0 0 0 .83-.5zM15 5l4 4';

function toneColor(p: SvgPalette, tone: EdgeTone): string {
  switch (tone) {
    case 'flow':
      return p.text2;
    case 'data':
      return p.layers.data;
    case 'async':
      return p.layers.ai;
    default:
      return p.text3;
  }
}

function layerOf(p: SvgPalette, layer: Layer): string {
  return p.layers[layer] ?? p.layers.tooling;
}

function dateText(d: string | Date): string {
  const t = d instanceof Date ? d : new Date(d);
  return Number.isNaN(t.getTime()) ? String(d) : t.toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
}

function controlOffset(distance: number): number {
  return distance >= 0 ? 0.5 * distance : 0.28 * 25 * Math.sqrt(-distance);
}

/** Bezier from the source handle to the target handle (same geometry as the canvas edges). */
export function edgePath(s: LayoutBox, t: LayoutBox, dir: LayoutDirection): string {
  if (dir === 'RIGHT') {
    const sx = s.x + s.width;
    const sy = s.y + s.height / 2;
    const tx = t.x;
    const ty = t.y + t.height / 2;
    return `M${num(sx)},${num(sy)} C${num(sx + controlOffset(tx - sx))},${num(sy)} ${num(tx - controlOffset(tx - sx))},${num(ty)} ${num(tx)},${num(ty)}`;
  }
  const sx = s.x + s.width / 2;
  const sy = s.y + s.height;
  const tx = t.x + t.width / 2;
  const ty = t.y;
  return `M${num(sx)},${num(sy)} C${num(sx)},${num(sy + controlOffset(ty - sy))} ${num(tx)},${num(ty - controlOffset(ty - sy))} ${num(tx)},${num(ty)}`;
}

function pencil(x: number, y: number, color: string, size = 10): string {
  const k = Math.round((size / 24) * 1000) / 1000;
  return `<path d="${PENCIL}" transform="translate(${num(x)} ${num(y)}) scale(${k})" fill="none" stroke="${color}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`;
}

function evidenceTag(status: EvidenceStatus): string | null {
  return status === 'inferred' || status === 'unknown' ? EVIDENCE_LABEL[status].toLowerCase() : null;
}

/** Build the SVG document for the given layout. */
export function buildMapSvg(input: MapSvgInput): MapSvgResult {
  const p = input.palette ?? DEFAULT_PALETTE;
  const aliases: AliasMap = input.aliases ?? new Map();
  const { vg, boxes, absolute, direction } = input.layout;

  // absolute boxes + content bounds
  const abs = new Map<string, LayoutBox>();
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const v of vg.nodes) {
    const b = boxes.get(v.id);
    const a = absolute.get(v.id);
    if (!b || !a) continue;
    const box = { x: a.x, y: a.y, width: b.width, height: b.height };
    abs.set(v.id, box);
    minX = Math.min(minX, box.x);
    minY = Math.min(minY, box.y);
    maxX = Math.max(maxX, box.x + box.width);
    maxY = Math.max(maxY, box.y + box.height);
  }
  if (!abs.size) {
    minX = minY = 0;
    maxX = 400;
    maxY = 120;
  }
  const contentW = maxX - minX;
  const contentH = maxY - minY;
  const width = Math.ceil(Math.max(MIN_W, contentW + PAD * 2));
  const notes = (input.meta.notes ?? []).filter(Boolean).slice(0, 3);
  const headerH = HEADER_H + notes.length * 16;
  const height = Math.ceil(headerH + contentH + PAD + LEGEND_H + FOOTER_H);
  const ox = PAD - minX;
  const oy = headerH - minY;

  const out: string[] = [];
  const title = `CodeAtlas architecture map — ${input.meta.project}`;
  const subtitle = `Revision ${input.meta.revision} · Lens: ${input.meta.lens} · Level: ${input.meta.level} · Exported ${dateText(input.meta.generatedAt)}`;
  out.push('<?xml version="1.0" encoding="UTF-8"?>');
  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" version="1.1" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="ca-title ca-desc" font-family="${xmlEscape(FONT)}">`,
  );
  out.push(`<title id="ca-title">${xmlEscape(title)}</title>`);
  out.push(
    `<desc id="ca-desc">${xmlEscape(`${subtitle}. ${vg.nodes.length} parts and ${vg.edges.length} relationships as drawn in CodeAtlas. ${FOOTER_TEXT}.`)}</desc>`,
  );
  out.push('<defs>');
  for (const tone of TONES) {
    out.push(
      `<marker id="ca-arrow-${tone}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="${toneColor(p, tone)}"/></marker>`,
    );
  }
  out.push('</defs>');
  out.push(`<rect x="0" y="0" width="${width}" height="${height}" fill="${p.canvas}"/>`);

  // header
  out.push(`<text x="${PAD}" y="38" font-size="19" font-weight="700" fill="${p.text}">${xmlEscape(truncate(title, fitChars(width - PAD * 2, 10.5)))}</text>`);
  out.push(`<text x="${PAD}" y="62" font-size="12.5" fill="${p.text2}">${xmlEscape(truncate(subtitle, fitChars(width - PAD * 2, 6.8)))}</text>`);
  notes.forEach((n, i) => out.push(`<text x="${PAD}" y="${80 + i * 16}" font-size="11.5" fill="${p.text3}">${xmlEscape(truncate(n, fitChars(width - PAD * 2, 6.3)))}</text>`));

  out.push(`<g transform="translate(${num(ox)} ${num(oy)})">`);

  // 1. open groups (parents before children)
  for (const v of vg.nodes) {
    if (!v.open) continue;
    const b = abs.get(v.id);
    if (b) out.push(groupSvg(v, b, p, aliases, input.data ?? undefined));
  }
  // 2. relationships
  for (const e of vg.edges) {
    const s = abs.get(e.source);
    const t = abs.get(e.target);
    if (!s || !t) continue;
    const { pattern, double } = edgePattern(e);
    const tone = edgeMeta(e.kind).tone;
    const color = toneColor(p, tone);
    const d = edgePath(s, t, direction);
    const baseW = tone === 'dep' ? 1.25 : 1.7;
    const w = double ? 4.6 : pattern === 'dotted' ? 2.1 : baseW;
    const dash = pattern === 'dashed' ? ' stroke-dasharray="7 5"' : pattern === 'dotted' ? ' stroke-dasharray="1.5 4.5" stroke-linecap="round"' : '';
    const sName = vg.byId.get(e.source)?.node;
    const tName = vg.byId.get(e.target)?.node;
    const label = `${sName ? nameFor(sName, aliases) : e.source} ${edgeMeta(e.kind).verb} ${tName ? nameFor(tName, aliases) : e.target}${e.evidence === 'source-confirmed' ? '' : ` (${EVIDENCE_LABEL[e.evidence].toLowerCase()})`}${e.async ? ' (asynchronous)' : ''}`;
    out.push(`<g class="edge"><title>${xmlEscape(label)}</title>`);
    out.push(`<path d="${d}" fill="none" stroke="${color}" stroke-width="${w}"${dash} marker-end="url(#ca-arrow-${tone})"/>`);
    if (double) out.push(`<path d="${d}" fill="none" stroke="${p.canvas}" stroke-width="1.6"/>`);
    out.push('</g>');
  }
  // 3. leaf cards
  for (const v of vg.nodes) {
    if (v.open) continue;
    const b = abs.get(v.id);
    if (b) out.push(nodeSvg(v, b, p, aliases, input.data ?? undefined));
  }
  out.push('</g>');

  // legend + footer
  const ly = headerH + contentH + PAD;
  out.push(legendSvg(PAD, ly, width - PAD * 2, p));
  const fy = height - FOOTER_H + 18;
  out.push(`<line x1="${PAD}" y1="${fy - 16}" x2="${width - PAD}" y2="${fy - 16}" stroke="${p.border}" stroke-width="1"/>`);
  out.push(`<text x="${PAD}" y="${fy}" font-size="11.5" font-weight="600" fill="${p.text2}">${xmlEscape(FOOTER_TEXT)}</text>`);
  out.push(
    `<text x="${PAD}" y="${fy + 15}" font-size="10.5" fill="${p.text3}">${xmlEscape('Relationships were found in the source code and configuration; they are not observed runtime traffic. Names marked “your alias” are your own annotations.')}</text>`,
  );
  out.push('</svg>');
  return { svg: out.join('\n') + '\n', width, height, nodes: vg.nodes.length, edges: vg.edges.length };
}

function nameFor(n: { id: string; name: string }, aliases: AliasMap): string {
  const a = aliases.get(n.id);
  return a ? `${a.alias} (your alias for ${n.name})` : n.name;
}

function nodeSvg(v: VisibleNode, b: LayoutBox, p: SvgPalette, aliases: AliasMap, data: GraphData | undefined): string {
  const n = v.node;
  const external = isExternalNode(n);
  const isFile = n.kind === 'file';
  const layer = layerOf(p, n.layer);
  const alias = aliases.get(n.id)?.alias ?? null;
  const kind = kindMeta(n.kind).label;
  const ev = evidenceTag(n.evidence.status);
  const parts: string[] = [];
  const x = b.x;
  const y = b.y;
  parts.push(`<g class="node"><title>${xmlEscape(`${kind}: ${nameFor(n, aliases)}${ev ? ` (${ev})` : ''}`)}</title>`);
  parts.push(
    `<rect x="${num(x)}" y="${num(y)}" width="${num(b.width)}" height="${num(b.height)}" rx="${isFile ? 8 : 10}" fill="${external ? p.surface2 : p.surface}" stroke="${p.borderStrong}" stroke-width="${external ? 1.5 : 1}"${external ? ' stroke-dasharray="5 4"' : ''}/>`,
  );
  if (!external) parts.push(`<rect x="${num(x + 0.5)}" y="${num(y + 3)}" width="4" height="${num(Math.max(0, b.height - 6))}" rx="2" fill="${layer}"/>`);
  const tx = x + 14;
  const inner = b.width - 24;
  const titleSize = isFile ? 12.5 : 13.5;
  const titleFont = isFile ? ` font-family="${xmlEscape(MONO)}"` : '';
  let cy = y + (isFile ? 19 : 21);
  parts.push(
    `<text x="${num(tx)}" y="${num(cy)}" font-size="${titleSize}" font-weight="${isFile ? 580 : 620}" fill="${p.text}"${titleFont}>${xmlEscape(truncate(alias ?? n.name, fitChars(inner, 7.4)))}</text>`,
  );
  if (alias) {
    cy += 16;
    parts.push(pencil(tx, cy - 9, p.accent, 10));
    parts.push(
      `<text x="${num(tx + 14)}" y="${num(cy)}" font-size="10.5" fill="${p.text3}"><tspan font-weight="600" fill="${p.accent}">your alias</tspan> · ${xmlEscape(truncate(n.name, fitChars(inner - 80, 5.8)))}</text>`,
    );
  }
  cy += isFile ? 15 : 16;
  const layerText = isFile || (external && n.layer === 'external') ? null : (LAYER_LABEL[n.layer] ?? n.layer);
  const meta = [kind, layerText, external ? 'external' : null].filter(Boolean).join(' · ');
  parts.push(
    `<text x="${num(tx)}" y="${num(cy)}" font-size="11" fill="${p.text3}">${xmlEscape(truncate(meta, fitChars(inner - (ev ? 60 : 0), 5.8)))}${
      ev ? `<tspan fill="${n.evidence.status === 'inferred' ? p.evInferred : p.evUnknown}" font-weight="600"> · ${xmlEscape(ev)}</tspan>` : ''
    }</text>`,
  );
  const contents = !isFile ? contentsLabel(n, data) : null;
  if (contents) parts.push(`<text x="${num(tx)}" y="${num(y + b.height - 9)}" font-size="10.5" fill="${p.text2}">${xmlEscape(truncate(contents, fitChars(inner, 6)))}</text>`);
  parts.push('</g>');
  return parts.join('');
}

function groupSvg(v: VisibleNode, b: LayoutBox, p: SvgPalette, aliases: AliasMap, data: GraphData | undefined): string {
  const n = v.node;
  const system = n.kind === 'system';
  const external = isExternalNode(n);
  const layer = layerOf(p, n.layer);
  const alias = aliases.get(n.id)?.alias ?? null;
  const kind = system ? 'System boundary' : kindMeta(n.kind).label;
  const fill = system ? mix(p.surface, p.canvas, 0.35) : mix(layer, p.canvas, 0.05);
  const stroke = system ? p.borderStrong : mix(layer, p.border, 0.4);
  const parts: string[] = [];
  parts.push(`<g class="group"><title>${xmlEscape(`${kind}: ${nameFor(n, aliases)}`)}</title>`);
  parts.push(
    `<rect x="${num(b.x)}" y="${num(b.y)}" width="${num(b.width)}" height="${num(b.height)}" rx="14" fill="${fill}" stroke="${stroke}" stroke-width="1.5"${system || external ? ' stroke-dasharray="6 4"' : ''}/>`,
  );
  const tx = b.x + 14;
  const ty = b.y + 24;
  const contents = contentsLabel(n, data);
  const kindText = kind.toUpperCase();
  // header line: name (or alias) first, then the kind, then the counts when they fit
  const avail = b.width - 28;
  const kindW = kindText.length * 7 + 14;
  const contentsW = contents ? contents.length * 6 + 14 : 0;
  const full = alias ?? n.name;
  const showContents = Boolean(contents) && Array.from(full).length * 7.6 + kindW + contentsW <= avail;
  const nameW = Math.max(avail * 0.5, avail - kindW - (showContents ? contentsW : 0));
  let line = `<tspan font-size="13.5" font-weight="620" fill="${p.text}">${xmlEscape(truncate(full, fitChars(nameW, 7.6)))}</tspan>`;
  line += `<tspan font-size="10.5" font-weight="600" fill="${p.text3}" letter-spacing="0.4">  ${xmlEscape(kindText)}</tspan>`;
  if (showContents && contents) line += `<tspan font-size="10.5" fill="${p.text2}">  · ${xmlEscape(contents)}</tspan>`;
  parts.push(`<text x="${num(tx)}" y="${num(ty)}">${line}</text>`);
  if (alias) {
    // second header line: the "your alias" marker and the generated name
    parts.push(pencil(tx, ty + 8, p.accent, 10));
    parts.push(
      `<text x="${num(tx + 14)}" y="${num(ty + 17)}" font-size="10.5" fill="${p.text3}"><tspan font-weight="600" fill="${p.accent}">your alias</tspan> · ${xmlEscape(truncate(n.name, fitChars(avail - 80, 5.8)))}</text>`,
    );
  }
  const note = v.pending ? 'What is inside was not loaded when this map was exported.' : v.allChildrenHidden ? `All ${v.allChildrenHidden} items inside are hidden by filters.` : null;
  if (note) parts.push(`<text x="${num(tx)}" y="${num(b.y + 56)}" font-size="11" fill="${p.text2}">${xmlEscape(note)}</text>`);
  parts.push('</g>');
  return parts.join('');
}

function legendSvg(x: number, y: number, w: number, p: SvgPalette): string {
  const parts: string[] = [`<g class="legend" transform="translate(${num(x)} ${num(y)})">`];
  parts.push(`<rect x="0" y="0" width="${num(Math.max(300, w))}" height="${LEGEND_H - 16}" rx="10" fill="${p.surface}" stroke="${p.border}"/>`);
  parts.push(`<text x="14" y="22" font-size="12" font-weight="700" fill="${p.text}">Legend</text>`);
  const lines: { label: string; tone: EdgeTone; dash?: string; width: number; double?: boolean }[] = [
    { label: 'Call / request, confirmed in source', tone: 'flow', width: 1.7 },
    { label: 'Inferred or unknown evidence', tone: 'flow', width: 1.7, dash: '7 5' },
    { label: 'Asynchronous / messaging', tone: 'async', width: 2.1, dash: '1.5 4.5' },
    { label: 'Writes data', tone: 'data', width: 4.6, double: true },
    { label: 'Static dependency (imports, config, tests)', tone: 'dep', width: 1.25 },
  ];
  lines.forEach((l, i) => {
    const col = i < 3 ? 0 : 1;
    const row = i < 3 ? i : i - 3;
    const lx = 14 + col * 300;
    const yy = 44 + row * 22;
    const c = toneColor(p, l.tone);
    parts.push(
      `<line x1="${lx}" y1="${yy - 4}" x2="${lx + 44}" y2="${yy - 4}" stroke="${c}" stroke-width="${l.width}"${l.dash ? ` stroke-dasharray="${l.dash}"${l.tone === 'async' ? ' stroke-linecap="round"' : ''}` : ''} marker-end="url(#ca-arrow-${l.tone})"/>`,
    );
    if (l.double) parts.push(`<line x1="${lx}" y1="${yy - 4}" x2="${lx + 44}" y2="${yy - 4}" stroke="${p.surface}" stroke-width="1.6"/>`);
    parts.push(`<text x="${lx + 58}" y="${yy}" font-size="11" fill="${p.text2}">${xmlEscape(l.label)}</text>`);
  });
  // markers
  const mx = 14 + 300;
  const my = 44 + 2 * 22;
  parts.push(`<rect x="${mx}" y="${my - 12}" width="36" height="16" rx="4" fill="${p.surface2}" stroke="${p.borderStrong}" stroke-dasharray="4 3"/>`);
  parts.push(`<text x="${mx + 44}" y="${my}" font-size="11" fill="${p.text2}">External system (code not in the snapshot)</text>`);
  const ax = 14 + 620;
  if (w > 860) {
    parts.push(pencil(ax, 44 - 13, p.accent, 11));
    parts.push(`<text x="${ax + 16}" y="44" font-size="11" fill="${p.text2}"><tspan fill="${p.accent}" font-weight="600">your alias</tspan> = a name you chose; the generated name is shown next to it</text>`);
    parts.push(`<rect x="${ax}" y="${66 - 12}" width="4" height="16" rx="2" fill="${p.layers.application}"/>`);
    parts.push(`<text x="${ax + 16}" y="66" font-size="11" fill="${p.text2}">Left stripe color = layer (also written on the card)</text>`);
    parts.push(`<text x="${ax}" y="88" font-size="11" fill="${p.evInferred}" font-weight="600">inferred</text>`);
    parts.push(`<text x="${ax + 56}" y="88" font-size="11" fill="${p.text2}">= derived by heuristics; may be wrong</text>`);
  }
  parts.push('</g>');
  return parts.join('');
}

// ---------------------------------------------------------------------------
// file names + PNG sizing (pure)
// ---------------------------------------------------------------------------

export function slug(s: string, max = 40): string {
  const t = cleanText(s)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/g, '');
  return t || 'project';
}

export function exportFileName(project: string, revision: string, lens: string, ext: 'svg' | 'png', at: Date = new Date()): string {
  const day = Number.isNaN(at.getTime()) ? 'undated' : at.toISOString().slice(0, 10).replace(/-/g, '');
  return `codeatlas-map-${slug(project)}-${slug(revision, 24)}-${slug(lens, 24)}-${day}.${ext}`;
}

/** largest PNG we try to rasterise (pixels); browsers fail or exhaust memory well above this */
export const PNG_MAX_PIXELS = 48_000_000;
export const PNG_MAX_SIDE = 16_000;

/** scale for rasterising: 2x when it fits, smaller for very large maps, null when even 0.25x is too big */
export function pngScale(width: number, height: number, preferred = 2): number | null {
  if (!(width > 0 && height > 0)) return null;
  const s = Math.min(preferred, PNG_MAX_SIDE / width, PNG_MAX_SIDE / height, Math.sqrt(PNG_MAX_PIXELS / (width * height)));
  if (s < 0.25) return null;
  return Math.floor(s * 100) / 100;
}
