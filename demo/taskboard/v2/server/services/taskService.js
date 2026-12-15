/**
 * Business logic for tasks.
 *
 * Validates input, decides which activity entry a change produces, and
 * delegates persistence to the repository. This layer knows nothing about
 * HTTP; routes call it and translate its results into responses.
 *
 * Reads of the full task list go through an in-memory cache (server/cache);
 * every write invalidates it.
 */
import * as taskRepository from '../db/taskRepository.js';
import { taskCache } from '../cache/taskCache.js';
import { createTaskSchema, updateTaskSchema, formatIssues } from '../validation/taskSchema.js';
import { ValidationError } from '../errors.js';

/** Cache key for the result of listTasks(). */
const TASK_LIST_KEY = 'tasks:all';

/** Validates `input` against a zod schema; throws ValidationError on failure. */
function parseOrThrow(schema, input) {
  const result = schema.safeParse(input ?? {});
  if (!result.success) {
    throw new ValidationError('Invalid task data', formatIssues(result.error));
  }
  return result.data;
}

/** Route parameters arrive as strings; task ids must be positive integers. */
function parseId(id) {
  const taskId = Number(id);
  if (!Number.isInteger(taskId) || taskId <= 0) {
    throw new ValidationError(`Invalid task id: ${id}`);
  }
  return taskId;
}

/** Which activity to record for a change: completing and reopening are tracked separately. */
function describeChange(existing, changes) {
  if (changes.completed === true && !existing.completed) return 'completed';
  if (changes.completed === false && existing.completed) return 'reopened';
  return 'updated';
}

/** Drops the cached task list after any write. */
function invalidateTaskList() {
  taskCache.invalidate(TASK_LIST_KEY);
}

/**
 * All tasks, open tasks first, newest first within each group.
 * Read-through cache: served from memory while fresh, otherwise loaded from SQLite and cached.
 */
export function listTasks() {
  const cached = taskCache.get(TASK_LIST_KEY);
  if (cached) {
    return cached;
  }
  const tasks = taskRepository.listTasks();
  taskCache.set(TASK_LIST_KEY, tasks);
  return tasks;
}

/** Validates and stores a new task. Returns the stored task (with id and timestamps). */
export function createTask(input) {
  const data = parseOrThrow(createTaskSchema, input);
  const task = taskRepository.createTask(data);
  invalidateTaskList();
  return task;
}

/**
 * Applies a partial update. Returns the updated task, or null when no task has that id
 * (the route turns null into a 404).
 */
export function updateTask(id, input) {
  const taskId = parseId(id);
  const changes = parseOrThrow(updateTaskSchema, input);
  const existing = taskRepository.findTaskById(taskId);
  if (!existing) {
    return null;
  }
  const action = describeChange(existing, changes);
  const task = taskRepository.updateTask({ ...existing, ...changes }, action);
  invalidateTaskList();
  return task;
}

/** Deletes a task. Returns false when no task has that id. */
export function deleteTask(id) {
  const deleted = taskRepository.deleteTask(parseId(id));
  if (deleted) {
    invalidateTaskList();
  }
  return deleted;
}

/** Task counts (always read from the database) plus cache hit/miss counters. */
export function getStats() {
  return { ...taskRepository.countTasks(), cache: taskCache.stats() };
}
