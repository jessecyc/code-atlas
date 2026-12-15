/**
 * Tests for the task service against a real, throwaway in-memory SQLite database.
 * Run with: npm test
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// Must be set before the database module is loaded, hence the dynamic imports below.
process.env.DB_PATH = ':memory:';
const { db } = await import('../server/db/database.js');
const taskService = await import('../server/services/taskService.js');
const { ValidationError } = await import('../server/errors.js');
const { taskCache } = await import('../server/cache/taskCache.js');

function activityFor(taskId) {
  return db
    .prepare('SELECT action FROM activity WHERE task_id = ? ORDER BY id')
    .all(taskId)
    .map((row) => row.action);
}

beforeEach(() => {
  db.exec('DELETE FROM activity; DELETE FROM tasks;');
  taskCache.clear();
});

test('createTask stores a task with defaults and records a "created" activity', () => {
  const task = taskService.createTask({ title: '  Write report  ' });

  assert.equal(task.title, 'Write report');
  assert.equal(task.priority, 'normal');
  assert.equal(task.completed, false);
  assert.deepEqual(activityFor(task.id), ['created']);
});

test('createTask rejects an empty title and writes nothing', () => {
  assert.throws(() => taskService.createTask({ title: '   ' }), ValidationError);
  assert.equal(taskService.listTasks().length, 0);
});

test('updateTask marks a task completed and logs "completed"', () => {
  const task = taskService.createTask({ title: 'Ship v1' });
  const updated = taskService.updateTask(String(task.id), { completed: true });

  assert.equal(updated.completed, true);
  assert.deepEqual(activityFor(task.id), ['created', 'completed']);
});

test('updateTask returns null for an unknown id', () => {
  assert.equal(taskService.updateTask('9999', { completed: true }), null);
});

test('updateTask rejects a non-numeric id', () => {
  assert.throws(() => taskService.updateTask('abc', { completed: true }), ValidationError);
});

test('deleteTask removes the task and, through the foreign key cascade, its activity', () => {
  const task = taskService.createTask({ title: 'Temporary' });

  assert.equal(taskService.deleteTask(String(task.id)), true);
  assert.equal(taskService.listTasks().length, 0);
  assert.deepEqual(activityFor(task.id), []);
  assert.equal(taskService.deleteTask(String(task.id)), false);
});

test('listTasks returns open tasks before completed ones', () => {
  const first = taskService.createTask({ title: 'First' });
  taskService.createTask({ title: 'Second' });
  taskService.updateTask(String(first.id), { completed: true });

  const titles = taskService.listTasks().map((task) => task.title);
  assert.deepEqual(titles, ['Second', 'First']);
});

test('listTasks is served from the cache until a write invalidates it', () => {
  taskService.createTask({ title: 'Cached' });

  const first = taskService.listTasks(); // miss: loaded from SQLite
  const second = taskService.listTasks(); // hit: same array from memory
  assert.equal(second, first);
  assert.equal(taskCache.stats().hits, 1);

  taskService.createTask({ title: 'Invalidates' });
  const third = taskService.listTasks();
  assert.notEqual(third, first);
  assert.equal(third.length, 2);
});

test('getStats counts open and completed tasks', () => {
  const done = taskService.createTask({ title: 'Done' });
  taskService.createTask({ title: 'Open' });
  taskService.updateTask(String(done.id), { completed: true });

  const stats = taskService.getStats();
  assert.equal(stats.total, 2);
  assert.equal(stats.completed, 1);
  assert.equal(stats.open, 1);
  assert.equal(typeof stats.cache.hits, 'number');
});
