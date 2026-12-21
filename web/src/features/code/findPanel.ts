/**
 * "Find in this file" above the code: the app's own field and buttons in plain words, instead of the code editor's
 * small built-in panel. It uses the editor's search, so Ctrl+F, F3 and Escape keep working.
 */
import { SearchQuery, closeSearchPanel, findNext, findPrevious, getSearchQuery, setSearchQuery } from '@codemirror/search';
import type { EditorState } from '@codemirror/state';
import { runScopeHandlers, type EditorView, type Panel, type ViewUpdate } from '@codemirror/view';

/** counting stops here, so a very long file stays quick */
const MAX_COUNTED = 1000;

/** "3 of 12", "12 found", "Not in this file"; nothing while the field is empty. */
export function matchText(total: number, current: number, query: string): string {
  if (!query) return '';
  if (!total) return 'Not in this file';
  const all = total >= MAX_COUNTED ? `${MAX_COUNTED.toLocaleString('en-US')} or more` : total.toLocaleString('en-US');
  return current ? `${current.toLocaleString('en-US')} of ${all}` : `${all} found`;
}

function countMatches(state: EditorState, query: SearchQuery): { total: number; current: number } {
  if (!query.valid) return { total: 0, current: 0 };
  const { from, to } = state.selection.main;
  const cursor = query.getCursor(state);
  let total = 0;
  let current = 0;
  for (let r = cursor.next(); !r.done && total < MAX_COUNTED; r = cursor.next()) {
    total++;
    if (r.value.from === from && r.value.to === to) current = total;
  }
  return { total, current };
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { attrs?: Record<string, string> }, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const { attrs, ...rest } = props;
  const el = Object.assign(document.createElement(tag), rest);
  for (const [name, value] of Object.entries(attrs ?? {})) el.setAttribute(name, value);
  el.append(...children);
  return el;
}

const CROSS = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';

export function findPanel(view: EditorView): Panel {
  let query = getSearchQuery(view.state);
  const field = element('input', {
    className: 'input',
    type: 'text',
    value: query.search,
    placeholder: 'Find in this file',
    spellcheck: false,
    autocomplete: 'off',
    // the editor puts the cursor here when the panel opens again
    attrs: { 'aria-label': 'Find in this file', 'main-field': 'true' },
  });
  const capitals = element('input', { type: 'checkbox', checked: query.caseSensitive });
  const words = element('input', { type: 'checkbox', checked: query.wholeWord });
  const count = element('span', { className: 'find-count', attrs: { role: 'status' } });
  const button = (label: string, run: () => void, className = 'btn sm') => element('button', { type: 'button', className, onclick: run }, label);
  const close = button('', () => closeSearchPanel(view), 'btn ghost sm icon');
  close.setAttribute('aria-label', 'Close');
  close.innerHTML = CROSS;

  const commit = () => {
    const next = new SearchQuery({ search: field.value, caseSensitive: capitals.checked, wholeWord: words.checked, literal: true });
    if (next.eq(query)) return;
    query = next;
    view.dispatch({ effects: setSearchQuery.of(next) });
  };
  const showCount = (state: EditorState) => {
    const { total, current } = countMatches(state, query);
    count.textContent = matchText(total, current, query.search);
  };
  field.addEventListener('input', commit);
  capitals.addEventListener('change', commit);
  words.addEventListener('change', commit);

  const dom = element(
    'div',
    {
      className: 'find-panel',
      attrs: { role: 'search', 'aria-label': 'Find in this file' },
      onkeydown: (e: KeyboardEvent) => {
        // Escape, F3 and Ctrl+F, as everywhere in the editor
        if (runScopeHandlers(view, e, 'search-panel')) e.preventDefault();
        else if (e.key === 'Enter' && e.target === field) {
          e.preventDefault();
          (e.shiftKey ? findPrevious : findNext)(view);
        }
      },
    },
    field,
    button('Previous', () => findPrevious(view)),
    button('Next', () => findNext(view)),
    count,
    element('label', { className: 'find-option' }, capitals, 'Match capitals'),
    element('label', { className: 'find-option' }, words, 'Whole words'),
    close,
  );
  showCount(view.state);

  return {
    dom,
    top: true,
    mount: () => field.select(),
    update: (u: ViewUpdate) => {
      const now = getSearchQuery(u.state);
      if (!now.eq(query)) {
        query = now;
        field.value = now.search;
        capitals.checked = now.caseSensitive;
        words.checked = now.wholeWord;
      }
      if (u.docChanged || u.selectionSet || u.transactions.some((t) => t.effects.some((e) => e.is(setSearchQuery)))) showCount(u.state);
    },
  };
}
