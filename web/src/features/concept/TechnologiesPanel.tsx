/**
 * Technologies tab of the knowledge atlas (BRD FR-11, AC-07): declared vs actually used,
 * version, scope, where it is declared and used (links to exact code), related components
 * and concepts, documented rationale and honest notes ("Declared but not imported").
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CircleCheck, CircleDashed, FileText, Network, Package, Search } from 'lucide-react';
import type { TechnologyInstance } from '@codeatlas/shared';
import { shortId, targetUrl } from '../../lib/nav';
import { Badge, EmptyState } from '../../components/ui';
import { SourceRefLink } from '../../components/Evidence';
import { useConceptHref, useConceptNames } from './links';

type UseFilter = 'all' | 'used' | 'declared-only' | 'undeclared';

export function TechnologiesPanel({
  projectId,
  pinnedRev,
  technologies,
}: {
  projectId: string;
  pinnedRev: string | null;
  technologies: TechnologyInstance[];
}) {
  const conceptHref = useConceptHref();
  const conceptName = useConceptNames();
  const [q, setQ] = useState('');
  const [useFilter, setUseFilter] = useState<UseFilter>('all');
  const [category, setCategory] = useState('all');
  const categories = useMemo(() => [...new Set(technologies.map((t) => t.category))].sort(), [technologies]);
  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return technologies
      .filter((t) => category === 'all' || t.category === category)
      .filter((t) =>
        useFilter === 'all' ? true : useFilter === 'used' ? t.used : useFilter === 'declared-only' ? t.declared && !t.used : t.used && !t.declared,
      )
      .filter((t) => words.every((w) => `${t.name} ${t.category}`.toLowerCase().includes(w)))
      .sort((a, b) => Number(b.used) - Number(a.used) || a.name.localeCompare(b.name));
  }, [technologies, q, useFilter, category]);

  if (!technologies.length) {
    return (
      <EmptyState title="No technologies detected" icon={<Package size={22} aria-hidden />}>
        No manifests or recognizable imports were found in the analyzed files.
      </EmptyState>
    );
  }

  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="row wrap" style={{ gap: 10, alignItems: 'flex-end' }}>
        <div className="ca-search" style={{ minWidth: 220 }}>
          <Search size={14} aria-hidden />
          <input
            className="input"
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search technologies"
            aria-label="Search technologies"
          />
        </div>
        <label className="field">
          Usage
          <select className="select" value={useFilter} onChange={(e) => setUseFilter(e.target.value as UseFilter)}>
            <option value="all">All</option>
            <option value="used">Used in source</option>
            <option value="declared-only">Declared, not imported</option>
            <option value="undeclared">Used, not declared</option>
          </select>
        </label>
        <label className="field">
          Category
          <select className="select" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="all">All categories</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        <span className="xs subtle" style={{ marginLeft: 'auto' }}>
          {shown.length} of {technologies.length}
        </span>
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table className="table">
          <caption className="sr-only">Technologies detected in this project</caption>
          <thead>
            <tr>
              <th scope="col">Technology</th>
              <th scope="col">Declared / used</th>
              <th scope="col">Scope</th>
              <th scope="col">Where</th>
              <th scope="col">Related</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((t) => (
              <tr key={t.id}>
                <td style={{ minWidth: 160 }}>
                  <div style={{ fontWeight: 650 }}>{t.name}</div>
                  <div className="xs subtle">
                    {t.category}
                    {t.version ? (
                      <>
                        {' '}
                        · <span className="mono">{t.version}</span>
                      </>
                    ) : (
                      ' · version unknown'
                    )}
                  </div>
                  {t.documentedRationale ? (
                    <div className="small" style={{ marginTop: 4 }}>
                      <Badge tone="info">
                        <FileText size={11} aria-hidden /> Documented reason
                      </Badge>{' '}
                      {t.documentedRationale.text} <SourceRefLink sref={t.documentedRationale.ref} projectId={projectId} label="source" />
                    </div>
                  ) : null}
                  {t.notes.length ? (
                    <ul className="tech-notes">
                      {t.notes.map((n, i) => (
                        <li key={i}>{n}</li>
                      ))}
                    </ul>
                  ) : null}
                </td>
                <td>
                  <span className="tech-status">
                    {t.declared ? (
                      <Badge tone="ok">
                        <CircleCheck size={11} aria-hidden /> Declared
                      </Badge>
                    ) : (
                      <Badge>
                        <CircleDashed size={11} aria-hidden /> Not declared
                      </Badge>
                    )}
                    {t.used ? (
                      <Badge tone="ok">
                        <CircleCheck size={11} aria-hidden /> Used
                      </Badge>
                    ) : (
                      <Badge tone="warn">
                        <CircleDashed size={11} aria-hidden /> Not imported
                      </Badge>
                    )}
                  </span>
                </td>
                <td className="small">{t.scope}</td>
                <td style={{ minWidth: 220 }}>
                  <RefGroup label="Declared in" refs={t.declaredIn} projectId={projectId} />
                  <RefGroup label="Used in" refs={t.usageSites} projectId={projectId} />
                  {!t.declaredIn.length && !t.usageSites.length ? <span className="xs subtle">No source locations recorded.</span> : null}
                </td>
                <td style={{ minWidth: 180 }}>
                  <div className="ca-chips">
                    {t.nodeIds.slice(0, 4).map((n) => (
                      <Link key={n} className="ca-chip" to={targetUrl(projectId, { type: 'node', nodeId: n }, pinnedRev)}>
                        <Network size={11} aria-hidden /> {shortId(n)}
                      </Link>
                    ))}
                    {t.nodeIds.length > 4 ? <span className="xs subtle">+{t.nodeIds.length - 4}</span> : null}
                    {t.conceptIds.map((c) => (
                      <Link key={c} className="ca-chip" to={conceptHref(c)}>
                        {conceptName(c)}
                      </Link>
                    ))}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="xs subtle">
        “Declared” means listed in a manifest; “Used” means referenced from analyzed source. A framework being declared does not mean every feature it
        offers is implemented here.
      </p>
    </div>
  );
}

function RefGroup({ label, refs, projectId }: { label: string; refs: TechnologyInstance['usageSites']; projectId: string }) {
  const [all, setAll] = useState(false);
  if (!refs.length) return null;
  const list = all ? refs : refs.slice(0, 3);
  return (
    <div style={{ marginBottom: 4 }}>
      <span className="xs subtle">{label}:</span>
      <div className="ca-chips" style={{ marginTop: 2 }}>
        {list.map((r, i) => (
          <SourceRefLink key={i} sref={r} projectId={projectId} />
        ))}
        {refs.length > 3 ? (
          <button type="button" className="ca-linkbtn xs" onClick={() => setAll(!all)} aria-expanded={all}>
            {all ? 'Show fewer' : `+${refs.length - 3} more`}
          </button>
        ) : null}
      </div>
    </div>
  );
}
