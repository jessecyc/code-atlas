/**
 * Data access for tasks (repository pattern).
 *
 * All SQL for the tasks and activity tables lives in this file; the rest of the
 * server works with plain task objects. Statements are prepared once and reused,
 * and values are always bound as parameters - never concatenated into SQL -
 * which also prevents SQL injection.
 */
import { db } from './database.js';

const TASK_COLUMNS = 'id, title, notes, priority, completed, created_at, updated_at';

const statements = {
  listAll: db.prepare(
    `SELECT ${TASK_COLUMNS} FROM tasks ORDER BY completed ASC, created_at DESC, id DESC`,
  ),
  findById: db.prepare(`SELECT ${TASK_COLUMNS} FROM tasks WHERE id = ?`),
  insertTask: db.prepare(
    'INSERT INTO tasks (title, notes, priority) VALUES (@title, @notes, @priority)',
  ),
  updateTask: db.prepare(
    `UPDATE tasks
        SET title = @title, notes = @notes, priority = @priority,
            completed = @completed, updated_at = datetime('now')
      WHERE id = @id`,
  ),
  deleteTask: db.prepare('DELETE FROM tasks WHERE id = ?'),
  insertActivity: db.prepare('INSERT INTO activity (task_id, action) VALUES (?, ?)'),
  countByStatus: db.prepare(
    'SELECT COUNT(*) AS total, COALESCE(SUM(completed), 0) AS completed FROM tasks',
  ),
};

/** Converts a database row (snake_case columns, 0/1 flag) into the shape the API returns. */
function toTask(row) {
  if (!row) return null;
  return {
    id: row.id,
    title: row.title,
    notes: row.notes,
    priority: row.priority,
    completed: row.completed === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listTasks() {
  return statements.listAll.all().map(toTask);
}

export function findTaskById(id) {
  return toTask(statements.findById.get(id));
}

// db.transaction() wraps a function so it runs between BEGIN and COMMIT, and is
// rolled back automatically if it throws. The task row and its "created"
// activity row are therefore written together or not at all.
const insertTaskWithActivity = db.transaction((task) => {
  const { lastInsertRowid } = statements.insertTask.run(task);
  statements.insertActivity.run(lastInsertRowid, 'created');
  return lastInsertRowid;
});

/** Inserts a task plus its "created" activity entry in one transaction. */
export function createTask({ title, notes, priority }) {
  const id = insertTaskWithActivity({ title, notes, priority });
  return findTaskById(id);
}

const updateTaskWithActivity = db.transaction((task, action) => {
  statements.updateTask.run({
    id: task.id,
    title: task.title,
    notes: task.notes,
    priority: task.priority,
    completed: task.completed ? 1 : 0,
  });
  statements.insertActivity.run(task.id, action);
});

/** Saves the whole task and records what kind of change happened, in one transaction. */
export function updateTask(task, action) {
  updateTaskWithActivity(task, action);
  return findTaskById(task.id);
}

/** Deletes a task; its activity rows go too (ON DELETE CASCADE in db/schema.sql). */
export function deleteTask(id) {
  return statements.deleteTask.run(id).changes > 0;
}

/** Counts tasks with one aggregate query: { total, completed, open }. */
export function countTasks() {
  const { total, completed } = statements.countByStatus.get();
  return { total, completed, open: total - completed };
}
