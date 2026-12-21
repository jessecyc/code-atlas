/** The first thing the Ask panel says about a selected line without AI: what was found on it. */
import { Link } from 'react-router-dom';
import { ErrorState, Skeleton } from '../../components/ui';
import { errorMessage } from '../../lib/api';
import { useDoors, useFacts, useProjectParams } from '../../lib/hooks';
import { targetUrl } from '../../lib/nav';
import type { Lines } from '../code/fileFacts';
import { FactSentence } from '../facts/FactSentence';
import { useFirst } from '../facts/FactGroups';
import { factsOnLines } from './lineFacts';

const FIRST = 6;

export function OnTheseLines({ path, lines }: { path: string; lines: Lines }) {
  const { projectId, rev, pinned } = useProjectParams();
  const facts = useFacts(projectId, rev);
  const doors = useDoors(projectId, rev);
  const found = factsOnLines(path, lines, doors.data?.doors ?? [], facts.data?.facts);
  const { shown, more } = useFirst(found, FIRST);
  const failed = [facts, doors].find((q) => q.isError);
  const one = lines.start === lines.end;
  return (
    <section className="ask-part">
      <h3>{one ? 'Found on this line' : 'Found on these lines'}</h3>
      {failed ? (
        <ErrorState title="The facts could not be loaded" {...errorMessage(failed.error)} onRetry={() => void Promise.all([facts.refetch(), doors.refetch()])} />
      ) : facts.isPending || doors.isPending ? (
        <Skeleton lines={3} label="Looking at this place" />
      ) : found.length ? (
        <>
          <ul className="ask-on-lines">
            {shown.map((f, i) => (
              <li key={i}>
                <FactSentence text={f.text} />{' '}
                <Link className="ui-link" to={targetUrl(projectId, f.target, pinned ? rev : null)}>
                  {f.target.type === 'door' ? 'See what it does' : 'See all'}
                </Link>
              </li>
            ))}
          </ul>
          {more}
        </>
      ) : (
        <p className="ask-part-note">{one ? 'This line' : 'These lines'} hold{one ? 's' : ''} no setting, address, button, stored data or outside service. Beside the code you see which function {one ? 'it belongs' : 'they belong'} to and where that is used.</p>
      )}
    </section>
  );
}
