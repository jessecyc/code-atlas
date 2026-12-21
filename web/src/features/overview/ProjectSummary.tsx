/** The summary written by AI: what the project is, for whom, what can be done with it and how it works. */
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { AiProjectText } from '@codeatlas/shared';
import { AiSection } from '../ai/AiSection';
import { AiMark } from '../ai/AiSlot';
import { AiClaims, AiClaimText, AiNotClear } from '../ai/AiText';
import { targetUrl } from '../../lib/nav';

const GIVES = 'A plain summary: what this project is, who it is for, what you can do with it and how it works';

export function ProjectSummary({ projectId, pinnedRev }: { projectId: string; pinnedRev: string | null }) {
  return (
    <section className="ui-section" aria-label="Summary written by AI">
      <AiSection slot="project" gives={GIVES}>
        {(text) => <SummaryText text={text} doorUrl={(doorId) => targetUrl(projectId, { type: 'door', doorId }, pinnedRev)} />}
      </AiSection>
    </section>
  );
}

function SummaryText({ text, doorUrl }: { text: AiProjectText; doorUrl: (doorId: string) => string }) {
  return (
    <div className="ov-summary">
      <div className="ov-summary-lead">
        <h2>
          <AiMark /> Summary
        </h2>
        <div className="ov-summary-one">
          <AiClaimText claim={text.oneLine} />
        </div>
        <AiClaimText claim={text.whatItDoes} />
        {text.whoItIsFor ? <AiClaimText claim={text.whoItIsFor} /> : null}
      </div>
      {text.whatYouCanDo.length ? (
        <Part title="What you can do with it">
          <ul className="ov-can">
            {text.whatYouCanDo.map((item) => (
              <li key={item.title}>
                <h4>{item.title}</h4>
                <AiClaimText claim={item.claim} />
                {item.doorIds[0] ? (
                  <Link className="ui-link" to={doorUrl(item.doorIds[0])} aria-label={`${item.title}: see it step by step`}>
                    See it step by step
                  </Link>
                ) : null}
              </li>
            ))}
          </ul>
        </Part>
      ) : null}
      {text.howItWorks.length ? (
        <Part title="How it works">
          <ol className="ov-how">
            {text.howItWorks.map((claim) => (
              <li key={claim.text}>
                <AiClaimText claim={claim} />
              </li>
            ))}
          </ol>
        </Part>
      ) : null}
      {text.worthKnowing.length ? (
        <Part title="Worth knowing">
          <AiClaims claims={text.worthKnowing} />
        </Part>
      ) : null}
      <AiNotClear items={text.notClear} />
    </div>
  );
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="ov-summary-part">
      <h3>{title}</h3>
      {children}
    </div>
  );
}
