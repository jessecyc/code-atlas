/** What AI wrote about one part, or the quiet line that offers it. One sentence may exist already from the project text. */
import type { MapBox } from '@codeatlas/shared';
import { useProjectParams } from '../../lib/hooks';
import { AiMark } from '../ai/AiSlot';
import { AiSection } from '../ai/AiSection';
import { AiClaims, AiClaimText, AiNotClear } from '../ai/AiText';
import { sectionOf, useAiState } from '../ai/aiState';

export function PartAiText({ box }: { box: MapBox }) {
  // a person is not a part of the code
  if (box.column === 'people') return null;
  return (
    <div className="map-ai">
      <OneLine boxId={box.id} />
      <AiSection slot="part" subjectId={box.id} gives="Why this part exists and what happens if it stops working" size="line">
        {(text) => (
          <>
            <AiClaimText claim={text.whatItIs} />
            {text.whyItExists ? (
              <>
                <h3>Why it exists</h3>
                <AiClaimText claim={text.whyItExists} />
              </>
            ) : null}
            {text.howItWorks.length ? (
              <>
                <h3>How it works</h3>
                <AiClaims claims={text.howItWorks} />
              </>
            ) : null}
            {text.ifItBreaks.length ? (
              <>
                <h3>If it stops working</h3>
                <AiClaims claims={text.ifItBreaks} />
              </>
            ) : null}
            <AiNotClear items={text.notClear} />
          </>
        )}
      </AiSection>
    </div>
  );
}

/** The sentence about this part from the text about the whole project, until the part has a text of its own. */
function OneLine({ boxId }: { boxId: string }) {
  const { projectId, rev } = useProjectParams();
  const state = useAiState(projectId, rev);
  if (!state.data || sectionOf(state.data, 'part', boxId).content) return null;
  const job = sectionOf(state.data, 'project').content?.parts.find((p) => p.boxId === boxId)?.job;
  if (!job) return null;
  return (
    <div className="map-ai-line">
      <AiMark size={14} />
      <span className="sr-only">Written by AI.</span>
      <AiClaimText claim={job} />
    </div>
  );
}
