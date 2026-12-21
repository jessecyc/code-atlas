/** What AI has cost this month, in total and for each project. */
import { useQuery } from '@tanstack/react-query';
import type { UsageResponse } from '@codeatlas/shared';
import { ErrorState, List, Row, Skeleton } from '../../components/ui';
import { api, errorMessage, getJson } from '../../lib/api';
import { count, dollars } from '../../lib/words';

export function AiUsage({ capUsd }: { capUsd: number | null }) {
  const usage = useQuery({ queryKey: ['usage'], queryFn: ({ signal }) => getJson<UsageResponse>(api.usage(), signal) });
  return (
    <div className="settings-part">
      <h3>This month</h3>
      {usage.data ? (
        <Spent usage={usage.data} capUsd={capUsd} />
      ) : usage.error ? (
        <ErrorState title="What AI has cost could not be loaded" {...errorMessage(usage.error)} onRetry={() => void usage.refetch()} />
      ) : (
        <Skeleton lines={2} label="Loading what AI has cost" />
      )}
    </div>
  );
}

function Spent({ usage, capUsd }: { usage: UsageResponse; capUsd: number | null }) {
  const { estimatedCostUsd: spent, aiCalls, byProject } = usage;
  return (
    <>
      <p>
        {dollars(spent)}
        {capUsd === null ? '' : ` of ${dollars(capUsd)}`} for {count(aiCalls, 'request')}. CodeAtlas calculates this from Anthropic’s prices. Your bill is in the Claude Console.
      </p>
      {capUsd ? (
        <div className="ui-meter" aria-hidden>
          <span style={{ width: `${Math.min(100, (spent / capUsd) * 100)}%` }} />
        </div>
      ) : null}
      {byProject.length ? (
        <List label="Cost of each project">
          {byProject.map((p) => (
            <Row key={p.projectId} title={p.name} note={count(p.calls, 'request')} end={<span className="ui-count">{dollars(p.estimatedCostUsd)}</span>} />
          ))}
        </List>
      ) : null}
    </>
  );
}
