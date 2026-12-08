const quizService = require("./quiz.service");
const { canManage } = require("../../utils/permissions");
const { logActivity } = require("../../utils/activity");

exports.listMine = async (req, res) => res.json(await quizService.listMine(req.user));

exports.listLibrary = async (req, res) => res.json(await quizService.listLibrary(req.query));

exports.getOne = async (req, res) => {
  const quiz = await quizService.findVisible(req.params.id, req.user);
  // findVisible only returns quizzes the user owns or that were shared with them
  res.json({ ...quiz, canEdit: true, isOwner: canManage(req.user, quiz.ownerId) });
};

exports.create = async (req, res) => {
  const quiz = await quizService.create(req.user, req.body);
  logActivity(req, "quiz.create", { target: quiz.title, detail: { quizId: quiz.id } });
  res.json(quiz);
};

exports.update = async (req, res) => {
  const quiz = await quizService.update(req.params.id, req.user, req.body);
  logActivity(req, "quiz.update", { target: quiz.title, detail: { quizId: quiz.id, questions: quiz.questions.length } });
  res.json(quiz);
};

exports.remove = async (req, res) => {
  const quiz = await quizService.remove(req.params.id, req.user);
  logActivity(req, "quiz.delete", { target: quiz.title, detail: { quizId: req.params.id } });
  res.json({ ok: true });
};

exports.listCollaborators = async (req, res) => res.json(await quizService.listCollaborators(req.params.id, req.user));

exports.addCollaborator = async (req, res) => {
  const people = await quizService.addCollaborator(req.params.id, req.user, req.body?.email);
  logActivity(req, "quiz.share", { target: String(req.body?.email || "").trim().toLowerCase(), detail: { quizId: req.params.id } });
  res.json(people);
};

exports.removeCollaborator = async (req, res) => {
  await quizService.removeCollaborator(req.params.id, req.user, req.params.userId);
  const self = req.params.userId === req.user.id;
  logActivity(req, self ? "quiz.leave" : "quiz.unshare", { detail: { quizId: req.params.id, userId: req.params.userId } });
  res.json({ ok: true });
};

exports.duplicate = async (req, res) => {
  const copy = await quizService.duplicate(req.params.id, req.user);
  logActivity(req, "quiz.duplicate", { target: copy.title, detail: { quizId: copy.id, from: req.params.id } });
  res.json(copy);
};
