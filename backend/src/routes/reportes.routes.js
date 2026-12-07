const { Router } = require("express");
const asyncHandler = require("../middleware/asyncHandler");
const requireSeccion = require("../middleware/requireSeccion");
const controller = require("../controllers/reportes.controller");

const router = Router();
router.use(requireSeccion("reportes"));

router.get("/filtros", asyncHandler(controller.filtros));
router.get("/ventas-periodo", asyncHandler(controller.ventasPeriodo));
router.get("/productos", asyncHandler(controller.productos));
router.get("/categorias", asyncHandler(controller.categorias));
router.get("/vendedores", asyncHandler(controller.vendedores));
router.get("/medios-pago", asyncHandler(controller.mediosPago));
router.get("/inventario", asyncHandler(controller.inventario));
router.get("/compras", asyncHandler(controller.compras));

module.exports = router;
