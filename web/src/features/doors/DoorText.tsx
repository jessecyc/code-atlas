/** What AI wrote about one entry: what it is for, and what happens told as a story. Every statement opens its source. */
import { Place } from '../../components/ui';
import { AiSection } from '../ai/AiSection';
import { AiClaimText, AiNotClear } from '../ai/AiText';

export function DoorText({ doorId }: { doorId: string }) {
  return (
    <AiSection slot="door" subjectId={doorId} gives="What this is for, told in plain words" size="line">
      {({ title, purpose, story, notClear }) => (
        <div className="door-text">
          <h2>{title}</h2>
          <AiClaimText claim={purpose} />
          {story.length ? (
            <ol>
              {story.map((s) => (
                <li key={s.text}>
                  {s.text} {s.ref ? <Place place={s.ref} /> : null}
                </li>
              ))}
            </ol>
          ) : null}
          <AiNotClear items={notClear} />
        </div>
      )}
    </AiSection>
  );
}
