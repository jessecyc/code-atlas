/** Two bars: how much of the tour and of this project's ideas the reader has seen, each with the way on. */
import { Link, useSearchParams } from 'react-router-dom';

interface Amount {
  done: number;
  total: number;
}

export function ProgressSummary({ stops, ideas }: { stops: Amount | null; ideas: Amount | null }) {
  return (
    <div className="learn-summary">
      <Bar title="Guided tour" amount={stops} text="stops seen" tab={null} open={stops?.done ? 'Continue the tour' : 'Start the tour'} finished="Open the tour" />
      <Bar title="Ideas in this project" amount={ideas} text="ideas opened" tab="ideas" open="See the ideas" finished="See the ideas" />
    </div>
  );
}

function Bar({ title, amount, text, tab, open, finished }: { title: string; amount: Amount | null; text: string; tab: string | null; open: string; finished: string }) {
  const [sp] = useSearchParams();
  if (!amount?.total) return null;
  const search = new URLSearchParams(sp);
  if (tab) search.set('tab', tab);
  else search.delete('tab');
  return (
    <div>
      <div className="learn-summary-head">
        <span>
          <strong>{title}</strong>
          <span>
            {amount.done} of {amount.total} {text}
          </span>
        </span>
        <Link className="ui-link" to={{ search: `?${search.toString()}` }}>
          {amount.done === amount.total ? finished : open}
        </Link>
      </div>
      <div className="ui-meter" aria-hidden>
        <span style={{ width: `${(amount.done / amount.total) * 100}%` }} />
      </div>
    </div>
  );
}
