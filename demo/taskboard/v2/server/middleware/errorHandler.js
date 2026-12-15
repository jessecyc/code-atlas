/**
 * Last-resort error handling for the Express app.
 */

/** JSON 404 for API paths that no route matched. */
export function notFoundHandler(req, res) {
  res.status(404).json({ error: `No route for ${req.method} ${req.originalUrl}` });
}

/**
 * Error-handling middleware (four arguments). Anything a route passes to next(err),
 * or throws, ends up here. Clients get a short JSON message - never a stack trace.
 */
export function errorHandler(err, req, res, next) {
  if (res.headersSent) {
    return next(err);
  }
  // express.json() rejects malformed request bodies with this error type.
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Request body is not valid JSON' });
  }
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
}
