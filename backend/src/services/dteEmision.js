// Emisión de documentos tributarios electrónicos (DTE) sobre la base de datos: emisor,
// certificado, CAF, asignación atómica de folios y creación del DocumentoTributario.
// Todas las funciones que reciben `tx` deben llamarse DENTRO de la transacción de la operación
// de negocio (venta, devolución, guía, nota): si algo falla, se revierte todo y el folio no se
// pierde (el incremento del CAF también se revierte).
const crypto = require("node:crypto");
const prisma = require("../lib/prisma");
const HttpError = require("../lib/HttpError");
const { descifrar, descifrarTexto } = require("../lib/cifrado");
const { registrarAuditoria } = require("../lib/auditoria");
const {
  TIPOS_DTE, RUT_CONSUMIDOR_FINAL, ErrorDte, parseCaf, cargarCertificado, certificadoVigente,
  construirDte, normalizarRut, rutValido, fechaChile, tedParaPdf417,
} = require("../lib/dte");

const EMISOR_ID = 1;
const TIPO_POR_DOCUMENTO = Object.freeze({ boleta: 39, factura: 33 });
const DOCUMENTO_POR_TIPO = Object.freeze({ 39: "boleta", 33: "factura", 52: "guia", 56: "nota_debito", 61: "nota_credito" });
const TIPOS_EMITIBLES = Object.freeze([33, 39, 52, 56, 61]);
const NOMBRES_CORTOS = Object.freeze({
  33: "Factura electrónica",
  39: "Boleta electrónica",
  52: "Guía de despacho electrónica",
  56: "Nota de débito electrónica",
  61: "Nota de crédito electrónica",
});

// Datos de receptor genérico para notas de crédito de boletas a consumidor final.
const RECEPTOR_CONSUMIDOR_FINAL = Object.freeze({ razonSocial: "CONSUMIDOR FINAL", giro: "PARTICULAR" });

// ---- Emisor y certificado ------------------------------------------------------------------

async function obtenerEmisor(db = prisma) {
  return db.emisorDte.findUnique({ where: { id: EMISOR_ID } });
}

// Lista de lo que falta para emitir documentos REALES (no modo prueba).
function faltantesEmisor(emisor, ahora = new Date()) {
  if (!emisor) return ["datos del emisor"];
  const faltan = [];
  if (!emisor.rut || !rutValido(emisor.rut)) faltan.push("RUT del emisor");
  if (!emisor.razonSocial) faltan.push("razón social");
  if (!emisor.giro) faltan.push("giro");
  if (!emisor.actecos?.length) faltan.push("código de actividad económica (Acteco)");
  if (!emisor.direccion) faltan.push("dirección");
  if (!emisor.comuna) faltan.push("comuna");
  if (!emisor.fechaResolucion) faltan.push("fecha de resolución SII");
  if (!emisor.certificado) faltan.push("certificado digital");
  else if (emisor.certificadoValidoHasta && emisor.certificadoValidoHasta <= ahora) faltan.push("certificado digital vigente");
  return faltan;
}

const cacheCertificados = new Map();

// Descifra y carga el certificado que corresponde al modo actual (real o de prueba).
function certificadoDeEmisor(emisor) {
  const prueba = emisor.modoPrueba;
  const pfxCifrado = prueba ? emisor.certificadoPrueba : emisor.certificado;
  const passCifrado = prueba ? emisor.certificadoPruebaPassword : emisor.certificadoPassword;
  if (!pfxCifrado || !passCifrado) {
    throw new HttpError(409, prueba
      ? "Falta el certificado de prueba: desactiva y vuelve a activar el modo prueba"
      : "Falta el certificado digital del emisor");
  }
  const clave = `${prueba ? "p" : "r"}:${crypto.createHash("sha256").update(pfxCifrado).digest("hex")}`;
  if (!cacheCertificados.has(clave)) {
    const certificado = cargarCertificado(descifrar(pfxCifrado), descifrarTexto(passCifrado));
    if (cacheCertificados.size > 10) cacheCertificados.clear();
    cacheCertificados.set(clave, certificado);
  }
  const certificado = cacheCertificados.get(clave);
  if (!certificadoVigente(certificado)) throw new HttpError(409, "El certificado digital está vencido");
  return certificado;
}

// Contexto para emitir: emisor, certificado y ambiente de los documentos. Lanza 409 si la
// facturación electrónica no está lista. En modo prueba los documentos van al ambiente
// "prueba" (folios de CAF falsos, nunca se envían al SII).
async function contextoEmision(db) {
  const emisor = await obtenerEmisor(db);
  if (!emisor) throw new HttpError(409, "Emisor no configurado: completa los datos de facturación electrónica");
  if (!emisor.modoPrueba) {
    if (!emisor.habilitado) throw new HttpError(409, "La facturación electrónica no está habilitada");
    const faltan = faltantesEmisor(emisor);
    if (faltan.length) throw new HttpError(409, `Emisor no configurado: falta ${faltan.join(", ")}`);
  }
  const certificado = certificadoDeEmisor(emisor);
  return {
    emisor,
    certificado,
    esPrueba: emisor.modoPrueba,
    ambiente: emisor.modoPrueba ? "prueba" : emisor.ambiente,
  };
}

function datosEmisorDte(emisor) {
  return {
    rut: emisor.rut,
    razonSocial: emisor.razonSocial,
    giro: emisor.giro,
    acteco: emisor.actecos,
    direccion: emisor.direccion,
    comuna: emisor.comuna,
    ciudad: emisor.ciudad || undefined,
    codigoSucursalSii: emisor.codigoSucursal ?? undefined,
  };
}

// ---- Folios ----------------------------------------------------------------------------------

const cacheCafs = new Map();
function cafParseado(caf) {
  if (!cacheCafs.has(caf.id)) {
    if (cacheCafs.size > 50) cacheCafs.clear();
    cacheCafs.set(caf.id, parseCaf(caf.xml));
  }
  return cacheCafs.get(caf.id);
}

// Toma el siguiente folio del CAF vigente más antiguo con folios, bloqueando su fila
// (SELECT ... FOR UPDATE): dos emisiones simultáneas obtienen folios distintos y consecutivos.
// Si la transacción se revierte, el incremento también, así que no se saltan folios.
async function tomarFolio(tx, tipoDte, ambiente) {
  const hoy = fechaChile();
  const nombre = NOMBRES_CORTOS[tipoDte] || `tipo ${tipoDte}`;
  // En READ COMMITTED, si otra transacción agotó el CAF mientras esperábamos el candado, la
  // fila deja de calzar y la consulta vuelve vacía: se reintenta para tomar el CAF siguiente.
  for (let intento = 0; intento < 3; intento++) {
    const [fila] = await tx.$queryRaw`
      SELECT id, "siguienteFolio", "folioHasta" FROM cafs
      WHERE "tipoDte" = ${tipoDte} AND ambiente = ${ambiente} AND activo
        AND "siguienteFolio" <= "folioHasta"
        AND ("venceEn" IS NULL OR "venceEn" > ${hoy}::date)
      ORDER BY "folioDesde", "creadoEn"
      LIMIT 1
      FOR UPDATE`;
    if (fila) {
      const folio = fila.siguienteFolio;
      await tx.$executeRaw`
        UPDATE cafs SET "siguienteFolio" = "siguienteFolio" + 1,
          activo = ("siguienteFolio" + 1 <= "folioHasta")
        WHERE id = ${fila.id}`;
      const caf = await tx.caf.findUnique({ where: { id: fila.id } });
      return { caf, folio };
    }
  }
  const vencido = await tx.caf.findFirst({
    where: { tipoDte, ambiente, activo: true, venceEn: { lte: new Date(`${hoy}T00:00:00Z`) } },
    orderBy: { venceEn: "desc" },
  });
  if (vencido && vencido.siguienteFolio <= vencido.folioHasta) {
    throw new HttpError(409, `CAF vencido: los folios de ${nombre} vencieron el ${vencido.venceEn.toISOString().slice(0, 10)}. Solicita un nuevo CAF al SII`);
  }
  throw new HttpError(409, `No quedan folios autorizados para ${nombre}`);
}

// ---- Emisión -------------------------------------------------------------------------------

function errorDteAHttp(error) {
  if (error instanceof ErrorDte) {
    const status = ["CAF_VENCIDO", "CAF_RUT", "CAF_TIPO", "CERTIFICADO_REQUERIDO"].includes(error.codigo) ? 409 : 400;
    const http = new HttpError(status, `No se pudo generar el documento tributario: ${error.message}`);
    http.codigo = error.codigo;
    return http;
  }
  return error;
}

// Genera, timbra, firma y guarda un DTE. `ctx` = contextoEmision(tx) (se obtiene si falta).
// opciones: { tipoDte, receptor, items, descuentosGlobales, referencias, traslado, formaPago,
//   montosBrutos, ventaId, devolucionId, documentoReferenciaId, reemplazaAId, usuario, extraDetalle }
async function emitirDocumento(tx, opciones, ctx) {
  const contexto = ctx || await contextoEmision(tx);
  const { emisor, certificado, ambiente, esPrueba } = contexto;
  const tipoDte = Number(opciones.tipoDte);
  if (!TIPOS_EMITIBLES.includes(tipoDte)) throw new HttpError(400, `Tipo de documento no soportado: ${tipoDte}`);

  const { caf, folio } = await tomarFolio(tx, tipoDte, ambiente);
  const fechaEmision = fechaChile();
  const emisorDte = datosEmisorDte(emisor);
  let resultado;
  try {
    resultado = construirDte({
      tipo: tipoDte,
      folio,
      fechaEmision,
      emisor: emisorDte,
      receptor: opciones.receptor,
      items: opciones.items,
      descuentosGlobales: opciones.descuentosGlobales || [],
      referencias: opciones.referencias || [],
      traslado: opciones.traslado,
      formaPago: opciones.formaPago,
      montosBrutos: opciones.montosBrutos,
      caf: cafParseado(caf),
      certificado,
    });
  } catch (error) {
    throw errorDteAHttp(error);
  }

  const receptor = opciones.receptor || {};
  const esBoleta = tipoDte === 39;
  const rutReceptor = resultado.rutReceptor;
  const t = resultado.totales;
  const documento = await tx.documentoTributario.create({
    data: {
      tipoDte,
      folio,
      ambiente,
      esPrueba,
      fechaEmision: new Date(`${fechaEmision}T00:00:00Z`),
      ventaId: opciones.ventaId ?? null,
      devolucionId: opciones.devolucionId ?? null,
      documentoReferenciaId: opciones.documentoReferenciaId ?? null,
      reemplazaAId: opciones.reemplazaAId ?? null,
      cafId: caf.id,
      receptorRut: rutReceptor,
      receptorRazonSocial: receptor.razonSocial || (esBoleta ? "CONSUMIDOR FINAL" : ""),
      receptorGiro: receptor.giro || null,
      receptorDireccion: receptor.direccion || null,
      receptorComuna: receptor.comuna || null,
      receptorCiudad: receptor.ciudad || null,
      montoNeto: t.mntNeto ?? 0,
      montoExento: t.mntExe ?? 0,
      iva: t.iva ?? 0,
      montoTotal: t.mntTotal ?? 0,
      detalle: {
        emisor: emisorDte,
        // Receptor tal como se pidió (para reemitir el documento con el mismo contenido).
        receptor: opciones.receptor || {},
        items: opciones.items,
        descuentosGlobales: opciones.descuentosGlobales || [],
        lineas: resultado.lineas,
        globales: resultado.descuentosGlobales,
        montosBrutos: resultado.montosBrutos,
        formaPago: opciones.formaPago ?? null,
        tasaIva: t.tasaIva ?? null,
        ...(opciones.extraDetalle || {}),
      },
      referencias: opciones.referencias?.length ? opciones.referencias : undefined,
      traslado: opciones.traslado || undefined,
      xml: resultado.xml,
      ted: resultado.ted,
      estado: esPrueba ? "prueba" : "generado",
      emitidoPorId: opciones.usuario?.id ?? null,
      emitidoPor: opciones.usuario?.nombre ?? null,
    },
  });
  await registrarAuditoria(tx, {
    accion: "dte_emitido",
    usuarioId: opciones.usuario?.id ?? null,
    detalle: `${NOMBRES_CORTOS[tipoDte]} N° ${folio}${esPrueba ? " (prueba)" : ""} por $${t.mntTotal}`,
  });
  return documento;
}

// ---- Ventas ----------------------------------------------------------------------------------

function receptorDesdeCliente(cliente) {
  return {
    rut: cliente.rut,
    razonSocial: cliente.razonSocial || cliente.nombre,
    giro: cliente.giro,
    direccion: cliente.direccion,
    comuna: cliente.comuna,
    ciudad: cliente.ciudad || undefined,
    correo: cliente.email || undefined,
  };
}

// Valida que el cliente tenga los datos que exige una factura. Lanza 400 con errores por campo.
function validarReceptorFactura(cliente) {
  const errores = {};
  if (!cliente) {
    errores.clienteId = ["Selecciona un cliente para emitir factura"];
  } else {
    if (!cliente.rut || !rutValido(cliente.rut)) errores["cliente.rut"] = ["RUT del cliente inválido o vacío"];
    if (!(cliente.razonSocial || cliente.nombre)?.trim()) errores["cliente.razonSocial"] = ["Falta la razón social"];
    if (!cliente.giro?.trim()) errores["cliente.giro"] = ["Falta el giro"];
    if (!cliente.direccion?.trim()) errores["cliente.direccion"] = ["Falta la dirección"];
    if (!cliente.comuna?.trim()) errores["cliente.comuna"] = ["Falta la comuna"];
  }
  if (Object.keys(errores).length) {
    const error = new HttpError(400, "El cliente no tiene los datos necesarios para emitir factura");
    error.detalles = { formErrors: [], fieldErrors: errores };
    throw error;
  }
}

// Reparte un descuento de ticket entre la parte afecta y la exenta, en proporción a cada una.
function repartirDescuento(descuento, afecto, exento) {
  if (descuento <= 0) return [];
  const base = afecto + exento;
  const aExento = base > 0 ? Math.round((descuento * exento) / base) : 0;
  const aAfecto = descuento - aExento;
  const globales = [];
  if (aAfecto > 0) globales.push({ tipo: "$", valor: aAfecto, glosa: "Descuento" });
  if (aExento > 0) globales.push({ tipo: "$", valor: aExento, glosa: "Descuento", exento: true });
  return globales;
}

function enterosOError(valores) {
  for (const centavos of valores) {
    if (centavos % 100 !== 0) {
      throw new HttpError(400, "Los documentos tributarios se emiten en pesos enteros: usa precios y descuentos sin decimales");
    }
  }
}

// Emite la boleta (39) o factura (33) de una venta recién creada, dentro de su transacción.
// Precios brutos (IVA incluido): la factura se emite con MntBruto=1, así el total del DTE
// coincide exactamente con lo cobrado.
async function emitirDocumentoVenta(tx, { tipoDocumento, venta, productos, cliente, descuentoTicketCentavos, esFiado, usuario }) {
  const tipoDte = TIPO_POR_DOCUMENTO[tipoDocumento];
  const ctx = await contextoEmision(tx);
  if (tipoDte === 33) validarReceptorFactura(cliente);

  const ordenados = [...venta.items].sort((a, b) => a.productoId.localeCompare(b.productoId) || a.id.localeCompare(b.id));
  const centavos = (v) => Math.round(Number(v) * 100);
  enterosOError([descuentoTicketCentavos, ...ordenados.flatMap((it) => [centavos(it.precioUnitario), centavos(it.descuento)])]);

  let afecto = 0;
  let exento = 0;
  const items = ordenados.map((it) => {
    const producto = productos.get(it.productoId);
    const precio = centavos(it.precioUnitario) / 100;
    const descuentoMonto = centavos(it.descuento) / 100;
    const esExento = producto?.tipoImpuesto === "exento";
    const monto = precio * it.cantidad - descuentoMonto;
    if (esExento) exento += monto;
    else afecto += monto;
    return {
      ventaItemId: it.id,
      productoId: it.productoId,
      nombre: producto?.nombre || "Producto",
      codigo: producto?.sku ? { tipo: "INT1", valor: producto.sku } : undefined,
      cantidad: it.cantidad,
      precio,
      ...(descuentoMonto > 0 && { descuentoMonto }),
      ...(esExento && { exento: true }),
    };
  });
  const descuentosGlobales = repartirDescuento(descuentoTicketCentavos / 100, afecto, exento);

  let receptor;
  if (tipoDte === 33) receptor = receptorDesdeCliente(cliente);
  else if (cliente?.rut && rutValido(cliente.rut)) receptor = { rut: cliente.rut, razonSocial: cliente.razonSocial || cliente.nombre };
  else receptor = {};

  const documento = await emitirDocumento(tx, {
    tipoDte,
    receptor,
    items,
    descuentosGlobales,
    montosBrutos: true,
    formaPago: tipoDte === 33 ? (esFiado ? 2 : 1) : undefined,
    ventaId: venta.id,
    usuario,
  }, ctx);
  if (documento.montoTotal !== Math.round(Number(venta.total))) {
    throw new HttpError(500, `El total del documento (${documento.montoTotal}) no coincide con el de la venta (${Number(venta.total)})`);
  }
  return documento;
}

// ---- Devoluciones -> nota de crédito 61 -------------------------------------------------------

function receptorDeDocumento(doc, emisor) {
  const esConsumidorFinal = doc.receptorRut === RUT_CONSUMIDOR_FINAL || doc.tipoDte === 39 && !doc.receptorGiro;
  if (esConsumidorFinal) {
    return {
      rut: doc.receptorRut || RUT_CONSUMIDOR_FINAL,
      razonSocial: doc.receptorRazonSocial || RECEPTOR_CONSUMIDOR_FINAL.razonSocial,
      giro: RECEPTOR_CONSUMIDOR_FINAL.giro,
      direccion: doc.receptorDireccion || emisor.direccion,
      comuna: doc.receptorComuna || emisor.comuna,
      ciudad: doc.receptorCiudad || emisor.ciudad || undefined,
    };
  }
  return {
    rut: doc.receptorRut,
    razonSocial: doc.receptorRazonSocial,
    giro: doc.receptorGiro,
    direccion: doc.receptorDireccion,
    comuna: doc.receptorComuna,
    ciudad: doc.receptorCiudad || undefined,
  };
}

function referenciaA(doc, codigo, razon) {
  return {
    tipoDocumento: doc.tipoDte,
    folio: doc.folio,
    fecha: doc.fechaEmision.toISOString().slice(0, 10),
    codigo,
    razon,
  };
}

// Si la venta tiene boleta/factura, emite la nota de crédito de la devolución en la misma
// transacción. CodRef 1 (anula) cuando esta devolución cubre la venta completa; CodRef 3
// (corrige montos) en devoluciones parciales. Devuelve el documento o null.
async function emitirNotaCreditoDevolucion(tx, { ventaId, devolucion, itemsData, completa, motivo, usuario }) {
  const original = await tx.documentoTributario.findUnique({ where: { ventaId } });
  if (!original || ![33, 39].includes(original.tipoDte)) return null;
  const emisor = await obtenerEmisor(tx);
  if (original.esPrueba && !emisor?.modoPrueba) return null; // documento de prueba: sin valor tributario
  if (!original.esPrueba && emisor?.modoPrueba) {
    throw new HttpError(409, "La venta tiene un documento tributario real: desactiva el modo prueba para emitir la nota de crédito");
  }
  const ctx = await contextoEmision(tx);
  const detalle = original.detalle || {};

  let items;
  let descuentosGlobales = [];
  let codigo;
  if (completa) {
    codigo = 1;
    items = detalle.items;
    descuentosGlobales = detalle.descuentosGlobales || [];
  } else {
    codigo = 3;
    const porVentaItem = new Map((detalle.items || []).map((it) => [it.ventaItemId, it]));
    // Cada línea va por su importe devuelto (pesos enteros: descuento de línea y descuento de
    // ticket prorrateado, el mismo reparto que usa la devolución), así MntTotal = total devuelto.
    const lineas = itemsData.map((it) => ({ ...it, monto: Number(it.subtotal) }));
    if (lineas.some((l) => !Number.isInteger(l.monto))) {
      throw new HttpError(500, "La devolución de una venta con documento tributario debe calcularse en pesos enteros");
    }
    items = [];
    for (const linea of lineas) {
      if (linea.monto <= 0) continue;
      const base = porVentaItem.get(linea.ventaItemId) || { nombre: "Producto devuelto", precio: linea.monto / linea.cantidad };
      const bruto = Math.round(base.precio * linea.cantidad);
      items.push({
        ventaItemId: linea.ventaItemId,
        nombre: base.nombre,
        codigo: base.codigo,
        cantidad: linea.cantidad,
        precio: base.precio,
        ...(bruto > linea.monto && { descuentoMonto: bruto - linea.monto }),
        ...(bruto < linea.monto && { recargoMonto: linea.monto - bruto }),
        ...(base.exento && { exento: true }),
      });
    }
    if (!items.length) return null;
  }

  const razon = (motivo || (completa ? "Anula documento por devolución total" : "Devolución de mercaderías")).slice(0, 90);
  const nota = await emitirDocumento(tx, {
    tipoDte: 61,
    receptor: receptorDeDocumento(original, ctx.emisor),
    items,
    descuentosGlobales,
    referencias: [referenciaA(original, codigo, razon)],
    montosBrutos: true,
    devolucionId: devolucion.id,
    documentoReferenciaId: original.id,
    usuario,
  }, ctx);
  // El reembolso de una venta con DTE se calcula en pesos enteros con el mismo reparto que la
  // nota: si no coinciden, se revierte todo antes de dejar un descuadre tributario.
  if (nota.montoTotal !== Number(devolucion.total)) {
    throw new HttpError(500, `El total de la nota de crédito (${nota.montoTotal}) no coincide con el de la devolución (${Number(devolucion.total)})`);
  }
  return nota;
}

// ---- Reemisión de documentos rechazados o con error -------------------------------------------

const ESTADOS_REEMITIBLES = Object.freeze(["rechazado", "error"]);

// Receptor original: el guardado en `detalle` o, en documentos anteriores, el de las columnas.
function receptorOriginal(doc) {
  if (doc.detalle?.receptor) return doc.detalle.receptor;
  if (doc.tipoDte === 39) {
    return doc.receptorRut === RUT_CONSUMIDOR_FINAL ? {} : { rut: doc.receptorRut, razonSocial: doc.receptorRazonSocial };
  }
  return {
    rut: doc.receptorRut,
    razonSocial: doc.receptorRazonSocial,
    giro: doc.receptorGiro || undefined,
    direccion: doc.receptorDireccion || undefined,
    comuna: doc.receptorComuna || undefined,
    ciudad: doc.receptorCiudad || undefined,
  };
}

// Emite un documento nuevo (folio nuevo, fecha de hoy) con el mismo contenido que uno rechazado
// por el SII o con error, y marca el anterior como "reemplazado". La venta o devolución pasa a
// apuntar al documento nuevo. Todo en una transacción: si falla, no se consume folio.
async function reemitirDocumento(id, usuario) {
  return prisma.$transaction(async (tx) => {
    // Candado de la fila: dos reemisiones simultáneas no generan dos documentos.
    await tx.$queryRaw`SELECT id FROM documentos_tributarios WHERE id = ${id} FOR UPDATE`;
    const doc = await tx.documentoTributario.findUnique({
      where: { id },
      include: {
        envio: { select: { trackId: true, estado: true } },
        documentosQueReferencian: { select: { id: true, estado: true } },
        reemplazadoPor: { select: { id: true } },
      },
    });
    if (!doc) throw new HttpError(404, "Documento no encontrado");
    if (doc.esPrueba) throw new HttpError(409, "Los documentos de prueba no se reemiten");
    if (doc.reemplazadoPor || doc.estado === "reemplazado") throw new HttpError(409, "El documento ya fue reemplazado");
    if (!ESTADOS_REEMITIBLES.includes(doc.estado)) {
      throw new HttpError(409, `Solo se reemiten documentos rechazados o con error (estado actual: ${doc.estado})`);
    }
    // Un documento con error pero con track ID aún en proceso en el SII podría terminar aceptado.
    if (doc.estado === "error" && doc.envio?.trackId && !["rechazado", "error"].includes(doc.envio.estado)) {
      throw new HttpError(409, `El SII aún está procesando el documento (track ID ${doc.envio.trackId}): consulta su estado antes de reemitirlo`);
    }
    if (doc.documentosQueReferencian.some((d) => d.estado !== "reemplazado")) {
      throw new HttpError(409, "El documento tiene notas que lo referencian: no se puede reemitir");
    }
    const ctx = await contextoEmision(tx);
    if (ctx.esPrueba || doc.ambiente !== ctx.ambiente) {
      throw new HttpError(409, ctx.esPrueba
        ? "Desactiva el modo prueba para reemitir documentos reales"
        : `El documento es del ambiente ${doc.ambiente} y el emisor está en ${ctx.ambiente}`);
    }

    // Libera los vínculos únicos (venta/devolución) antes de pasarlos al documento nuevo.
    await tx.documentoTributario.update({
      where: { id: doc.id },
      data: { estado: "reemplazado", ventaId: null, devolucionId: null },
    });
    const detalle = doc.detalle || {};
    const nuevo = await emitirDocumento(tx, {
      tipoDte: doc.tipoDte,
      receptor: receptorOriginal(doc),
      items: detalle.items || [],
      descuentosGlobales: detalle.descuentosGlobales || [],
      referencias: doc.referencias || [],
      traslado: doc.traslado || undefined,
      formaPago: detalle.formaPago ?? undefined,
      montosBrutos: Boolean(detalle.montosBrutos),
      ventaId: doc.ventaId,
      devolucionId: doc.devolucionId,
      documentoReferenciaId: doc.documentoReferenciaId,
      reemplazaAId: doc.id,
      usuario,
    }, ctx);
    if (nuevo.montoTotal !== doc.montoTotal) {
      throw new HttpError(500, `El total del documento reemitido (${nuevo.montoTotal}) no coincide con el original (${doc.montoTotal})`);
    }
    await registrarAuditoria(tx, {
      accion: "dte_reemitido",
      usuarioId: usuario?.id ?? null,
      detalle: `${NOMBRES_CORTOS[doc.tipoDte]} N° ${doc.folio} (${doc.estado}) reemplazado por N° ${nuevo.folio}`,
    });
    return nuevo;
  }, { isolationLevel: "ReadCommitted", timeout: 20000 });
}

// ---- Serialización -------------------------------------------------------------------------

const DOCUMENTO_RESUMEN_SELECT = Object.freeze({
  id: true, tipoDte: true, folio: true, estado: true, esPrueba: true, ambiente: true,
  fechaEmision: true, montoTotal: true, glosaSii: true,
});

function resumenDocumento(doc, { conTed = false } = {}) {
  if (!doc) return null;
  return {
    id: doc.id,
    tipoDte: doc.tipoDte,
    tipo: DOCUMENTO_POR_TIPO[doc.tipoDte] || null,
    nombreTipo: NOMBRES_CORTOS[doc.tipoDte] || TIPOS_DTE[doc.tipoDte],
    folio: doc.folio,
    estado: doc.estado,
    esPrueba: doc.esPrueba,
    ambiente: doc.ambiente,
    fechaEmision: doc.fechaEmision instanceof Date ? doc.fechaEmision.toISOString().slice(0, 10) : doc.fechaEmision,
    montoTotal: doc.montoTotal,
    glosaSii: doc.glosaSii ?? null,
    ...(conTed && doc.ted ? { ted: tedParaPdf417(doc.ted) } : {}),
  };
}

module.exports = {
  EMISOR_ID,
  TIPO_POR_DOCUMENTO,
  DOCUMENTO_POR_TIPO,
  NOMBRES_CORTOS,
  TIPOS_EMITIBLES,
  DOCUMENTO_RESUMEN_SELECT,
  obtenerEmisor,
  faltantesEmisor,
  certificadoDeEmisor,
  contextoEmision,
  datosEmisorDte,
  tomarFolio,
  emitirDocumento,
  emitirDocumentoVenta,
  emitirNotaCreditoDevolucion,
  reemitirDocumento,
  ESTADOS_REEMITIBLES,
  validarReceptorFactura,
  receptorDesdeCliente,
  receptorDeDocumento,
  referenciaA,
  resumenDocumento,
  errorDteAHttp,
  normalizarRut,
  limpiarCaches: () => { cacheCertificados.clear(); cacheCafs.clear(); },
};
