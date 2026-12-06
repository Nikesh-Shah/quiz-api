const { Router } = require("express");
const { requireAuth } = require("../../middlewares/auth.middleware");
const ctrl = require("./auth.controller");

const router = Router();

router.post("/register", ctrl.register);
router.post("/login", ctrl.login);
router.post("/google", ctrl.google);
router.get("/me", requireAuth, ctrl.me);
router.post("/logout", requireAuth, ctrl.logout);

module.exports = router;
