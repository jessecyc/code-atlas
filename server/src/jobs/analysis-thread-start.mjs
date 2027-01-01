/**
 * First file of the thread that reads projects. It is plain JavaScript because it switches TypeScript on for the rest:
 * passing `--import tsx` to a thread does nothing in Node 22 before 22.22.3, 24 before 24.11.1 and 25.0.
 */
import { register } from 'tsx/esm/api';

register();
await import('./analysis-worker.ts');
