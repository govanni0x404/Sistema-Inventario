// Configuración de la facturación electrónica: emisor, certificado digital, CAF, folios
// disponibles y modo prueba. Las respuestas NUNCA incluyen el .pfx ni su contraseña.
const crypto = require("node:crypto");
const prisma = require("../lib/prisma");
const HttpError = require("../lib/HttpError");
const { cifrar, cifrarTexto } = require("../lib/cifrado");
const { registrarAuditoria } = require("../lib/auditoria");
const {
  ErrorDte, parseCaf, fechaVencimientoCaf, cargarCertificado, normalizarRut, rutValido, fechaChile,
} = require("../lib/dte");
const { EMISOR_ID, NOMBRES_CORTOS, TIPOS_EMITIBLES, obtenerEmisor, faltantesEmisor, limpiarCaches } = require("./dteEmision");

const CAF_LOCK_KEY = 72100010;
const FOLIOS_POCOS = 20; // alerta cuando quedan menos folios
const DIAS_ALERTA_VENCIMIENTO = 30;
const FOLIOS_PRUEBA = 1000;

function aFecha(valor) {
  return valor ? valor.toISOString().slice(0, 10) : null;
}

function rutSii(rut) {
  try {
    return normalizarRut(rut);
  } catch {
    return null;
  }
}

// ---- Folios y disponibilidad ------------------------------------------------------------------

async function resumenFolios(db = prisma, ambiente) {
  const hoy = fechaChile();
  const cafs = await db.caf.findMany({ where: { ambiente, activo: true }, orderBy: { folioDesde: "asc" } });
  const limite = new Date(Date.now() + DIAS_ALERTA_VENCIMIENTO * 86_400_000).toISOString().slice(0, 10);
  return TIPOS_EMITIBLES.map((tipoDte) => {
    const propios = cafs.filter((c) => c.tipoDte === tipoDte);
    const vigentes = propios.filter((c) => !c.venceEn || aFecha(c.venceEn) > hoy);
    const vencidos = propios.filter((c) => c.venceEn && aFecha(c.venceEn) <= hoy);
    const disponibles = vigentes.reduce((s, c) => s + Math.max(0, c.folioHasta - c.siguienteFolio + 1), 0);
    const proximo = vigentes.find((c) => c.siguienteFolio <= c.folioHasta);
    const vencimientos = vigentes.map((c) => aFecha(c.venceEn)).filter(Boolean).sort();
    const alertas = [];
    if (disponibles === 0) alertas.push(vencidos.length ? "caf_vencido" : "sin_folios");
    else if (disponibles < FOLIOS_POCOS) alertas.push("pocos_folios");
    if (vencimientos[0] && vencimientos[0] <= limite) alertas.push("por_vencer");
    return {
      tipoDte,
      nombre: NOMBRES_CORTOS[tipoDte],
      disponibles,
      proximoFolio: proximo ? proximo.siguienteFolio : null,
      cafsActivos: vigentes.length,
      venceEn: vencimientos[0] || null,
      alertas,
    };
  });
}

// ¿Puede Caja emitir boleta/factura ahora? Devuelve { modoPrueba, boleta, factura }.
async function disponibilidadDocumentos(db = prisma) {
  const emisor = await obtenerEmisor(db);
  const noDisponible = (motivo) => ({ disponible: false, motivo, folios: 0 });
  if (!emisor) {
    const motivo = "Emisor no configurado";
    return { modoPrueba: false, ambiente: null, boleta: noDisponible(motivo), factura: noDisponible(motivo) };
  }
  let motivoEmisor = null;
  if (!emisor.modoPrueba) {
    const faltan = faltantesEmisor(emisor);
    if (!emisor.habilitado) motivoEmisor = "La facturación electrónica no está habilitada";
    else if (faltan.length) motivoEmisor = `Emisor no configurado: falta ${faltan.join(", ")}`;
  } else if (!emisor.certificadoPrueba) {
    motivoEmisor = "Falta el certificado de prueba";
  }
  const ambiente = emisor.modoPrueba ? "prueba" : emisor.ambiente;
  const folios = await resumenFolios(db, ambiente);
  const estadoTipo = (tipoDte) => {
    if (motivoEmisor) return noDisponible(motivoEmisor);
    const f = folios.find((x) => x.tipoDte === tipoDte);
    if (!f.disponibles) {
      return noDisponible(f.alertas.includes("caf_vencido") ? "CAF vencido" : `No quedan folios autorizados para ${NOMBRES_CORTOS[tipoDte]}`);
    }
    return { disponible: true, motivo: null, folios: f.disponibles };
  };
  return { modoPrueba: emisor.modoPrueba, ambiente, boleta: estadoTipo(39), factura: estadoTipo(33) };
}

// ---- Emisor ------------------------------------------------------------------------------------

function serializarEmisor(emisor) {
  const ahora = new Date();
  const {
    certificado, certificadoPassword, certificadoPrueba, certificadoPruebaPassword, id, ...datos
  } = emisor;
  const validoHasta = emisor.certificadoValidoHasta;
  return {
    configurado: true,
    ...datos,
    fechaResolucion: aFecha(emisor.fechaResolucion),
    certificado: {
      cargado: Boolean(certificado),
      titular: emisor.certificadoTitular,
      rut: emisor.certificadoRut,
      validoHasta: validoHasta ? validoHasta.toISOString() : null,
      huella: emisor.certificadoHuella,
      vencido: Boolean(validoHasta && validoHasta <= ahora),
      diasRestantes: validoHasta ? Math.floor((validoHasta - ahora) / 86_400_000) : null,
    },
    certificadoPruebaCargado: Boolean(certificadoPrueba),
    faltantes: faltantesEmisor(emisor),
  };
}

async function emisorParaRespuesta(db = prisma) {
  const emisor = await obtenerEmisor(db);
  if (!emisor) {
    // Sugerencia desde los datos del negocio para precargar el formulario.
    const negocio = await db.negocio.findUnique({ where: { id: 1 } });
    return {
      configurado: false,
      sugerido: {
        rut: negocio?.rut ? rutSii(negocio.rut) : null,
        razonSocial: negocio?.nombre ?? null,
        giro: negocio?.giro ?? null,
        direccion: negocio?.direccion ?? null,
      },
      modoPrueba: false,
      habilitado: false,
      ambiente: "certificacion",
      faltantes: faltantesEmisor(null),
      disponibilidad: await disponibilidadDocumentos(db),
    };
  }
  return { ...serializarEmisor(emisor), disponibilidad: await disponibilidadDocumentos(db) };
}

async function guardarEmisor(datos, usuario) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(${CAF_LOCK_KEY})::text`;
    const actual = await obtenerEmisor(tx);
    if (actual && actual.rut !== datos.rut) {
      const usados = await tx.caf.count({ where: { esPrueba: false } }) + await tx.documentoTributario.count({ where: { esPrueba: false } });
      if (usados > 0) throw new HttpError(409, "No puedes cambiar el RUT del emisor: ya hay CAF o documentos emitidos con el RUT actual");
      if (actual.modoPrueba) throw new HttpError(409, "Desactiva el modo prueba antes de cambiar el RUT del emisor");
    }
    if (actual?.modoPrueba && datos.ambiente === "produccion") {
      throw new HttpError(409, "Desactiva el modo prueba antes de pasar a producción");
    }
    const habilitado = datos.habilitado ?? actual?.habilitado ?? false;
    const resultado = { ...(actual || {}), ...datos, habilitado };
    if (habilitado) {
      const faltan = faltantesEmisor(resultado);
      if (faltan.length) throw new HttpError(409, `No se puede habilitar la facturación electrónica: falta ${faltan.join(", ")}`);
    }
    const data = { ...datos, habilitado };
    const emisor = await tx.emisorDte.upsert({ where: { id: EMISOR_ID }, update: data, create: { id: EMISOR_ID, ...data } });
    await registrarAuditoria(tx, {
      accion: "dte_emisor_actualizado",
      usuarioId: usuario.id,
      valorAnterior: actual ? JSON.stringify({ rut: actual.rut, ambiente: actual.ambiente, habilitado: actual.habilitado }) : null,
      valorNuevo: JSON.stringify({ rut: emisor.rut, ambiente: emisor.ambiente, habilitado: emisor.habilitado }),
    });
    limpiarCaches();
    return emisor;
  });
}

// ---- Certificado -------------------------------------------------------------------------------

async function cargarCertificadoEmisor({ archivo, password }, usuario) {
  const emisor = await obtenerEmisor();
  if (!emisor) throw new HttpError(409, "Primero guarda los datos del emisor");
  const pfx = Buffer.from(archivo, "base64");
  if (!pfx.length) throw new HttpError(400, "El archivo del certificado está vacío");
  let cert;
  try {
    cert = cargarCertificado(pfx, password);
  } catch (error) {
    if (error instanceof ErrorDte && error.codigo === "CERTIFICADO_PASSWORD") throw new HttpError(400, "La contraseña del certificado es incorrecta");
    if (error instanceof ErrorDte) throw new HttpError(400, `Certificado inválido: ${error.message}`);
    throw new HttpError(400, "No se pudo leer el certificado (.pfx/.p12)");
  }
  if (!cert.rut || !rutValido(cert.rut)) throw new HttpError(400, "El certificado no contiene el RUT del titular");
  const ahora = new Date();
  if (cert.validoHasta && new Date(cert.validoHasta) <= ahora) throw new HttpError(400, "El certificado está vencido");
  if (cert.validoDesde && new Date(cert.validoDesde) > ahora) throw new HttpError(400, "El certificado aún no es válido");

  const actualizado = await prisma.$transaction(async (tx) => {
    const fila = await tx.emisorDte.update({
      where: { id: EMISOR_ID },
      data: {
        certificado: cifrar(pfx),
        certificadoPassword: cifrarTexto(password),
        certificadoTitular: cert.nombre || null,
        certificadoRut: normalizarRut(cert.rut),
        certificadoValidoHasta: cert.validoHasta ? new Date(cert.validoHasta) : null,
        certificadoHuella: cert.huella || crypto.createHash("sha1").update(pfx).digest("hex"),
        rutEnvia: normalizarRut(cert.rut),
      },
    });
    await registrarAuditoria(tx, {
      accion: "dte_certificado_cargado",
      usuarioId: usuario.id,
      detalle: `Titular ${cert.nombre || "-"} (${normalizarRut(cert.rut)}), válido hasta ${fila.certificadoValidoHasta?.toISOString().slice(0, 10) ?? "-"}`,
    });
    return fila;
  });
  limpiarCaches();
  return actualizado;
}

async function eliminarCertificadoEmisor(usuario) {
  const emisor = await obtenerEmisor();
  if (!emisor?.certificado) throw new HttpError(404, "No hay certificado cargado");
  await prisma.$transaction(async (tx) => {
    await tx.emisorDte.update({
      where: { id: EMISOR_ID },
      data: {
        certificado: null, certificadoPassword: null, certificadoTitular: null, certificadoRut: null,
        certificadoValidoHasta: null, certificadoHuella: null, rutEnvia: null, habilitado: false,
      },
    });
    await registrarAuditoria(tx, { accion: "dte_certificado_eliminado", usuarioId: usuario.id, detalle: `Titular ${emisor.certificadoTitular || "-"}` });
  });
  limpiarCaches();
}

// ---- CAF ------------------------------------------------------------------------------------------

function serializarCaf({ xml, ...caf }) {
  return {
    ...caf,
    fechaAutorizacion: aFecha(caf.fechaAutorizacion),
    venceEn: aFecha(caf.venceEn),
    nombreTipo: NOMBRES_CORTOS[caf.tipoDte],
    disponibles: caf.activo ? Math.max(0, caf.folioHasta - caf.siguienteFolio + 1) : 0,
    usados: caf.siguienteFolio - caf.folioDesde,
  };
}

async function registrarCaf(tx, { parseado, xml, ambiente, esPrueba, usuario }) {
  const solapado = await tx.caf.findFirst({
    where: {
      tipoDte: parseado.tipoDte,
      ambiente,
      folioDesde: { lte: parseado.folioHasta },
      folioHasta: { gte: parseado.folioDesde },
    },
  });
  if (solapado) {
    throw new HttpError(409, `El rango ${parseado.folioDesde}-${parseado.folioHasta} se superpone con un CAF ya cargado (${solapado.folioDesde}-${solapado.folioHasta})`);
  }
  const venceEn = fechaVencimientoCaf(parseado);
  return tx.caf.create({
    data: {
      tipoDte: parseado.tipoDte,
      folioDesde: parseado.folioDesde,
      folioHasta: parseado.folioHasta,
      siguienteFolio: parseado.folioDesde,
      xml,
      fechaAutorizacion: new Date(`${parseado.fechaAutorizacion}T00:00:00Z`),
      venceEn: venceEn ? new Date(`${venceEn}T00:00:00Z`) : null,
      ambiente,
      esPrueba,
      creadoPor: usuario?.nombre ?? null,
    },
  });
}

async function cargarCaf(xml, usuario) {
  const emisor = await obtenerEmisor();
  if (!emisor) throw new HttpError(409, "Primero guarda los datos del emisor");
  if (emisor.modoPrueba) throw new HttpError(409, "Desactiva el modo prueba antes de cargar CAF reales del SII");
  let parseado;
  try {
    parseado = parseCaf(xml);
  } catch (error) {
    if (error instanceof ErrorDte) throw new HttpError(400, `CAF inválido: ${error.message}`);
    throw new HttpError(400, "No se pudo leer el archivo CAF");
  }
  if (!TIPOS_EMITIBLES.includes(parseado.tipoDte)) {
    throw new HttpError(400, `El CAF es para documentos tipo ${parseado.tipoDte}, que Kardexia no emite`);
  }
  if (parseado.ambiente === "prueba") throw new HttpError(400, "Ese CAF es de prueba (IDK 666): usa el modo prueba en su lugar");
  if (!parseado.ambiente) throw new HttpError(400, `El CAF tiene un IDK desconocido (${parseado.idk})`);
  if (parseado.ambiente !== emisor.ambiente) {
    throw new HttpError(400, `El CAF es del ambiente de ${parseado.ambiente} pero el emisor está en ${emisor.ambiente}`);
  }
  if (parseado.rutEmisor !== normalizarRut(emisor.rut)) {
    throw new HttpError(400, `El CAF pertenece al RUT ${parseado.rutEmisor}, no al del emisor (${normalizarRut(emisor.rut)})`);
  }
  const venceEn = fechaVencimientoCaf(parseado);
  if (venceEn && venceEn <= fechaChile()) throw new HttpError(400, `El CAF venció el ${venceEn}`);

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(${CAF_LOCK_KEY})::text`;
    const caf = await registrarCaf(tx, { parseado, xml: String(xml), ambiente: parseado.ambiente, esPrueba: false, usuario });
    await registrarAuditoria(tx, {
      accion: "dte_caf_cargado",
      usuarioId: usuario.id,
      detalle: `${NOMBRES_CORTOS[caf.tipoDte]} folios ${caf.folioDesde}-${caf.folioHasta} (${caf.ambiente})`,
    });
    return caf;
  });
}

// Un CAF sin uso se elimina; uno con folios usados solo se desactiva (sus documentos lo referencian).
async function eliminarCaf(id, usuario) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(${CAF_LOCK_KEY})::text`;
    const [fila] = await tx.$queryRaw`SELECT id FROM cafs WHERE id = ${id} FOR UPDATE`;
    if (!fila) throw new HttpError(404, "CAF no encontrado");
    const caf = await tx.caf.findUnique({ where: { id } });
    if (caf.esPrueba) throw new HttpError(409, "Los CAF de prueba se eliminan al desactivar el modo prueba");
    const usado = caf.siguienteFolio > caf.folioDesde;
    if (usado) await tx.caf.update({ where: { id }, data: { activo: false } });
    else await tx.caf.delete({ where: { id } });
    await registrarAuditoria(tx, {
      accion: usado ? "dte_caf_desactivado" : "dte_caf_eliminado",
      usuarioId: usuario.id,
      detalle: `${NOMBRES_CORTOS[caf.tipoDte]} folios ${caf.folioDesde}-${caf.folioHasta}`,
    });
    return { eliminado: !usado, desactivado: usado };
  });
}

// ---- Modo prueba -----------------------------------------------------------------------------------
// Reglas:
//  - Solo con ambiente "certificacion" y NODE_ENV distinto de "production".
//  - Genera un certificado autofirmado y CAF falsos (IDK 666) para 33, 39, 52, 56 y 61 con el RUT
//    del emisor. Los documentos quedan con esPrueba=true, ambiente "prueba" y estado "prueba":
//    nunca se envían al SII.
//  - No se puede activar si ya hay CAF reales activos; mientras está activo se rechaza la carga de
//    CAF reales. El certificado real (si existe) se conserva aparte y no se usa.
//  - Desactivar elimina los CAF de prueba y el certificado de prueba; los documentos de prueba
//    emitidos se conservan (marcados esPrueba) para consulta.

async function activarModoPrueba(usuario) {
  if (process.env.NODE_ENV === "production") throw new HttpError(403, "El modo prueba no está disponible en producción");
  // eslint-disable-next-line global-require
  const { crearCertificadoPrueba, crearCafPrueba } = require("../lib/dte/testing/generador");
  const emisor = await obtenerEmisor();
  if (!emisor) throw new HttpError(409, "Primero guarda los datos del emisor");
  if (emisor.ambiente !== "certificacion") throw new HttpError(409, "El modo prueba solo está disponible en el ambiente de certificación");
  if (emisor.modoPrueba) throw new HttpError(409, "El modo prueba ya está activo");
  if (await prisma.caf.count({ where: { esPrueba: false, activo: true } })) {
    throw new HttpError(409, "Ya hay CAF reales cargados: el modo prueba solo se puede usar antes de emitir con folios reales");
  }

  const password = crypto.randomBytes(12).toString("hex");
  const cert = crearCertificadoPrueba({ rut: emisor.rut, nombre: `${emisor.razonSocial} (PRUEBA)`, password, diasValidez: 365 });
  const hoy = fechaChile();
  // Los folios de prueba continúan donde quedaron los documentos de prueba anteriores.
  const ultimos = await prisma.documentoTributario.groupBy({ by: ["tipoDte"], where: { ambiente: "prueba" }, _max: { folio: true } });
  const cafs = TIPOS_EMITIBLES.map((tipoDte) => {
    const desde = (ultimos.find((u) => u.tipoDte === tipoDte)?._max.folio ?? 0) + 1;
    const { xml } = crearCafPrueba({
      rutEmisor: emisor.rut, razonSocial: emisor.razonSocial, tipoDte, folioDesde: desde, folioHasta: desde + FOLIOS_PRUEBA - 1, fechaAutorizacion: hoy,
    });
    return { xml, parseado: parseCaf(xml) };
  });

  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(${CAF_LOCK_KEY})::text`;
    await tx.caf.deleteMany({ where: { esPrueba: true } });
    for (const { xml, parseado } of cafs) {
      await registrarCaf(tx, { parseado, xml, ambiente: "prueba", esPrueba: true, usuario });
    }
    await tx.emisorDte.update({
      where: { id: EMISOR_ID },
      data: { modoPrueba: true, certificadoPrueba: cifrar(cert.pfx), certificadoPruebaPassword: cifrarTexto(password) },
    });
    await registrarAuditoria(tx, { accion: "dte_modo_prueba_activado", usuarioId: usuario.id });
  }, { timeout: 20000 });
  limpiarCaches();
}

async function desactivarModoPrueba(usuario) {
  const emisor = await obtenerEmisor();
  if (!emisor?.modoPrueba) throw new HttpError(409, "El modo prueba no está activo");
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(${CAF_LOCK_KEY})::text`;
    await tx.caf.deleteMany({ where: { esPrueba: true } });
    await tx.emisorDte.update({
      where: { id: EMISOR_ID },
      data: { modoPrueba: false, certificadoPrueba: null, certificadoPruebaPassword: null },
    });
    await registrarAuditoria(tx, { accion: "dte_modo_prueba_desactivado", usuarioId: usuario.id });
  });
  limpiarCaches();
}

module.exports = {
  resumenFolios,
  disponibilidadDocumentos,
  serializarEmisor,
  emisorParaRespuesta,
  guardarEmisor,
  cargarCertificadoEmisor,
  eliminarCertificadoEmisor,
  serializarCaf,
  cargarCaf,
  eliminarCaf,
  activarModoPrueba,
  desactivarModoPrueba,
};
