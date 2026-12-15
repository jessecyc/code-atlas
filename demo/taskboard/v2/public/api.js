/**
 * Small client for the TaskBoard REST API (/api/tasks), built on fetch().
 *
 * Each function resolves with parsed data or throws ApiError, which carries the
 * HTTP status and any validation details returned by the server (400 responses).
 */
export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error ?? `Request failed with status ${status}`);
    this.name = 'ApiError';
    this.status = status;
    this.details = Array.isArray(body?.details) ? body.details : [];
  }
}

const JSON_HEADERS = { 'Content-Type': 'application/json' };

/** Parses a fetch Response: returns the JSON body on success, throws ApiError otherwise. */
async function readResponse(response) {
  // 204 No Content has no body to parse.
  const body = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) {
    throw new ApiError(response.status, body);
  }
  return body;
}

/** GET /api/tasks */
export async function listTasks() {
  const response = await fetch('/api/tasks');
  const body = await readResponse(response);
  return body.tasks;
}

/** GET /api/tasks/stats */
export async function getStats() {
  const response = await fetch('/api/tasks/stats');
  return readResponse(response);
}

/** POST /api/tasks */
export async function createTask(task) {
  const response = await fetch('/api/tasks', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify(task),
  });
  const body = await readResponse(response);
  return body.task;
}

/** PATCH /api/tasks/:id */
export async function updateTask(id, changes) {
  const response = await fetch(`/api/tasks/${id}`, {
    method: 'PATCH',
    headers: JSON_HEADERS,
    body: JSON.stringify(changes),
  });
  const body = await readResponse(response);
  return body.task;
}

/** DELETE /api/tasks/:id */
export async function deleteTask(id) {
  const response = await fetch(`/api/tasks/${id}`, { method: 'DELETE' });
  await readResponse(response);
}
