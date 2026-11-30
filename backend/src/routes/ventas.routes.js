const { Router } = require("express");
const asyncHandler = require("../middleware/asyncHandler");
const requireSeccion = require("../middleware/requireSeccion");
const controller = require("../controllers/ventas.controller");

const router = Router();

router.get("/", requireSeccion("historial"), asyncHandler(controller.listar));
router.get("/caja/:cajaId", requireSeccion("historial"), asyncHandler(controller.listarCaja));
router.get("/:id", requireSeccion("historial"), asyncHandler(controller.obtener));
router.post("/", requireSeccion("caja"), asyncHandler(controller.crear));
router.post("/:id/devolucion", requireSeccion("historial"), asyncHandler(controller.crearDevolucion));
router.post("/:id/anular", requireSeccion("historial"), asyncHandler(controller.anular));

module.exports = router;
