/**
 * Lens-specific payloads shown in the inspector when nothing is selected: lens notes, deployment
 * configuration (configuration only - not observed deployment), data model entities and the knowledge
 * map (concepts used by components + learning status).
 */
import { Link, useLocation } from 'react-router-dom';
import { BookOpen, Highlighter, KeyRound, Link2 } from 'lucide-react';
import type { LensResponse } from '@codeatlas/shared';
import { Badge, Callout } from '../../components/ui';
import { SourceRefLink } from '../../components/Evidence';
import { withConceptOverlay } from '../../lib/nav';
import { LENS_META } from './meta';

const MASTERY_LABEL: Record<string, string> = {
  'not-explored': 'Not explored',
  explored: 'Explored',
  'self-reported': 'Self-reported',
  practiced: 'Practiced',
  demonstrated: 'Demonstrated',
  'needs-review': 'Needs review',
};

export function LensPanel({
  lens,
  projectId,
  highlightConcept,
  onHighlightConcept,
}: {
  lens: LensResponse;
  projectId: string;
  highlightConcept: string | null;
  onHighlightConcept: (id: string | null) => void;
}) {
  const location = useLocation();
  const meta = LENS_META[lens.lens];
  return (
    <section className="ax-lenspanel" aria-labelledby="ax-lenspanel-title">
      <h3 id="ax-lenspanel-title" className="ax-section-title">
        <meta.Icon size={15} aria-hidden /> {meta.label}
      </h3>
      <p className="small muted" style={{ marginTop: 0 }}>
        {meta.description}
      </p>
      {lens.notes.map((n, i) => (
        <Callout key={i} tone="info">
          {n}
        </Callout>
      ))}

      {lens.deployment && lens.deployment.units.length ? (
        <div className="ax-lenspanel__block">
          <h4>Configured runtime units</h4>
          <p className="xs subtle">From configuration files only — this is not an observed deployment.</p>
          <ul className="ax-list">
            {lens.deployment.units.map((u) => (
              <li key={u.id} className="ax-list__item">
                <div className="row wrap" style={{ gap: 6 }}>
                  <strong className="small">{u.name}</strong>
                  <Badge>{u.kind}</Badge>
                  {u.image ? <span className="xs mono subtle">{u.image}</span> : null}
                </div>
                {u.ports.length ? <div className="xs">Ports: {u.ports.join(', ')}</div> : null}
                {u.env.length ? <div className="xs">Environment variables (names only): {u.env.join(', ')}</div> : null}
                {u.dependsOn.length ? <div className="xs">Depends on: {u.dependsOn.join(', ')}</div> : null}
                {u.note ? <div className="xs subtle">{u.note}</div> : null}
                <SourceRefLink sref={u.ref} projectId={projectId} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {lens.dataModel && lens.dataModel.entities.length ? (
        <div className="ax-lenspanel__block">
          <h4>Entities</h4>
          <ul className="ax-list">
            {lens.dataModel.entities.map((e) => (
              <li key={e.id} className="ax-list__item">
                <div className="row wrap" style={{ gap: 6 }}>
                  <strong className="small">{e.name}</strong>
                  <Badge>{e.kind}</Badge>
                </div>
                {e.fields.length ? (
                  <table className="table ax-fields">
                    <caption className="sr-only">Fields of {e.name}</caption>
                    <thead>
                      <tr>
                        <th scope="col">Field</th>
                        <th scope="col">Type</th>
                        <th scope="col">Key</th>
                      </tr>
                    </thead>
                    <tbody>
                      {e.fields.map((f) => (
                        <tr key={f.name}>
                          <td className="mono xs">{f.name}</td>
                          <td className="xs">{f.type ?? '—'}</td>
                          <td className="xs">
                            {f.key === 'primary' ? (
                              <>
                                <KeyRound size={11} aria-hidden /> primary
                              </>
                            ) : f.key === 'foreign' ? (
                              <>
                                <Link2 size={11} aria-hidden /> foreign{f.references ? ` → ${f.references}` : ''}
                              </>
                            ) : (
                              '—'
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : null}
                <SourceRefLink sref={e.ref} projectId={projectId} />
              </li>
            ))}
          </ul>
          {lens.dataModel.relations.length ? (
            <>
              <h4>Relationships</h4>
              <ul className="ax-list">
                {lens.dataModel.relations.map((r, i) => (
                  <li key={i} className="small">
                    {r.from} → {r.to} <span className="subtle">({r.label})</span> {r.ref ? <SourceRefLink sref={r.ref} projectId={projectId} /> : null}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </div>
      ) : null}

      {lens.concepts && lens.concepts.length ? (
        <div className="ax-lenspanel__block">
          <h4>Concepts used here</h4>
          <ul className="ax-list">
            {lens.concepts.map(({ concept, nodeIds, mastery }) => {
              const on = highlightConcept === concept.id;
              return (
                <li key={concept.id} className="ax-list__item">
                  <div className="row wrap" style={{ gap: 6 }}>
                    <strong className="small grow">{concept.name}</strong>
                    <Badge tone={mastery?.state === 'demonstrated' ? 'ok' : mastery?.state === 'needs-review' ? 'warn' : undefined}>
                      {MASTERY_LABEL[mastery?.state ?? 'not-explored']}
                    </Badge>
                  </div>
                  <div className="xs subtle">{concept.summary}</div>
                  <div className="row wrap" style={{ gap: 6, marginTop: 4 }}>
                    <button
                      type="button"
                      className="btn sm"
                      aria-pressed={on}
                      disabled={!nodeIds.length}
                      onClick={() => onHighlightConcept(on ? null : concept.id)}
                    >
                      <Highlighter size={12} aria-hidden /> {on ? 'Clear highlight' : `Highlight ${nodeIds.length} on map`}
                    </button>
                    <Link className="btn sm" to={{ search: withConceptOverlay(location.search, concept.id) }}>
                      <BookOpen size={12} aria-hidden /> Open concept
                    </Link>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
