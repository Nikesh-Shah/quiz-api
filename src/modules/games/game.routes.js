const { Router } = require("express");
const ctrl = require("./game.controller");

const router = Router();

router.get("/:code", ctrl.getByCode);

module.exports = router;
