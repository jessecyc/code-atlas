import { DiffViewer } from '../../project/DiffViewer';
import { List } from '../../../components/ui';
import { count } from '../../../lib/words';
import { DisclosureRow } from '../../reading/DisclosureRow';
import { useFirst } from '../FactGroups';
import { FileLink } from '../FileLink';
import type { FileChange, FileChangeKind } from './changes';

const GROUPS: { kind: FileChangeKind; title: string }[] = [
  { kind: 'changed', title: 'Changed' },
  { kind: 'new', title: 'New' },
  { kind: 'gone', title: 'Gone' },
  { kind: 'moved', title: 'The same file in another place' },
];

export interface ComparedVersions {
  projectId: string;
  older: string;
  newer: string;
}

/** Every file that is different; a press on one shows its lines, old beside new. */
export function ChangedFiles({ files, lineOf, versions }: { files: FileChange[]; lineOf: (path: string) => string | null; versions: ComparedVersions }) {
  return GROUPS.map(({ kind, title }) => {
    const some = files.filter((f) => f.kind === kind);
    return some.length ? (
      <section key={kind} className="fact-group" aria-label={`${title}: ${count(some.length, 'file')}`}>
        <h3>
          {title}
          <span className="fact-group-count">{some.length}</span>
        </h3>
        <FileList files={some} label={title} lineOf={lineOf} versions={versions} />
      </section>
    ) : null;
  });
}

function FileList({ files, label, lineOf, versions }: { files: FileChange[]; label: string; lineOf: (path: string) => string | null; versions: ComparedVersions }) {
  const { shown, more } = useFirst(files);
  return (
    <>
      <List label={label}>
        {shown.map((f) => (
          <DisclosureRow key={f.before + f.after} title={f.kind === 'moved' ? `${f.before} is now ${f.after}` : f.after} note={lineOf(f.after)}>
            {() => (
              <>
                {f.kind === 'gone' ? null : (
                  <p className="change-open">
                    <FileLink place={{ path: f.after, line: null }}>Open the whole file</FileLink>
                  </p>
                )}
                <DiffViewer projectId={versions.projectId} from={versions.older} to={versions.newer} beforePath={f.before} afterPath={f.after} />
              </>
            )}
          </DisclosureRow>
        ))}
      </List>
      {more}
    </>
  );
}
