const reportService = require("./report.service");
const { logActivity } = require("../../utils/activity");

exports.list = async (req, res) => res.json(await reportService.list(req.user, { quizId: req.query.quizId }));

exports.getOne = async (req, res) => res.json(await reportService.getOne(req.params.id, req.user));

exports.end = async (req, res) => {
  const r = await reportService.end(req.params.id, req.user);
  if (r.wasRunning) logActivity(req, "game.end", { target: r.quizTitle, detail: { gameId: req.params.id } });
  res.json({ ok: true });
};

exports.remove = async (req, res) => {
  const r = await reportService.remove(req.params.id, req.user);
  logActivity(req, "report.delete", { target: r.quizTitle, detail: { gameId: req.params.id } });
  res.json({ ok: true });
};
