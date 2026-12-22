/** Before a file is open: a few files worth opening first, each with the author's words and the proven reason why. */
import type { HomeResponse } from '@codeatlas/shared';
import { List, ListSkeleton, PageHead, Row, Section } from '../../components/ui';
import { count } from '../../lib/words';
import { Breakable } from '../../components/Breakable';
import { splitFactLine } from './codeModel';
import type { ProjectFile } from './data';
import type { AddressOf } from './FileFinder';

/** `first` is null while it is looked up */
export function CodeLanding({ first, files, addressOf }: { first: HomeResponse['firstFiles'] | null; files: ProjectFile[]; addressOf: AddressOf }) {
  const lineOf = (path: string) => splitFactLine(files.find((f) => f.path === path)?.factLine);
  return (
    <div className="code-landing">
      <PageHead title="Code" lede={`${count(files.length, 'file')}. You can read them here; nothing is changed or run.`} />
      {first === null ? (
        <ListSkeleton rows={4} label="Looking for good files to start with" />
      ) : first.length ? (
        <Section title="Good files to open first" note={first.some((f) => lineOf(f.path).author) ? 'In quotation marks: the first words of each file, as its author wrote them.' : undefined}>
          <List>
            {first.map((f) => (
              <Row
                key={f.path}
                title={
                  <span className="mono">
                    <Breakable text={f.path} path />
                  </span>
                }
                to={addressOf(f.path)}
                note={<FileLine {...lineOf(f.path)} />}
                end={f.why}
              />
            ))}
          </List>
        </Section>
      ) : null}
    </div>
  );
}

/** The author's words as a quotation (in their own language), else what was counted in the file. */
function FileLine({ author, facts }: { author: string | null; facts: string }) {
  return author ? (
    <q lang="und" dir="auto">
      {author}
    </q>
  ) : (
    <>{facts}</>
  );
}
