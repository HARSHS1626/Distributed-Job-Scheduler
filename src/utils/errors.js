// Application error with HTTP status + machine-readable code.
export class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}
export const notFound = (what) => new AppError(404, 'not_found', `${what} not found`);
export const badRequest = (msg, details) => new AppError(400, 'bad_request', msg, details);
export const unauthorized = (msg = 'authentication required') => new AppError(401, 'unauthorized', msg);
export const forbidden = (msg = 'forbidden') => new AppError(403, 'forbidden', msg);
export const conflict = (msg) => new AppError(409, 'conflict', msg);
