const http = require("http");
const { Server } = require("socket.io");
const { PORT, CLIENT_ORIGIN } = require("./config/env");
const { prisma } = require("./config/db");
const app = require("./app");
const registerGameSockets = require("./modules/games/game.socket");

async function start() {
  await prisma.$connect();

  const server = http.createServer(app);
  const io = new Server(server, {
    cors: { origin: CLIENT_ORIGIN },
    maxHttpBufferSize: 100_000, // 100 KB per message is plenty for answers; stops huge payloads
  });
  await registerGameSockets(io);

  server.listen(PORT, () => console.log(`quiz-api listening on http://localhost:${PORT}`));
}

// A stray rejected promise (e.g. a DB hiccup) should be logged, not end every running game.
process.on("unhandledRejection", (err) => console.error("Unhandled rejection:", err));

start().catch((err) => {
  console.error("Failed to start:", err.message);
  process.exit(1);
});
