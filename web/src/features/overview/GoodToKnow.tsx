/** Facts about the project, one line each, with the place it comes from; and the few things that are worth a look. */
import { Link } from 'react-router-dom';
import type { FactsSection, HomeResponse } from '@codeatlas/shared';
import { Fact, Index, Section, Status } from '../../components/ui';
import { targetUrl } from '../../lib/nav';
import { checkGroupLabel, factsSectionLabel } from '../../lib/words';

interface Props {
  home: HomeResponse;
  pinnedRev: string | null;
}

export function GoodToKnow({ home, pinnedRev }: Props) {
  if (!home.glance.length) return null;
  const factsUrl = (section?: FactsSection) => targetUrl(home.project.id, { type: 'facts', section }, pinnedRev);
  return (
    <Section
      title="Good to know"
      actions={
        <Link className="ui-link" to={factsUrl()}>
          All facts
        </Link>
      }
    >
      <Index label="Good to know">
        {home.glance.map((row) => (
          <Fact
            key={row.key}
            refs={row.refs}
            // a count over all files has no line of its own: it ends in the list it was counted from
            end={
              row.refs.length ? undefined : (
                <Link className="ui-link" to={factsUrl(row.section)}>
                  {factsSectionLabel(row.section)}
                </Link>
              )
            }
            what={
              <span className="ov-fact">
                <Link className="ov-fact-label" to={factsUrl(row.section)}>
                  {row.label}
                </Link>
                <span className="ov-fact-text">{row.text}</span>
              </span>
            }
          />
        ))}
      </Index>
    </Section>
  );
}

/** The first lines of the check-up, each with what kind of finding it is. */
export function CheckUp({ home, pinnedRev }: Props) {
  if (!home.topChecks.length) return null;
  const checkUrl = targetUrl(home.project.id, { type: 'facts', section: 'check' }, pinnedRev);
  return (
    <Section
      title={factsSectionLabel('check')}
      note="Things in the files that are worth a look."
      actions={
        <Link className="ui-link" to={checkUrl}>
          Whole check-up
        </Link>
      }
    >
      <Index label={factsSectionLabel('check')}>
        {home.topChecks.map((check) => (
          <Fact
            key={check.id}
            refs={check.refs}
            // something that is missing has no line of its own: it ends in the whole check-up
            end={
              check.refs.length ? undefined : (
                <Link className="ui-link" to={checkUrl}>
                  {factsSectionLabel('check')}
                </Link>
              )
            }
            what={
              <span className="ov-fact">
                <span className="ov-check-kind">{check.group === 'fix' ? <Status tone="warn">{checkGroupLabel('fix')}</Status> : checkGroupLabel(check.group)}</span>
                <span className="ov-fact-text">{check.text}</span>
              </span>
            }
          />
        ))}
      </Index>
    </Section>
  );
}
