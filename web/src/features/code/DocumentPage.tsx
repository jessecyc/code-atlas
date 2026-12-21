/** A document as a page, the way its author meant it to be read. Its links and pictures stay closed. */
import { useEffect, useRef } from 'react';
import { Markdown } from '../../components/Markdown';
import type { OutlineEntry } from './fileFacts';

/** `at` is the heading to show; a new object each time, so the same one can be asked for twice. */
export function DocumentPage({ text, at }: { text: string; at: OutlineEntry | null }) {
  const page = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!at) return;
    const headings = [...(page.current?.querySelectorAll('h1, h2, h3') ?? [])];
    headings.find((h) => h.textContent?.trim() === at.name)?.scrollIntoView({ block: 'start' });
  }, [at]);
  return (
    <div className="document-page" ref={page} lang="und" tabIndex={0} role="document">
      <Markdown links="inert">{text}</Markdown>
    </div>
  );
}
