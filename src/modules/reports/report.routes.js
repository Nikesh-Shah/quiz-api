const { Router } = require("express");
const { requireAuth } = require("../../middlewares/auth.middleware");
const ctrl = require("./report.controller");

const router = Router();

router.use(requireAuth);
router.get("/", ctrl.list);
router.get("/:id", ctrl.getOne);
router.post("/:id/end", ctrl.end);
router.delete("/:id", ctrl.remove);

module.exports = router;
