/**
 * Typed HTTP helpers. All server paths come from `api` in @codeatlas/shared.
 * Errors are thrown as ApiRequestError carrying the server's code/message/recovery.
 */
import type { ApiError } from '@codeatlas/shared';
import { useConnection } from './connection';
export { api, insightApi } from '@codeatlas/shared';

export const SERVER_AWAY = { code: 'server_unreachable', message: 'CodeAtlas is not running.', recovery: 'Start it again and this page will reconnect.' };

export class ApiRequestError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public recovery?: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

/** the server has no such route or thing */
export function isNotFound(e: unknown): boolean {
  return e instanceof ApiRequestError && e.status === 404;
}

/** fetch, with the browser's raw "Failed to fetch" turned into words, and the connection state kept up to date */
async function request(path: string, init: RequestInit): Promise<Response> {
  try {
    const res = await fetch(path, init);
    useConnection.getState().setOffline(false);
    return res;
  } catch (e) {
    if (init.signal?.aborted) throw e;
    useConnection.getState().setOffline(true);
    throw new ApiRequestError(0, SERVER_AWAY.code, SERVER_AWAY.message, SERVER_AWAY.recovery);
  }
}

async function handle<T>(res: Response): Promise<T> {
  if (res.ok) {
    if (res.status === 204) return undefined as T;
    const ct = res.headers.get('content-type') ?? '';
    if (ct.includes('application/json')) return (await res.json()) as T;
    return (await res.text()) as unknown as T;
  }
  let body: ApiError | null = null;
  try {
    body = (await res.json()) as ApiError;
  } catch {
    /* non-JSON error */
  }
  throw new ApiRequestError(
    res.status,
    body?.error?.code ?? `http_${res.status}`,
    body?.error?.message ?? (res.statusText || 'The request failed.'),
    body?.error?.recovery,
    body?.error?.details,
  );
}

export async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  return handle<T>(await request(path, { signal, headers: { accept: 'application/json' } }));
}

export async function sendJson<T>(method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  return handle<T>(
    await request(path, {
      method,
      signal,
      headers: body === undefined ? { accept: 'application/json' } : { 'content-type': 'application/json', accept: 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
}

export const postJson = <T>(path: string, body?: unknown, signal?: AbortSignal) => sendJson<T>('POST', path, body ?? {}, signal);
export const putJson = <T>(path: string, body?: unknown) => sendJson<T>('PUT', path, body ?? {});
export const patchJson = <T>(path: string, body?: unknown) => sendJson<T>('PATCH', path, body ?? {});
export const deleteJson = <T>(path: string) => sendJson<T>('DELETE', path);

/** multipart upload with progress (XHR so we can report upload progress truthfully) */
export function upload<T>(path: string, form: FormData, onProgress?: (loaded: number, total: number) => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', path);
    xhr.setRequestHeader('accept', 'application/json');
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(e.loaded, e.total);
    };
    xhr.onload = () => {
      let body: unknown = null;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        /* ignore */
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(body as T);
      else {
        const e = (body as ApiError | null)?.error;
        reject(new ApiRequestError(xhr.status, e?.code ?? `http_${xhr.status}`, e?.message ?? 'The files could not be sent.', e?.recovery, e?.details));
      }
    };
    xhr.onerror = () => reject(new ApiRequestError(0, SERVER_AWAY.code, SERVER_AWAY.message, 'Start it again, then choose the files once more.'));
    xhr.send(form);
  });
}

export function errorMessage(e: unknown): { message: string; recovery?: string } {
  if (e instanceof ApiRequestError) return { message: e.message, recovery: e.recovery };
  if (e instanceof Error) return { message: e.message };
  return { message: String(e) };
}
