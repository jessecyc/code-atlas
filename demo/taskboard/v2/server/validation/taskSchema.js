/**
 * Validation rules for task input, written with zod.
 *
 * The service layer checks every request body against these schemas before
 * anything is written to the database. Schemas also normalise input
 * (trimming whitespace, filling in defaults).
 */
import { z } from 'zod';

export const PRIORITIES = ['low', 'normal', 'high'];

const titleSchema = z
  .string({ error: 'Title is required' })
  .trim()
  .min(1, 'Title is required')
  .max(200, 'Title must be 200 characters or fewer');

const notesSchema = z.string({ error: 'Notes must be text' }).trim().max(2000, 'Notes must be 2000 characters or fewer');

const prioritySchema = z.enum(PRIORITIES, { error: `Priority must be one of: ${PRIORITIES.join(', ')}` });

/** Body of POST /api/tasks. Unknown fields are dropped. */
export const createTaskSchema = z.object({
  title: titleSchema,
  notes: notesSchema.default(''),
  priority: prioritySchema.default('normal'),
});

/** Body of PATCH /api/tasks/:id. Every field is optional, but at least one is required. */
export const updateTaskSchema = z
  .object({
    title: titleSchema.optional(),
    notes: notesSchema.optional(),
    priority: prioritySchema.optional(),
    completed: z.boolean({ error: 'completed must be true or false' }).optional(),
  })
  .refine((changes) => Object.keys(changes).length > 0, {
    error: 'Provide at least one field to update',
  });

/** Converts zod issues into a compact [{ field, message }] list for API clients. */
export function formatIssues(error) {
  return error.issues.map((issue) => ({
    field: issue.path.length > 0 ? issue.path.join('.') : 'body',
    message: issue.message,
  }));
}
