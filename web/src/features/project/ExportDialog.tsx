/**
 * Export (FR-18): choose sections, format and whether source snippets are included.
 * The snippet warning is shown BEFORE generating. Downloads happen client-side via Blob.
 */
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { AlertTriangle, Download, FileDown } from 'lucide-react';
import type { ExportRequest, ExportResponse } from '@codeatlas/shared';
import { api, errorMessage, postJson } from '../../lib/api';
import { Button, Callout, ErrorState } from '../../components/ui';
import { Dialog } from './Dialog';
import { downloadText } from './format';
import { toast } from './toast';

type Section = ExportRequest['sections'][number];

const SECTIONS: { id: Section; label: string; hint: string }[] = [
  { id: 'overview', label: 'Project overview', hint: 'Purpose, capabilities, stack' },
  { id: 'architecture', label: 'Architecture summary', hint: 'Components and relationships with evidence' },
  { id: 'flows', label: 'Flow walkthroughs', hint: 'Step-by-step flows with source references' },
  { id: 'concepts', label: 'Concept notes', hint: 'Concepts used in this project, evidence-linked' },
  { id: 'notes', label: 'Your notes', hint: 'Personal notes, labelled as yours' },
  { id: 'progress', label: 'Learning progress', hint: 'Mastery states and their basis' },
  { id: 'coverage', label: 'Coverage & limitations', hint: 'What was and was not analyzed' },
];

const FORMATS: { id: ExportRequest['format']; label: string; hint: string }[] = [
  { id: 'markdown', label: 'Markdown', hint: 'Portable, readable notes (.md)' },
  { id: 'mermaid', label: 'Mermaid diagram', hint: 'Architecture diagram as text (.mmd)' },
  { id: 'json', label: 'JSON', hint: 'Structured analysis data (.json)' },
];

export function ExportDialog({ open, onClose, projectId, projectName, revision }: { open: boolean; onClose: () => void; projectId: string; projectName: string; revision?: string }) {
  return (
    <Dialog open={open} onClose={onClose} title="Export" icon={<FileDown size={18} />} description="Every export states its revision and coverage limitations." size="md">
      <ExportForm projectId={projectId} projectName={projectName} revision={revision} onDone={onClose} />
    </Dialog>
  );
}

export function ExportForm({ projectId, projectName, revision, onDone }: { projectId: string; projectName: string; revision?: string; onDone?: () => void }) {
  const [sections, setSections] = useState<Section[]>(['overview', 'architecture', 'flows', 'concepts', 'notes', 'coverage']);
  const [format, setFormat] = useState<ExportRequest['format']>('markdown');
  const [includeSnippets, setIncludeSnippets] = useState(false);
  const [last, setLast] = useState<{ fileName: string; includesSnippets: boolean; revisionId: string } | null>(null);

  const run = useMutation({
    mutationFn: (body: ExportRequest) => postJson<ExportResponse | string>(api.exportProject(projectId), body),
    onSuccess: (res) => {
      const ext = format === 'json' ? 'json' : format === 'mermaid' ? 'mmd' : 'md';
      const fallbackName = `${projectName.replace(/\s+/g, '-').toLowerCase() || 'codeatlas'}-export.${ext}`;
      if (typeof res === 'string') {
        downloadText(fallbackName, res, format === 'json' ? 'application/json' : 'text/markdown');
        setLast({ fileName: fallbackName, includesSnippets: includeSnippets, revisionId: revision ?? 'active' });
      } else {
        downloadText(res.fileName || fallbackName, res.content, res.mimeType || 'text/plain');
        setLast({ fileName: res.fileName || fallbackName, includesSnippets: res.includesSnippets, revisionId: res.revisionId });
      }
      toast('Export downloaded.');
    },
  });

  const toggle = (s: Section) => setSections((cur) => (cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s]));
  const mermaidOnly = format === 'mermaid';

  return (
    <form
      className="col"
      style={{ gap: 'var(--s-4)' }}
      onSubmit={(e) => {
        e.preventDefault();
        if (!sections.length && !mermaidOnly) return;
        run.mutate({ sections: mermaidOnly && !sections.length ? ['architecture'] : sections, includeSnippets, format, revision });
      }}
    >
      <fieldset className="fieldset">
        <legend>Format</legend>
        <div className="seg" role="radiogroup" aria-label="Export format">
          {FORMATS.map((f) => (
            <label key={f.id} className={`seg-item ${format === f.id ? 'on' : ''}`}>
              <input type="radio" name="export-format" className="sr-only" checked={format === f.id} onChange={() => setFormat(f.id)} />
              <span className="choice-title">{f.label}</span>
              <span className="xs subtle">{f.hint}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="fieldset" disabled={mermaidOnly}>
        <legend>Sections{mermaidOnly ? ' (a Mermaid export contains the architecture diagram)' : ''}</legend>
        <div className="check-grid">
          {SECTIONS.map((s) => (
            <label key={s.id} className="choice">
              <input type="checkbox" checked={sections.includes(s.id)} onChange={() => toggle(s.id)} />
              <span>
                <span className="choice-title">{s.label}</span>
                <span className="xs subtle block">{s.hint}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="col" style={{ gap: 'var(--s-2)' }}>
        <label className="choice">
          <input type="checkbox" checked={includeSnippets} onChange={(e) => setIncludeSnippets(e.target.checked)} disabled={mermaidOnly} />
          <span>
            <span className="choice-title">Include source code snippets</span>
            <span className="xs subtle block">Short excerpts next to evidence references. Off by default.</span>
          </span>
        </label>
        {includeSnippets && !mermaidOnly ? (
          <div className="callout warn" role="note">
            <div className="row" style={{ fontWeight: 600 }}>
              <AlertTriangle size={15} aria-hidden /> This export will include source snippets
            </div>
            The file will contain excerpts of your repository's code. Secret-like values are redacted before storage, but automatic detection is never perfect — review the file before sharing it.
          </div>
        ) : (
          <Callout tone="ok">
            No source snippets will be included — only analysis facts, file paths and line references{sections.includes('notes') ? ', plus your own notes' : ''}.
          </Callout>
        )}
      </div>

      {run.error ? <ErrorState title="Export failed" {...errorMessage(run.error)} /> : null}
      {last ? (
        <div className="callout ok small" role="status">
          Downloaded <span className="mono">{last.fileName}</span> · revision {last.revisionId === 'active' ? 'latest' : last.revisionId} ·{' '}
          {last.includesSnippets ? 'includes source snippets' : 'no source snippets'}
        </div>
      ) : null}

      <div className="row" style={{ justifyContent: 'flex-end' }}>
        {onDone ? <Button onClick={onDone}>Close</Button> : null}
        <Button type="submit" variant="primary" loading={run.isPending} disabled={!sections.length && !mermaidOnly}>
          <Download size={14} aria-hidden /> Generate and download
        </Button>
      </div>
    </form>
  );
}
