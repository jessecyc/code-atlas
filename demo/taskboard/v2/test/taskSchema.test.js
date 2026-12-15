/**
 * Unit tests for the zod validation schemas (no database needed).
 * Run with: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTaskSchema, updateTaskSchema } from '../server/validation/taskSchema.js';

test('createTaskSchema trims the title and fills in defaults', () => {
  const task = createTaskSchema.parse({ title: '  Buy milk  ' });
  assert.deepEqual(task, { title: 'Buy milk', notes: '', priority: 'normal' });
});

test('createTaskSchema rejects a blank title', () => {
  const result = createTaskSchema.safeParse({ title: '   ' });
  assert.equal(result.success, false);
  assert.equal(result.error.issues[0].message, 'Title is required');
});

test('createTaskSchema rejects a missing title', () => {
  const result = createTaskSchema.safeParse({});
  assert.equal(result.success, false);
  assert.deepEqual(result.error.issues[0].path, ['title']);
});

test('createTaskSchema rejects an unknown priority', () => {
  const result = createTaskSchema.safeParse({ title: 'Plan sprint', priority: 'urgent' });
  assert.equal(result.success, false);
  assert.deepEqual(result.error.issues[0].path, ['priority']);
});

test('updateTaskSchema accepts a completion toggle on its own', () => {
  assert.deepEqual(updateTaskSchema.parse({ completed: true }), { completed: true });
});

test('updateTaskSchema requires at least one known field', () => {
  assert.equal(updateTaskSchema.safeParse({}).success, false);
  assert.equal(updateTaskSchema.safeParse({ unknownField: 1 }).success, false);
});
