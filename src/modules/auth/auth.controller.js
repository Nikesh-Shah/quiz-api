const authService = require("./auth.service");

exports.register = async (req, res) => res.json(await authService.register(req.body || {}));

exports.login = async (req, res) => res.json(await authService.login(req.body || {}));

exports.google = async (req, res) => res.json(await authService.loginWithGoogle(req.body || {}));

exports.me = (req, res) => res.json({ user: authService.publicUser(req.user) });

exports.logout = async (req, res) => {
  await authService.logout(req.token);
  res.json({ ok: true });
};
