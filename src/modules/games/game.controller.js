const HttpError = require("../../utils/httpError");
const quizService = require("../quizzes/quiz.service");
const { quizProblems } = require("../quizzes/quiz.logic");
const engine = require("./game.engine");
const { logActivity } = require("../../utils/activity");

const MODES = ["live", "classic", "homework"];
const SETTINGS = ["shuffleQuestions", "shuffleOptions", "showLeaderboard", "powerups", "memes"];

/** POST /api/quizzes/:id/games — start a game from a quiz. */
exports.create = async (req, res) => {
  const quiz = await quizService.findVisible(req.params.id, req.user);
  const problems = quizProblems(quiz);
  if (problems.length) throw new HttpError(400, problems[0], { problems });

  const mode = MODES.includes(req.body?.mode) ? req.body.mode : "live";
  const input = req.body?.settings || {};
  const settings = {};
  for (const k of SETTINGS) if (k in input) settings[k] = !!input[k];

  const section = String(req.body?.section ?? "").trim().replace(/\s+/g, " ").slice(0, 60);

  const game = await engine.createGame({ quiz, hostId: req.user.id, mode, settings, section });
  await quizService.countPlay(quiz.id);
  logActivity(req, "game.start", { target: quiz.title, detail: { gameId: game.id, code: game.code, mode, section } });
  res.json({ code: game.code, id: game.id });
};

/** GET /api/games/:code — check a join code. */
exports.getByCode = (req, res) => {
  const game = engine.games.get(req.params.code);
  if (!game || game.status === "ended") throw new HttpError(404, "No game found with that code");
  res.json({ code: game.code, quizTitle: game.quizTitle, mode: game.mode, status: game.status });
};
