import { useId } from 'react';
import type { Revision } from '@codeatlas/shared';
import { versionText } from './changes';

const sentenceCase = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

interface CompareBarProps {
  revisions: Revision[];
  older: Revision;
  newer: Revision;
  onChange: (older: string, newer: string) => void;
}

/** Which two versions are compared. With more than two, both can be chosen; the older one always comes first. */
export function CompareBar({ revisions, older, newer, onChange }: CompareBarProps) {
  const id = useId();
  if (revisions.length < 3) return null;
  const newestFirst = [...revisions].sort((a, b) => b.number - a.number);
  const oldest = newestFirst[newestFirst.length - 1];
  const before = (r: Revision) => newestFirst.find((x) => x.number < r.number) ?? older;
  return (
    <div className="change-versions">
      <label htmlFor={`${id}-older`}>Compare</label>
      <select id={`${id}-older`} className="select" value={older.id} onChange={(e) => onChange(e.target.value, newer.id)}>
        {newestFirst
          .filter((r) => r.number < newer.number)
          .map((r) => (
            <option key={r.id} value={r.id}>
              {sentenceCase(versionText(r))}
            </option>
          ))}
      </select>
      <label htmlFor={`${id}-newer`}>with</label>
      <select
        id={`${id}-newer`}
        className="select"
        value={newer.id}
        onChange={(e) => {
          const chosen = newestFirst.find((r) => r.id === e.target.value) ?? newer;
          onChange(older.number < chosen.number ? older.id : before(chosen).id, chosen.id);
        }}
      >
        {newestFirst
          .filter((r) => r !== oldest)
          .map((r) => (
            <option key={r.id} value={r.id}>
              {sentenceCase(versionText(r))}
            </option>
          ))}
      </select>
    </div>
  );
}
