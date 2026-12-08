const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const { CLIENT_ORIGIN } = require("./config/env");
const { notFound, errorHandler } = require("./middlewares/error.middleware");

const authRoutes = require("./modules/auth/auth.routes");
const quizRoutes = require("./modules/quizzes/quiz.routes");
const gameRoutes = require("./modules/games/game.routes");
const reportRoutes = require("./modules/reports/report.routes");
const adminRoutes = require("./modules/admin/admin.routes");
const activityRoutes = require("./modules/activity/activity.routes");

const app = express();

// Behind a reverse proxy (Render, Nginx...) set TRUST_PROXY=1 so rate limits and logs see the
// real visitor IP. Left off locally, so a client can't fake its IP with X-Forwarded-For.
if (process.env.TRUST_PROXY) app.set("trust proxy", Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY);

app.use(helmet());
app.use(cors({ origin: CLIENT_ORIGIN }));
app.use(express.json({ limit: "2mb" }));
app.use(morgan("dev"));

app.get("/api/health", (_req, res) => res.json({ ok: true }));
app.use("/api/auth", authRoutes);
app.use("/api/quizzes", quizRoutes);
app.use("/api/games", gameRoutes);
app.use("/api/reports", reportRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/activity", activityRoutes);

app.use(notFound);
app.use(errorHandler);

module.exports = app;
