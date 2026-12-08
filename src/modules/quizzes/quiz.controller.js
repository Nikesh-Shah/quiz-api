const quizService = require("./quiz.service");
const { canManage } = require("../../utils/permissions");

exports.listMine = async (req, res) => res.json(await quizService.listMine(req.user));

exports.listLibrary = async (req, res) => res.json(await quizService.listLibrary(req.query));

exports.getOne = async (req, res) => {
  const quiz = await quizService.findVisible(req.params.id, req.user);
  // findVisible only returns quizzes the user owns or that were shared with them
  res.json({ ...quiz, canEdit: true, isOwner: canManage(req.user, quiz.ownerId) });
};

exports.create = async (req, res) => res.json(await quizService.create(req.user, req.body));

exports.update = async (req, res) => res.json(await quizService.update(req.params.id, req.user, req.body));

exports.remove = async (req, res) => {
  await quizService.remove(req.params.id, req.user);
  res.json({ ok: true });
};

exports.listCollaborators = async (req, res) => res.json(await quizService.listCollaborators(req.params.id, req.user));

exports.addCollaborator = async (req, res) =>
  res.json(await quizService.addCollaborator(req.params.id, req.user, req.body?.email));

exports.removeCollaborator = async (req, res) => {
  await quizService.removeCollaborator(req.params.id, req.user, req.params.userId);
  res.json({ ok: true });
};

exports.duplicate = async (req, res) => res.json(await quizService.duplicate(req.params.id, req.user));
