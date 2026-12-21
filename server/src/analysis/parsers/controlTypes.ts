/**
 * Buttons, fields and forms as the parsers find them. Their text and what they do may depend on a component in another
 * file, so both are settled in the post-pass (controls.ts).
 */
import type { ParsedUiHandler, SymbolInfo } from '@codeatlas/shared';
import type { Val } from './values.js';

/** Direct user-interaction events. */
export const USER_EVENTS = new Set([
  'click', 'dblclick', 'submit', 'change', 'input', 'keydown', 'keyup', 'keypress', 'mousedown', 'mouseup', 'mousemove', 'mouseover', 'mouseout',
  'mouseenter', 'mouseleave', 'pointerdown', 'pointerup', 'pointermove', 'touchstart', 'touchend', 'touchmove', 'focus', 'blur', 'focusin',
  'focusout', 'scroll', 'wheel', 'contextmenu', 'dragstart', 'drag', 'dragend', 'dragover', 'dragenter', 'dragleave', 'drop', 'paste', 'copy',
  'cut', 'select', 'reset', 'search', 'toggle', 'doubleclick',
]);

export type LabelPart =
  | { text: string }
  /** property of the enclosing component: "children", "label" */
  | { prop: string }
  /** one of several texts: `busy ? 'Saving' : 'Save'` */
  | { oneOf: LabelPart[][] }
  /** a constant or a value that is filled in while running */
  | { val: Val };

export const GAP: LabelPart = { val: { k: 'unknown' } };

/** Everything that can name a control, as written on the element. */
export interface ControlLabel {
  line: number;
  /** the file `line` is in, when that is not the file of the handler (a shared button component, a page found by id) */
  path?: string;
  /** text inside the element (for a form: the text of its submit button) */
  children: LabelPart[];
  attrs: Record<string, LabelPart[]>;
  /** text of a <label> around the field or linked to it */
  around: LabelPart[];
}

export function emptyLabel(line: number): ControlLabel {
  return { line, children: [], attrs: {}, around: [] };
}

/** An element inside a component that receives handlers or leftover properties of the component. */
export interface ComponentElement {
  tag: string;
  native: boolean;
  /** "onClick" -> properties of the component that this handler calls */
  handlers: Record<string, string[]>;
  /** gets every property the component does not take out itself (`{...rest}`) */
  rest: boolean;
  label: ControlLabel;
}

export interface ComponentInfo {
  name: string;
  /** properties the component reads by name, so they are not part of `{...rest}` */
  named: string[];
  elements: ComponentElement[];
}

/** One place where a component is used, with the handlers and named values handed to it. */
export interface ComponentUse {
  component: string;
  scope: SymbolInfo | null;
  given: Record<string, { ui?: ParsedUiHandler; expr?: string }>;
}
