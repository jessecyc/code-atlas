/** What the library says about an idea: two texts per level, what people often get wrong, and what it gains and costs. */
import type { Concept, TextLevel } from '@codeatlas/shared';
import { Markdown } from '../../components/Markdown';
import { splitBelief, splitSpotting, textsOf } from './ideaModel';

export function IdeaText({ concept, level }: { concept: Concept; level: TextLevel }) {
  return (
    <div className="idea-text">
      {textsOf(concept, level).map(({ heading, note, text: whole }) => {
        const { text, spotting } = splitSpotting(whole);
        return (
          <section key={whole}>
            {heading ? <h3>{heading}</h3> : null}
            {note ? <p className="idea-note">{note}</p> : null}
            <Markdown>{text}</Markdown>
            {spotting ? (
              <details>
                <summary>Where you would see this in code</summary>
                <Markdown>{spotting}</Markdown>
              </details>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}

/** Beliefs that are not true, each with what is true instead where the library says it. */
export function IdeaBeliefs({ lines, folded }: { lines: string[]; folded: boolean }) {
  if (!lines.length) return null;
  return (
    <details className="idea-part" open={!folded} key={String(folded)}>
      <summary>
        <h3>Often misunderstood</h3>
      </summary>
      <p className="idea-note">These are common beliefs, and they are not true.</p>
      <ul className="idea-beliefs">
        {lines.map((line) => {
          const { belief, truth } = splitBelief(line);
          return (
            <li key={line}>
              <Inline text={belief} />
              {truth ? (
                <p>
                  <strong>In fact:</strong> <Inline text={truth} />
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
    </details>
  );
}

export function IdeaCosts({ gains, failures }: { gains: string[]; failures: string[] }) {
  return (
    <>
      <Lines title="What it gains and costs" lines={gains} />
      <Lines title="What can go wrong" lines={failures} />
    </>
  );
}

function Lines({ title, lines }: { title: string; lines: string[] }) {
  if (!lines.length) return null;
  return (
    <section className="idea-part">
      <h3>{title}</h3>
      <ul>
        {lines.map((line) => (
          <li key={line}>
            <Inline text={line} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** One line of library text, where `words` between backticks are code. */
export function Inline({ text }: { text: string }) {
  return <>{text.split('`').map((piece, i) => (i % 2 ? <code key={i}>{piece}</code> : piece))}</>;
}
