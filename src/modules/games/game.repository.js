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

// What was last written, so each save only sends rows that actually changed.
const savedGame = new Map(); // gameId -> JSON of the game row
const savedPlayers = new Map(); // playerId -> JSON of the player row
const savedAnswers = new Map(); // playerId -> Set of questionIds already inserted

async function writeGame(g) {
  // Questions never change after insertGame, so they are not rewritten.
  const { questions: _q, ...row } = gameRow(g);
  const gameJson = JSON.stringify(row);
  const gameChanged = savedGame.get(g.id) !== gameJson;

  const players = [];
  const answers = [];
  for (const p of g.players) {
    const data = playerRow(p);
    const json = JSON.stringify(data);
    if (savedPlayers.get(p.id) !== json) players.push({ p, data, json });
    const done = savedAnswers.get(p.id);
    for (const [questionId, a] of Object.entries(p.answers)) {
      if (done?.has(questionId)) continue;
      answers.push({
        playerId: p.id,
        questionId,
        response: a.response ?? undefined,
        correct: a.correct,
        points: a.points,
        timeMs: a.timeMs,
        earned: a.earned ?? null,
      });
    }
  }
  if (!gameChanged && !players.length && !answers.length) return;

  await prisma.$transaction([
    ...(gameChanged ? [prisma.game.update({ where: { id: g.id }, data: row })] : []),
    ...players.map(({ p, data }) =>
      prisma.player.upsert({
        where: { id: p.id },
        create: { id: p.id, gameId: g.id, joinedAt: toDate(p.joinedAt), ...data },
        update: data,
      }),
    ),
    // answers never change once given, so only new ones are inserted
    ...(answers.length ? [prisma.answer.createMany({ data: answers, skipDuplicates: true })] : []),
  ]);

  savedGame.set(g.id, gameJson);
  for (const { p, json } of players) savedPlayers.set(p.id, json);
  for (const a of answers) {
    if (!savedAnswers.has(a.playerId)) savedAnswers.set(a.playerId, new Set());
    savedAnswers.get(a.playerId).add(a.questionId);
  }
  if (g.status === "ended") forget(g);
}

/** Drop the change-tracking for a finished game. */
function forget(g) {
  savedGame.delete(g.id);
  for (const p of g.players) {
    savedPlayers.delete(p.id);
    savedAnswers.delete(p.id);
  }
}

// One write at a time per game, coalescing bursts of changes.
const pending = new Map(); // gameId -> { timer, running, again }

function saveGame(g, { now = false } = {}) {
  let s = pending.get(g.id);
  if (!s) pending.set(g.id, (s = { timer: null, running: null, again: false }));
  const run = () => {
    clearTimeout(s.timer);
    s.timer = null;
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
        } else if (!s.timer) pending.delete(g.id);
      });
    return s.running;
  };
  if (now) return run();
  // Keep an already-scheduled save: resetting it on every change would delay it forever in a busy game.
  if (!s.timer) s.timer = setTimeout(run, 1000);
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
