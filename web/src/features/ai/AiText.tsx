/** Statements written by AI. Every one opens the exact lines it rests on, in one press. */
import { useId, useState } from 'react';
import type { AiClaim } from '@codeatlas/shared';
import { Quote } from '../../components/Place';
import { count } from '../../lib/words';

/** One statement with its sources behind a small button. */
export function AiClaimText({ claim }: { claim: AiClaim }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <>
      <p className="ui-claim">
        {claim.text}
        {claim.cites.length ? (
          <button type="button" className="ui-cite" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>
            {open ? 'Hide sources' : count(claim.cites.length, 'source')}
          </button>
        ) : null}
      </p>
      {open ? (
        <ul className="ui-cites" id={id}>
          {claim.cites.map((c, i) => (
            <li key={i}>
              <Quote small code={claim.from === 'code'} quote={{ text: c.quote, ref: c.ref }} />
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

export function AiClaims({ claims }: { claims: AiClaim[] }) {
  return (
    <ul className="ui-claims">
      {claims.map((c) => (
        <li key={c.text}>
          <AiClaimText claim={c} />
        </li>
      ))}
    </ul>
  );
}

/** What the model said it could not tell; shown so that a gap is never mistaken for a fact. */
export function AiNotClear({ items }: { items: string[] }) {
  if (!items.length) return null;
  return (
    <details className="small">
      <summary>What the AI could not tell from the files</summary>
      <ul>
        {items.map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ul>
    </details>
  );
}
