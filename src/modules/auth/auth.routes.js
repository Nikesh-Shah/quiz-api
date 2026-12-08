const { Router } = require("express");
const { requireAuth } = require("../../middlewares/auth.middleware");
const rateLimit = require("../../utils/rateLimit");
const { logActivity } = require("../../utils/activity");
const ctrl = require("./auth.controller");

const router = Router();

// 20 sign-in / sign-up attempts per IP every 15 minutes stops password guessing
const authLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  onLimit: (req) => logActivity(req, "auth.rate_limited", { user: null, email: String(req.body?.email || "").trim().toLowerCase() }),
});

router.post("/register", authLimit, ctrl.register);
router.post("/login", authLimit, ctrl.login);
router.post("/google", authLimit, ctrl.google);
router.get("/me", requireAuth, ctrl.me);
router.post("/logout", requireAuth, ctrl.logout);

module.exports = router;
