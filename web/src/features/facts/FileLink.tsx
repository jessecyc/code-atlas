import type { ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { FactRef } from '@codeatlas/shared';
import { useProjectParams } from '../../lib/hooks';
import { placeUrl } from '../../lib/nav';

/** A link in words to a place in the code; where the place itself is the information, use Place. */
export function FileLink({ place, children }: { place: FactRef; children: ReactNode }) {
  const { projectId } = useProjectParams();
  const [sp] = useSearchParams();
  return (
    <Link className="ui-link" to={placeUrl(projectId, place, sp.get('rev'))}>
      {children}
    </Link>
  );
}
