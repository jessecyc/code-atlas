import { FactGroups } from '../FactGroups';
import { FactSentence } from '../FactSentence';
import type { SectionModel } from '../model/types';

/** What CodeAtlas cannot say stands first; then one line per question, and behind each what was found. */
export function BeforeSection({ section }: { section: SectionModel }) {
  return (
    <>
      {section.lead ? (
        <p className="fact-before">
          <FactSentence text={section.lead} />
        </p>
      ) : null}
      <FactGroups groups={section.groups} />
    </>
  );
}
