// Envío de documentos al SII y seguimiento de su estado.
//
//  - Boletas (39) se agrupan en sobres EnvioBOLETA (hasta 500) y van al API REST de boletas.
//  - Facturas, guías y notas (33/52/56/61) se envían UNA POR SOBRE EnvioDTE: así el estado que
//    informa el SII (que es por sobre) corresponde exactamente a cada documento.
//  - Antes de enviar se valida el sobre contra el XSD oficial; si no cumple, el documento queda
//    en "error" y no se envía.
//  - Un documento con envío (trackId) nunca se reenvía. Si el SII rechaza la subida (sin
//    trackId) se reintenta hasta MAX_INTENTOS veces; luego queda en "error".
//  - Los documentos de prueba (modo prueba) nunca se envían.
//  - El worker (iniciarWorkerDte) corre solo desde server.js, nunca en tests, y se apaga con
//    DTE_WORKER=off. Envía cada ~2 min y consulta estados cada ~5 min, con backoff ante errores.
const prisma = require("../lib/prisma");
const HttpError = require("../lib/HttpError");
const {
  ClienteSii, ErrorSii, construirEnvioDte, construirEnvioBoleta, validarXsd, normalizarEstado, normalizarRut,
} = require("../lib/dte");
const { obtenerEmisor, certificadoDeEmisor, reemitirDocumento: reemitirEnBd } = require("./dteEmision");

const MAX_INTENTOS = 5;
const MAX_BOLETAS_POR_SOBRE = 500;
const MAX_DOCUMENTOS_POR_CICLO = 200;
const ESTADOS_ENVIO_ABIERTOS = ["enviado", "recibido", "pendiente"];
const ESTADOS_FINALES = ["aceptado", "reparos", "rechazado"];

// ---- Cliente SII inyectable (pruebas) ------------------------------------------------------------
let fetchSii = null;
function configurarSii({ fetchImpl } = {}) {
  fetchSii = fetchImpl || null;
}
function crearClienteSii(emisor, certificado) {
  return new ClienteSii({ ambiente: emisor.ambiente, certificado, ...(fetchSii && { fetchImpl: fetchSii }) });
}

// Un solo proceso de envío/consulta a la vez (worker y endpoints manuales comparten el candado).
let cola = Promise.resolve();
function enSerie(fn) {
  const resultado = cola.then(fn, fn);
  cola = resultado.catch(() => {});
  return resultado;
}

function glosa(texto) {
  return String(texto ?? "").slice(0, 1000) || null;
}

// Emisor listo para enviar documentos reales o motivo por el que no.
async function emisorParaEnvio() {
  const emisor = await obtenerEmisor();
  if (!emisor) return { motivo: "Emisor no configurado" };
  if (emisor.modoPrueba) return { motivo: "Modo prueba activo: los documentos no se envían al SII" };
  if (!emisor.habilitado) return { motivo: "La facturación electrónica no está habilitada" };
  if (!emisor.fechaResolucion) return { motivo: "Falta la fecha de resolución del emisor" };
  return { emisor, certificado: certificadoDeEmisor(emisor) };
}

// Construye, valida y envía un sobre con `documentos` (todos boletas o un solo DTE).
async function enviarLote({ emisor, certificado, cliente }, documentos, tipo) {
  const esBoleta = tipo === "boleta";
  const ids = documentos.map((d) => d.id);
  const caratula = {
    rutEmisor: emisor.rut,
    rutEnvia: certificado.rut,
    fechaResolucion: emisor.fechaResolucion.toISOString().slice(0, 10),
    numeroResolucion: emisor.numeroResolucion,
  };
  let sobre;
  let reenviar = null; // documentos válidos de un sobre que no cumplió el esquema
  try {
    sobre = (esBoleta ? construirEnvioBoleta : construirEnvioDte)(documentos.map((d) => d.xml), caratula, certificado);
    const { valido, errores } = await validarXsd(sobre.buffer);
    if (!valido) {
      // Un sobre de varias boletas: no se castiga a todas por una inválida. Se marcan solo las
      // que no cumplen el esquema y el resto se envía.
      if (documentos.length > 1) {
        const validos = [];
        for (const doc of documentos) {
          const individual = (esBoleta ? construirEnvioBoleta : construirEnvioDte)([doc.xml], caratula, certificado);
          const r = await validarXsd(individual.buffer);
          if (r.valido) validos.push(doc);
          else {
            await prisma.documentoTributario.update({
              where: { id: doc.id },
              data: { estado: "error", glosaSii: glosa(`El XML no cumple el esquema del SII: ${r.errores.slice(0, 3).join(" | ")}`) },
            });
          }
        }
        if (validos.length && validos.length < documentos.length) reenviar = validos;
      }
      if (!reenviar) {
        const detalle = `El XML no cumple el esquema del SII: ${errores.slice(0, 3).join(" | ")}`;
        await prisma.documentoTributario.updateMany({ where: { id: { in: ids } }, data: { estado: "error", glosaSii: glosa(detalle) } });
        return { enviado: false, error: detalle, documentos: ids.length };
      }
    }
  } catch (error) {
    await prisma.documentoTributario.updateMany({ where: { id: { in: ids } }, data: { estado: "error", glosaSii: glosa(error.message) } });
    return { enviado: false, error: error.message, documentos: ids.length };
  }
  if (reenviar) return enviarLote({ emisor, certificado, cliente }, reenviar, tipo);

  let respuesta;
  try {
    respuesta = await cliente.enviar(sobre.buffer, { rutEmisor: emisor.rut, rutEnvia: certificado.rut, esBoleta });
  } catch (error) {
    const rechazado = error instanceof ErrorSii && ["SII_ENVIO_RECHAZADO", "SII_NO_AUTORIZADO"].includes(error.codigo);
    await prisma.$transaction(async (tx) => {
      if (rechazado) {
        await tx.envioSii.create({
          data: {
            tipo, ambiente: emisor.ambiente, estado: "error", xml: sobre.xml,
            respuestaRaw: glosa(error.respuesta), glosa: glosa(error.message),
          },
        });
      }
      for (const doc of documentos) {
        const intentos = doc.intentos + 1;
        await tx.documentoTributario.update({
          where: { id: doc.id },
          data: { intentos, glosaSii: glosa(error.message), ...(rechazado && intentos >= MAX_INTENTOS && { estado: "error" }) },
        });
      }
    });
    if (!rechazado) throw error; // error de red: el worker aplica backoff
    return { enviado: false, error: error.message, documentos: ids.length };
  }

  const envio = await prisma.$transaction(async (tx) => {
    const creado = await tx.envioSii.create({
      data: {
        tipo,
        ambiente: emisor.ambiente,
        trackId: respuesta.trackId ? String(respuesta.trackId) : null,
        estado: "enviado",
        xml: sobre.xml,
        respuestaRaw: glosa(respuesta.raw),
        proximaConsulta: new Date(Date.now() + 60_000),
      },
    });
    await tx.documentoTributario.updateMany({
      where: { id: { in: ids }, envioId: null },
      data: { envioId: creado.id, estado: "enviado", intentos: { increment: 1 }, glosaSii: null },
    });
    return creado;
  });
  return { enviado: true, envioId: envio.id, trackId: envio.trackId, documentos: ids.length };
}

// Envía todos los documentos pendientes ("generado", sin envío). Devuelve un resumen.
function enviarPendientes() {
  return enSerie(async () => {
    const preparado = await emisorParaEnvio();
    if (!preparado.emisor) return { omitido: preparado.motivo, envios: [] };
    const contexto = { ...preparado, cliente: crearClienteSii(preparado.emisor, preparado.certificado) };
    const pendientes = await prisma.documentoTributario.findMany({
      where: { esPrueba: false, ambiente: preparado.emisor.ambiente, estado: "generado", envioId: null },
      orderBy: [{ creadoEn: "asc" }, { folio: "asc" }],
      take: MAX_DOCUMENTOS_POR_CICLO,
    });
    const envios = [];
    const boletas = pendientes.filter((d) => d.tipoDte === 39);
    for (let i = 0; i < boletas.length; i += MAX_BOLETAS_POR_SOBRE) {
      envios.push(await enviarLote(contexto, boletas.slice(i, i + MAX_BOLETAS_POR_SOBRE), "boleta"));
    }
    for (const doc of pendientes.filter((d) => d.tipoDte !== 39)) {
      envios.push(await enviarLote(contexto, [doc], "dte"));
    }
    return { omitido: null, envios };
  });
}

// Envío manual de un documento.
function enviarDocumento(id) {
  return enSerie(async () => {
    const doc = await prisma.documentoTributario.findUnique({ where: { id }, include: { envio: true } });
    if (!doc) throw new HttpError(404, "Documento no encontrado");
    if (doc.esPrueba) throw new HttpError(409, "Los documentos de prueba no se envían al SII");
    if (doc.envioId) throw new HttpError(409, `El documento ya fue enviado al SII (track ID ${doc.envio?.trackId ?? "-"})`);
    if (!["generado", "error"].includes(doc.estado)) throw new HttpError(409, `El documento está en estado ${doc.estado}`);
    const preparado = await emisorParaEnvio();
    if (!preparado.emisor) throw new HttpError(409, preparado.motivo);
    if (doc.ambiente !== preparado.emisor.ambiente) throw new HttpError(409, `El documento es del ambiente ${doc.ambiente}`);
    const contexto = { ...preparado, cliente: crearClienteSii(preparado.emisor, preparado.certificado) };
    try {
      return await enviarLote(contexto, [doc], doc.tipoDte === 39 ? "boleta" : "dte");
    } catch (error) {
      throw new HttpError(502, `No se pudo conectar con el SII: ${error.message}`);
    }
  });
}

// Reemisión (ver dteEmision.reemitirDocumento). Pasa por la misma cola que los envíos para no
// cruzarse con un envío manual o del worker del documento que se reemplaza.
function reemitirDocumento(id, usuario) {
  return enSerie(() => reemitirEnBd(id, usuario));
}

// ---- Consulta de estado -------------------------------------------------------------------------

function estadoDocumentoBoleta(resultado, doc) {
  const detalle = (resultado.documentos || []).find((d) => Number(d.folio) === doc.folio && (d.tipo === null || Number(d.tipo) === doc.tipoDte));
  if (detalle) {
    const normal = normalizarEstado(detalle.estado).estado;
    const estado = normal === "reparos" ? "reparos" : "rechazado";
    const errores = (detalle.errores || []).map((e) => `${e.codigo ?? ""} ${e.descripcion ?? ""} ${e.detalle ?? ""}`.trim());
    return { estado, glosaSii: glosa([detalle.descripcion, ...errores].filter(Boolean).join(" | ")) };
  }
  if (resultado.estado === "rechazado" && !resultado.parcial && !(resultado.documentos || []).length) {
    return { estado: "rechazado", glosaSii: glosa(resultado.glosa || "Envío rechazado por el SII") };
  }
  return { estado: resultado.estado === "reparos" && !(resultado.documentos || []).length ? "reparos" : "aceptado", glosaSii: null };
}

async function consultarEnvioInterno(envio, contexto) {
  const resultado = await contexto.cliente.consultarEstado(envio.trackId, { rutEmisor: contexto.emisor.rut, esBoleta: envio.tipo === "boleta" });
  const final = ESTADOS_FINALES.includes(resultado.estado);
  const intentosConsulta = envio.intentosConsulta + 1;
  const espera = esperaConsulta(intentosConsulta);
  await prisma.$transaction(async (tx) => {
    await tx.envioSii.update({
      where: { id: envio.id },
      data: {
        estado: resultado.estado,
        glosa: glosa(resultado.glosa || resultado.advertencia),
        respuestaRaw: glosa(resultado.raw),
        intentosConsulta,
        proximaConsulta: final ? null : new Date(Date.now() + espera),
      },
    });
    if (!final) return;
    const documentos = await tx.documentoTributario.findMany({ where: { envioId: envio.id } });
    for (const doc of documentos) {
      const nuevo = envio.tipo === "boleta"
        ? estadoDocumentoBoleta(resultado, doc)
        : { estado: resultado.estado, glosaSii: resultado.estado === "aceptado" ? null : glosa(resultado.glosa || `Estado SII ${resultado.codigoSii}`) };
      await tx.documentoTributario.update({ where: { id: doc.id }, data: nuevo });
    }
  });
  return { envioId: envio.id, trackId: envio.trackId, estado: resultado.estado, codigoSii: resultado.codigoSii ?? null, glosa: resultado.glosa ?? null };
}

function esperaConsulta(intentosConsulta) {
  return Math.min(60, 5 * 2 ** Math.min(intentosConsulta, 4)) * 60_000; // 10 min .. 1 h
}

async function registrarFalloConsulta(envio, error) {
  const intentosConsulta = envio.intentosConsulta + 1;
  await prisma.envioSii.update({
    where: { id: envio.id },
    data: { intentosConsulta, glosa: glosa(error.message), proximaConsulta: new Date(Date.now() + esperaConsulta(intentosConsulta)) },
  });
}

async function contextoConsulta() {
  const emisor = await obtenerEmisor();
  if (!emisor) return { motivo: "Emisor no configurado" };
  if (!emisor.certificado) return { motivo: "Falta el certificado digital" };
  // La consulta usa el certificado real aunque el modo prueba esté activo (los envíos son reales).
  const certificado = certificadoDeEmisor({ ...emisor, modoPrueba: false });
  return { emisor, certificado, cliente: crearClienteSii(emisor, certificado) };
}

function consultarPendientes() {
  return enSerie(async () => {
    const envios = await prisma.envioSii.findMany({
      where: {
        estado: { in: ESTADOS_ENVIO_ABIERTOS },
        trackId: { not: null },
        OR: [{ proximaConsulta: null }, { proximaConsulta: { lte: new Date() } }],
      },
      orderBy: { creadoEn: "asc" },
      take: 50,
    });
    if (!envios.length) return { omitido: null, consultas: [] };
    const contexto = await contextoConsulta();
    if (!contexto.emisor) return { omitido: contexto.motivo, consultas: [] };
    const consultas = [];
    for (const envio of envios) {
      try {
        consultas.push(await consultarEnvioInterno(envio, contexto));
      } catch (error) {
        // Sin conexión: se corta el ciclo y el worker aplica backoff.
        if (!(error instanceof ErrorSii) || error.codigo === "SII_SIN_CONEXION") throw error;
        // Un error propio de ESTE envío (respuesta inesperada, track ID desconocido…) no debe
        // bloquear la consulta de los demás: se registra y se reintenta más tarde con backoff.
        await registrarFalloConsulta(envio, error);
        consultas.push({ envioId: envio.id, trackId: envio.trackId, estado: envio.estado, error: error.message });
      }
    }
    return { omitido: null, consultas };
  });
}

function consultarEnvio(id) {
  return enSerie(async () => {
    const envio = await prisma.envioSii.findUnique({ where: { id } });
    if (!envio) throw new HttpError(404, "Envío no encontrado");
    if (!envio.trackId) throw new HttpError(409, "El envío no tiene track ID (el SII no lo recibió)");
    const contexto = await contextoConsulta();
    if (!contexto.emisor) throw new HttpError(409, contexto.motivo);
    if (envio.ambiente !== contexto.emisor.ambiente) throw new HttpError(409, `El envío es del ambiente ${envio.ambiente}`);
    try {
      return await consultarEnvioInterno(envio, contexto);
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(502, `No se pudo consultar el estado en el SII: ${error.message}`);
    }
  });
}

// ---- Worker ----------------------------------------------------------------------------------------

const INTERVALO_ENVIO_MS = 2 * 60_000;
const INTERVALO_CONSULTA_MS = 5 * 60_000;
const MAX_BACKOFF_MS = 30 * 60_000;

function iniciarWorkerDte({ log = console } = {}) {
  if (process.env.NODE_ENV === "test" || String(process.env.DTE_WORKER).toLowerCase() === "off") return null;
  const temporizadores = new Set();
  let detenido = false;

  const programar = (nombre, tarea, intervalo) => {
    let fallos = 0;
    const ciclo = async () => {
      if (detenido) return;
      try {
        const emisor = await obtenerEmisor();
        // Con modo prueba o sin habilitar no hay nada que enviar (se revisa en cada ciclo).
        if (emisor && emisor.habilitado && !emisor.modoPrueba) await tarea();
        fallos = 0;
      } catch (error) {
        fallos += 1;
        log.error(`[dte] Error en ${nombre}: ${error.message}`);
      }
      const espera = fallos ? Math.min(MAX_BACKOFF_MS, intervalo * 2 ** fallos) : intervalo;
      const t = setTimeout(() => { temporizadores.delete(t); ciclo(); }, espera);
      t.unref?.();
      temporizadores.add(t);
    };
    const t = setTimeout(() => { temporizadores.delete(t); ciclo(); }, 15_000);
    t.unref?.();
    temporizadores.add(t);
  };

  programar("envío", enviarPendientes, INTERVALO_ENVIO_MS);
  programar("consulta de estado", consultarPendientes, INTERVALO_CONSULTA_MS);
  return {
    detener() {
      detenido = true;
      for (const t of temporizadores) clearTimeout(t);
      temporizadores.clear();
    },
  };
}

module.exports = {
  configurarSii,
  enviarPendientes,
  enviarDocumento,
  reemitirDocumento,
  consultarPendientes,
  consultarEnvio,
  iniciarWorkerDte,
  MAX_INTENTOS,
  normalizarRut,
};
