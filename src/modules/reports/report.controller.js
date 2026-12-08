const reportService = require("./report.service");

exports.list = async (req, res) => res.json(await reportService.list(req.user, { quizId: req.query.quizId }));

exports.getOne = async (req, res) => res.json(await reportService.getOne(req.params.id, req.user));

exports.end = async (req, res) => {
  await reportService.end(req.params.id, req.user);
  res.json({ ok: true });
};

exports.remove = async (req, res) => {
  await reportService.remove(req.params.id, req.user);
  res.json({ ok: true });
};
