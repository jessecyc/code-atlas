/** The full report: what goes in, pieces of code or not, and the kind of file. */
import { useState, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import type { ExportRequest, ExportResponse } from '@codeatlas/shared';
import { Button, ErrorState, Notice } from '../../../components/ui';
import { api, errorMessage, postJson } from '../../../lib/api';
import { downloadText } from '../../project/format';
import '../../project/ExportDialog.css';

type Part = ExportRequest['sections'][number];
type Format = Exclude<ExportRequest['format'], 'brief'>;

const PARTS: { id: Part; label: string; hint: string }[] = [
  { id: 'overview', label: 'About this project', hint: 'What it is, and all the facts' },
  { id: 'architecture', label: 'The parts', hint: 'What is on the map, and how it works together' },
  { id: 'flows', label: 'What it can do', hint: 'Buttons, addresses and commands' },
  { id: 'concepts', label: 'Ideas it uses', hint: 'Each with a place in the code' },
  { id: 'notes', label: 'Your notes', hint: 'What you wrote in CodeAtlas' },
  { id: 'progress', label: 'What you learned', hint: 'Your progress with the ideas' },
  { id: 'coverage', label: 'What was read', hint: 'And what was left closed, with the reason' },
];

const FORMATS: { id: Format; label: string; hint: string }[] = [
  { id: 'markdown', label: 'Document', hint: 'To read and to send. A Markdown file, .md' },
  { id: 'mermaid', label: 'The map as a drawing', hint: 'For tools that draw Mermaid text, .mmd' },
  { id: 'json', label: 'Data', hint: 'For your own programs. A JSON file, .json' },
];

export function ReportForm({ projectId, rev }: { projectId: string; rev: string }) {
  const [parts, setParts] = useState<Part[]>(['overview', 'architecture', 'flows', 'coverage']);
  const [format, setFormat] = useState<Format>('markdown');
  const [withCode, setWithCode] = useState(false);
  const drawing = format === 'mermaid';
  const ready = drawing || parts.length > 0;

  const make = useMutation({
    mutationFn: () => postJson<ExportResponse>(api.exportProject(projectId), { sections: drawing ? [] : parts, includeSnippets: withCode && !drawing, format, revision: rev } satisfies ExportRequest),
    onSuccess: (report) => downloadText(report.fileName, report.content, report.mimeType),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (ready) make.mutate();
  };
  const toggle = (id: Part) => setParts(parts.includes(id) ? parts.filter((p) => p !== id) : [...parts, id]);

  return (
    <form className="report-form" onSubmit={submit}>
      <fieldset className="fieldset">
        <legend>Kind of file</legend>
        <div className="report-formats">
          {FORMATS.map((f) => (
            <Choice key={f.id} kind="radio" name="report-format" label={f.label} hint={f.hint} checked={format === f.id} onChange={() => setFormat(f.id)} />
          ))}
        </div>
      </fieldset>
      {drawing ? null : (
        <>
          <fieldset className="fieldset">
            <legend>What goes in</legend>
            <div className="report-parts">
              {PARTS.map((p) => (
                <Choice key={p.id} kind="checkbox" label={p.label} hint={p.hint} checked={parts.includes(p.id)} onChange={() => toggle(p.id)} />
              ))}
            </div>
          </fieldset>
          <Choice
            kind="checkbox"
            label="Also put in short pieces of the code"
            hint="At most 15 lines each. Without them, the report only names the places in the code."
            checked={withCode}
            onChange={() => setWithCode(!withCode)}
          />
          {withCode ? (
            <Notice tone="warn" title="Read the report before you share it">
              It will show parts of the code. Passwords and keys that CodeAtlas found are hidden, but no automatic search finds every one.
            </Notice>
          ) : null}
        </>
      )}
      {make.error ? <ErrorState title="The report could not be made" {...errorMessage(make.error)} /> : null}
      <div className="take-end">
        <span className="muted" role="status">
          {make.data ? `Saved with your downloads: ${make.data.fileName}` : ready ? 'It is made on this computer and not sent anywhere.' : 'Choose at least one part.'}
        </span>
        <Button type="submit" variant="primary" loading={make.isPending} disabled={!ready}>
          <Download size={14} aria-hidden /> Download
        </Button>
      </div>
    </form>
  );
}

function Choice({ kind, name, label, hint, checked, onChange }: { kind: 'radio' | 'checkbox'; name?: string; label: string; hint: string; checked: boolean; onChange: () => void }) {
  return (
    <label className="choice">
      <input type={kind} name={name} checked={checked} onChange={onChange} />
      <span>
        {label}
        <span className="report-hint">{hint}</span>
      </span>
    </label>
  );
}
