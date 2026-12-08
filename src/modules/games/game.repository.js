const { prisma } = require("../../config/db");

/*
 * Live games run in memory (fast, real-time). This file mirrors that state
 * into Postgres so reports survive and student-paced games resume after a restart.
 * In memory, times are millisecond numbers; in the database they are DateTime.
 */

const toDate = (ms) => (ms ? new Date(ms) : null);
const toMs = (d) => (d ? d.getTime() : null);

function gameRow(g) {
  return {
    code: g.code,
    quizTitle: g.quizTitle,
    mode: g.mode,
    status: g.status,
    settings: g.settings,
    questions: g.questions,
    current: g.current,
    qStartedAt: toDate(g.qStartedAt),
    endsAt: toDate(g.endsAt),
    endedAt: toDate(g.endedAt),
  };
}

function playerRow(p) {
  return {
    name: p.name,
    avatar: p.avatar,
    score: p.score,
    streak: p.streak,
    bestStreak: p.bestStreak,
    index: p.index,
    finished: p.finished,
    kicked: p.kicked,
    powerups: p.powerups,
    activePowerup: p.active,
    hidden: p.hidden,
    alerts: p.alerts || [],
    qIndex: p.qIndex,
    qStartedAt: toDate(p.qStartedAt),
    qEndsAt: toDate(p.qEndsAt),
  };
}

async function insertGame(g) {
  await prisma.game.create({
    data: { id: g.id, quizId: g.quizId, hostId: g.hostId, section: g.section || "", createdAt: toDate(g.createdAt), ...gameRow(g) },
  });
}

async function writeGame(g) {
  const answers = g.players.flatMap((p) =>
    Object.entries(p.answers).map(([questionId, a]) => ({
      playerId: p.id,
      questionId,
      response: a.response ?? undefined,
      correct: a.correct,
      points: a.points,
      timeMs: a.timeMs,
      earned: a.earned ?? null,
    })),
  );
  await prisma.$transaction([
    prisma.game.update({ where: { id: g.id }, data: gameRow(g) }),
    ...g.players.map((p) =>
      prisma.player.upsert({
        where: { id: p.id },
        create: { id: p.id, gameId: g.id, joinedAt: toDate(p.joinedAt), ...playerRow(p) },
        update: playerRow(p),
      }),
    ),
    // answers never change once given, so only new ones are inserted
    prisma.answer.createMany({ data: answers, skipDuplicates: true }),
  ]);
}

// One write at a time per game, coalescing bursts of changes.
const pending = new Map(); // gameId -> { timer, running, again }

function saveGame(g, { now = false } = {}) {
  let s = pending.get(g.id);
  if (!s) pending.set(g.id, (s = { timer: null, running: null, again: false }));
  clearTimeout(s.timer);
  const run = () => {
    if (s.running) {
      s.again = true;
      return s.running;
    }
    s.running = writeGame(g)
      .catch((err) => console.error(`Saving game ${g.code} failed:`, err.message))
      .finally(() => {
        s.running = null;
        if (s.again) {
          s.again = false;
          run();
        } else pending.delete(g.id);
      });
    return s.running;
  };
  if (now) return run();
  s.timer = setTimeout(run, 300);
}

/** Unfinished games, rebuilt into their in-memory shape. */
async function loadUnfinished() {
  const rows = await prisma.game.findMany({
    where: { status: { not: "ended" } },
    include: { players: { include: { answers: true } } },
  });
  return rows.map((r) => ({
    id: r.id,
    code: r.code,
    quizId: r.quizId,
    quizTitle: r.quizTitle,
    section: r.section,
    hostId: r.hostId,
    mode: r.mode,
    status: r.status,
    settings: r.settings,
    questions: r.questions,
    current: r.current,
    qStartedAt: toMs(r.qStartedAt),
    endsAt: toMs(r.endsAt),
    createdAt: toMs(r.createdAt),
    endedAt: toMs(r.endedAt),
    players: r.players.map((p) => ({
      id: p.id,
      name: p.name,
      avatar: p.avatar,
      score: p.score,
      streak: p.streak,
      bestStreak: p.bestStreak,
      answers: Object.fromEntries(
        p.answers.map((a) => [
          a.questionId,
          { response: a.response ?? null, correct: a.correct, points: a.points, timeMs: a.timeMs, earned: a.earned },
        ]),
      ),
      powerups: p.powerups,
      active: p.activePowerup,
      hidden: p.hidden,
      alerts: Array.isArray(p.alerts) ? p.alerts : [],
      index: p.index,
      qIndex: p.qIndex,
      qStartedAt: toMs(p.qStartedAt),
      qEndsAt: toMs(p.qEndsAt),
      finished: p.finished,
      kicked: p.kicked,
      connected: false,
      joinedAt: toMs(p.joinedAt),
    })),
  }));
}

module.exports = { insertGame, saveGame, loadUnfinished };
