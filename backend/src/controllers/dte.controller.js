// Facturación electrónica (SII): configuración, documentos, guías, notas y envíos.
// Contrato para el frontend: src/lib/dte/API-INTEGRACION.md.
const { z } = require("zod");
const prisma = require("../lib/prisma");
const HttpError = require("../lib/HttpError");
const {
  rutValido, normalizarRut, aIso88591, tedParaPdf417, bytesPdf417, PARAMETROS_PDF417, IND_TRASLADO, TIPOS_DTE,
} = require("../lib/dte");
const config = require("../services/dteConfiguracion");
const envios = require("../services/dte.service");
const {
  NOMBRES_CORTOS, contextoEmision, emitirDocumento, datosEmisorDte, receptorDesdeCliente,
  receptorDeDocumento, referenciaA, resumenDocumento, obtenerEmisor,
} = require("../services/dteEmision");

function invalido(res, parsed) {
  return res.status(400).json({ error: "Datos inválidos", detalles: parsed.error.flatten() });
}

const textoOpcional = (max) =>
  z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), z.string().trim().max(max).nullable().optional());
const rutSchema = z.string().trim().refine(rutValido, "RUT inválido (revisa el dígito verificador)").transform((r) => normalizarRut(r));
const fechaSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Usa el formato AAAA-MM-DD").transform((f) => new Date(`${f}T00:00:00Z`));

// ---- Emisor --------------------------------------------------------------------------------------

const emisorSchema = z.object({
  rut: rutSchema,
  razonSocial: z.string().trim().min(1, "La razón social es obligatoria").max(100),
  giro: z.string().trim().min(1, "El giro es obligatorio").max(80),
  actecos: z.array(z.coerce.number().int().min(1).max(999999)).min(1, "Indica al menos un código de actividad").max(4, "Máximo 4 códigos de actividad"),
  direccion: z.string().trim().min(1, "La dirección es obligatoria").max(70),
  comuna: z.string().trim().min(1, "La comuna es obligatoria").max(20),
  ciudad: textoOpcional(20),
  codigoSucursal: z.coerce.number().int().positive().nullable().optional(),
  fechaResolucion: fechaSchema.nullable().optional(),
  numeroResolucion: z.coerce.number().int().min(0).default(0),
  ambiente: z.enum(["certificacion", "produccion"]).default("certificacion"),
  habilitado: z.boolean().optional(),
});

async function obtenerEmisorHttp(req, res) {
  res.json(await config.emisorParaRespuesta());
}

async function actualizarEmisor(req, res) {
  const parsed = emisorSchema.safeParse(req.body);
  if (!parsed.success) return invalido(res, parsed);
  await config.guardarEmisor(parsed.data, req.user);
  res.json(await config.emisorParaRespuesta());
}

async function estado(req, res) {
  res.json(await config.disponibilidadDocumentos());
}

// ---- Certificado ---------------------------------------------------------------------------------

const certificadoSchema = z.object({
  archivo: z.string().trim().min(1, "Adjunta el archivo .pfx/.p12").max(400_000, "El archivo es demasiado grande")
    .refine((v) => /^[A-Za-z0-9+/=\s]+$/.test(v.replace(/^data:[^,]*,/, "")), "El archivo debe venir en base64")
    .transform((v) => v.replace(/^data:[^,]*,/, "").replace(/\s+/g, "")),
  password: z.string().max(200),
});

async function cargarCertificado(req, res) {
  const parsed = certificadoSchema.safeParse(req.body);
  if (!parsed.success) return invalido(res, parsed);
  await config.cargarCertificadoEmisor(parsed.data, req.user);
  res.status(201).json(await config.emisorParaRespuesta());
}

async function eliminarCertificado(req, res) {
  await config.eliminarCertificadoEmisor(req.user);
  res.json(await config.emisorParaRespuesta());
}

// ---- CAF y folios ----------------------------------------------------------------------------------

async function listarCafs(req, res) {
  const emisor = await obtenerEmisor();
  const where = {};
  if (req.query.ambiente) where.ambiente = String(req.query.ambiente);
  else if (emisor) where.ambiente = emisor.modoPrueba ? "prueba" : emisor.ambiente;
  if (req.query.tipo) where.tipoDte = Number(req.query.tipo);
  const cafs = await prisma.caf.findMany({ where, orderBy: [{ tipoDte: "asc" }, { folioDesde: "asc" }] });
  res.json(cafs.map(config.serializarCaf));
}

const cafSchema = z.object({ xml: z.string().min(1, "Pega o adjunta el contenido del archivo CAF").max(200_000) });

async function cargarCaf(req, res) {
  const parsed = cafSchema.safeParse(req.body);
  if (!parsed.success) return invalido(res, parsed);
  const caf = await config.cargarCaf(parsed.data.xml, req.user);
  res.status(201).json(config.serializarCaf(caf));
}

async function eliminarCaf(req, res) {
  res.json(await config.eliminarCaf(req.params.id, req.user));
}

async function folios(req, res) {
  const emisor = await obtenerEmisor();
  const ambiente = emisor ? (emisor.modoPrueba ? "prueba" : emisor.ambiente) : "certificacion";
  res.json({ ambiente, modoPrueba: Boolean(emisor?.modoPrueba), tipos: await config.resumenFolios(prisma, ambiente) });
}

// ---- Modo prueba -----------------------------------------------------------------------------------

async function activarModoPrueba(req, res) {
  await config.activarModoPrueba(req.user);
  res.json(await config.emisorParaRespuesta());
}

async function desactivarModoPrueba(req, res) {
  await config.desactivarModoPrueba(req.user);
  res.json(await config.emisorParaRespuesta());
}

// ---- Documentos ------------------------------------------------------------------------------------

function fecha(d) {
  return d instanceof Date ? d.toISOString().slice(0, 10) : d;
}

function serializarListado(doc) {
  return {
    ...resumenDocumento(doc),
    receptor: { rut: doc.receptorRut, razonSocial: doc.receptorRazonSocial },
    montoNeto: doc.montoNeto,
    montoExento: doc.montoExento,
    iva: doc.iva,
    ventaId: doc.ventaId,
    devolucionId: doc.devolucionId,
    documentoReferenciaId: doc.documentoReferenciaId,
    reemplazaAId: doc.reemplazaAId ?? null,
    reemplazadoPorId: doc.reemplazadoPor?.id ?? null,
    intentos: doc.intentos,
    envio: doc.envio ? { id: doc.envio.id, trackId: doc.envio.trackId, estado: doc.envio.estado } : null,
    emitidoPor: doc.emitidoPor,
    creadoEn: doc.creadoEn,
  };
}

function serializarDetalle(doc) {
  const detalle = doc.detalle || {};
  return {
    ...serializarListado(doc),
    receptor: {
      rut: doc.receptorRut, razonSocial: doc.receptorRazonSocial, giro: doc.receptorGiro,
      direccion: doc.receptorDireccion, comuna: doc.receptorComuna, ciudad: doc.receptorCiudad,
    },
    lineas: detalle.lineas || [],
    descuentosGlobales: detalle.globales || [],
    montosBrutos: Boolean(detalle.montosBrutos),
    formaPago: detalle.formaPago ?? null,
    referencias: (doc.referencias || []).map((r) => ({ ...r, nombreTipo: TIPOS_DTE[r.tipoDocumento] || null })),
    traslado: doc.traslado || null,
    ted: tedParaPdf417(doc.ted),
    documentoReferencia: resumenDocumento(doc.documentoReferencia),
    documentosRelacionados: (doc.documentosQueReferencian || []).map((d) => resumenDocumento(d)),
    reemplazaA: resumenDocumento(doc.reemplazaA),
    reemplazadoPor: resumenDocumento(doc.reemplazadoPor),
  };
}

const listadoSchema = z.object({
  tipo: z.coerce.number().int().optional(),
  estado: z.enum(["generado", "enviado", "aceptado", "reparos", "rechazado", "error", "prueba", "reemplazado"]).optional(),
  desde: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Usa el formato AAAA-MM-DD").optional(),
  hasta: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Usa el formato AAAA-MM-DD").optional(),
  folio: z.coerce.number().int().positive().optional(),
  esPrueba: z.enum(["true", "false"]).optional(),
  pagina: z.coerce.number().int().min(1).max(100_000).default(1),
  porPagina: z.coerce.number().int().min(1).max(100).default(25),
});

async function listarDocumentos(req, res) {
  const parsed = listadoSchema.safeParse(req.query);
  if (!parsed.success) return invalido(res, parsed);
  const { tipo, estado: estadoDoc, desde, hasta, folio, esPrueba, pagina, porPagina } = parsed.data;
  const where = {};
  if (tipo) where.tipoDte = tipo;
  if (estadoDoc) where.estado = estadoDoc;
  if (folio) where.folio = folio;
  if (esPrueba) where.esPrueba = esPrueba === "true";
  if (desde || hasta) {
    where.fechaEmision = {};
    if (desde) where.fechaEmision.gte = new Date(`${desde}T00:00:00Z`);
    if (hasta) where.fechaEmision.lte = new Date(`${hasta}T00:00:00Z`);
  }
  const [total, filas] = await prisma.$transaction([
    prisma.documentoTributario.count({ where }),
    prisma.documentoTributario.findMany({
      where,
      include: { envio: { select: { id: true, trackId: true, estado: true } }, reemplazadoPor: { select: { id: true } } },
      orderBy: [{ creadoEn: "desc" }, { id: "desc" }],
      skip: (pagina - 1) * porPagina,
      take: porPagina,
    }),
  ]);
  res.json({ total, pagina, porPagina, filas: filas.map(serializarListado) });
}

async function buscarDocumento(id) {
  const doc = await prisma.documentoTributario.findUnique({
    where: { id },
    include: {
      envio: { select: { id: true, trackId: true, estado: true } },
      documentoReferencia: true,
      documentosQueReferencian: true,
      reemplazaA: true,
      reemplazadoPor: true,
    },
  });
  if (!doc) throw new HttpError(404, "Documento no encontrado");
  return doc;
}

async function obtenerDocumento(req, res) {
  res.json(serializarDetalle(await buscarDocumento(req.params.id)));
}

async function descargarXml(req, res) {
  const doc = await prisma.documentoTributario.findUnique({ where: { id: req.params.id }, select: { xml: true, tipoDte: true, folio: true, esPrueba: true } });
  if (!doc) throw new HttpError(404, "Documento no encontrado");
  const nombre = `DTE_T${doc.tipoDte}_F${doc.folio}${doc.esPrueba ? "_PRUEBA" : ""}.xml`;
  res.set("Content-Type", "application/xml; charset=ISO-8859-1");
  res.set("Content-Disposition", `attachment; filename="${nombre}"`);
  res.send(aIso88591(doc.xml));
}

const FORMAS_PAGO = { 1: "Contado", 2: "Crédito", 3: "Sin costo" };

async function impresion(req, res) {
  const doc = await buscarDocumento(req.params.id);
  const emisorActual = await obtenerEmisor();
  const detalle = doc.detalle || {};
  const emisor = detalle.emisor || (emisorActual ? datosEmisorDte(emisorActual) : null);
  const anio = emisorActual?.fechaResolucion ? emisorActual.fechaResolucion.getUTCFullYear() : null;
  const numero = emisorActual?.numeroResolucion ?? 0;
  res.json({
    documento: {
      id: doc.id,
      tipoDte: doc.tipoDte,
      nombreTipo: (NOMBRES_CORTOS[doc.tipoDte] || TIPOS_DTE[doc.tipoDte]).toUpperCase(),
      folio: doc.folio,
      fechaEmision: fecha(doc.fechaEmision),
      estado: doc.estado,
      esPrueba: doc.esPrueba,
      ambiente: doc.ambiente,
    },
    emisor: emisor && {
      rut: emisor.rut,
      razonSocial: emisor.razonSocial,
      giro: emisor.giro,
      actecos: [].concat(emisor.acteco ?? []),
      direccion: emisor.direccion,
      comuna: emisor.comuna,
      ciudad: emisor.ciudad ?? null,
      sucursalSii: emisor.codigoSucursalSii ?? null,
    },
    receptor: {
      rut: doc.receptorRut, razonSocial: doc.receptorRazonSocial, giro: doc.receptorGiro,
      direccion: doc.receptorDireccion, comuna: doc.receptorComuna, ciudad: doc.receptorCiudad,
    },
    lineas: (detalle.lineas || []).map((l) => ({
      numero: l.numero,
      codigo: l.codigo?.valor ?? null,
      nombre: l.nombre,
      descripcion: l.descripcion ?? null,
      cantidad: Number(l.cantidad),
      unidad: l.unidad ?? null,
      precio: l.precio === null || l.precio === undefined ? null : Number(l.precio),
      descuentoMonto: l.descuentoMonto ?? null,
      recargoMonto: l.recargoMonto ?? null,
      exento: Boolean(l.exento),
      montoItem: l.montoItem,
    })),
    descuentosGlobales: (detalle.globales || []).map((g) => ({
      glosa: g.glosa, tipo: g.movimiento === "R" ? "recargo" : "descuento", monto: g.monto, exento: Boolean(g.exento),
    })),
    totales: {
      neto: doc.montoNeto,
      exento: doc.montoExento,
      iva: doc.iva,
      tasaIva: detalle.tasaIva ? Number(detalle.tasaIva) : null,
      total: doc.montoTotal,
      montosBrutos: Boolean(detalle.montosBrutos),
    },
    formaPago: detalle.formaPago ? { codigo: detalle.formaPago, glosa: FORMAS_PAGO[detalle.formaPago] } : null,
    referencias: (doc.referencias || []).map((r) => ({
      tipoDocumento: r.tipoDocumento,
      nombreTipo: TIPOS_DTE[r.tipoDocumento] || String(r.tipoDocumento),
      folio: r.folio,
      fecha: r.fecha,
      codigo: r.codigo ?? null,
      razon: r.razon ?? null,
    })),
    traslado: doc.traslado ? { ...doc.traslado, glosaIndicador: IND_TRASLADO[doc.traslado.indicador] || null } : null,
    timbre: {
      ted: tedParaPdf417(doc.ted),
      // Mismos datos en bytes ISO-8859-1 (base64): es lo que debe codificarse en el PDF417.
      tedBase64: bytesPdf417(doc.ted).toString("base64"),
      pdf417: { ...PARAMETROS_PDF417 },
      leyenda: "Timbre Electrónico SII",
      resolucion: anio !== null ? `Res. Ex. SII N° ${numero} de ${anio}` : null,
      verificacion: "Verifique documento: www.sii.cl",
    },
    leyendaPrueba: doc.esPrueba ? "DOCUMENTO DE PRUEBA - SIN VALIDEZ TRIBUTARIA" : null,
  });
}

// ---- Guías de despacho (52) -------------------------------------------------------------------------
// La guía NO mueve stock: es solo el documento tributario del traslado. Los movimientos de
// inventario se registran por su propio flujo (venta, transferencia entre bodegas, etc.).

const receptorSchema = z.object({
  rut: rutSchema,
  razonSocial: z.string().trim().min(1, "Falta la razón social").max(100),
  giro: textoOpcional(40),
  direccion: z.string().trim().min(1, "Falta la dirección").max(70),
  comuna: z.string().trim().min(1, "Falta la comuna").max(20),
  ciudad: textoOpcional(20),
});

const itemManualSchema = z.object({
  productoId: z.string().uuid().optional(),
  nombre: z.string().trim().min(1).max(80).optional(),
  codigo: textoOpcional(35),
  cantidad: z.coerce.number().positive("La cantidad debe ser mayor a 0").max(1_000_000_000),
  // Precio unitario en pesos enteros, IVA incluido (como en el resto de la app).
  precio: z.coerce.number().int("Usa pesos sin decimales").min(0).max(1_000_000_000).optional(),
  exento: z.boolean().optional(),
}).refine((i) => i.productoId || i.nombre, { message: "Cada ítem necesita productoId o nombre" });

const guiaSchema = z.object({
  clienteId: z.string().uuid().optional(),
  receptor: receptorSchema.optional(),
  indTraslado: z.coerce.number().int().min(1).max(9),
  tipoDespacho: z.coerce.number().int().min(1).max(3).optional(),
  items: z.array(itemManualSchema).min(1, "La guía debe tener al menos un ítem").max(60),
  transporte: z.object({
    patente: textoOpcional(8),
    rutTransportista: rutSchema.nullable().optional(),
    rutChofer: rutSchema.nullable().optional(),
    nombreChofer: textoOpcional(30),
    direccionDestino: textoOpcional(70),
    comunaDestino: textoOpcional(20),
    ciudadDestino: textoOpcional(20),
  }).refine((t) => !t.rutChofer || t.nombreChofer, { message: "Indica el nombre del chofer", path: ["nombreChofer"] }).optional(),
});

async function itemsConProductos(tx, items) {
  const ids = [...new Set(items.map((i) => i.productoId).filter(Boolean))];
  const productos = ids.length ? await tx.producto.findMany({ where: { id: { in: ids } } }) : [];
  const porId = new Map(productos.map((p) => [p.id, p]));
  return items.map((item) => {
    const producto = item.productoId ? porId.get(item.productoId) : null;
    if (item.productoId && !producto) throw new HttpError(404, `Producto no encontrado (${item.productoId})`);
    return {
      ...(producto && { productoId: producto.id }),
      nombre: item.nombre || producto.nombre,
      codigo: (item.codigo || producto?.sku) ? { tipo: "INT1", valor: item.codigo || producto.sku } : undefined,
      cantidad: item.cantidad,
      precio: item.precio ?? 0,
      ...((item.exento ?? producto?.tipoImpuesto === "exento") && { exento: true }),
    };
  });
}

async function crearGuia(req, res) {
  const parsed = guiaSchema.safeParse(req.body);
  if (!parsed.success) return invalido(res, parsed);
  const datos = parsed.data;
  const documento = await prisma.$transaction(async (tx) => {
    const ctx = await contextoEmision(tx);
    let receptor;
    if (datos.receptor) receptor = { ...datos.receptor };
    else if (datos.clienteId) {
      const cliente = await tx.cliente.findUnique({ where: { id: datos.clienteId } });
      if (!cliente) throw new HttpError(404, "Cliente no encontrado");
      receptor = receptorDesdeCliente(cliente);
    } else if (datos.indTraslado === 5) {
      // Traslado interno: el receptor es el propio emisor.
      const e = ctx.emisor;
      receptor = { rut: e.rut, razonSocial: e.razonSocial, giro: e.giro, direccion: e.direccion, comuna: e.comuna, ciudad: e.ciudad || undefined };
    } else {
      throw new HttpError(400, "Indica el receptor de la guía (receptor o clienteId)");
    }
    if (!receptor.rut || !rutValido(receptor.rut)) throw new HttpError(400, "El receptor no tiene un RUT válido");
    const t = datos.transporte || {};
    const traslado = {
      indicador: datos.indTraslado,
      ...(datos.tipoDespacho && { tipoDespacho: datos.tipoDespacho }),
      ...(t.patente && { patente: t.patente }),
      ...(t.rutTransportista && { rutTransportista: t.rutTransportista }),
      ...(t.rutChofer && { chofer: { rut: t.rutChofer, nombre: t.nombreChofer } }),
      ...(t.direccionDestino && { direccionDestino: t.direccionDestino }),
      ...(t.comunaDestino && { comunaDestino: t.comunaDestino }),
      ...(t.ciudadDestino && { ciudadDestino: t.ciudadDestino }),
    };
    return emitirDocumento(tx, {
      tipoDte: 52,
      receptor,
      items: await itemsConProductos(tx, datos.items),
      traslado,
      montosBrutos: true,
      usuario: req.user,
    }, ctx);
  }, { timeout: 20000 });
  res.status(201).json(serializarDetalle(await buscarDocumento(documento.id)));
}

// ---- Notas de crédito/débito manuales sobre una factura ----------------------------------------------

const notaSchema = z.object({
  tipoDte: z.union([z.literal(61), z.literal(56)]),
  documentoId: z.string().uuid(),
  codRef: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  razon: z.string().trim().min(1, "Indica la razón de la nota").max(90),
  items: z.array(itemManualSchema).max(60).optional(),
}).refine((n) => n.codRef !== 3 || (n.items && n.items.length > 0), { message: "Indica los ítems y montos a corregir", path: ["items"] })
  .refine((n) => !(n.codRef === 1 && n.tipoDte === 56), { message: "La nota de débito no anula documentos (use CodRef 2 o 3)", path: ["codRef"] });

async function crearNota(req, res) {
  const parsed = notaSchema.safeParse(req.body);
  if (!parsed.success) return invalido(res, parsed);
  const { tipoDte, documentoId, codRef, razon, items } = parsed.data;
  const documento = await prisma.$transaction(async (tx) => {
    const original = await tx.documentoTributario.findUnique({ where: { id: documentoId } });
    if (!original) throw new HttpError(404, "Documento a corregir no encontrado");
    if (original.tipoDte !== 33) throw new HttpError(400, "Las notas manuales solo se emiten sobre facturas electrónicas (33)");
    if (original.estado === "rechazado") throw new HttpError(409, "La factura fue rechazada por el SII: no admite notas");
    if (original.estado === "reemplazado") throw new HttpError(409, "La factura fue reemplazada por otra: emite la nota sobre la factura vigente");
    const ctx = await contextoEmision(tx);
    if (original.esPrueba !== ctx.esPrueba) {
      throw new HttpError(409, original.esPrueba
        ? "La factura es de prueba: activa el modo prueba para emitirle notas"
        : "La factura es real: desactiva el modo prueba para emitirle notas");
    }
    let lineas;
    let descuentosGlobales = [];
    if (codRef === 1) {
      lineas = original.detalle?.items || [];
      descuentosGlobales = original.detalle?.descuentosGlobales || [];
    } else if (codRef === 2) {
      lineas = [{ nombre: razon.slice(0, 80), cantidad: 1, precio: 0 }];
    } else {
      lineas = await itemsConProductos(tx, items);
    }
    return emitirDocumento(tx, {
      tipoDte,
      receptor: receptorDeDocumento(original, ctx.emisor),
      items: lineas,
      descuentosGlobales,
      referencias: [referenciaA(original, codRef, razon)],
      montosBrutos: true,
      documentoReferenciaId: original.id,
      usuario: req.user,
    }, ctx);
  }, { timeout: 20000 });
  res.status(201).json(serializarDetalle(await buscarDocumento(documento.id)));
}

// ---- Envíos al SII -------------------------------------------------------------------------------------

function serializarEnvio({ xml, respuestaRaw, ...envio }) {
  return { ...envio, documentos: envio.documentos?.map((d) => resumenDocumento(d)) };
}

async function listarEnvios(req, res) {
  const pagina = Math.max(1, Number.parseInt(req.query.pagina, 10) || 1);
  const porPagina = Math.min(100, Math.max(1, Number.parseInt(req.query.porPagina, 10) || 25));
  const where = req.query.estado ? { estado: String(req.query.estado) } : {};
  const [total, filas] = await prisma.$transaction([
    prisma.envioSii.count({ where }),
    prisma.envioSii.findMany({
      where,
      include: { documentos: { select: { id: true, tipoDte: true, folio: true, estado: true, esPrueba: true, ambiente: true, fechaEmision: true, montoTotal: true, glosaSii: true } } },
      orderBy: { creadoEn: "desc" },
      skip: (pagina - 1) * porPagina,
      take: porPagina,
    }),
  ]);
  res.json({ total, pagina, porPagina, filas: filas.map(serializarEnvio) });
}

async function enviarDocumento(req, res) {
  const resultado = await envios.enviarDocumento(req.params.id);
  const doc = await buscarDocumento(req.params.id);
  res.status(resultado.enviado ? 200 : 422).json({ ...resultado, documento: serializarListado(doc) });
}

// POST /api/dte/documentos/:id/reemitir — documento rechazado o con error -> uno nuevo (folio nuevo).
async function reemitirDocumento(req, res) {
  const nuevo = await envios.reemitirDocumento(req.params.id, req.user);
  res.status(201).json(serializarDetalle(await buscarDocumento(nuevo.id)));
}

async function consultarEnvio(req, res) {
  const resultado = await envios.consultarEnvio(req.params.id);
  const envio = await prisma.envioSii.findUnique({ where: { id: req.params.id }, include: { documentos: true } });
  res.json({ ...resultado, envio: serializarEnvio(envio) });
}

async function enviarPendientes(req, res) {
  res.json(await envios.enviarPendientes());
}

module.exports = {
  obtenerEmisor: obtenerEmisorHttp,
  actualizarEmisor,
  estado,
  cargarCertificado,
  eliminarCertificado,
  listarCafs,
  cargarCaf,
  eliminarCaf,
  folios,
  activarModoPrueba,
  desactivarModoPrueba,
  listarDocumentos,
  obtenerDocumento,
  descargarXml,
  impresion,
  crearGuia,
  crearNota,
  listarEnvios,
  enviarDocumento,
  reemitirDocumento,
  consultarEnvio,
  enviarPendientes,
};
