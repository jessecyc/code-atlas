/**
 * TaskBoard browser UI.
 *
 * Keeps the current task list in memory, renders it into #task-list, and wires
 * DOM events to the REST API through api.js:
 *   submit #task-form            -> api.createTask (POST /api/tasks)
 *   change on a task checkbox    -> api.updateTask (PATCH /api/tasks/:id)
 *   click on a "Delete" button   -> api.deleteTask (DELETE /api/tasks/:id)
 * After every change the counts in #task-stats are refreshed (GET /api/tasks/stats).
 */
import * as api from './api.js';

/** Tasks as last returned by the server. */
let tasks = [];

const form = document.querySelector('#task-form');
const titleInput = document.querySelector('#task-title');
const priorityInput = document.querySelector('#task-priority');
const list = document.querySelector('#task-list');
const emptyState = document.querySelector('#empty-state');
const errorBox = document.querySelector('#form-error');
const statsLine = document.querySelector('#task-stats');

document.addEventListener('DOMContentLoaded', () => {
  form.addEventListener('submit', handleSubmit);
  // Event delegation: one listener on the list handles every task row.
  list.addEventListener('change', handleToggle);
  list.addEventListener('click', handleDelete);
  loadTasks();
});

async function loadTasks() {
  try {
    tasks = await api.listTasks();
    render();
  } catch (err) {
    showError(`Could not load tasks: ${err.message}`);
  }
}

async function handleSubmit(event) {
  event.preventDefault();
  clearError();
  try {
    const task = await api.createTask({
      title: titleInput.value,
      priority: priorityInput.value,
    });
    tasks = [task, ...tasks];
    form.reset();
    render();
  } catch (err) {
    // A 400 from the server carries field messages such as "Title is required".
    showError(describeError(err));
  }
}

async function handleToggle(event) {
  const checkbox = event.target;
  if (!checkbox.matches('input[type="checkbox"][data-id]')) return;
  const id = Number(checkbox.dataset.id);
  clearError();
  try {
    const updated = await api.updateTask(id, { completed: checkbox.checked });
    tasks = tasks.map((task) => (task.id === id ? updated : task));
    render();
  } catch (err) {
    checkbox.checked = !checkbox.checked; // undo the change the browser already showed
    showError(describeError(err));
  }
}

async function handleDelete(event) {
  const button = event.target.closest('button[data-action="delete"]');
  if (!button) return;
  const id = Number(button.dataset.id);
  clearError();
  try {
    await api.deleteTask(id);
    tasks = tasks.filter((task) => task.id !== id);
    render();
  } catch (err) {
    showError(describeError(err));
  }
}

/** Shows "3 open - 2 done". A failure here is not worth an error message, so it is only logged. */
async function refreshStats() {
  try {
    const stats = await api.getStats();
    statsLine.textContent = `${stats.open} open - ${stats.completed} done`;
  } catch (err) {
    console.warn('Could not load task stats', err);
  }
}

/** Rebuilds the list. Uses textContent (never innerHTML) so task titles cannot inject markup. */
function render() {
  list.replaceChildren(...tasks.map(renderTask));
  emptyState.hidden = tasks.length > 0;
  refreshStats();
}

function renderTask(task) {
  const item = document.createElement('li');
  item.className = `task priority-${task.priority}${task.completed ? ' done' : ''}`;

  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.checked = task.completed;
  checkbox.dataset.id = String(task.id);
  checkbox.setAttribute('aria-label', `Mark "${task.title}" as done`);

  const title = document.createElement('span');
  title.className = 'title';
  title.textContent = task.title;

  const remove = document.createElement('button');
  remove.type = 'button';
  remove.dataset.action = 'delete';
  remove.dataset.id = String(task.id);
  remove.textContent = 'Delete';

  item.append(checkbox, title, remove);
  return item;
}

/** Prefers the per-field messages of a 400 response over the generic error text. */
function describeError(err) {
  if (err instanceof api.ApiError && err.details.length > 0) {
    return err.details.map((detail) => detail.message).join(' - ');
  }
  return err.message;
}

function showError(message) {
  errorBox.textContent = message;
  errorBox.hidden = false;
}

function clearError() {
  errorBox.textContent = '';
  errorBox.hidden = true;
}
