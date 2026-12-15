/**
 * Read-only CodeMirror 6 viewer for REAL (redacted) source. Never editable, never executed.
 * - language by inventory language / extension, line numbers, in-file search (Ctrl/Cmd+F)
 * - highlighted range (from ?line&end) with a line decoration, scrolled into view
 * - gutter markers for annotations (routes, data access, flow steps, entry points ...)
 * - reports the selected line range (mouse selection, click, or keyboard)
 */
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { EditorState, RangeSetBuilder, StateEffect, StateField, type Extension } from '@codemirror/state';
import { Decoration, EditorView, GutterMarker, drawSelection, gutter, keymap, lineNumbers, type DecorationSet } from '@codemirror/view';
import { syntaxHighlighting } from '@codemirror/language';
import { highlightSelectionMatches, openSearchPanel, search, searchKeymap } from '@codemirror/search';
import { javascript } from '@codemirror/lang-javascript';
import { python } from '@codemirror/lang-python';
import { json } from '@codemirror/lang-json';
import { sql } from '@codemirror/lang-sql';
import { yaml } from '@codemirror/lang-yaml';
import { markdown } from '@codemirror/lang-markdown';
// @lezer/highlight is a hard dependency of @codemirror/language (always installed with it)
import { classHighlighter } from '@lezer/highlight';
import type { CodeAnnotation } from '@codeatlas/shared';
import { annotationsByStartLine, languageKey } from './codeModel';
import { ANNOTATION_KIND } from './annotationKinds';

export interface LineRange {
  start: number;
  end: number;
}

export interface CodeViewerHandle {
  selectLines: (start: number, end: number) => void;
  openSearch: () => void;
  focus: () => void;
}

interface Props {
  path: string;
  content: string;
  language: string | null;
  highlight: LineRange | null;
  annotations: CodeAnnotation[];
  onSelection: (r: LineRange) => void;
  onAnnotationClick: (anns: CodeAnnotation[]) => void;
}

// ---------- highlighted range decoration ----------
const setHighlight = StateEffect.define<LineRange | null>();
const hlLine = Decoration.line({ class: 'cm-ca-hl' });
const hlFirst = Decoration.line({ class: 'cm-ca-hl cm-ca-hl-first' });
const hlLast = Decoration.line({ class: 'cm-ca-hl cm-ca-hl-last' });
const hlOnly = Decoration.line({ class: 'cm-ca-hl cm-ca-hl-first cm-ca-hl-last' });

const highlightField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (!e.is(setHighlight)) continue;
      if (!e.value) {
        deco = Decoration.none;
        continue;
      }
      const doc = tr.state.doc;
      const from = clamp(e.value.start, 1, doc.lines);
      const to = clamp(Math.max(e.value.end, e.value.start), 1, doc.lines);
      const b = new RangeSetBuilder<Decoration>();
      for (let l = from; l <= to; l++) {
        const line = doc.line(l);
        b.add(line.from, line.from, from === to ? hlOnly : l === from ? hlFirst : l === to ? hlLast : hlLine);
      }
      deco = b.finish();
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

function clamp(n: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, n));
}

// ---------- annotation gutter ----------
class AnnotationMarker extends GutterMarker {
  constructor(readonly anns: CodeAnnotation[]) {
    super();
  }
  eq(other: GutterMarker): boolean {
    return other instanceof AnnotationMarker && other.anns === this.anns;
  }
  toDOM(): Node {
    const el = document.createElement('span');
    if (!this.anns.length) {
      el.className = 'cm-ca-annot';
      el.textContent = ' ';
      return el;
    }
    const first = ANNOTATION_KIND[this.anns[0].kind];
    el.className = `cm-ca-annot k-${this.anns[0].kind}`;
    el.textContent = this.anns.length > 1 ? `${first.letter}+` : first.letter;
    el.title = this.anns.map((a) => `${ANNOTATION_KIND[a.kind].label}: ${a.label}`).join('\n');
    el.setAttribute('aria-hidden', 'true');
    return el;
  }
}

function annotationGutter(annotations: CodeAnnotation[], onClick: (a: CodeAnnotation[]) => void): Extension {
  const byLine = annotationsByStartLine(annotations);
  const markers = new Map<number, AnnotationMarker>();
  for (const [line, anns] of byLine) markers.set(line, new AnnotationMarker(anns));
  return gutter({
    class: 'cm-ca-annot-gutter',
    lineMarker: (view, line) => markers.get(view.state.doc.lineAt(line.from).number) ?? null,
    initialSpacer: () => new AnnotationMarker([]),
    domEventHandlers: {
      mousedown: (view, line) => {
        const anns = byLine.get(view.state.doc.lineAt(line.from).number);
        if (!anns) return false;
        onClick(anns);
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

const viewerTheme = EditorView.theme({
  '&': { height: '100%', backgroundColor: 'var(--code-bg)', color: 'var(--text)', fontSize: '13px' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.65' },
  '.cm-content': { padding: '8px 0', caretColor: 'transparent' },
  '.cm-gutters': { backgroundColor: 'var(--surface-2)', color: 'var(--text-3)', borderRight: '1px solid var(--border)' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 10px 0 12px', minWidth: '44px' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground, .cm-content ::selection': {
    backgroundColor: 'color-mix(in srgb, var(--accent) 24%, transparent) !important',
  },
  '.cm-selectionMatch': { backgroundColor: 'color-mix(in srgb, var(--warn) 18%, transparent)' },
  '.cm-searchMatch': { backgroundColor: 'color-mix(in srgb, var(--warn) 30%, transparent)', outline: '1px solid var(--warn)' },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'color-mix(in srgb, var(--accent) 35%, transparent)' },
  '.cm-panels': { backgroundColor: 'var(--surface)', color: 'var(--text)', borderBottom: '1px solid var(--border)' },
  '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--border)' },
  '.cm-textfield': {
    backgroundColor: 'var(--surface)',
    border: '1px solid var(--border-strong)',
    borderRadius: '6px',
    color: 'var(--text)',
    padding: '3px 6px',
  },
  '.cm-button': {
    backgroundImage: 'none',
    backgroundColor: 'var(--surface)',
    border: '1px solid var(--border-strong)',
    borderRadius: '6px',
    color: 'var(--text)',
  },
  '.cm-panel.cm-search label': { color: 'var(--text-2)' },
  '&.cm-focused': { outline: 'none' },
});

function buildExtensions(props: Props, report: (r: LineRange) => void, annClick: (a: CodeAnnotation[]) => void): Extension[] {
  return [
    EditorState.readOnly.of(true),
    EditorView.editable.of(false),
    EditorView.contentAttributes.of({
      tabindex: '0',
      'aria-label': `Source of ${props.path}, read-only. Press Ctrl+F to search.`,
      'aria-readonly': 'true',
    }),
    lineNumbers(),
    annotationGutter(props.annotations, annClick),
    drawSelection(),
    highlightSelectionMatches(),
    search({ top: true }),
    keymap.of(searchKeymap),
    syntaxHighlighting(classHighlighter),
    languageExtension(props.language, props.path),
    highlightField,
    viewerTheme,
    EditorView.updateListener.of((u) => {
      if (!u.selectionSet) return;
      const sel = u.state.selection.main;
      if (sel.empty && !u.view.hasFocus) return;
      report(rangeFromPositions(u.state, sel.from, sel.to));
    }),
    EditorView.domEventHandlers({
      mouseup: (event, view) => {
        // editable=false views: read the DOM selection (or the clicked line) after the browser settles it
        window.setTimeout(() => {
          const s = window.getSelection();
          if (s && !s.isCollapsed && s.anchorNode && s.focusNode && view.contentDOM.contains(s.anchorNode)) {
            try {
              const a = view.posAtDOM(s.anchorNode, s.anchorOffset);
              const b = view.posAtDOM(s.focusNode, s.focusOffset);
              report(rangeFromPositions(view.state, Math.min(a, b), Math.max(a, b)));
              return;
            } catch {
              /* fall through to click position */
            }
          }
          const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
          if (pos !== null) {
            const n = view.state.doc.lineAt(pos).number;
            report({ start: n, end: n });
          }
        }, 0);
        return false;
      },
    }),
  ];
}

function rangeFromPositions(state: EditorState, from: number, to: number): LineRange {
  const a = state.doc.lineAt(from).number;
  let b = state.doc.lineAt(to).number;
  if (to > from && state.doc.lineAt(to).from === to && b > a) b -= 1;
  return { start: a, end: b };
}

export const CodeViewer = forwardRef<CodeViewerHandle, Props>(function CodeViewer(props, ref) {
  const host = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onSel = useRef(props.onSelection);
  const onAnn = useRef(props.onAnnotationClick);
  onSel.current = props.onSelection;
  onAnn.current = props.onAnnotationClick;

  const select = (start: number, end: number, scroll = true) => {
    const view = viewRef.current;
    if (!view) return;
    const doc = view.state.doc;
    const s = clamp(start, 1, doc.lines);
    const e = clamp(Math.max(end, start), 1, doc.lines);
    view.dispatch({
      selection: { anchor: doc.line(s).from, head: doc.line(e).to },
      effects: scroll ? EditorView.scrollIntoView(doc.line(s).from, { y: 'center' }) : undefined,
    });
    onSel.current({ start: s, end: e });
  };

  useImperativeHandle(ref, () => ({
    selectLines: (s, e) => select(s, e),
    openSearch: () => {
      const v = viewRef.current;
      if (v) openSearchPanel(v);
    },
    focus: () => viewRef.current?.contentDOM.focus(),
  }));

  useEffect(() => {
    const view = new EditorView({ parent: host.current! });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, []);

  // rebuild the editor state when the file changes
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.setState(
      EditorState.create({
        doc: props.content,
        extensions: buildExtensions(
          props,
          (r) => onSel.current(r),
          (a) => onAnn.current(a),
        ),
      }),
    );
    applyHighlight(view, props.highlight);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.path, props.content, props.language, props.annotations]);

  // highlighted range from the URL
  useEffect(() => {
    const view = viewRef.current;
    if (view) applyHighlight(view, props.highlight);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.highlight?.start, props.highlight?.end]);

  function applyHighlight(view: EditorView, r: LineRange | null) {
    view.dispatch({ effects: setHighlight.of(r) });
    if (r) {
      const doc = view.state.doc;
      const s = clamp(r.start, 1, doc.lines);
      const e = clamp(Math.max(r.end, r.start), 1, doc.lines);
      view.dispatch({
        selection: { anchor: doc.line(s).from, head: doc.line(e).to },
        effects: EditorView.scrollIntoView(doc.line(s).from, { y: 'center' }),
      });
      onSel.current({ start: s, end: e });
    }
  }

  return <div ref={host} className="code-viewer" />;
});
