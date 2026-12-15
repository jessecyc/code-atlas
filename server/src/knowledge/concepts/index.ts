/** Registry of all curated concept files. Do not edit ownership; each file is authored by one agent. */
import type { Concept } from '@codeatlas/shared';
import { fundamentalsConcepts } from './fundamentals.js';
import { architectureConcepts } from './architecture.js';
import { webConcepts } from './web.js';
import { backendConcepts } from './backend.js';
import { databaseConcepts } from './database.js';
import { devopsConcepts } from './devops.js';
import { securityConcepts } from './security.js';
import { testingConcepts } from './testing.js';
import { aiMlConcepts } from './ai-ml.js';
import { dataConcepts } from './data.js';
import { statisticsConcepts } from './statistics.js';
import { mathConcepts } from './math.js';
import { distributedConcepts } from './distributed.js';

export const ALL_CONCEPTS: Concept[] = [
  ...fundamentalsConcepts,
  ...architectureConcepts,
  ...webConcepts,
  ...backendConcepts,
  ...databaseConcepts,
  ...devopsConcepts,
  ...securityConcepts,
  ...testingConcepts,
  ...aiMlConcepts,
  ...dataConcepts,
  ...statisticsConcepts,
  ...mathConcepts,
  ...distributedConcepts,
];
