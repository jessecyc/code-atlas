/** Above the code: the file's name, what its author says in it, and what was counted. */
import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { splitFactLine, splitPath, sizeText } from './codeModel';
import type { ProjectFile } from './data';
import { count, FILE_KIND_NAMES } from '../../lib/words';
import { Breakable } from '../../components/Breakable';

interface FileHeadProps {
  path: string;
  file: ProjectFile | undefined;
  /** values that were replaced because they are in the form of passwords or keys */
  hiddenValues: number;
  actions?: ReactNode;
}

export function FileHead({ path, file, hiddenValues, actions }: FileHeadProps) {
  const { folder, name } = splitPath(path);
  const { author, facts } = useMemo(() => splitFactLine(file?.factLine), [file]);
  const title = useRef<HTMLHeadingElement>(null);
  // the link that opened the file has gone with the list it was in: go on from the file, not from the top of the window
  useEffect(() => {
    if (!document.activeElement || document.activeElement === document.body) title.current?.focus({ preventScroll: true });
  }, [path]);
  return (
    <header className="file-head">
      <div className="file-head-text">
        <h1 ref={title} tabIndex={-1}>
          {folder ? (
            <>
              <span className="file-head-folder">
                <Breakable text={`${folder}/`} path />
              </span>
              <wbr />
            </>
          ) : null}
          {name}
        </h1>
        {author ? (
          <blockquote className="file-head-author" lang="und" dir="auto" title="In the author’s words">
            {author}
          </blockquote>
        ) : null}
        {file ? <p className="file-head-facts">{[facts, sizeOf(file), hiddenText(hiddenValues)].filter(Boolean).join(' ')}</p> : null}
      </div>
      {actions ? <div className="ui-actions">{actions}</div> : null}
    </header>
  );
}

/** "Code file, 548 lines." */
function sizeOf({ kind, lines, size, readState }: ProjectFile): string {
  const [one] = FILE_KIND_NAMES[kind];
  const name = `${one[0].toUpperCase()}${one.slice(1)}`;
  return `${kind === 'other' ? '' : `${name}, `}${readState === 'closed' || !lines ? sizeText(size) : count(lines, 'line')}.`;
}

function hiddenText(n: number): string {
  if (!n) return '';
  return n === 1 ? 'One value in the form of a password or key is hidden.' : `${n} values in the form of passwords or keys are hidden.`;
}
