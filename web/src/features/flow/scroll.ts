/** Where the page has to stand so that the chosen step and its code can be read. Pure, in pixels of the page. */

interface Span {
  top: number;
  bottom: number;
}
export interface ScrollState {
  /** the part of the page that is visible now */
  seen: Span;
  /** the whole section "What happens, step by step" */
  section: Span;
  /** the chosen step, with its details when they stand below it */
  step: Span;
  /** the panel beside the list; null when there is none */
  panel: Span | null;
}

/** room left above and below the step: the bar with Back and Next covers the lower edge on small screens */
const MARGIN = 72;

/** New upper edge of the visible part; the old one when everything is in view. */
export function scrollTopFor({ seen, section, step, panel }: ScrollState): number {
  const height = seen.bottom - seen.top;
  // the panel moves along with the list, so it is complete once the section starts at the upper edge
  const start = panel && panel.bottom > seen.bottom && section.top > seen.top ? section.top : seen.top;
  if (step.bottom + MARGIN > start + height) return Math.min(step.top - MARGIN, step.bottom + MARGIN - height);
  return step.top < start ? step.top - MARGIN : start;
}
