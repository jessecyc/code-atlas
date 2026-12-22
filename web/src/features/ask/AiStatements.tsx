/**
 * The sentences of an answer or an explanation. A sentence about the project opens the quoted lines it rests on, in one
 * press; general knowledge is marked as such; what the AI could not tell is said at the end, never left out.
 */
import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import type { AnswerBlock, ClaimType, FactRef, SourceRef } from '@codeatlas/shared';
import { Markdown } from '../../components/Markdown';
import { placeText } from '../../components/Place';
import { Breakable } from '../../components/Breakable';
import { useProjectParams } from '../../lib/hooks';
import { placeUrl } from '../../lib/nav';
import { count } from '../../lib/words';

/** Said once above sentences that do not come from the project's files. */
const NOT_FROM_THE_FILES: Partial<Record<ClaimType, string>> = {
  general: 'General knowledge, true for any project',
  inference: 'A conclusion of the AI, not written in the files',
  illustrative: 'A made-up example',
};

/** Notebook places carry the cell, which is what the reader sees. */
function factRef(ref: SourceRef): FactRef {
  return { path: ref.path, line: ref.startLine ?? null, endLine: ref.endLine, cell: ref.cell, cellLine: ref.cellLine };
}

/** `version` is the version the sentences were written about, when it is not the one on the page. */
export function AiStatements({ blocks, version = null }: { blocks: AnswerBlock[]; version?: string | null }) {
  const said = blocks.filter((b) => b.type !== 'unknown');
  const groups = said.reduce<{ title: string | undefined; blocks: AnswerBlock[] }[]>((all, b) => {
    const title = NOT_FROM_THE_FILES[b.type];
    const last = all[all.length - 1];
    if (last && last.title === title) last.blocks.push(b);
    else all.push({ title, blocks: [b] });
    return all;
  }, []);
  return (
    <div className="ai-statements">
      {groups.map((g, i) => (
        <section key={i} className={g.title ? 'ai-statements-general' : undefined}>
          {g.title ? <h4>{g.title}</h4> : null}
          {g.blocks.map((b, j) => (
            <Statement key={j} block={b} version={version} />
          ))}
        </section>
      ))}
    </div>
  );
}

function Statement({ block, version }: { block: AnswerBlock; version: string | null }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const refs = block.refs;
  return (
    <div className="ai-statement">
      <Markdown links="inert">{block.text}</Markdown>
      {refs.length ? (
        <button type="button" className="ui-cite" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>
          {open ? 'Hide sources' : count(refs.length, 'source')}
        </button>
      ) : null}
      {open ? (
        <ul className="ui-cites" id={id}>
          {refs.map((r, i) => (
            <li key={i}>
              <Source source={r} code={block.type !== 'documented'} version={version} />
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** The quoted words and the place they were copied from; in an older version when the answer is about that one. */
function Source({ source, code, version }: { source: SourceRef; code: boolean; version: string | null }) {
  const { projectId, rev, pinned } = useProjectParams();
  const place = factRef(source);
  const gone = source.status === 'stale' || source.status === 'unavailable';
  return (
    <figure className={code ? 'ui-quote small code' : 'ui-quote small'}>
      {source.note ? (
        <blockquote lang="und" dir="auto">
          {source.note}
        </blockquote>
      ) : null}
      <figcaption>
        {gone ? (
          <span className="ui-place">
            <Breakable text={placeText(place)} path /> (not in this version)
          </span>
        ) : (
          <Link className="ui-place" to={placeUrl(projectId, place, version ?? (pinned ? rev : null))}>
            <Breakable text={placeText(place)} path />
          </Link>
        )}
      </figcaption>
    </figure>
  );
}

/** What the files do not show, in the words of the AI. */
export function AiCouldNotTell({ blocks, title = 'What the AI could not tell from the files' }: { blocks: AnswerBlock[]; title?: string }) {
  const unknown = blocks.filter((b) => b.type === 'unknown');
  if (!unknown.length) return null;
  return (
    <details className="ai-not-clear">
      <summary>{title}</summary>
      <ul>
        {unknown.map((b, i) => (
          <li key={i}>
            <Markdown links="inert">{b.text}</Markdown>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Quotes the model gave that are not in the files: said openly, because a sentence may have lost its proof. */
export function quotesLeftOut(n: number): string | null {
  if (!n) return null;
  return n === 1 ? 'One quote was not found in the files and was left out.' : `${n} quotes were not found in the files and were left out.`;
}
