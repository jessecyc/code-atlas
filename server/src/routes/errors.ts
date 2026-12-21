/**
 * Uniform API errors: every failure is returned as ApiError JSON { error: { code, message, recovery } }.
 * Internal error details are never sent to the client; logs carry only codes and short messages
 * (never request bodies, source contents, prompts or secrets).
 */
import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ApiError } from '@codeatlas/shared';
import { z } from 'zod';
import { ImportError } from '../import/index.js';

export class ApiHttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public recovery?: string,
    public details?: unknown,
  ) {
    super(message);
    this.name = 'ApiHttpError';
  }
}

export function notFound(what: string, recovery?: string): ApiHttpError {
  return new ApiHttpError(404, 'not_found', `${what} could not be found.`, recovery);
}

export function badRequest(message: string, recovery?: string, details?: unknown): ApiHttpError {
  return new ApiHttpError(400, 'invalid_request', message, recovery, details);
}

export function errorBody(code: string, message: string, recovery?: string, details?: unknown): ApiError {
  const e: ApiError = { error: { code, message } };
  if (recovery) e.error.recovery = recovery;
  if (details !== undefined) e.error.details = details;
  return e;
}

function formatZodIssues(err: z.ZodError, where: string): string {
  const parts = err.issues.slice(0, 5).map((i) => {
    const p = i.path.length ? i.path.join('.') : where;
    return `${p}: ${i.message}`;
  });
  return `Invalid ${where}: ${parts.join('; ')}`;
}

/** Validate untrusted input; throws a 400 ApiHttpError with a readable message. */
export function parse<T extends z.ZodType>(schema: T, data: unknown, where: 'body' | 'query' | 'params' | string = 'body'): z.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) {
    throw new ApiHttpError(
      400,
      'invalid_request',
      formatZodIssues(r.error, where),
      'Correct the highlighted fields and try again.',
      r.error.issues.slice(0, 20).map((i) => ({ path: i.path.map(String), message: i.message })),
    );
  }
  return r.data;
}

const MULTIPART_LIMIT_CODES = new Set([
  'FST_REQ_FILE_TOO_LARGE',
  'FST_FILES_LIMIT',
  'FST_PARTS_LIMIT',
  'FST_FIELDS_LIMIT',
]);

export function registerErrorHandling(app: FastifyInstance): void {
  app.setErrorHandler((err: FastifyError | Error, req: FastifyRequest, reply: FastifyReply) => {
    if (err instanceof ApiHttpError) {
      return reply.status(err.status).send(errorBody(err.code, err.message, err.recovery, err.details));
    }
    if (err instanceof ImportError) {
      const status = err.status >= 400 && err.status < 600 ? err.status : 400;
      return reply.status(status).send(errorBody(err.code || 'import_failed', err.message, err.recovery));
    }
    if (err instanceof z.ZodError) {
      return reply.status(400).send(errorBody('invalid_request', formatZodIssues(err, 'request'), 'Correct the request and try again.'));
    }
    const fe = err as FastifyError;
    const code = typeof fe.code === 'string' ? fe.code : '';
    if (MULTIPART_LIMIT_CODES.has(code)) {
      return reply
        .status(413)
        .send(
          errorBody(
            'upload_too_large',
            'The upload exceeds the allowed size or number of files.',
            'Exclude dependency folders (node_modules, .venv), build output and large data files, or upload a smaller ZIP archive.',
          ),
        );
    }
    if (code === 'FST_ERR_CTP_BODY_TOO_LARGE') {
      return reply.status(413).send(errorBody('body_too_large', 'The request body is too large.', 'Send a smaller request.'));
    }
    if (code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE' || code === 'FST_INVALID_MULTIPART_CONTENT_TYPE') {
      return reply
        .status(415)
        .send(errorBody('unsupported_media_type', 'Unsupported content type.', 'Send JSON (application/json) or multipart/form-data for uploads.'));
    }
    if (code === 'FST_ERR_CTP_EMPTY_JSON_BODY' || code === 'FST_ERR_CTP_INVALID_JSON_BODY' || err instanceof SyntaxError) {
      return reply.status(400).send(errorBody('invalid_json', 'The request body is not valid JSON.', 'Send a valid JSON body.'));
    }
    if (fe.statusCode && fe.statusCode >= 400 && fe.statusCode < 500) {
      return reply.status(fe.statusCode).send(errorBody(code ? code.toLowerCase() : 'bad_request', fe.message.slice(0, 300)));
    }
    req.log.error({ err: { name: err.name, code, message: String(err.message ?? '').slice(0, 200) }, route: req.routeOptions?.url }, 'unhandled error');
    return reply
      .status(500)
      .send(errorBody('internal_error', 'Something went wrong on the CodeAtlas server.', 'Try again. If the problem persists, check the server log for the error code.'));
  });
}
