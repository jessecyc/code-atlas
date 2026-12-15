/**
 * TaskBoard server entry point.
 *
 * Builds the Express application - request logging, JSON body parsing, static
 * files for the browser UI, the /api/tasks router and error handling - and
 * starts listening on the configured port.
 */
import express from 'express';
import { config } from './config.js';
import { tasksRouter } from './routes/tasks.js';
import { requestLogger } from './middleware/requestLogger.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';

const app = express();

app.use(requestLogger);
app.use(express.json({ limit: '100kb' }));

// The browser UI is plain static files (no build step).
app.use(express.static(config.publicDir));

// REST API for tasks.
app.use('/api/tasks', tasksRouter);

// Unknown /api/* paths get a JSON 404 instead of Express's default HTML page.
app.use('/api', notFoundHandler);

// Registered last: Express recognises error handlers by their four arguments.
app.use(errorHandler);

app.listen(config.port, () => {
  console.log(`TaskBoard listening on http://localhost:${config.port}`);
});
