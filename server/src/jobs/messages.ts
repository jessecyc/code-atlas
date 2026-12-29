/** What the thread that reads projects and the server say to each other (analysis-worker.ts, analysis-thread.ts). */
import type { JobProgress, JobStage } from '@codeatlas/shared';
import type { AnalysisPiece } from '../db/analysis-parts.js';
import { ImportError } from '../import/index.js';
import type { AnalysisOutcome, AnalysisTask, FileText } from './analysis-task.js';
import type { SourceInfo } from './read-source.js';

/** what the thread starts with */
export interface ThreadInput {
  task: AnalysisTask;
  dbFile: string;
}

export type FromThread =
  | { type: 'report'; stage: JobStage; message: string; progress?: JobProgress | null }
  | { type: 'source'; info: SourceInfo }
  /** both are answered with "saved", so that only one batch is under way and other requests come in between */
  | { type: 'files'; files: FileText[] }
  | { type: 'piece'; piece: AnalysisPiece }
  | { type: 'done'; outcome: AnalysisOutcome }
  | { type: 'failed'; error: PlainError };

export type ToThread = { type: 'saved' } | { type: 'stop' };

/** An error as plain data: classes do not survive the way between threads. */
export interface PlainError {
  message: string;
  /** set for problems that come with advice */
  advice?: { code: string; recovery?: string; status: number };
  /** what went wrong underneath, for the log only */
  cause?: string;
}

const SMALLER = 'Choose one folder of it, or leave out large folders with the list of files to skip, and try again.';

/**
 * The project needs more memory than there is. `memory`: what reading one project may use and what the computer has,
 * when that was the limit that was reached (CODEATLAS_ANALYSIS_MEMORY can raise it).
 */
export function tooLarge(memory?: { mb: number; totalMb: number }): ImportError {
  return new ImportError('project_too_large', 'This project is too large to read in one go.', memory ? `${SMALLER} ${moreMemory(memory)}` : SMALLER, 413);
}

const gb = (mb: number) => `${Math.round((mb / 1024) * 10) / 10} GB`;

function moreMemory({ mb, totalMb }: { mb: number; totalMb: number }): string {
  const suggested = Math.min(Math.ceil((2 * mb) / 1024), Math.floor(totalMb / 1024));
  if (suggested * 1024 <= mb) return `Reading one project may already use ${gb(mb)}, which is all the memory this computer has to give.`;
  return (
    `Or let CodeAtlas use more memory for it: it may use ${gb(mb)} now. Set CODEATLAS_ANALYSIS_MEMORY=${suggested}GB in the .env file of CodeAtlas ` +
    `(.env.example lists it), start CodeAtlas again and read the project once more. This computer has ${gb(totalMb)}.`
  );
}

/** How the engine says that something did not fit. */
const OUT_OF_SPACE = /invalid (?:string|array|typed array) length|array buffer allocation failed|maximum size exceeded|out of memory/i;

export function toPlainError(err: unknown): PlainError {
  const known = err instanceof RangeError && OUT_OF_SPACE.test(err.message) ? tooLarge() : err;
  const message = known instanceof Error ? known.message : String(known);
  const cause = known instanceof Error && known.cause instanceof Error ? { cause: known.cause.message.slice(0, 200) } : {};
  return known instanceof ImportError ? { message, advice: { code: known.code, recovery: known.recovery, status: known.status }, ...cause } : { message, ...cause };
}

export function fromPlainError({ message, advice, cause }: PlainError): Error {
  const error = advice ? new ImportError(advice.code, message, advice.recovery, advice.status) : new Error(message);
  if (cause) error.cause = new Error(cause);
  return error;
}
