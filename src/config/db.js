const { PrismaClient } = require("@prisma/client");
const { PrismaPg } = require("@prisma/adapter-pg");
const { DATABASE_URL } = require("./env");

const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: DATABASE_URL,
    max: Number(process.env.DB_POOL_MAX) || 20, // connections shared by all requests and game saves
    connectionTimeoutMillis: 10_000, // fail a query after 10s waiting for a connection instead of hanging
    idleTimeoutMillis: 30_000,
  }),
});

module.exports = { prisma };
