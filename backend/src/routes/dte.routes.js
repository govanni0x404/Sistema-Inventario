const { Router } = require("express");
const asyncHandler = require("../middleware/asyncHandler");
const requireAdmin = require("../middleware/requireAdmin");
const requireSeccion = require("../middleware/requireSeccion");
const controller = require("../controllers/dte.controller");

// Facturación electrónica. Sección "facturacion" (deshabilitada por defecto para roles no admin).
// La configuración (emisor, certificado, CAF, modo prueba) es solo para administradores.
// Caja no necesita "facturacion" para emitir boleta/factura: lo hace desde POST /api/ventas.
const router = Router();
const facturacion = requireSeccion("facturacion");

// Disponibles para Caja/Historial (saber si se puede emitir e imprimir el documento).
router.get("/estado", requireSeccion("caja", "historial", "facturacion"), asyncHandler(controller.estado));
router.get("/documentos/:id/impresion", requireSeccion("caja", "historial", "facturacion"), asyncHandler(controller.impresion));

router.get("/emisor", facturacion, asyncHandler(controller.obtenerEmisor));
router.put("/emisor", requireAdmin, asyncHandler(controller.actualizarEmisor));
router.post("/certificado", requireAdmin, asyncHandler(controller.cargarCertificado));
router.delete("/certificado", requireAdmin, asyncHandler(controller.eliminarCertificado));

router.get("/cafs", facturacion, asyncHandler(controller.listarCafs));
router.post("/cafs", requireAdmin, asyncHandler(controller.cargarCaf));
router.delete("/cafs/:id", requireAdmin, asyncHandler(controller.eliminarCaf));
router.get("/folios", facturacion, asyncHandler(controller.folios));

router.post("/modo-prueba/activar", requireAdmin, asyncHandler(controller.activarModoPrueba));
router.post("/modo-prueba/desactivar", requireAdmin, asyncHandler(controller.desactivarModoPrueba));

router.get("/documentos", facturacion, asyncHandler(controller.listarDocumentos));
router.get("/documentos/:id", facturacion, asyncHandler(controller.obtenerDocumento));
router.get("/documentos/:id/xml", facturacion, asyncHandler(controller.descargarXml));
router.post("/documentos/:id/enviar", facturacion, asyncHandler(controller.enviarDocumento));
router.post("/documentos/:id/reemitir", facturacion, asyncHandler(controller.reemitirDocumento));
router.post("/guias", facturacion, asyncHandler(controller.crearGuia));
router.post("/notas", facturacion, asyncHandler(controller.crearNota));

router.get("/envios", facturacion, asyncHandler(controller.listarEnvios));
router.post("/envios/pendientes", requireAdmin, asyncHandler(controller.enviarPendientes));
router.post("/envios/:id/consultar", facturacion, asyncHandler(controller.consultarEnvio));

module.exports = router;
