/**
 * Business logic for tasks.
 *
 * Validates input, decides which activity entry a change produces, and
 * delegates persistence to the repository. This layer knows nothing about
 * HTTP; routes call it and translate its results into responses.
 */
import * as taskRepository from '../db/taskRepository.js';
import { createTaskSchema, updateTaskSchema, formatIssues } from '../validation/taskSchema.js';
import { ValidationError } from '../errors.js';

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

/** All tasks, open tasks first, newest first within each group. */
export function listTasks() {
  return taskRepository.listTasks();
}

/** Validates and stores a new task. Returns the stored task (with id and timestamps). */
export function createTask(input) {
  const data = parseOrThrow(createTaskSchema, input);
  return taskRepository.createTask(data);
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
  return taskRepository.updateTask({ ...existing, ...changes }, action);
}

/** Deletes a task. Returns false when no task has that id. */
export function deleteTask(id) {
  return taskRepository.deleteTask(parseId(id));
}
