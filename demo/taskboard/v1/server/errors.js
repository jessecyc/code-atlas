/**
 * Error types shared by the service layer and the HTTP routes.
 */

/**
 * The client sent data that breaks a validation rule.
 * `details` is a list of { field, message } objects that the UI can display.
 */
export class ValidationError extends Error {
  constructor(message, details = []) {
    super(message);
    this.name = 'ValidationError';
    this.details = details;
  }
}
