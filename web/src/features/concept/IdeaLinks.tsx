/** The way from one idea to others, and to good pages elsewhere. */
import { Link, useNavigate } from 'react-router-dom';
import { ExternalLink } from 'lucide-react';
import type { ConceptReference, ConceptSummary } from '@codeatlas/shared';
import { List, Row } from '../../components/ui';
import { ProgressMark } from '../learn/ProgressMark';
import { useProgress } from '../learn/progressData';
import { plainWords } from './ideaWords';
import { useConceptHref, useConceptNames } from './links';

/** Kept in the history entry of an idea that was opened from another one: the panel then offers "Back to ...". */
export interface FromIdea {
  fromIdea: string;
}

export function LearnFirst({ from, ideas, projectId }: { from: string; ideas: ConceptSummary[]; projectId: string }) {
  const href = useConceptHref();
  const navigate = useNavigate();
  const progress = useProgress(projectId);
  if (!ideas.length) return null;
  const stateOf = (id: string) => progress.data?.mastery.find((m) => m.subjectId === id)?.state;
  return (
    <section className="idea-part">
      <h3>Learn first</h3>
      <p className="idea-note">This idea is easier when you know {ideas.length === 1 ? 'this one' : 'these'}.</p>
      <List label="Learn first">
        {ideas.map((i) => (
          <Row
            key={i.id}
            title={i.name}
            note={plainWords(i)}
            onOpen={() => navigate(href(i.id), { state: { fromIdea: from } satisfies FromIdea })}
            end={<ProgressMark state={stateOf(i.id)} />}
          />
        ))}
      </List>
    </section>
  );
}

export function RelatedIdeas({ from, related, alternatives, next }: { from: string; related: ConceptSummary[]; alternatives: string[]; next: ConceptSummary[] }) {
  const nameOf = useConceptNames();
  const others = related.filter((r) => !alternatives.includes(r.id)).map((r) => r.id);
  const builds = next.map((n) => n.id).filter((id) => !others.includes(id) && !alternatives.includes(id));
  return (
    <>
      <Ideas title="Related ideas" ids={others} nameOf={nameOf} from={from} />
      <Ideas title="Other ways to do it" ids={alternatives} nameOf={nameOf} from={from} />
      <Ideas title="Comes after this one" ids={builds} nameOf={nameOf} from={from} />
    </>
  );
}

function Ideas({ from, title, ids, nameOf }: { from: string; title: string; ids: string[]; nameOf: (id: string) => string }) {
  const href = useConceptHref();
  if (!ids.length) return null;
  return (
    <section className="idea-part">
      <h3>{title}</h3>
      <ul className="ui-tags">
        {ids.map((id) => (
          <li key={id}>
            <Link className="ui-link" to={href(id)} state={{ fromIdea: from } satisfies FromIdea}>
              {nameOf(id)}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ReadMore({ references, aliases }: { references: ConceptReference[]; aliases: string[] }) {
  const links = references.filter((r) => /^https?:\/\//i.test(r.url));
  if (!links.length && !aliases.length) return null;
  return (
    <section className="idea-part">
      <h3>Read more</h3>
      {links.length ? (
        <ul className="idea-references">
          {links.map((r) => (
            <li key={r.url}>
              <a href={r.url} target="_blank" rel="noopener noreferrer nofollow">
                {r.title} <ExternalLink size={13} aria-hidden />
                <span className="sr-only">, opens in a new tab</span>
              </a>
            </li>
          ))}
        </ul>
      ) : null}
      {aliases.length ? <p className="idea-note">Also called: {aliases.join(', ')}</p> : null}
    </section>
  );
}
