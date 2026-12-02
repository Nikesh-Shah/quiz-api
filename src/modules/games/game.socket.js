const { userFromToken } = require("../auth/auth.service");
const engine = require("./game.engine");
const { canManage } = require("../../utils/permissions");

const reply = (ack, value) => typeof ack === "function" && ack(value);

/** Real-time events for hosts and players. */
async function registerGameSockets(io) {
  await engine.init(io);

  io.on("connection", (socket) => {
    const playerCtx = () => {
      const game = engine.games.get(socket.data.code);
      const player = game?.players.find((p) => p.id === socket.data.playerId && !p.kicked);
      return player ? { game, player } : null;
    };

    // ----- host -----

    socket.on("host:join", async ({ code, token } = {}, ack) => {
      const user = await userFromToken(token).catch(() => null);
      const game = engine.games.get(String(code));
      if (!user || !game || !canManage(user, game.hostId)) return reply(ack, { error: "Game not found" });
      socket.data.hostCode = game.code;
      socket.join(`host:${game.code}`);
      reply(ack, { ok: true });
      engine.emitHost(game);
    });

    socket.on("host:action", ({ action, playerId } = {}, ack) => {
      const game = engine.games.get(socket.data.hostCode);
      if (!game) return reply(ack, { error: "Game not found" });
      engine.hostAction(game, action, playerId);
      reply(ack, { ok: true });
    });

    // ----- player -----

    socket.on("player:join", ({ code, name, avatar, playerId } = {}, ack) => {
      const game = engine.games.get(String(code));
      if (!game) return reply(ack, { error: "No game found with that code" });
      const result = engine.joinGame(game, { name, avatar, playerId }, socket.id);
      if (result.error) return reply(ack, result);
      socket.data.code = game.code;
      socket.data.playerId = result.player.id;
      reply(ack, { ok: true, playerId: result.player.id });
    });

    socket.on("player:answer", (payload = {}, ack) => {
      const ctx = playerCtx();
      if (!ctx) return reply(ack, { error: "Not in a game" });
      reply(ack, engine.answer(ctx.game, ctx.player, payload));
    });

    socket.on("player:next", () => {
      const ctx = playerCtx();
      if (ctx) engine.selfNext(ctx.game, ctx.player);
    });

    socket.on("player:powerup", ({ type } = {}) => {
      const ctx = playerCtx();
      if (ctx) engine.usePowerup(ctx.game, ctx.player, type);
    });

    socket.on("player:alert", ({ type } = {}) => {
      const ctx = playerCtx();
      if (ctx) engine.reportAlert(ctx.game, ctx.player, String(type));
    });

    socket.on("disconnect", () => {
      const ctx = playerCtx();
      if (ctx) engine.leaveGame(ctx.game, ctx.player, socket.id);
    });
  });
}

module.exports = registerGameSockets;
