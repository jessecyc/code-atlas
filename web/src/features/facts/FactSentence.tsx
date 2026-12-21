/**
 * A sentence of shared/src/facts-text.ts on the screen: our words as text, names copied from the project exactly as
 * they are written there. While the reader searches, the words that were found are marked.
 */
import { createContext, Fragment, useContext, type ReactNode } from 'react';
import type { FactText, TextPart } from '@codeatlas/shared';

/** the words of "find in the facts", in lower case */
export const FoundWords = createContext<string[]>([]);

function Marked({ children }: { children: string }) {
  const words = useContext(FoundWords);
  if (!words.length) return children;
  const pattern = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
  return children.split(pattern).map((piece, i) => (i % 2 ? <mark key={i}>{piece}</mark> : <Fragment key={i}>{piece}</Fragment>));
}

function partOf(part: TextPart): ReactNode {
  if (typeof part === 'string') return <Marked>{part}</Marked>;
  if ('strong' in part) {
    return (
      <strong>
        <Marked>{part.strong}</Marked>
      </strong>
    );
  }
  if ('code' in part) {
    return (
      <code>
        <Marked>{part.code}</Marked>
      </code>
    );
  }
  return (
    // the author's language, not English
    <q lang="und" dir="auto">
      <Marked>{part.quote}</Marked>
    </q>
  );
}

export function FactSentence({ text }: { text: FactText }) {
  return (
    <span className="fact-sentence">
      {text.map((part, i) => (
        <Fragment key={i}>{partOf(part)}</Fragment>
      ))}
    </span>
  );
}
