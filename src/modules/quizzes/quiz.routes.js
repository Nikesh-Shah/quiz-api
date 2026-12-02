const { Router } = require("express");
const { requireAuth, optionalAuth } = require("../../middlewares/auth.middleware");
const ctrl = require("./quiz.controller");
const gameCtrl = require("../games/game.controller");

const router = Router();

router.get("/mine", requireAuth, ctrl.listMine);
router.get("/library", ctrl.listLibrary);
router.get("/:id", optionalAuth, ctrl.getOne);
router.post("/", requireAuth, ctrl.create);
router.put("/:id", requireAuth, ctrl.update);
router.delete("/:id", requireAuth, ctrl.remove);
router.post("/:id/duplicate", requireAuth, ctrl.duplicate);
router.post("/:id/games", requireAuth, gameCtrl.create);

module.exports = router;
