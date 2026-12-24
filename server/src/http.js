'use strict';

// status: HTTP status. code: optional machine-readable reason the front end can act on.
class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    if (code) this.code = code;
  }
}

// Wraps async/sync route handlers so thrown errors reach the error handler.
const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

module.exports = { HttpError, ah };
