/**
 * One file of the project, read-only and never run (CodeMirror 6). A press on a line, or dragging over several, selects
 * them for the panel beside it. A dot in front of a line means that the panel says something about it.
 */
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { EditorState, RangeSetBuilder, StateEffect, StateField, type Extension } from '@codemirror/state';
import { Decoration, EditorView, GutterMarker, drawSelection, gutter, keymap, lineNumbers, type DecorationSet } from '@codemirror/view';
import { syntaxHighlighting } from '@codemirror/language';
import { openSearchPanel, search, searchKeymap } from '@codemirror/search';
import { javascript } from '@codemirror/lang-javascript';
import { python } from '@codemirror/lang-python';
import { json } from '@codemirror/lang-json';
import { sql } from '@codemirror/lang-sql';
import { yaml } from '@codemirror/lang-yaml';
import { markdown } from '@codemirror/lang-markdown';
import { classHighlighter } from '@lezer/highlight';
import { languageKey } from './codeModel';
import type { Lines } from './fileFacts';
import { findPanel } from './findPanel';

/** Bring these lines into view. A new object each time, so the same lines can be asked for twice. */
export interface Jump extends Lines {}

/** What the panel says about a line; its text is the tip of the dot. */
export interface LineMark extends Lines {
  text: string;
}

export interface CodeViewerHandle {
  openSearch: () => void;
}

interface CodeViewerProps {
  path: string;
  content: string;
  language: string | null;
  /** long lines of a document are broken, lines of code are not */
  wrap: boolean;
  marks: LineMark[];
  selected: Lines | null;
  jump: Jump | null;
  onSelect: (lines: Lines) => void;
}

// ---------- the selected lines ----------
const setSelected = StateEffect.define<Lines | null>();
const selectedLine = Decoration.line({ class: 'cm-selected-line' });

const selectedField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(marked, tr) {
    for (const e of tr.effects) {
      if (!e.is(setSelected)) continue;
      const b = new RangeSetBuilder<Decoration>();
      if (e.value) {
        const { doc } = tr.state;
        const last = inDoc(e.value.end, doc.lines);
        for (let n = inDoc(e.value.start, doc.lines); n <= last; n++) b.add(doc.line(n).from, doc.line(n).from, selectedLine);
      }
      return b.finish();
    }
    return marked;
  },
  provide: (f) => EditorView.decorations.from(f),
});

const inDoc = (line: number, lines: number): number => Math.max(1, Math.min(lines, line));

// ---------- dots ----------
class Dot extends GutterMarker {
  constructor(private readonly text: string) {
    super();
  }
  eq(other: GutterMarker): boolean {
    return other instanceof Dot && other.text === this.text;
  }
  toDOM(): Node {
    const dot = document.createElement('span');
    dot.className = 'cm-dot';
    dot.title = this.text;
    // the panel lists the same facts with their lines, in words
    dot.setAttribute('aria-hidden', 'true');
    return dot;
  }
}

function dots(marks: LineMark[], onPress: (lines: Lines) => void): Extension {
  const byLine = new Map<number, LineMark[]>();
  for (const m of marks) byLine.set(m.start, [...(byLine.get(m.start) ?? []), m]);
  const markers = new Map([...byLine].map(([line, here]) => [line, new Dot([...new Set(here.map((m) => m.text))].join('\n'))]));
  return gutter({
    class: 'cm-dots',
    lineMarker: (view, line) => markers.get(view.state.doc.lineAt(line.from).number) ?? null,
    domEventHandlers: {
      mousedown: (view, line) => {
        const here = byLine.get(view.state.doc.lineAt(line.from).number);
        if (!here) return false;
        onPress({ start: here[0].start, end: Math.max(...here.map((m) => m.end)) });
        return true;
      },
    },
  });
}

function languageExtension(language: string | null, path: string): Extension {
  switch (languageKey(language, path)) {
    case 'ts':
      return javascript({ typescript: true });
    case 'tsx':
      return javascript({ typescript: true, jsx: true });
    case 'js':
      return javascript();
    case 'jsx':
      return javascript({ jsx: true });
    case 'python':
      return python();
    case 'json':
      return json();
    case 'sql':
      return sql();
    case 'yaml':
      return yaml();
    case 'markdown':
      return markdown();
    default:
      return [];
  }
}

const theme = EditorView.theme({
  '&': { height: '100%', backgroundColor: 'var(--code-bg)', color: 'var(--text)', fontSize: 'var(--text-xs)' },
  '&.cm-focused': { outline: 'none' },
  // code is shown as typed: ">=" stays two signs
  '.cm-scroller': { fontFamily: 'var(--font-mono)', fontVariantLigatures: 'none', lineHeight: '1.65' },
  '.cm-content': { padding: '8px 0', caretColor: 'transparent' },
  '.cm-gutters': { backgroundColor: 'var(--code-bg)', color: 'var(--text-3)', borderRight: '1px solid var(--border)' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 8px 0 12px', minWidth: '40px' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground, .cm-content ::selection': {
    backgroundColor: 'color-mix(in srgb, var(--accent) 24%, transparent) !important',
  },
  '.cm-searchMatch': { backgroundColor: 'color-mix(in srgb, var(--warn) 30%, transparent)', outline: '1px solid var(--warn)' },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'color-mix(in srgb, var(--accent) 35%, transparent)' },
  '.cm-panels, .cm-panels.cm-panels-top': { backgroundColor: 'var(--surface)', color: 'var(--text)', borderBottom: '1px solid var(--border)' },
});

function buildExtensions({ path, language, wrap, marks }: CodeViewerProps, report: (lines: Lines) => void): Extension[] {
  return [
    EditorState.readOnly.of(true),
    EditorView.editable.of(false),
    EditorView.contentAttributes.of({ tabindex: '0', 'aria-label': `${path}, read-only. Press Ctrl+F to find a word.`, 'aria-readonly': 'true' }),
    dots(marks, report),
    lineNumbers(),
    drawSelection(),
    search({ top: true, literal: true, createPanel: findPanel }),
    keymap.of(searchKeymap),
    syntaxHighlighting(classHighlighter),
    languageExtension(language, path),
    wrap ? EditorView.lineWrapping : [],
    selectedField,
    theme,
    EditorView.domEventHandlers({
      mouseup: (event, view) => {
        // the text is not editable, so the browser holds the selection; it is settled after this event
        window.setTimeout(() => {
          const lines = selectedLines(view) ?? lineAtPoint(view, event.clientX, event.clientY);
          if (lines) report(lines);
        }, 0);
        return false;
      },
    }),
  ];
}

function selectedLines(view: EditorView): Lines | null {
  const s = window.getSelection();
  if (!s || s.isCollapsed || !s.anchorNode || !s.focusNode || !view.contentDOM.contains(s.anchorNode) || !view.contentDOM.contains(s.focusNode)) return null;
  const [from, to] = [view.posAtDOM(s.anchorNode, s.anchorOffset), view.posAtDOM(s.focusNode, s.focusOffset)].sort((a, b) => a - b);
  const { doc } = view.state;
  const end = doc.lineAt(to);
  // dragging to the start of a line does not mean that line
  return { start: doc.lineAt(from).number, end: to > from && end.from === to ? end.number - 1 : end.number };
}

function lineAtPoint(view: EditorView, x: number, y: number): Lines | null {
  const pos = view.posAtCoords({ x, y });
  if (pos === null) return null;
  const { number } = view.state.doc.lineAt(pos);
  return { start: number, end: number };
}

export const CodeViewer = forwardRef<CodeViewerHandle, CodeViewerProps>(function CodeViewer(props, ref) {
  const { path, content, language, wrap, marks, selected, jump } = props;
  const host = useRef<HTMLDivElement>(null);
  const viewer = useRef<EditorView | null>(null);
  const report = useRef(props.onSelect);
  report.current = props.onSelect;

  useImperativeHandle(ref, () => ({ openSearch: () => void (viewer.current && openSearchPanel(viewer.current)) }));

  useEffect(() => {
    const view = new EditorView({ parent: host.current! });
    viewer.current = view;
    return () => view.destroy();
  }, []);
  useEffect(() => {
    viewer.current?.setState(EditorState.create({ doc: content, extensions: buildExtensions(props, (lines) => report.current(lines)) }));
    viewer.current?.dispatch({ effects: setSelected.of(selected) });
    // a new file or new dots make a new state; the selection has its own effect below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, content, language, wrap, marks]);
  useEffect(() => {
    viewer.current?.dispatch({ effects: setSelected.of(selected) });
  }, [selected]);
  useEffect(() => {
    const view = viewer.current;
    if (!view || !jump) return;
    const { doc } = view.state;
    view.dispatch({ effects: EditorView.scrollIntoView(doc.line(inDoc(jump.start, doc.lines)).from, { y: 'center' }) });
  }, [jump, content, marks]);

  return <div ref={host} className="code-viewer" />;
});
