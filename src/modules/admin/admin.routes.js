const { Router } = require("express");
const { requireAuth, requireRole } = require("../../middlewares/auth.middleware");
const service = require("./admin.service");

const router = Router();

// requireRole() with no roles lets only SUPER_ADMIN through
router.use(requireAuth, requireRole());

const q = (req) => ({ q: req.query.q, p: req.query.page, size: req.query.pageSize });

router.get("/overview", async (req, res) => res.json(await service.overview({ days: req.query.days })));
router.get("/users", async (req, res) => res.json(await service.users(q(req))));
router.get("/users/:id", async (req, res) => res.json(await service.userDetail(req.params.id)));
router.get("/quizzes", async (req, res) => res.json(await service.quizzes({ ...q(req), ownerId: req.query.ownerId })));
router.get("/games", async (req, res) => res.json(await service.games({ ...q(req), status: req.query.status, hostId: req.query.hostId })));
router.get("/logs", async (req, res) => res.json(await service.logs({ ...q(req), action: req.query.action, userId: req.query.userId })));

router.get("/live", async (_req, res) => res.json(await service.live()));
router.get("/players", async (req, res) => res.json(await service.players({ ...q(req), flagged: req.query.flagged })));
router.get("/security", async (req, res) => res.json(await service.security({ days: req.query.days })));
router.get("/system", async (_req, res) => res.json(await service.system()));

module.exports = router;
