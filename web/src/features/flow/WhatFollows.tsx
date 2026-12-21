/** "Then one of: plan, compose", "Goes back to execute": the same words in the list and in the details of a step. */
import type { GraphPlace } from '@codeatlas/shared';
import { Breakable } from './Breakable';
import { followingOf } from './steps';

/** `next`: the node that stands behind it in the list, which needs no words; null when there is none */
export function WhatFollows({ graph, next }: { graph: GraphPlace; next: string | null }) {
  return followingOf(graph, next).map(({ lead, names, tail }) => (
    <span key={lead} className="flow-step-next">
      {lead}
      {names.map((name, i) => (
        <span key={name}>
          {i > 0 ? ', ' : ' '}
          <code>
            <Breakable text={name} />
          </code>
        </span>
      ))}
      {tail ? ` ${tail}` : ''}
    </span>
  ));
}
