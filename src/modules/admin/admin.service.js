const { prisma } = require("../../config/db");
const HttpError = require("../../utils/httpError");
const engine = require("../games/game.engine");

const DAY = 24 * 60 * 60 * 1000;

/** Counts per day for the last `days` days (oldest first), from a list of dates. */
function perDay(dates, days, now = Date.now()) {
  const start = new Date(now - (days - 1) * DAY);
  start.setHours(0, 0, 0, 0);
  const buckets = Array.from({ length: days }, (_, i) => ({ day: new Date(start.getTime() + i * DAY).toISOString().slice(0, 10), count: 0 }));
  for (const d of dates) {
    const i = Math.floor((d.getTime() - start.getTime()) / DAY);
    if (i >= 0 && i < days) buckets[i].count++;
  }
  return { since: start, buckets };
}

async function overview({ days = 30 } = {}) {
  days = [7, 30, 90].includes(Number(days)) ? Number(days) : 30;
  const since = new Date(Date.now() - days * DAY);
  since.setHours(0, 0, 0, 0);

  const [
    users,
    superAdmins,
    quizzes,
    questions,
    games,
    players,
    graded,
    correct,
    newUsers,
    newGames,
    newPlayers,
    modes,
    topQuizzes,
    hostCounts,
    failedLogins,
    answers,
    signIns,
    subjects,
    qTypes,
    playersPerGame,
  ] = await Promise.all([
    prisma.user.count({ where: { role: { not: "SUPER_ADMIN" } } }),
    prisma.user.count({ where: { role: "SUPER_ADMIN" } }),
    prisma.quiz.count(),
    prisma.question.count(),
    prisma.game.count(),
    prisma.player.count({ where: { kicked: false } }),
    prisma.answer.count({ where: { correct: { not: null } } }),
    prisma.answer.count({ where: { correct: true } }),
    prisma.user.findMany({ where: { createdAt: { gte: since } }, select: { createdAt: true } }),
    prisma.game.findMany({ where: { createdAt: { gte: since } }, select: { createdAt: true } }),
    prisma.player.findMany({ where: { joinedAt: { gte: since }, kicked: false }, select: { joinedAt: true } }),
    prisma.game.groupBy({ by: ["mode"], where: { createdAt: { gte: since } }, _count: { _all: true } }),
    prisma.quiz.findMany({ orderBy: { plays: "desc" }, take: 5, select: { id: true, title: true, ownerName: true, plays: true } }),
    prisma.game.groupBy({ by: ["hostId"], where: { createdAt: { gte: since } }, _count: { _all: true }, orderBy: { _count: { hostId: "desc" } }, take: 5 }),
    prisma.activityLog.count({ where: { action: "auth.login_failed", at: { gte: since } } }),
    prisma.answer.findMany({ where: { answeredAt: { gte: since } }, select: { answeredAt: true, correct: true, timeMs: true } }),
    prisma.activityLog.findMany({ where: { action: { in: ["auth.login", "auth.google"] }, at: { gte: since } }, select: { at: true } }),
    prisma.quiz.groupBy({ by: ["subject"], _count: { _all: true } }),
    prisma.question.groupBy({ by: ["type"], _count: { _all: true } }),
    prisma.player.groupBy({ by: ["gameId"], where: { kicked: false, game: { createdAt: { gte: since } } }, _count: { _all: true } }),
  ]);

  // accuracy per day: share of graded answers that were right (null when nothing was graded)
  const daily = perDay([], days).buckets.map((b) => ({ day: b.day, graded: 0, right: 0 }));
  const start = new Date(daily[0].day + "T00:00:00").getTime();
  let timeSum = 0;
  let timeN = 0;
  for (const a of answers) {
    if (a.timeMs != null && a.timeMs > 0) {
      timeSum += a.timeMs;
      timeN++;
    }
    if (a.correct === null) continue;
    const i = Math.floor((a.answeredAt.getTime() - start) / DAY);
    if (i < 0 || i >= days) continue;
    daily[i].graded++;
    if (a.correct) daily[i].right++;
  }

  // when games start: weekday (0 = Sunday) by hour, in the server's time zone
  const heat = Array.from({ length: 7 }, () => Array(24).fill(0));
  for (const g of newGames) heat[g.createdAt.getDay()][g.createdAt.getHours()]++;

  // class sizes: how many players each game had
  const SIZES = [
    ["1", 1, 1],
    ["2–5", 2, 5],
    ["6–10", 6, 10],
    ["11–20", 11, 20],
    ["21–30", 21, 30],
    ["31+", 31, Infinity],
  ];
  const gameSizes = SIZES.map(([label, lo, hi]) => ({ label, count: playersPerGame.filter((g) => g._count._all >= lo && g._count._all <= hi).length }));

  const hosts = await prisma.user.findMany({ where: { id: { in: hostCounts.map((h) => h.hostId) } }, select: { id: true, name: true, email: true } });
  const live = [...engine.games.values()].filter((g) => g.status !== "ended");

  return {
    days,
    totals: {
      users,
      superAdmins,
      quizzes,
      questions,
      games,
      players,
      accuracy: graded ? Math.round((correct / graded) * 100) : null,
      liveGames: live.length,
      livePlayers: live.reduce((n, g) => n + g.players.filter((p) => !p.kicked && p.connected).length, 0),
      failedLogins,
    },
    series: {
      users: perDay(newUsers.map((u) => u.createdAt), days).buckets,
      games: perDay(newGames.map((g) => g.createdAt), days).buckets,
      players: perDay(newPlayers.map((p) => p.joinedAt), days).buckets,
      answers: perDay(answers.map((a) => a.answeredAt), days).buckets,
      signins: perDay(signIns.map((l) => l.at), days).buckets,
    },
    accuracy: daily.map((d) => ({ day: d.day, pct: d.graded ? Math.round((d.right / d.graded) * 100) : null, graded: d.graded })),
    avgAnswerMs: timeN ? Math.round(timeSum / timeN) : null,
    heat,
    gameSizes,
    avgPlayersPerGame: playersPerGame.length ? Math.round((playersPerGame.reduce((n, g) => n + g._count._all, 0) / playersPerGame.length) * 10) / 10 : null,
    subjects: subjects.map((x) => ({ name: x.subject, count: x._count._all })).sort((a, b) => b.count - a.count),
    questionTypes: qTypes.map((x) => ({ type: x.type, count: x._count._all })).sort((a, b) => b.count - a.count),
    modes: ["live", "classic", "homework"].map((m) => ({ mode: m, count: modes.find((x) => x.mode === m)?._count._all ?? 0 })),
    topQuizzes,
    topHosts: hostCounts.map((h) => {
      const u = hosts.find((x) => x.id === h.hostId);
      return { id: h.hostId, name: u?.name ?? "Deleted user", email: u?.email ?? "", games: h._count._all };
    }),
  };
}

const isUuid = (v) => /^[0-9a-f-]{36}$/i.test(String(v || ""));
const page = (n) => Math.max(1, Math.floor(Number(n)) || 1);
/** Rows per page: the admin screens ask for as many rows as fit on screen (1 to 100, default 10). */
const pageSize = (n) => {
  const v = Math.floor(Number(n));
  return v >= 1 ? Math.min(100, v) : 10;
};

async function users({ q = "", p = 1, size } = {}) {
  const PAGE = pageSize(size);
  const search = String(q).trim().slice(0, 100);
  // teachers only: super admins are listed on the Security page instead
  const where = {
    role: { not: "SUPER_ADMIN" },
    ...(search ? { OR: [{ name: { contains: search, mode: "insensitive" } }, { email: { contains: search, mode: "insensitive" } }] } : {}),
  };
  const current = page(p);
  const [total, rows] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (current - 1) * PAGE,
      take: PAGE,
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        createdAt: true,
        _count: { select: { quizzes: true, games: true, sessions: true } },
        sessions: { orderBy: { createdAt: "desc" }, take: 1, select: { createdAt: true } },
      },
    }),
  ]);
  return {
    total,
    page: current,
    pageSize: PAGE,
    rows: rows.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      createdAt: u.createdAt.getTime(),
      quizzes: u._count.quizzes,
      games: u._count.games,
      sessions: u._count.sessions,
      lastLogin: u.sessions[0]?.createdAt.getTime() ?? null,
    })),
  };
}

async function logs({ q = "", action = "", userId = "", p = 1, size } = {}) {
  const PAGE = pageSize(size);
  const search = String(q).trim().slice(0, 100);
  const act = String(action).trim().slice(0, 40);
  const where = {
    ...(act ? { action: { startsWith: act } } : {}),
    ...(isUuid(userId) ? { userId: String(userId) } : {}),
    ...(search
      ? {
          OR: [
            { userEmail: { contains: search, mode: "insensitive" } },
            { userName: { contains: search, mode: "insensitive" } },
            { target: { contains: search, mode: "insensitive" } },
            { ip: { contains: search } },
          ],
        }
      : {}),
  };
  const current = page(p);
  const [total, rows] = await Promise.all([
    prisma.activityLog.count({ where }),
    prisma.activityLog.findMany({ where, orderBy: { at: "desc" }, skip: (current - 1) * PAGE, take: PAGE }),
  ]);
  return {
    total,
    page: current,
    pageSize: PAGE,
    rows: rows.map((r) => ({ ...r, at: r.at.getTime() })),
  };
}

/** Everything about one account, for the user profile page. */
async function userDetail(id) {
  if (!isUuid(id)) throw new HttpError(404, "User not found");
  const u = await prisma.user.findUnique({
    where: { id },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      createdAt: true,
      sessions: { orderBy: { createdAt: "desc" }, select: { createdAt: true } },
      quizzes: {
        orderBy: { updatedAt: "desc" },
        select: {
          id: true,
          title: true,
          subject: true,
          plays: true,
          createdAt: true,
          updatedAt: true,
          _count: { select: { questions: true, collaborators: true } },
        },
      },
      sharedQuizzes: {
        orderBy: { createdAt: "desc" },
        select: { createdAt: true, quiz: { select: { id: true, title: true, ownerName: true } } },
      },
    },
  });
  if (!u) throw new HttpError(404, "User not found");

  const [games, gameCount, playersHosted, actionCounts, lastSeen, failedLogins, ips] = await Promise.all([
    prisma.game.findMany({
      where: { hostId: id },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: { id: true, code: true, quizTitle: true, section: true, mode: true, status: true, createdAt: true, _count: { select: { players: true } } },
    }),
    prisma.game.count({ where: { hostId: id } }),
    prisma.player.count({ where: { game: { hostId: id }, kicked: false } }),
    prisma.activityLog.groupBy({ by: ["action"], where: { userId: id }, _count: { _all: true } }),
    prisma.activityLog.findFirst({ where: { userId: id }, orderBy: { at: "desc" }, select: { at: true, ip: true } }),
    prisma.activityLog.count({ where: { action: "auth.login_failed", userEmail: u.email } }),
    prisma.activityLog.groupBy({ by: ["ip"], where: { userId: id, ip: { not: "" } }, _count: { _all: true }, _max: { at: true }, orderBy: { _max: { at: "desc" } }, take: 10 }),
  ]);

  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    createdAt: u.createdAt.getTime(),
    // Google accounts get a random password they never see; we can't tell them apart from
    // the hash, so sign-in method comes from the log instead
    signInMethods: [
      ...(actionCounts.some((a) => a.action === "auth.google") ? ["Google"] : []),
      ...(actionCounts.some((a) => a.action === "auth.login" || a.action === "auth.register") ? ["Email and password"] : []),
    ],
    sessions: u.sessions.map((s) => s.createdAt.getTime()),
    lastSeen: lastSeen ? { at: lastSeen.at.getTime(), ip: lastSeen.ip } : null,
    failedLogins,
    ips: ips.map((i) => ({ ip: i.ip, count: i._count._all, lastAt: i._max.at?.getTime() ?? null })),
    stats: {
      quizzes: u.quizzes.length,
      questions: u.quizzes.reduce((n, q) => n + q._count.questions, 0),
      plays: u.quizzes.reduce((n, q) => n + q.plays, 0),
      games: gameCount,
      playersHosted,
      shared: u.sharedQuizzes.length,
    },
    actionCounts: Object.fromEntries(actionCounts.map((a) => [a.action, a._count._all])),
    quizzes: u.quizzes.map((q) => ({
      id: q.id,
      title: q.title,
      subject: q.subject,
      plays: q.plays,
      questions: q._count.questions,
      collaborators: q._count.collaborators,
      createdAt: q.createdAt.getTime(),
      updatedAt: q.updatedAt.getTime(),
    })),
    sharedWithThem: u.sharedQuizzes.map((s) => ({ ...s.quiz, sharedAt: s.createdAt.getTime() })),
    games: games.map((g) => ({
      id: g.id,
      code: g.code,
      quizTitle: g.quizTitle,
      section: g.section,
      mode: g.mode,
      status: g.status,
      createdAt: g.createdAt.getTime(),
      players: g._count.players,
    })),
  };
}

/** Every quiz on the platform. */
async function quizzes({ q = "", p = 1, size, ownerId = "" } = {}) {
  const PAGE = pageSize(size);
  const search = String(q).trim().slice(0, 100);
  const where = {
    ...(isUuid(ownerId) ? { ownerId: String(ownerId) } : {}),
    ...(search
      ? { OR: [{ title: { contains: search, mode: "insensitive" } }, { ownerName: { contains: search, mode: "insensitive" } }, { subject: { contains: search, mode: "insensitive" } }] }
      : {}),
  };
  const current = page(p);
  const [total, rows] = await Promise.all([
    prisma.quiz.count({ where }),
    prisma.quiz.findMany({
      where,
      orderBy: { updatedAt: "desc" },
      skip: (current - 1) * PAGE,
      take: PAGE,
      select: {
        id: true,
        title: true,
        subject: true,
        grade: true,
        ownerId: true,
        ownerName: true,
        plays: true,
        createdAt: true,
        updatedAt: true,
        _count: { select: { questions: true, collaborators: true, games: true } },
      },
    }),
  ]);
  return {
    total,
    page: current,
    pageSize: PAGE,
    rows: rows.map((r) => ({
      id: r.id,
      title: r.title,
      subject: r.subject,
      grade: r.grade,
      ownerId: r.ownerId,
      ownerName: r.ownerName,
      plays: r.plays,
      questions: r._count.questions,
      collaborators: r._count.collaborators,
      games: r._count.games,
      createdAt: r.createdAt.getTime(),
      updatedAt: r.updatedAt.getTime(),
    })),
  };
}

/** Every game, newest first; `status` "live" means not ended yet. */
async function games({ q = "", status = "", p = 1, size, hostId = "" } = {}) {
  const PAGE = pageSize(size);
  const search = String(q).trim().slice(0, 100);
  const where = {
    ...(status === "live" ? { status: { not: "ended" } } : status === "ended" ? { status: "ended" } : {}),
    ...(isUuid(hostId) ? { hostId: String(hostId) } : {}),
    ...(search
      ? {
          OR: [
            { quizTitle: { contains: search, mode: "insensitive" } },
            { section: { contains: search, mode: "insensitive" } },
            { code: { contains: search } },
            { host: { name: { contains: search, mode: "insensitive" } } },
          ],
        }
      : {}),
  };
  const current = page(p);
  const [total, rows] = await Promise.all([
    prisma.game.count({ where }),
    prisma.game.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (current - 1) * PAGE,
      take: PAGE,
      select: {
        id: true,
        code: true,
        quizTitle: true,
        section: true,
        mode: true,
        status: true,
        createdAt: true,
        endedAt: true,
        host: { select: { id: true, name: true } },
        _count: { select: { players: true } },
      },
    }),
  ]);
  return {
    total,
    page: current,
    pageSize: PAGE,
    rows: rows.map((g) => ({
      id: g.id,
      code: g.code,
      quizTitle: g.quizTitle,
      section: g.section,
      mode: g.mode,
      status: g.status,
      createdAt: g.createdAt.getTime(),
      endedAt: g.endedAt?.getTime() ?? null,
      host: g.host,
      players: g._count.players,
    })),
  };
}

/** Games running right now, straight from the game engine's memory. */
async function live() {
  const running = [...engine.games.values()].filter((g) => g.status !== "ended");
  const hosts = await prisma.user.findMany({ where: { id: { in: [...new Set(running.map((g) => g.hostId))] } }, select: { id: true, name: true } });
  return running
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((g) => {
      const players = g.players.filter((p) => !p.kicked);
      const q = g.mode === "live" ? g.questions[g.current] : null;
      return {
        id: g.id,
        code: g.code,
        quizTitle: g.quizTitle,
        section: g.section || "",
        mode: g.mode,
        status: g.status,
        createdAt: g.createdAt,
        host: hosts.find((h) => h.id === g.hostId) ?? { id: g.hostId, name: "Unknown" },
        players: players.length,
        connected: players.filter((p) => p.connected).length,
        finished: players.filter((p) => p.finished).length,
        // live mode: which question the class is on; self-paced: how far players got on average
        question: g.mode === "live" ? g.current + 1 : null,
        totalQuestions: g.questions.length,
        answeredNow: q ? players.filter((p) => p.answers[q.id]).length : null,
        avgProgress: g.mode === "live" || !players.length ? null : Math.round((players.reduce((n, p) => n + Math.min(p.index, g.questions.length), 0) / players.length / g.questions.length) * 100),
        alerts: players.reduce((n, p) => n + (p.alerts?.length || 0), 0),
      };
    });
}

/** Every student who joined a game. `flagged` keeps only those with anti-cheat alerts. */
async function players({ q = "", flagged = "", p = 1, size } = {}) {
  const PAGE = pageSize(size);
  const search = String(q).trim().slice(0, 100);
  const where = {
    kicked: false,
    ...(flagged === "1" ? { NOT: { alerts: { equals: [] } } } : {}),
    ...(search
      ? {
          OR: [
            { name: { contains: search, mode: "insensitive" } },
            { game: { quizTitle: { contains: search, mode: "insensitive" } } },
            { game: { section: { contains: search, mode: "insensitive" } } },
            { game: { code: { contains: search } } },
          ],
        }
      : {}),
  };
  const current = page(p);
  const [total, rows] = await Promise.all([
    prisma.player.count({ where }),
    prisma.player.findMany({
      where,
      orderBy: { joinedAt: "desc" },
      skip: (current - 1) * PAGE,
      take: PAGE,
      select: {
        id: true,
        name: true,
        avatar: true,
        score: true,
        bestStreak: true,
        finished: true,
        alerts: true,
        joinedAt: true,
        answers: { select: { correct: true } },
        game: { select: { id: true, code: true, quizTitle: true, section: true, mode: true, status: true, host: { select: { id: true, name: true } } } },
      },
    }),
  ]);
  return {
    total,
    page: current,
    pageSize: PAGE,
    rows: rows.map((r) => {
      const graded = r.answers.filter((a) => a.correct !== null);
      const alerts = Array.isArray(r.alerts) ? r.alerts : [];
      const alertCounts = {};
      for (const a of alerts) alertCounts[a.type] = (alertCounts[a.type] || 0) + 1;
      return {
        id: r.id,
        name: r.name,
        avatar: r.avatar,
        score: r.score,
        bestStreak: r.bestStreak,
        finished: r.finished,
        joinedAt: r.joinedAt.getTime(),
        answered: r.answers.length,
        accuracy: graded.length ? Math.round((graded.filter((a) => a.correct).length / graded.length) * 100) : null,
        alerts: alerts.length,
        alertCounts,
        game: r.game,
      };
    }),
  };
}

/** Sign-in safety: wrong passwords and blocks grouped by account and IP, and who is signed in. */
async function security({ days = 30 } = {}) {
  days = [7, 30, 90].includes(Number(days)) ? Number(days) : 30;
  const since = new Date(Date.now() - days * DAY);
  const failed = { action: "auth.login_failed", at: { gte: since } };
  const [byEmail, byIp, blocked, failedTotal, sessions, sessionCount, admins] = await Promise.all([
    prisma.activityLog.groupBy({ by: ["userEmail"], where: failed, _count: { _all: true }, _max: { at: true }, orderBy: { _count: { userEmail: "desc" } }, take: 200 }),
    prisma.activityLog.groupBy({ by: ["ip"], where: failed, _count: { _all: true }, _max: { at: true }, orderBy: { _count: { ip: "desc" } }, take: 200 }),
    prisma.activityLog.findMany({ where: { action: "auth.rate_limited", at: { gte: since } }, orderBy: { at: "desc" }, take: 200, select: { id: true, at: true, ip: true, userEmail: true } }),
    prisma.activityLog.count({ where: failed }),
    prisma.session.findMany({ orderBy: { createdAt: "desc" }, take: 200, select: { createdAt: true, user: { select: { id: true, name: true, email: true, role: true } } } }),
    prisma.session.count(),
    prisma.user.findMany({ where: { role: "SUPER_ADMIN" }, select: { id: true, name: true, email: true, createdAt: true } }),
  ]);
  const known = new Set((await prisma.user.findMany({ where: { email: { in: byEmail.map((e) => e.userEmail) } }, select: { email: true } })).map((u) => u.email));
  return {
    days,
    failedTotal,
    failedByAccount: byEmail.map((e) => ({ email: e.userEmail, count: e._count._all, lastAt: e._max.at?.getTime() ?? null, exists: known.has(e.userEmail) })),
    failedByIp: byIp.map((e) => ({ ip: e.ip, count: e._count._all, lastAt: e._max.at?.getTime() ?? null })),
    blocked: blocked.map((b) => ({ ...b, at: b.at.getTime() })),
    sessionCount,
    sessions: sessions.map((s) => ({ startedAt: s.createdAt.getTime(), user: s.user })),
    admins: admins.map((a) => ({ ...a, createdAt: a.createdAt.getTime() })),
  };
}

/** Health of the server and database, and how much is stored. */
async function system() {
  const t0 = performance.now();
  await prisma.$queryRaw`SELECT 1`;
  const dbMs = Math.round((performance.now() - t0) * 10) / 10;
  const [users, quizzes, questions, games, playersCount, answers, logs, sessions, collaborators] = await Promise.all([
    prisma.user.count(),
    prisma.quiz.count(),
    prisma.question.count(),
    prisma.game.count(),
    prisma.player.count(),
    prisma.answer.count(),
    prisma.activityLog.count(),
    prisma.session.count(),
    prisma.quizCollaborator.count(),
  ]);
  const mem = process.memoryUsage();
  const inMemory = [...engine.games.values()];
  return {
    uptimeSec: Math.round(process.uptime()),
    startedAt: Date.now() - Math.round(process.uptime() * 1000),
    node: process.version,
    platform: `${process.platform} ${process.arch}`,
    memoryMb: { used: Math.round(mem.heapUsed / 1048576), total: Math.round(mem.heapTotal / 1048576), rss: Math.round(mem.rss / 1048576) },
    dbMs,
    gamesInMemory: inMemory.length,
    runningGames: inMemory.filter((g) => g.status !== "ended").length,
    rows: { users, quizzes, questions, games, players: playersCount, answers, logs, sessions, collaborators },
  };
}

module.exports = { overview, users, logs, userDetail, quizzes, games, live, players, security, system };
