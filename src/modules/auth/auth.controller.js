const authService = require("./auth.service");
const { logActivity } = require("../../utils/activity");

exports.register = async (req, res) => {
  const result = await authService.register(req.body || {});
  logActivity(req, "auth.register", { user: result.user });
  res.json(result);
};

exports.login = async (req, res) => {
  try {
    const result = await authService.login(req.body || {});
    logActivity(req, "auth.login", { user: result.user });
    res.json(result);
  } catch (err) {
    if (err.status === 401) logActivity(req, "auth.login_failed", { user: null, email: String(req.body?.email || "").trim().toLowerCase() });
    throw err;
  }
};

exports.google = async (req, res) => {
  const result = await authService.loginWithGoogle(req.body || {});
  logActivity(req, "auth.google", { user: result.user });
  res.json(result);
};

exports.me = (req, res) => res.json({ user: authService.publicUser(req.user) });

exports.logout = async (req, res) => {
  await authService.logout(req.token);
  logActivity(req, "auth.logout");
  res.json({ ok: true });
};
