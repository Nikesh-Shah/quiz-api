const HttpError = require("../utils/httpError");
const { userFromToken } = require("../modules/auth/auth.service");

const readToken = (req) => (req.headers.authorization || "").replace(/^Bearer /, "");

/** Rejects the request unless it carries a valid token. */
async function requireAuth(req, _res, next) {
  const token = readToken(req);
  const user = await userFromToken(token);
  if (!user) throw new HttpError(401, "Please log in");
  req.user = user;
  req.token = token;
  next();
}

/** Sets req.user when a valid token is present, otherwise null. */
async function optionalAuth(req, _res, next) {
  req.user = await userFromToken(readToken(req));
  next();
}

/** Use after requireAuth: allows only the listed roles (super admin always passes). */
const requireRole =
  (...roles) =>
  (req, _res, next) => {
    if (req.user.role !== "SUPER_ADMIN" && !roles.includes(req.user.role)) {
      throw new HttpError(403, "You don't have permission to do that");
    }
    next();
  };

module.exports = { requireAuth, optionalAuth, requireRole };
