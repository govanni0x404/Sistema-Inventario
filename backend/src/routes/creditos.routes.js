const { Router } = require("express");
const asyncHandler = require("../middleware/asyncHandler");
const requireSeccion = require("../middleware/requireSeccion");
const { listar, resumen, cobrar } = require("../controllers/creditos.controller");

const router = Router();
router.use(requireSeccion("caja"));
router.get("/:clienteId/resumen", asyncHandler(resumen));
router.get("/:clienteId", asyncHandler(listar));
router.post("/:clienteId", asyncHandler(cobrar));

module.exports = router;
