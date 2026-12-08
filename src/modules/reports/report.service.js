const { prisma } = require("../../config/db");
const HttpError = require("../../utils/httpError");
const engine = require("../games/game.engine");
const { isSuperAdmin } = require("../../utils/permissions");

/** Reports a user may see: their own, or all of them for a super admin. */
const scope = (user) => (isSuperAdmin(user) ? {} : { hostId: user.id });

const ms = (d) => (d ? d.getTime() : null);

/** All reports the user may see, or only the games played from one quiz when quizId is given. */
async function list(user, { quizId } = {}) {
  if (quizId && !/^[0-9a-f-]{36}$/i.test(String(quizId))) return [];
  const rows = await prisma.game.findMany({
    where: { ...scope(user), ...(quizId ? { quizId: String(quizId) } : {}) },
    orderBy: { createdAt: "desc" },
    include: { players: { where: { kicked: false }, select: { answers: { select: { correct: true } } } } },
  });
  return rows.map((g) => {
    const graded = g.players.flatMap((p) => p.answers).filter((a) => a.correct !== null);
    const correct = graded.filter((a) => a.correct).length;
    return {
      id: g.id,
      code: g.code,
      quizId: g.quizId,
      quizTitle: g.quizTitle,
      section: g.section,
      mode: g.mode,
      status: g.status,
      createdAt: ms(g.createdAt),
      endedAt: ms(g.endedAt),
      playerCount: g.players.length,
      accuracy: graded.length ? Math.round((correct / graded.length) * 100) : null,
    };
  });
}

async function findOwned(id, user, include) {
  const g = await prisma.game.findFirst({ where: { id, ...scope(user) }, include }).catch(() => null);
  if (!g) throw new HttpError(404, "Report not found");
  return g;
}

async function getOne(id, user) {
  const g = await findOwned(id, user, {
    players: { where: { kicked: false }, orderBy: { joinedAt: "asc" }, include: { answers: true } },
  });
  return {
    id: g.id,
    code: g.code,
    quizId: g.quizId,
    quizTitle: g.quizTitle,
    section: g.section,
    mode: g.mode,
    status: g.status,
    createdAt: ms(g.createdAt),
    endedAt: ms(g.endedAt),
    questions: g.questions,
    players: g.players.map((p) => ({
      id: p.id,
      name: p.name,
      avatar: p.avatar,
      score: p.score,
      bestStreak: p.bestStreak,
      finished: p.finished,
      alerts: Array.isArray(p.alerts) ? p.alerts : [],
      answers: Object.fromEntries(
        p.answers.map((a) => [
          a.questionId,
          { response: a.response ?? null, correct: a.correct, points: a.points, timeMs: a.timeMs },
        ]),
      ),
    })),
  };
}

/** The running game behind a report, if it is still in memory. */
function liveGame(g) {
  const game = engine.games.get(g.code);
  return game && game.id === g.id ? game : null;
}

async function end(id, user) {
  const g = await findOwned(id, user);
  const wasRunning = g.status !== "ended";
  const game = liveGame(g);
  if (game && game.status !== "ended") await engine.endGame(game);
  else if (g.status !== "ended") {
    await prisma.game.update({ where: { id }, data: { status: "ended", endedAt: new Date(), endsAt: null } });
  }
  return { quizTitle: g.quizTitle, wasRunning };
}

async function remove(id, user) {
  const g = await findOwned(id, user);
  const game = liveGame(g);
  if (game) {
    if (game.status !== "ended") await engine.endGame(game);
    engine.games.delete(g.code);
  }
  await prisma.game.delete({ where: { id } });
  return { quizTitle: g.quizTitle };
}

module.exports = { list, getOne, end, remove };
