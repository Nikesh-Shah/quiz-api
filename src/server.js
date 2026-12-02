const http = require("http");
const { Server } = require("socket.io");
const { PORT, CLIENT_ORIGIN } = require("./config/env");
const { prisma } = require("./config/db");
const app = require("./app");
const registerGameSockets = require("./modules/games/game.socket");

async function start() {
  await prisma.$connect();

  const server = http.createServer(app);
  const io = new Server(server, { cors: { origin: CLIENT_ORIGIN } });
  await registerGameSockets(io);

  server.listen(PORT, () => console.log(`quiz-api listening on http://localhost:${PORT}`));
}

start().catch((err) => {
  console.error("Failed to start:", err.message);
  process.exit(1);
});
