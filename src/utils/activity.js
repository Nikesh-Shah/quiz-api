const { prisma } = require("../config/db");

/**
 * Records an entry in the activity log (super admin dashboard). Never throws and never
 * delays the request: a logging failure must not break the action being logged.
 */
function logActivity(req, action, { user = req?.user, email, target = "", detail } = {}) {
  prisma.activityLog
    .create({
      data: {
        action,
        userId: user?.id ?? null,
        userEmail: String(user?.email ?? email ?? "").slice(0, 200),
        userName: String(user?.name ?? "").slice(0, 60),
        target: String(target ?? "").slice(0, 200),
        ip: String(req?.ip ?? "").slice(0, 64),
        detail: detail ?? undefined,
      },
    })
    .catch((err) => console.error("Activity log failed:", err.message));
}

module.exports = { logActivity };
