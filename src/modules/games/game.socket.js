const { userFromToken } = require("../auth/auth.service");
const engine = require("./game.engine");
const { canManage } = require("../../utils/permissions");
const { logActivity } = require("../../utils/activity");

// Joining with a wrong code: at most 30 tries per IP every 5 minutes, so game codes can't be guessed.
const badJoins = new Map(); // ip -> { count, resetAt }
setInterval(() => {
  const now = Date.now();
  for (const [ip, h] of badJoins) if (h.resetAt <= now) badJoins.delete(ip);
}, 5 * 60 * 1000).unref();
const tooManyBadJoins = (ip) => (badJoins.get(ip)?.resetAt ?? 0) > Date.now() && badJoins.get(ip).count >= 30;
function countBadJoin(ip) {
  const now = Date.now();
  const h = badJoins.get(ip);
  if (!h || h.resetAt <= now) badJoins.set(ip, { count: 1, resetAt: now + 5 * 60 * 1000 });
  else h.count++;
}

const reply = (ack, value) => typeof ack === "function" && ack(value);

const RATE_WINDOW_MS = 1000;
const RATE_MAX = 20; // events per socket per second; extra events are dropped

/**
 * socket.on with guards: an error in a handler is logged and answered instead of
 * crashing the whole server, and a client flooding events is throttled.
 */
function guard(socket) {
  let windowStart = 0;
  let count = 0;
  return (event, handler) =>
    socket.on(event, async (...args) => {
      const ack = typeof args[args.length - 1] === "function" ? args[args.length - 1] : null;
      const now = Date.now();
      if (now - windowStart > RATE_WINDOW_MS) {
        windowStart = now;
        count = 0;
      }
      if (event !== "disconnect" && ++count > RATE_MAX) return reply(ack, { error: "Slow down" });
      try {
        await handler(...args);
      } catch (err) {
        console.error(`Socket event ${event} failed:`, err);
        reply(ack, { error: "Something went wrong" });
      }
    });
}

/** Real-time events for hosts and players. */
async function registerGameSockets(io) {
  await engine.init(io);

  io.on("connection", (socket) => {
    const on = guard(socket);
    const playerCtx = () => {
      const game = engine.games.get(socket.data.code);
      const player = game?.players.find((p) => p.id === socket.data.playerId && !p.kicked);
      return player ? { game, player } : null;
    };

    // ----- host -----

    on("host:join", async ({ code, token } = {}, ack) => {
      const user = await userFromToken(token).catch(() => null);
      const game = engine.games.get(String(code));
      if (!user || !game || !canManage(user, game.hostId)) return reply(ack, { error: "Game not found" });
      socket.data.hostCode = game.code;
      socket.data.hostUser = { id: user.id, name: user.name, email: user.email };
      socket.join(`host:${game.code}`);
      reply(ack, { ok: true });
      engine.emitHost(game);
    });

    on("host:action", ({ action, playerId } = {}, ack) => {
      const game = engine.games.get(socket.data.hostCode);
      if (!game) return reply(ack, { error: "Game not found" });
      const kicked = action === "kick" ? game.players.find((p) => p.id === playerId)?.name : undefined;
      const before = game.status;
      engine.hostAction(game, action, playerId);
      // log the host's decisions (not every "next question", which would flood the log)
      const LOGGED = { start: "game.host_start", end: "game.host_end", kick: "game.kick", toggleWarn: "game.toggle_warnings" };
      if (LOGGED[action] && !(action === "start" && before !== "lobby")) {
        logActivity({ ip: socket.handshake.address }, LOGGED[action], {
          user: socket.data.hostUser,
          target: action === "kick" ? kicked || "a player" : game.quizTitle,
          detail: {
            gameId: game.id,
            code: game.code,
            quiz: game.quizTitle,
            ...(action === "toggleWarn" ? { warnings: game.settings.warnStudents !== false } : {}),
          },
        });
      }
      reply(ack, { ok: true });
    });

    // ----- player -----

    on("player:join", ({ code, name, avatar, playerId } = {}, ack) => {
      const ip = socket.handshake.address;
      if (tooManyBadJoins(ip)) return reply(ack, { error: "Too many wrong codes. Wait a few minutes and try again." });
      const game = engine.games.get(String(code));
      if (!game) {
        countBadJoin(ip);
        return reply(ack, { error: "No game found with that code" });
      }
      // one player per connection: a script can't add hundreds of players over a single socket
      // (a player the teacher removed may join again as someone new, with a new name and avatar)
      if (socket.data.playerId && socket.data.playerId !== playerId && playerCtx()) return reply(ack, { error: "Already joined" });
      const result = engine.joinGame(game, { name, avatar, playerId }, socket.id);
      if (result.error) return reply(ack, result);
      socket.data.code = game.code;
      socket.data.playerId = result.player.id;
      reply(ack, { ok: true, playerId: result.player.id });
    });

    on("player:answer", (payload = {}, ack) => {
      const ctx = playerCtx();
      if (!ctx) return reply(ack, { error: "Not in a game" });
      reply(ack, engine.answer(ctx.game, ctx.player, payload));
    });

    on("player:next", () => {
      const ctx = playerCtx();
      if (ctx) engine.selfNext(ctx.game, ctx.player);
    });

    on("player:powerup", ({ type } = {}) => {
      const ctx = playerCtx();
      if (ctx) engine.usePowerup(ctx.game, ctx.player, type);
    });

    on("player:alert", ({ type } = {}) => {
      const ctx = playerCtx();
      if (ctx) engine.reportAlert(ctx.game, ctx.player, String(type));
    });

    on("disconnect", () => {
      const ctx = playerCtx();
      if (ctx) engine.leaveGame(ctx.game, ctx.player, socket.id);
    });
  });
}

module.exports = registerGameSockets;
