/** The most that may be spent in a calendar month. A request that would go over it is not sent. */
import { useEffect, useState } from 'react';
import { Button, ErrorState } from '../../components/ui';
import { errorMessage } from '../../lib/api';
import { useSaveSettings } from './saveSettings';
import { Setting } from './Setting';

const MAX_USD = 100_000;
/** the field, for the button that says the limit is used up */
export const LIMIT_FIELD = "monthly-limit";
const USUAL_USD = 20;

/** The amount as typed ("20", "7.50", "$5"), or null when it is not one. */
export function parseAmount(typed: string): number | null {
  const text = typed.trim().replace(/^\$\s*/, '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const amount = Number(text);
  return amount <= MAX_USD ? amount : null;
}

export function MonthlyLimit({ capUsd }: { capUsd: number | null }) {
  const save = useSaveSettings();
  const [typed, setTyped] = useState(String(capUsd ?? USUAL_USD));
  useEffect(() => setTyped(String(capUsd ?? USUAL_USD)), [capUsd]);
  const amount = parseAmount(typed);
  const set = (next: number | null) => save.mutate({ ai: { monthlySpendCapUsd: next } });
  return (
    <Setting
      title="Monthly limit"
      note={capUsd === null ? 'There is no limit here. Only the limits of your Anthropic account apply.' : 'A request that would go over it is not sent.'}
      control={
        <form
          className="limit-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (amount !== null) set(amount);
          }}
        >
          <label>
            <span aria-hidden>$</span>
            <input id={LIMIT_FIELD} className="input" aria-label="Monthly limit in US dollars" inputMode="decimal" value={typed} onChange={(e) => setTyped(e.target.value)} aria-invalid={amount === null || undefined} />
          </label>
          <Button size="sm" type="submit" disabled={save.isPending || amount === null || amount === capUsd}>
            {capUsd === null ? 'Set a limit' : 'Save'}
          </Button>
          {capUsd === null ? null : (
            <button type="button" className="ui-link" onClick={() => set(null)} disabled={save.isPending}>
              No limit
            </button>
          )}
        </form>
      }
    >
      {save.error ? <ErrorState title="The limit could not be saved" {...errorMessage(save.error)} /> : null}
    </Setting>
  );
}
