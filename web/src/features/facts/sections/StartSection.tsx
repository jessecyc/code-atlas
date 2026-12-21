import type { StartFacts } from '@codeatlas/shared';
import { Places } from '../../../components/ui';
import { CopyButton } from '../CopyButton';
import { FactGroups } from '../FactGroups';
import { FactSentence } from '../FactSentence';
import type { SectionModel } from '../model/types';

/** The answer first, then everything else that can be started. */
export function StartSection({ section, start }: { section: SectionModel; start: StartFacts }) {
  const main = start.starts.find((s) => s.main);
  return (
    <>
      {section.lead && main ? (
        <div className="fact-answer">
          <p>
            <FactSentence text={section.lead} />
          </p>
          <div className="fact-answer-end">
            {main.kind === 'double-click' || main.kind === 'notebook' ? null : (
              <CopyButton size="sm" text={() => main.command}>
                Copy the command
              </CopyButton>
            )}
            <Places refs={[main.ref, ...start.starts.filter((s) => s.page).map((s) => s.ref), ...(start.first ?? []).map((f) => f.ref)]} />
          </div>
        </div>
      ) : start.starts.length > 1 ? (
        <p className="fact-nothing">The files do not say which of these is the usual way to start, so all of them are listed.</p>
      ) : null}
      <FactGroups groups={section.groups} />
    </>
  );
}
