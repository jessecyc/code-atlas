/** One long page with a contents list: which section is being read, and going to one of them. */
import { useEffect, useState } from 'react';

/** a section counts as open when its heading is this far from the top of the window, or above it */
const READING_LINE = 160;

/** The section at the top of the window; the last one when the page is at its end. */
export function useSectionInView(ids: string[]): string {
  const [current, setCurrent] = useState(ids[0]);
  const key = ids.join(' ');
  useEffect(() => {
    const page = document.getElementById('main');
    if (!page) return;
    const look = () => {
      const sections = key.split(' ').flatMap((id) => document.getElementById(id) ?? []);
      const atEnd = page.scrollTop > 0 && page.scrollTop + page.clientHeight >= page.scrollHeight - 2;
      const open = atEnd ? sections[sections.length - 1] : sections.filter((s) => s.getBoundingClientRect().top <= READING_LINE).pop();
      setCurrent(open?.id ?? key.split(' ')[0]);
    };
    look();
    page.addEventListener('scroll', look, { passive: true });
    return () => page.removeEventListener('scroll', look);
  }, [key]);
  return current;
}

/** Brings a section to the top, and the keyboard with it. */
export function goToSection(id: string): void {
  const section = document.getElementById(id);
  if (!section) return;
  section.scrollIntoView({ block: 'start' });
  section.tabIndex = -1;
  section.focus({ preventScroll: true });
}
