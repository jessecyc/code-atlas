/** What is different between two versions: their files, by content, and the facts a person cares about (fact-changes.ts). */
import type { AnalysisBundle } from '@codeatlas/shared';
import { factChanges, type FactChange } from './fact-changes.js';

export interface VersionChanges {
  files: { added: string[]; removed: string[]; changed: string[] };
  /** absent when one of the versions was read by a CodeAtlas that did not collect facts yet */
  facts?: FactChange[];
}

export function diff(from: AnalysisBundle, to: AnalysisBundle): VersionChanges {
  const before = new Map(from.inventory.map((f) => [f.path, f.sha]));
  const after = new Map(to.inventory.map((f) => [f.path, f.sha]));
  return {
    files: {
      added: [...after.keys()].filter((path) => !before.has(path)).sort(),
      removed: [...before.keys()].filter((path) => !after.has(path)).sort(),
      changed: [...before].filter(([path, sha]) => after.has(path) && after.get(path) !== sha).map(([path]) => path).sort(),
    },
    ...(from.insight && to.insight ? { facts: factChanges(from.insight, to.insight) } : {}),
  };
}
