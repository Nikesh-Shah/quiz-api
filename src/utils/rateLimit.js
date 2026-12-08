const HttpError = require("./httpError");

/**
 * Small in-memory rate limiter: at most `max` requests per `windowMs` from one IP.
 * Used on login/sign-up so passwords can't be guessed by brute force.
 */
function rateLimit({ windowMs, max, message = "Too many attempts. Please wait a few minutes and try again.", onLimit }) {
  const hits = new Map(); // ip -> { count, resetAt }
  setInterval(() => {
    const now = Date.now();
    for (const [ip, h] of hits) if (h.resetAt <= now) hits.delete(ip);
  }, windowMs).unref();

  return (req, _res, next) => {
    const now = Date.now();
    const ip = req.ip || req.socket.remoteAddress || "unknown";
    let h = hits.get(ip);
    if (!h || h.resetAt <= now) {
      h = { count: 0, resetAt: now + windowMs };
      hits.set(ip, h);
    }
    if (++h.count > max) {
      if (h.count === max + 1) onLimit?.(req); // report once per window, not on every blocked request
      throw new HttpError(429, message);
    }
    next();
  };
}

module.exports = rateLimit;
