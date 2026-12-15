/**
 * HTTP routes for /api/tasks (the router is mounted in server/index.js).
 *
 * Handlers only translate between HTTP and the service layer: they read the
 * request, call taskService, and choose the status code. Business rules and
 * validation live in server/services/taskService.js.
 */
import express from 'express';
import * as taskService from '../services/taskService.js';
import { ValidationError } from '../errors.js';

export const tasksRouter = express.Router();

/** GET /api/tasks - all tasks, open tasks first. */
tasksRouter.get('/', (req, res) => {
  const tasks = taskService.listTasks();
  res.json({ tasks });
});

/**
 * GET /api/tasks/stats - task counts and cache counters.
 * Registered before the '/:id' routes; only PATCH and DELETE use '/:id', so there is no clash either way.
 */
tasksRouter.get('/stats', (req, res) => {
  res.json(taskService.getStats());
});

/** POST /api/tasks - create a task from { title, notes?, priority? }. */
tasksRouter.post('/', (req, res, next) => {
  try {
    const task = taskService.createTask(req.body);
    res.status(201).json({ task });
  } catch (err) {
    handleServiceError(err, res, next);
  }
});

/** PATCH /api/tasks/:id - change fields, e.g. { completed: true }. */
tasksRouter.patch('/:id', (req, res, next) => {
  try {
    const task = taskService.updateTask(req.params.id, req.body);
    if (!task) {
      return res.status(404).json({ error: `Task ${req.params.id} not found` });
    }
    res.json({ task });
  } catch (err) {
    handleServiceError(err, res, next);
  }
});

/** DELETE /api/tasks/:id - delete a task (its activity rows are removed too). */
tasksRouter.delete('/:id', (req, res, next) => {
  try {
    const deleted = taskService.deleteTask(req.params.id);
    if (!deleted) {
      return res.status(404).json({ error: `Task ${req.params.id} not found` });
    }
    res.status(204).end();
  } catch (err) {
    handleServiceError(err, res, next);
  }
});

/**
 * Turns a validation failure into a 400 response with per-field details.
 * Any other error is passed on to the error-handling middleware (500).
 */
function handleServiceError(err, res, next) {
  if (err instanceof ValidationError) {
    return res.status(400).json({ error: err.message, details: err.details });
  }
  return next(err);
}
