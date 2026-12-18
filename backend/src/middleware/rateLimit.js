const rateLimit = require("express-rate-limit");

function createLoginRateLimiter(options = {}) {
  const windowMs = options.windowMs || 15 * 60 * 1000;
  const max = options.max || 5;

  return rateLimit({
    windowMs,
    max,
    skipSuccessfulRequests: true,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: "Too many failed sign-in attempts. Wait before trying again."
    }
  });
}

function createAuthChallengeRateLimiter(options = {}) {
  const windowMs = options.windowMs || 15 * 60 * 1000;
  const max = options.max || 25;

  return rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: "Too many verification attempts. Wait before trying again."
    }
  });
}

function createApiRateLimiter(options = {}) {
  const windowMs = options.windowMs || 60 * 1000;
  const max = options.max || 300;

  return rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: "Too many API requests from this client. Slow down and try again shortly."
    }
  });
}

module.exports = {
  createLoginRateLimiter,
  createAuthChallengeRateLimiter,
  createApiRateLimiter
};
