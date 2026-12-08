const crypto = require("crypto");
const shuffle = require("../../utils/shuffle");
const { seededOrder } = shuffle;
const { grade, publicQuestion, correctAnswer } = require("../quizzes/quiz.logic");
const repo = require("./game.repository");

/** code -> unfinished game, held in memory; every change is mirrored to Postgres. */
const games = new Map();
const timers = new Map(); // code -> question timer (live mode)
const sockets = new Map(); // playerId -> socket id
let io = null;

const POWERUPS = ["double", "fifty", "time"];
const ALERT_TYPES = ["tab", "window", "fullscreen", "resize", "copy", "paste"];
const MAX_ALERTS = 300;
const MAX_PLAYERS = 300; // per game: stops one person filling a game with bots
const BROADCAST_MS = 100; // coalesce bursts of changes into one update per game

/** Runs fn and logs instead of throwing, so one bad game can't take down the server. */
function safely(label, fn) {
  try {
    return fn();
  } catch (err) {
    console.error(`${label} failed:`, err);
  }
}

function newCode() {
  let code;
  do code = String(Math.floor(100000 + Math.random() * 900000));
  while (games.has(code));
  return code;
}

function persist(game) {
  repo.saveGame(game);
}

function activePlayers(game) {
  return game.players.filter((p) => !p.kicked);
}

function ranked(game) {
  return activePlayers(game)
    .slice()
    .sort((a, b) => b.score - a.score)
    .map((p, i) => ({ id: p.id, name: p.name, avatar: p.avatar, score: p.score, rank: i + 1 }));
}

/**
 * The id other players see for someone on the leaderboard. The real player id works as a
 * rejoin key (player:join with playerId), so it must never be sent to other players.
 */
function publicId(id) {
  return crypto.createHash("sha256").update(String(id)).digest("hex").slice(0, 16);
}

function alertSummary(p) {
  const list = p.alerts || [];
  const counts = {};
  for (const a of list) counts[a.type] = (counts[a.type] || 0) + 1;
  return { alertCount: list.length, alertCounts: counts, lastAlertAt: list.length ? list[list.length - 1].at : null };
}

const SHUFFLED_TYPES = ["mcq", "multi", "poll"];

/** The question at position i for this player: self-paced games give every player their own order. */
function questionAt(game, p, i) {
  if (game.mode === "live" || !game.settings.shuffleQuestions) return game.questions[i];
  const order = seededOrder(game.questions.length, `${game.id}:${p.id}`);
  return game.questions[order[i]];
}

/** Shown position -> real option index for this player, or null when options keep their order. */
function optionOrder(game, p, q) {
  if (!q || !game.settings.shuffleOptions || !SHUFFLED_TYPES.includes(q.type)) return null;
  return seededOrder(q.options.length, `${game.id}:${p.id}:${q.id}`);
}

function stats(game, p) {
  const answers = Object.values(p.answers);
  const graded = answers.filter((a) => a.correct !== null);
  return {
    answered: answers.length,
    correctCount: graded.filter((a) => a.correct).length,
    gradedCount: graded.length,
  };
}

// ---------- views ----------

function playerView(game, p, board = ranked(game), ranks = null) {
  const live = game.mode === "live";
  const idx = live ? game.current : p.index;
  const q = live ? game.questions[idx] : questionAt(game, p, idx);
  const ans = q ? p.answers[q.id] : null;
  // the player sees options in their own order; answers are stored by real index
  const order = optionOrder(game, p, q);
  const shown = order ? { ...q, options: order.map((i) => q.options[i]) } : q;
  const toShown = (i) => (order && typeof i === "number" ? order.indexOf(i) : i);
  let phase;
  if (game.status === "lobby") phase = "lobby";
  else if (game.status === "ended") phase = "ended";
  else if (live) phase = game.status;
  else phase = p.finished ? "finished" : ans ? "reveal" : "question";

  const showQ = ["question", "reveal", "leaderboard"].includes(phase) && q;
  return {
    code: game.code,
    mode: game.mode,
    quizTitle: game.quizTitle,
    settings: game.settings,
    phase,
    me: {
      id: publicId(p.id), // matches this player's row in the leaderboard below
      name: p.name,
      avatar: p.avatar,
      score: p.score,
      streak: p.streak,
      rank: ranks ? ranks.get(p.id) : board.find((b) => b.id === p.id)?.rank,
      powerups: p.powerups,
      active: p.active,
      ...stats(game, p),
    },
    index: idx,
    total: game.questions.length,
    question: showQ ? publicQuestion(shown) : null,
    endsAt: live ? game.endsAt : p.qEndsAt,
    now: Date.now(),
    hidden: q ? (p.hidden[q.id] || []).map(toShown) : [],
    answer: ans ? { ...ans, response: Array.isArray(ans.response) ? ans.response.map(toShown) : toShown(ans.response) } : null,
    correct: showQ && (ans || phase !== "question") ? correctAnswer(shown) : null,
    leaderboard: game.settings.showLeaderboard || phase === "ended" ? board.slice(0, 10).map((r) => ({ ...r, id: publicId(r.id) })) : [],
    playerCount: board.length,
  };
}

function hostView(game) {
  const live = game.mode === "live";
  const q = live ? game.questions[game.current] : null;
  let distribution = null;
  if (q && ["mcq", "multi", "tf", "poll"].includes(q.type)) {
    distribution = q.options.map(() => 0);
    for (const p of activePlayers(game)) {
      const r = p.answers[q.id]?.response;
      [].concat(r ?? []).forEach((i) => distribution[i] !== undefined && distribution[i]++);
    }
  }
  const textAnswers =
    q && ["fill", "open"].includes(q.type)
      ? activePlayers(game)
          .filter((p) => p.answers[q.id]?.response)
          .map((p) => ({ name: p.name, text: String(p.answers[q.id].response), correct: p.answers[q.id].correct }))
      : null;

  return {
    id: game.id,
    code: game.code,
    mode: game.mode,
    quizTitle: game.quizTitle,
    section: game.section || "",
    status: game.status,
    settings: game.settings,
    current: game.current,
    total: game.questions.length,
    endsAt: game.endsAt,
    now: Date.now(),
    question: q || null,
    distribution,
    textAnswers,
    answeredCount: q ? activePlayers(game).filter((p) => p.answers[q.id]).length : 0,
    players: activePlayers(game).map((p) => ({
      id: p.id,
      name: p.name,
      avatar: p.avatar,
      score: p.score,
      streak: p.streak,
      connected: p.connected,
      index: p.index,
      finished: p.finished,
      answeredCurrent: q ? !!p.answers[q.id] : false,
      lastCorrect: q ? (p.answers[q.id]?.correct ?? null) : null,
      ...stats(game, p),
      ...alertSummary(p),
    })),
    leaderboard: ranked(game),
  };
}

// Updates are queued and sent together every BROADCAST_MS, so 200 players answering
// at once cause a handful of broadcasts instead of 200 x 200 messages.
const outbox = new Map(); // code -> { all, host, players: Set }

function queue(game) {
  let o = outbox.get(game.code);
  if (!o) {
    o = { all: false, host: false, players: new Set() };
    outbox.set(game.code, o);
    setTimeout(() => safely(`Broadcast ${game.code}`, () => flush(game)), BROADCAST_MS);
  }
  return o;
}

function flush(game) {
  const o = outbox.get(game.code);
  outbox.delete(game.code);
  if (!o || !io) return;
  if (o.all || o.host) io.to(`host:${game.code}`).emit("host:state", hostView(game));
  const targets = o.all ? activePlayers(game) : [...o.players].filter((p) => !p.kicked);
  if (!targets.length) return;
  const board = ranked(game);
  const ranks = new Map(board.map((b) => [b.id, b.rank]));
  for (const p of targets) {
    const sid = sockets.get(p.id);
    if (sid) io.to(sid).emit("player:state", playerView(game, p, board, ranks));
  }
}

function emitHost(game) {
  queue(game).host = true;
}

function emitPlayer(game, p) {
  queue(game).players.add(p);
}

function broadcast(game) {
  queue(game).all = true;
}

// ---------- lifecycle ----------

async function createGame({ quiz, hostId, mode, settings, section = "" }) {
  const s = {
    shuffleQuestions: true,
    shuffleOptions: true,
    showLeaderboard: true,
    powerups: true,
    memes: true,
    warnStudents: true,
    ...settings,
  };
  const questions = structuredClone(quiz.questions);
  // live games share one question order; self-paced players each get their own (see questionAt),
  // and every player gets their own option order (see optionOrder)
  if (s.shuffleQuestions && mode === "live") shuffle(questions);

  const game = {
    id: crypto.randomUUID(),
    code: newCode(),
    quizId: quiz.id,
    quizTitle: quiz.title,
    section,
    hostId,
    mode,
    settings: s,
    status: mode === "homework" ? "running" : "lobby",
    questions,
    current: -1,
    qStartedAt: null,
    endsAt: null,
    createdAt: Date.now(),
    endedAt: null,
    players: [],
  };
  await repo.insertGame(game);
  games.set(game.code, game);
  return game;
}

function serveSelf(game, p) {
  if (game.status !== "running" || p.finished || p.qIndex === p.index) return;
  const q = questionAt(game, p, p.index);
  p.qIndex = p.index;
  p.qStartedAt = Date.now();
  p.qEndsAt = p.qStartedAt + q.time * 1000;
}

function startQuestion(game, i) {
  const q = game.questions[i];
  game.current = i;
  game.status = "question";
  game.qStartedAt = Date.now();
  game.endsAt = game.qStartedAt + q.time * 1000;
  clearTimeout(timers.get(game.code));
  timers.set(game.code, setTimeout(() => safely(`Reveal ${game.code}`, () => reveal(game)), q.time * 1000 + 300));
  persist(game);
  broadcast(game);
}

function reveal(game) {
  if (game.status !== "question") return;
  clearTimeout(timers.get(game.code));
  const q = game.questions[game.current];
  for (const p of activePlayers(game)) {
    if (!p.answers[q.id]) {
      const correct = grade(q, null);
      p.answers[q.id] = { response: null, correct, points: 0, timeMs: null };
      if (correct === false) p.streak = 0;
    }
  }
  game.status = "reveal";
  game.endsAt = null;
  persist(game);
  broadcast(game);
}

function endGame(game) {
  clearTimeout(timers.get(game.code));
  game.status = "ended";
  game.endedAt = Date.now();
  game.endsAt = null;
  broadcast(game);
  setTimeout(() => games.get(game.code) === game && games.delete(game.code), 60 * 60 * 1000);
  return repo.saveGame(game, { now: true });
}

function hostAction(game, action, playerId) {
  const live = game.mode === "live";
  switch (action) {
    case "start":
      if (game.status !== "lobby") break;
      if (live) return startQuestion(game, 0);
      game.status = "running";
      game.players.forEach((p) => serveSelf(game, p));
      break;
    case "next":
      if (!live) break;
      if (game.status === "lobby") return startQuestion(game, 0);
      if (game.status === "question") return reveal(game);
      if (game.status === "reveal" && game.settings.showLeaderboard) {
        game.status = "leaderboard";
        break;
      }
      if (game.status === "reveal" || game.status === "leaderboard") {
        return game.current + 1 < game.questions.length ? startQuestion(game, game.current + 1) : endGame(game);
      }
      break;
    case "end":
      return endGame(game);
    case "toggleWarn":
      game.settings = { ...game.settings, warnStudents: !game.settings.warnStudents };
      break;
    case "kick": {
      const p = game.players.find((x) => x.id === playerId);
      if (!p) break;
      p.kicked = true;
      const sid = sockets.get(p.id);
      if (sid) io?.to(sid).emit("player:kicked");
      break;
    }
  }
  persist(game);
  broadcast(game);
}

function joinGame(game, { name, avatar, playerId }, socketId) {
  if (game.status === "ended") return { error: "This game has already ended" };
  let p = playerId && game.players.find((x) => x.id === playerId);
  if (p?.kicked) return { error: "You were removed from this game" };
  if (!p) {
    if (activePlayers(game).length >= MAX_PLAYERS) return { error: "This game is full" };
    let clean = String(name || "").trim().slice(0, 20);
    if (!clean) return { error: "Enter your name" };
    const taken = new Set(activePlayers(game).map((x) => x.name.toLowerCase())); // removed players free their name
    let final = clean;
    for (let n = 2; taken.has(final.toLowerCase()); n++) final = `${clean} ${n}`;
    p = {
      id: crypto.randomUUID(),
      name: final,
      avatar: String(avatar || "cat").slice(0, 8),
      score: 0,
      streak: 0,
      bestStreak: 0,
      answers: {},
      powerups: [],
      active: null,
      hidden: {},
      alerts: [],
      index: 0,
      qIndex: -1,
      qStartedAt: null,
      qEndsAt: null,
      finished: false,
      kicked: false,
      connected: true,
      joinedAt: Date.now(),
    };
    game.players.push(p);
  }
  p.connected = true;
  sockets.set(p.id, socketId);
  if (game.mode !== "live") serveSelf(game, p);
  persist(game);
  broadcast(game);
  return { player: p };
}

function leaveGame(game, p, socketId) {
  if (sockets.get(p.id) !== socketId) return; // already reconnected on another socket
  p.connected = false;
  sockets.delete(p.id);
  if (game.mode === "live" && game.status === "question") maybeRevealEarly(game);
  emitHost(game);
}

function maybeRevealEarly(game) {
  const q = game.questions[game.current];
  const waiting = activePlayers(game).filter((p) => p.connected && !p.answers[q.id]);
  const anyone = activePlayers(game).some((p) => p.answers[q.id]);
  if (!waiting.length && anyone) reveal(game);
}

/** Keep only an answer shape that fits the question, so junk sent from a modified client isn't stored. */
function cleanResponse(q, r) {
  const n = q.options.length;
  const isIndex = (i) => Number.isInteger(i) && i >= 0 && i < n;
  if (["mcq", "tf", "poll"].includes(q.type)) return isIndex(r) ? r : null;
  if (q.type === "multi") return Array.isArray(r) ? [...new Set(r.filter(isIndex))] : null;
  return typeof r === "string" ? r.slice(0, 500) : null; // fill / open: typed text
}

function answer(game, p, { questionId, response }) {
  const live = game.mode === "live";
  let q, elapsed;
  if (live) {
    if (game.status !== "question") return { error: "Too late" };
    q = game.questions[game.current];
    elapsed = Date.now() - game.qStartedAt;
  } else {
    if (game.status !== "running" || p.finished) return { error: "Not running" };
    q = questionAt(game, p, p.index);
    elapsed = Date.now() - p.qStartedAt;
    if (elapsed > (p.qEndsAt - p.qStartedAt) + 3000) response = null; // timed out
  }
  if (!q || q.id !== questionId) return { error: "Wrong question" };
  if (p.answers[q.id]) return { error: "Already answered" };
  response = cleanResponse(q, response);
  const order = optionOrder(game, p, q);
  if (order && response !== null && response !== undefined) {
    response = Array.isArray(response) ? response.map((i) => order[i]) : order[response];
  }

  const correct = grade(q, response);
  let points = 0;
  if (correct === true) {
    p.streak += 1;
    p.bestStreak = Math.max(p.bestStreak, p.streak);
    points = 1; // 1 mark per correct answer
  } else if (correct === false) {
    p.streak = 0;
  }
  if (p.active === "double") {
    points *= 2;
    p.active = null;
  }
  p.score += points;

  let earned = null;
  if (game.settings.powerups && correct === true && p.streak % 3 === 0) {
    earned = POWERUPS[Math.floor(Math.random() * POWERUPS.length)];
    p.powerups.push(earned);
  }
  p.answers[q.id] = { response, correct, points, timeMs: elapsed, earned };

  if (live) maybeRevealEarly(game);
  persist(game);
  if (live) broadcast(game);
  else {
    emitPlayer(game, p);
    emitHost(game);
  }
  return { ok: true };
}

/** A player left the quiz screen (switched tab, unfocused the window, resized it...). */
function reportAlert(game, p, type) {
  if (!ALERT_TYPES.includes(type)) return;
  const inPlay = game.mode === "live" ? ["question", "reveal", "leaderboard"].includes(game.status) : game.status === "running" && !p.finished;
  if (!inPlay) return;
  p.alerts ||= [];
  const now = Date.now();
  const last = p.alerts[p.alerts.length - 1];
  if (last && last.type === type && now - last.at < 2000) return; // same event firing twice
  p.alerts.push({ type, at: now, question: game.mode === "live" ? game.current : p.index });
  if (p.alerts.length > MAX_ALERTS) p.alerts.shift();
  persist(game);
  emitHost(game);
  if (game.settings.warnStudents !== false) {
    const sid = sockets.get(p.id);
    if (sid) io?.to(sid).emit("player:warning", { type, count: p.alerts.length });
  }
}

function selfNext(game, p) {
  if (game.mode === "live" || game.status !== "running" || p.finished) return;
  const q = questionAt(game, p, p.index);
  if (!q || !p.answers[q.id]) return;
  p.index += 1;
  if (p.index >= game.questions.length) p.finished = true;
  else serveSelf(game, p);
  persist(game);
  emitPlayer(game, p);
  emitHost(game);
}

function usePowerup(game, p, type) {
  const at = p.powerups.indexOf(type);
  if (at < 0) return;
  const live = game.mode === "live";
  const q = live ? game.questions[game.current] : questionAt(game, p, p.index);
  const open = live ? game.status === "question" : game.status === "running" && !p.finished;
  if (!q || !open || p.answers[q.id]) return;

  if (type === "double") {
    if (p.active) return;
    p.active = "double";
  } else if (type === "fifty") {
    if (q.type !== "mcq" || q.options.length < 3 || p.hidden[q.id]) return;
    const wrong = shuffle(q.options.map((o, i) => (o.correct ? -1 : i)).filter((i) => i >= 0));
    p.hidden[q.id] = wrong.slice(0, Math.min(2, q.options.length - 2));
  } else if (type === "time") {
    if (live) return; // can't stretch a shared timer
    p.qEndsAt += 15000;
  }
  p.powerups.splice(at, 1);
  persist(game);
  emitPlayer(game, p);
}

/** Bring back self-paced games after a restart; live games can't resume. */
async function restore() {
  for (const game of await repo.loadUnfinished()) {
    if (game.mode === "live") {
      game.status = "ended";
      game.endedAt = Date.now();
      game.endsAt = null;
      await repo.saveGame(game, { now: true });
    } else {
      games.set(game.code, game);
    }
  }
}

async function init(server) {
  io = server;
  await restore();
}

module.exports = {
  games,
  init,
  createGame,
  hostAction,
  joinGame,
  leaveGame,
  answer,
  selfNext,
  usePowerup,
  reportAlert,
  endGame,
  emitHost,
};
