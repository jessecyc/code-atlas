/**
 * Right panel of the code explorer: file facts (revision, status, redactions, commit link),
 * the reverse link from code to architecture ("What references these lines"), symbol
 * navigation (callers / callees / imports), explanation of the selection and Ask.
 */
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Braces,
  CircleHelp,
  ExternalLink,
  FileCode2,
  Link2,
  Lock,
  MessageSquare,
  Network,
  Package,
  Workflow,
} from 'lucide-react';
import type { CodeAnnotation, FileContentResponse, SymbolDetailResponse, SymbolInfo } from '@codeatlas/shared';
import { api, errorMessage, getJson } from '../../lib/api';
import { shortId, targetUrl } from '../../lib/nav';
import { useUi } from '../../state/ui';
import { Badge, Button, ErrorState, Spinner } from '../../components/ui';
import { ExplainPanel } from '../ask/ExplainPanel';
import { useTargetHref } from '../concept/links';
import { ANNOTATION_KIND } from './annotationKinds';
import { FILE_STATUS } from './FileTree';
import { annotationsInRange, formatBytes, rangeLabel, symbolAtLine } from './codeModel';
import type { LineRange } from './CodeViewer';

export function CodeSidePanel({
  projectId,
  rev,
  pinnedRev,
  data,
  selection,
  onSelectLines,
  onPinSelection,
}: {
  projectId: string;
  rev: string;
  pinnedRev: string | null;
  data: FileContentResponse;
  selection: LineRange | null;
  onSelectLines: (start: number, end: number) => void;
  onPinSelection: () => void;
}) {
  const targetHref = useTargetHref(projectId);
  const setAskScope = useUi((s) => s.setAskScope);
  const setAskOpen = useUi((s) => s.setAskOpen);
  const f = data.file;
  const st = FILE_STATUS[f.status];
  const refs = selection ? annotationsInRange(data.annotations, selection.start, selection.end) : [];
  const sym = selection ? symbolAtLine(data.symbols, selection.start) : null;
  const hasContent = data.content !== null;

  return (
    <div className="code-side">
      <section className="ca-block" aria-labelledby="cs-file">
        <h3 id="cs-file" className="ca-block-title">
          <FileCode2 size={13} aria-hidden /> File
        </h3>
        <dl className="ca-kv">
          <dt>Revision</dt>
          <dd>
            <Badge title={data.revisionId}>{pinnedRev ? `Pinned ${shortRev(data.revisionId)}` : `Active · ${shortRev(data.revisionId)}`}</Badge>
          </dd>
          <dt>Status</dt>
          <dd>
            <span className="row" style={{ gap: 4, color: st.tone }}>
              <st.Icon size={12} aria-hidden /> <span style={{ color: 'var(--text)' }}>{st.label}</span>
            </span>
            {f.reason ? <div className="xs subtle">{f.reason}</div> : null}
          </dd>
          {data.language || f.language ? (
            <>
              <dt>Language</dt>
              <dd>{data.language ?? f.language}</dd>
            </>
          ) : null}
          <dt>Kind</dt>
          <dd>{f.fileClass}</dd>
          <dt>Size</dt>
          <dd>
            {f.lines} lines · {formatBytes(f.size)}
          </dd>
          {f.mappedNodeId ? (
            <>
              <dt>Part of</dt>
              <dd>
                <Link to={targetUrl(projectId, { type: 'node', nodeId: f.mappedNodeId }, pinnedRev)}>
                  <Network size={12} aria-hidden /> {shortId(f.mappedNodeId)}
                </Link>
              </dd>
            </>
          ) : f.auxiliary ? (
            <>
              <dt>Role</dt>
              <dd>{f.auxiliary}</dd>
            </>
          ) : null}
          <dt>Secrets</dt>
          <dd>
            {f.redactions > 0 ? (
              <span className="row" style={{ gap: 4 }}>
                <Lock size={12} aria-hidden /> {f.redactions} secret-like value{f.redactions === 1 ? '' : 's'} redacted
              </span>
            ) : (
              <span className="xs subtle">None detected (automatic detection is not guaranteed)</span>
            )}
          </dd>
        </dl>
        {data.externalUrl && /^https?:\/\//i.test(data.externalUrl) ? (
          <a
            className="small"
            href={data.externalUrl}
            target="_blank"
            rel="noopener noreferrer nofollow"
            style={{ display: 'inline-flex', gap: 4, marginTop: 8 }}
          >
            <ExternalLink size={12} aria-hidden /> View at this commit
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        ) : null}
      </section>

      {hasContent ? (
        <section className="ca-block" aria-labelledby="cs-sel">
          <h3 id="cs-sel" className="ca-block-title">
            <Link2 size={13} aria-hidden /> {selection ? `Selected ${rangeLabel(selection.start, selection.end)}` : 'Selection'}
          </h3>
          {!selection ? (
            <p className="small muted">Click a line or select a range to see what references it and to explain it.</p>
          ) : (
            <>
              <div className="row wrap" style={{ gap: 6, marginBottom: 10 }}>
                <Button size="sm" onClick={onPinSelection} title="Put this range in the address bar so the link reopens it">
                  <Link2 size={13} aria-hidden /> Link to these lines
                </Button>
                <Button
                  size="sm"
                  onClick={() => {
                    setAskScope(
                      { type: 'code', path: data.path, startLine: selection.start, endLine: selection.end },
                      `${data.path} ${rangeLabel(selection.start, selection.end)}`,
                    );
                    setAskOpen(true);
                  }}
                >
                  <MessageSquare size={13} aria-hidden /> Ask about this code
                </Button>
              </div>
              <h4 className="code-side-sub">What references these lines</h4>
              {refs.length ? (
                <ul className="ca-list code-refs">
                  {refs.map((a, i) => (
                    <AnnotationLink key={i} a={a} to={targetHref(a.target)} />
                  ))}
                </ul>
              ) : (
                <p className="xs subtle">No architecture node, flow step, entry point or concept is linked to these lines in the analysis.</p>
              )}
              <div style={{ marginTop: 12 }}>
                <ExplainPanel
                  key={`${data.path}:${selection.start}-${selection.end}`}
                  projectId={projectId}
                  rev={rev}
                  subject={{ type: 'code', path: data.path, startLine: selection.start, endLine: selection.end }}
                  variants={['simpler', 'deeper', 'line-by-line']}
                  title="Explain selection"
                />
              </div>
            </>
          )}
        </section>
      ) : null}

      {sym ? <SymbolDetail projectId={projectId} rev={rev} pinnedRev={pinnedRev} symbol={sym} /> : null}

      {data.symbols.length ? (
        <section className="ca-block" aria-labelledby="cs-syms">
          <h3 id="cs-syms" className="ca-block-title">
            <Braces size={13} aria-hidden /> Symbols in this file ({data.symbols.length})
          </h3>
          <ul className="ca-list code-symbols">
            {[...data.symbols]
              .sort((a, b) => a.startLine - b.startLine)
              .map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    className="code-symbol"
                    aria-current={sym?.id === s.id ? 'true' : undefined}
                    onClick={() => onSelectLines(s.startLine, s.endLine)}
                    style={{ paddingLeft: s.parentId ? 18 : 6 }}
                  >
                    <span className="code-symbol-kind">{s.kind}</span>
                    <span className="code-symbol-name mono">{s.name}</span>
                    <span className="xs subtle">L{s.startLine}</span>
                  </button>
                </li>
              ))}
          </ul>
        </section>
      ) : null}

      {data.annotations.length ? (
        <section className="ca-block" aria-labelledby="cs-ann">
          <h3 id="cs-ann" className="ca-block-title">
            <Network size={13} aria-hidden /> Linked from this file ({data.annotations.length})
          </h3>
          <ul className="ca-list code-refs">
            {data.annotations.map((a, i) => (
              <li key={i} className="row" style={{ gap: 6, alignItems: 'flex-start' }}>
                <button type="button" className="btn ghost sm" onClick={() => onSelectLines(a.startLine, a.endLine)} title="Select these lines">
                  {rangeLabel(a.startLine, a.endLine)}
                </button>
                <AnnotationLink a={a} to={targetHref(a.target)} bare />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function shortRev(id: string): string {
  return id.length > 10 ? id.slice(0, 8) : id;
}

function AnnotationLink({ a, to, bare }: { a: CodeAnnotation; to: ReturnType<ReturnType<typeof useTargetHref>>; bare?: boolean }) {
  const K = ANNOTATION_KIND[a.kind];
  const inner = (
    <Link to={to} className="code-ref-link">
      <span className="code-ref-kind">
        <K.Icon size={12} aria-hidden /> {K.label}
      </span>
      <span className="code-ref-label">{a.label}</span>
    </Link>
  );
  return bare ? inner : <li>{inner}</li>;
}

function SymbolDetail({ projectId, rev, pinnedRev, symbol }: { projectId: string; rev: string; pinnedRev: string | null; symbol: SymbolInfo }) {
  const q = useQuery({
    queryKey: ['rev', projectId, rev, 'symbol', symbol.id],
    queryFn: ({ signal }) => getJson<SymbolDetailResponse>(api.symbol(projectId, rev, symbol.id), signal),
  });
  const codeLink = (s: SymbolInfo) => targetUrl(projectId, { type: 'code', path: s.path, startLine: s.startLine, endLine: s.endLine }, pinnedRev);
  return (
    <section className="ca-block" aria-labelledby="cs-symbol">
      <h3 id="cs-symbol" className="ca-block-title">
        <Braces size={13} aria-hidden /> Symbol here
      </h3>
      <div className="code-symbol-head">
        <span className="mono" style={{ fontWeight: 650 }}>
          {symbol.qualifiedName}
        </span>
        <span className="row wrap" style={{ gap: 4 }}>
          <Badge>{symbol.kind}</Badge>
          {symbol.exported ? <Badge>exported</Badge> : null}
          {symbol.isAsync ? <Badge tone="info">async</Badge> : null}
          <span className="xs subtle">{rangeLabel(symbol.startLine, symbol.endLine)}</span>
        </span>
      </div>
      {symbol.signature ? <pre className="code-signature">{symbol.signature}</pre> : null}
      {symbol.doc ? (
        <p className="small muted">
          <Badge>Documented</Badge> {symbol.doc}
        </p>
      ) : null}
      {q.isPending ? (
        <Spinner label="Loading callers and callees" />
      ) : q.isError ? (
        <ErrorState
          title="Symbol details unavailable"
          message={errorMessage(q.error).message}
          recovery={errorMessage(q.error).recovery}
          onRetry={() => q.refetch()}
        />
      ) : (
        <div className="col" style={{ gap: 10 }}>
          <SymbolList
            title="Called by"
            icon={<ArrowDownLeft size={12} aria-hidden />}
            items={q.data.callers}
            link={codeLink}
            empty="No resolved callers in analyzed source."
          />
          <SymbolList title="Calls" icon={<ArrowUpRight size={12} aria-hidden />} items={q.data.callees} link={codeLink} empty="No resolved calls." />
          {q.data.unresolvedCalls.length ? (
            <div>
              <h4 className="code-side-sub">
                <CircleHelp size={12} aria-hidden /> Unresolved calls ({q.data.unresolvedCalls.length})
              </h4>
              <p className="xs subtle" style={{ margin: '0 0 4px' }}>
                Dynamic, external or ambiguous targets the analysis could not follow.
              </p>
              <ul className="ca-chips">
                {q.data.unresolvedCalls.slice(0, 20).map((c, i) => (
                  <li key={i} className="badge mono" style={{ listStyle: 'none' }}>
                    {c}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {q.data.flows.length ? (
            <div>
              <h4 className="code-side-sub">
                <Workflow size={12} aria-hidden /> In flows
              </h4>
              <div className="ca-chips">
                {q.data.flows.map((fl) => (
                  <Link key={fl.id} className="ca-chip" to={targetUrl(projectId, { type: 'flow', flowId: fl.id }, pinnedRev)}>
                    {fl.name}
                  </Link>
                ))}
              </div>
            </div>
          ) : null}
          {q.data.nodeId ? (
            <Link className="small" to={targetUrl(projectId, { type: 'node', nodeId: q.data.nodeId }, pinnedRev)}>
              <Network size={12} aria-hidden /> Show on architecture map
            </Link>
          ) : null}
          {q.data.imports.length ? (
            <div>
              <h4 className="code-side-sub">
                <Package size={12} aria-hidden /> Imports in this file
              </h4>
              <ul className="ca-list">
                {q.data.imports.slice(0, 30).map((im, i) => (
                  <li key={i} className="xs">
                    {im.resolvedPath ? (
                      <Link className="mono" to={targetUrl(projectId, { type: 'code', path: im.resolvedPath }, pinnedRev)}>
                        {im.specifier}
                      </Link>
                    ) : (
                      <span className="mono">{im.specifier}</span>
                    )}{' '}
                    {!im.resolvedPath ? <span className="subtle">(external or unresolved)</span> : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}

function SymbolList({
  title,
  icon,
  items,
  link,
  empty,
}: {
  title: string;
  icon: ReactNode;
  items: SymbolInfo[];
  link: (s: SymbolInfo) => string;
  empty: string;
}) {
  return (
    <div>
      <h4 className="code-side-sub">
        {icon} {title} ({items.length})
      </h4>
      {items.length ? (
        <ul className="ca-list">
          {items.slice(0, 25).map((s) => (
            <li key={s.id} className="xs">
              <Link className="mono" to={link(s)}>
                {s.qualifiedName}
              </Link>{' '}
              <span className="subtle">
                {s.path}:{s.startLine}
              </span>
            </li>
          ))}
          {items.length > 25 ? <li className="xs subtle">+{items.length - 25} more</li> : null}
        </ul>
      ) : (
        <p className="xs subtle" style={{ margin: 0 }}>
          {empty}
        </p>
      )}
    </div>
  );
}
