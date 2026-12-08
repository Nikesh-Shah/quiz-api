const { Router } = require("express");
const { requireAuth } = require("../../middlewares/auth.middleware");
const rateLimit = require("../../utils/rateLimit");
const HttpError = require("../../utils/httpError");
const { logActivity } = require("../../utils/activity");

/*
 * Things that happen only in the browser (reading a PDF, exporting a CSV...) are reported
 * here so they show up in the admin activity log. Only known events are accepted, and only
 * short string/number details, so this can't be used to fill the log with junk.
 */
const EVENTS = {
  "import.pdf": ["file", "sizeKb", "chars"],
  "import.pdf_failed": ["file", "reason"],
  "import.add": ["count", "source"],
  "report.view": ["gameId", "quiz"],
  "report.export": ["gameId", "quiz", "players"],
};

const router = Router();

router.post("/", requireAuth, rateLimit({ windowMs: 60 * 1000, max: 60 }), (req, res) => {
  const event = String(req.body?.event || "");
  const keys = EVENTS[event];
  if (!keys) throw new HttpError(400, "Unknown event");
  const input = req.body?.detail && typeof req.body.detail === "object" ? req.body.detail : {};
  const detail = {};
  for (const k of keys) {
    const v = input[k];
    if (typeof v === "number" && Number.isFinite(v)) detail[k] = v;
    else if (typeof v === "string") detail[k] = v.slice(0, 120);
  }
  const target = String(detail.file ?? detail.quiz ?? "");
  logActivity(req, event, { target, detail });
  res.json({ ok: true });
});

module.exports = router;
