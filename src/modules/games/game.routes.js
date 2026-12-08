const { Router } = require("express");
const ctrl = require("./game.controller");
const rateLimit = require("../../utils/rateLimit");

const router = Router();

// checking join codes: 60 per IP every 5 minutes, so codes can't be guessed one by one
router.get("/:code", rateLimit({ windowMs: 5 * 60 * 1000, max: 60, message: "Too many tries. Wait a few minutes." }), ctrl.getByCode);

module.exports = router;
