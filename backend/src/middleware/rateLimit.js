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

module.exports = {
  createLoginRateLimiter
};
