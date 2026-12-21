/** The last line of the Overview: how much was read, and what to do when something is missing. */
import { Link } from 'react-router-dom';
import type { ReadingSummary } from '@codeatlas/shared';
import { Button } from '../../components/ui';
import { useUi } from '../../state/ui';
import { INCOMPLETE_HELP } from './model';

export function ReadingLine({ reading, filesUrl, canReadAgain }: { reading: ReadingSummary; filesUrl: string; canReadAgain: boolean }) {
  const openDialog = useUi((s) => s.setProjectDialog);
  const seeFiles = (
    <Link className="ui-link" to={filesUrl}>
      See every file
    </Link>
  );
  return (
    <footer className="ov-reading">
      <p>
        {reading.sentence} {seeFiles}
      </p>
      {reading.incomplete.length ? (
        <>
          <ul>
            {reading.incomplete.map((reason) => (
              <li key={reason.code}>
                {reason.text} {INCOMPLETE_HELP[reason.code]}
              </li>
            ))}
          </ul>
          {canReadAgain ? (
            <Button size="sm" onClick={() => openDialog('read-again')}>
              Read again
            </Button>
          ) : null}
        </>
      ) : null}
    </footer>
  );
}
