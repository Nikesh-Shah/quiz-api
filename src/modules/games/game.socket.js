const { userFromToken } = require("../auth/auth.service");
const engine = require("./game.engine");
const { canManage } = require("../../utils/permissions");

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
      socket.join(`host:${game.code}`);
      reply(ack, { ok: true });
      engine.emitHost(game);
    });

    on("host:action", ({ action, playerId } = {}, ack) => {
      const game = engine.games.get(socket.data.hostCode);
      if (!game) return reply(ack, { error: "Game not found" });
      engine.hostAction(game, action, playerId);
      reply(ack, { ok: true });
    });

    // ----- player -----

    on("player:join", ({ code, name, avatar, playerId } = {}, ack) => {
      const game = engine.games.get(String(code));
      if (!game) return reply(ack, { error: "No game found with that code" });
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
