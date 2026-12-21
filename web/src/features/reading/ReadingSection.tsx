/**
 * What was read (Facts): the one sentence that matters, problems first when there are any, the files by what they are,
 * what stayed closed and why, and what reading cannot tell.
 */
import { RefreshCw } from 'lucide-react';
import { isClosedDocument, type ReadingReport, type ReadingResponse } from '@codeatlas/shared';
import { Button, Fact, Index, Notice, Place } from '../../components/ui';
import { count } from '../../lib/words';
import { useUi } from '../../state/ui';
import { useFirst } from '../facts/FactGroups';
import { Breakable } from '../flow/Breakable';
import { formatBytes } from '../project/format';
import { DisclosureRow } from './DisclosureRow';
import { languagesText, readingBlocks, type KindGroup, type ReadFile } from './groups';
import './reading.css';

export function ReadingSection({ response, report }: { response: ReadingResponse; report: ReadingReport }) {
  return (
    <>
      <p className="reading-sum">{report.sentence}</p>
      <Problems report={report} />
      {readingBlocks(response).map((block) => (
        <section key={block.title} className="reading-block" aria-label={block.title}>
          <h3>{block.title}</h3>
          <ul className="ui-list">
            {block.groups.map(({ group, files }) => (
              <KindRow key={group.kind} group={group} files={files} />
            ))}
          </ul>
        </section>
      ))}
      <Closed report={report} files={response.files.filter((f) => f.readState === 'closed')} />
      <Hidden hidden={report.hidden} />
      <CannotTell />
    </>
  );
}

export function ReadAgainButton() {
  const openDialog = useUi((s) => s.setProjectDialog);
  return (
    <Button size="sm" onClick={() => openDialog('read-again')}>
      <RefreshCw size={13} aria-hidden /> Read again
    </Button>
  );
}

/** Only what makes the picture of the project incomplete, and files with a fault in them. */
function Problems({ report }: { report: ReadingReport }) {
  if (!report.incomplete.length && !report.problems.length) return null;
  return (
    <div className="reading-problems">
      {report.incomplete.map((r) => (
        <Notice key={r.code} tone="warn">
          {r.text}
        </Notice>
      ))}
      {report.problems.length ? (
        <Notice tone="warn" title={`${count(report.problems.length, 'file')} had a problem`}>
          <Index label="Files with a problem">
            {report.problems.map((p) => (
              <Fact
                key={`${p.path}:${p.line}:${p.message}`}
                what={<span className="fact-sentence">{p.message}</span>}
                note={p.action}
                refs={[{ path: p.path, line: p.line }]}
              />
            ))}
          </Index>
        </Notice>
      ) : null}
    </div>
  );
}

function KindRow({ group, files }: { group: KindGroup; files: ReadFile[] }) {
  const languages = languagesText(group.languages);
  return (
    <DisclosureRow title={group.title} note={group.what} end={count(group.files, 'file')}>
      {() => (
        <>
          {languages ? <p className="fact-about">{languages}</p> : null}
          <FileLines files={files} label={group.title} />
        </>
      )}
    </DisclosureRow>
  );
}

/** every file ends in its size; the line below it was taken from the file itself */
function FileLines({ files, label }: { files: ReadFile[]; label: string }) {
  const { shown, more } = useFirst(files, 20);
  return (
    <>
      <Index label={label}>
        {shown.map((f) => (
          <Fact
            key={f.path}
            what={
              f.readState === 'closed' ? (
                <span className="ui-place">
                  <Breakable text={f.path} path />
                </span>
              ) : (
                <Place place={{ path: f.path, line: null }} />
              )
            }
            end={<span className="reading-size">{f.readState === 'closed' ? formatBytes(f.size) : count(f.lines, 'line')}</span>}
            note={f.factLine}
          />
        ))}
      </Index>
      {more}
    </>
  );
}

/** Nothing is missing here by accident: every closed file has its reason. */
function Closed({ report, files }: { report: ReadingReport; files: ReadFile[] }) {
  if (!report.closed.length && !report.foldersClosed.length) return null;
  // a report or a poster often says more than the code: its name is not hidden behind a press
  const documents = files.filter((f) => isClosedDocument(f.path));
  const others = files.filter((f) => !isClosedDocument(f.path));
  return (
    <section className="reading-block" aria-label="Left closed, and why">
      <h3>Left closed, and why</h3>
      {report.closed.length ? (
        <>
          <Index label="Closed files by reason">
            {report.closed.map((c) => (
              <Fact key={c.reason} what={<span className="fact-sentence">{c.reason}</span>} end={<span className="reading-size">{`${count(c.files, 'file')}, ${formatBytes(c.bytes)}`}</span>} />
            ))}
          </Index>
          {documents.length ? <ClosedLines files={documents} /> : null}
          {others.length ? (
            <details className="reading-closed">
              <summary>{documents.length ? `Show the other ${count(others.length, 'file')}` : others.length === 1 ? 'Show the file' : `Show the ${count(others.length, 'file')}`}</summary>
              <ClosedLines files={others} />
            </details>
          ) : null}
        </>
      ) : null}
      {report.foldersClosed.length ? (
        <Index label="Closed folders">
          {report.foldersClosed.map((f) => (
            <Fact
              key={f.path}
              what={<span className="fact-sentence">{f.reason}</span>}
              end={
                <span className="ui-place">
                  <Breakable text={f.path} path />
                </span>
              }
            />
          ))}
        </Index>
      ) : null}
    </section>
  );
}

function ClosedLines({ files }: { files: ReadFile[] }) {
  const { shown, more } = useFirst(files, 20);
  return (
    <>
      <Index label="Closed files">
        {shown.map((f) => (
          <Fact
            key={f.path}
            what={
              <span className="ui-place">
                <Breakable text={f.path} path />
              </span>
            }
            end={<span className="reading-size">{formatBytes(f.size)}</span>}
            note={f.reason ? sentenceCase(f.reason.replace(/^Left closed: /, '')) : null}
          />
        ))}
      </Index>
      {more}
    </>
  );
}

function Hidden({ hidden }: { hidden: ReadingReport['hidden'] }) {
  if (!hidden.length) return null;
  const total = hidden.reduce((sum, h) => sum + h.count, 0);
  return (
    <section className="reading-block" aria-label="Hidden before saving">
      <h3>Hidden before saving</h3>
      <p className="fact-about">
        {count(total, 'value')} in the form of {total === 1 ? 'a password or key was' : 'passwords or keys were'} taken out of the text before CodeAtlas stored it. {total === 1 ? 'It is' : 'They are'} never shown or sent.
      </p>
      <Index label="Files with hidden values">
        {hidden.map((h) => (
          <Fact key={h.path} what={<span className="fact-sentence">{count(h.count, 'value')}</span>} refs={[{ path: h.path, line: null }]} />
        ))}
      </Index>
    </section>
  );
}

const sentenceCase = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** true for every project, so it is always the last thing said */
function CannotTell() {
  return (
    <section className="reading-block" aria-label="What reading cannot tell you">
      <h3>What reading cannot tell you</h3>
      <ul className="reading-limits">
        <li>Which way the program takes when it runs. CodeAtlas reads the files and never starts them.</li>
        <li>What happens inside an outside service after it was asked.</li>
        <li>Whether everything works with your real data.</li>
      </ul>
    </section>
  );
}
