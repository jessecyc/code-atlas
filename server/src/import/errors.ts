/**
 * Import errors carry a stable machine code, a user-facing message and an
 * actionable recovery hint (BRD FR-02: "Provide actionable recovery steps").
 *
 * Messages never include credentials (e.g. the GitHub token) and only include
 * repository-provided text after it has been sanitized with `safeLabel`.
 */
export class ImportError extends Error {
  constructor(
    public code: string,
    message: string,
    public recovery?: string,
    public status = 400,
  ) {
    super(message);
    this.name = 'ImportError';
  }
}

/** Thrown when the caller's AbortSignal fires (job canceled). */
export function canceledError(): ImportError {
  return new ImportError('canceled', 'The import was canceled.', 'Start the import again when ready.', 400);
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw canceledError();
}

/**
 * Make an untrusted string safe to embed in a warning/error message:
 * strips control characters and bounds the length. The result is still
 * untrusted *data* and must be rendered as text, never as markup.
 */
export function safeLabel(value: string, max = 160): string {
  // eslint-disable-next-line no-control-regex
  const cleaned = value.replace(/[\u0000-\u001f\u007f-\u009f]/g, '?');
  return cleaned.length > max ? `${cleaned.slice(0, max)}...` : cleaned;
}
