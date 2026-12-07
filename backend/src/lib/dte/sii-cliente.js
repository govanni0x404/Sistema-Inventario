// Cliente de los servicios web del SII:
//  - DTE (facturas, guías, notas): autenticación SOAP CrSeed.jws / GetTokenFromSeed.jws,
//    envío por POST multipart a /cgi_dte/UPL/DTEUpload y consulta QueryEstUp.jws (getEstUp).
//    Hosts: maullin.sii.cl (certificación) / palena.sii.cl (producción).
//  - Boletas (39/41): API REST /recursos/v1 (semilla, token, envío y estado).
//    Hosts: apicert.sii.cl + pangal.sii.cl (certificación) / api.sii.cl + rahue.sii.cl (producción).
// Fuentes: manuales SII "WS Autenticación con Certificado Digital", "Envío Automático de DTE",
// "Consulta de Estado de Upload DTE" y openapi.yaml de www4c.sii.cl/bolcoreinternetui/api/.
// `fetchImpl` es inyectable para pruebas (debe comportarse como fetch de Node 18+).
const { ErrorSii, ErrorDte } = require("./errores");
const { AMBIENTES } = require("./constantes");
const { firmarXml } = require("./firma");
const { parsearXml, textoDe, decodificarXml, escaparTexto, aIso88591 } = require("./xml");
const { separarRut } = require("./rut");

const USER_AGENT_SII = "Mozilla/4.0 (compatible; PROG 1.0; Windows NT 5.0; YComp 5.0.2.4)";

const MENSAJES_UPLOAD = {
  1: "El usuario que envía no tiene permiso para enviar documentos de esta empresa",
  2: "Error en el tamaño del archivo (muy grande o muy chico)",
  3: "Archivo cortado (el tamaño no coincide con el informado)",
  5: "No está autenticado (token inválido o expirado)",
  6: "La empresa no está autorizada a enviar archivos",
  7: "El XML no cumple el esquema del SII",
  8: "Error en la firma del documento",
  9: "Sistema del SII bloqueado",
  99: "El envío ya había sido recibido por el SII",
};

const MENSAJES_TOKEN = {
  "01": "XML inválido (IOException)",
  "02": "XML inválido (SAXException)",
  "03": "XML inválido (ParserConfigurationException)",
  "04": "XML inválido: no existe el elemento Signature",
  "05": "XML inválido: firma inválida",
  "06": "XML inválido: no existe el elemento Semilla",
  "07": "Error interno del SII (MessageException)",
  "08": "Semilla inválida o expirada",
  "09": "Error interno del SII (MessageException)",
  10: "Error al crear el token",
  11: "XML inválido: no existe el certificado",
  12: "Error interno del SII (12)",
  21: "Firma inválida: la llave pública no coincide con la del certificado",
  "-3": "Error en autenticación",
  "-07": "RUT no registrado en el SII con autenticación por certificado digital",
};

const ESTADOS_RECHAZO = ["RSC", "RFR", "RCT", "RCH", "RCO", "RPT", "VOF", "RFS"];
const ESTADOS_PENDIENTES = ["SOK", "CRT", "FOK", "PDR", "PRD"];
const ERRORES_TOKEN_ESTADO = ["001", "002", "003"];

// Normaliza el estado del SII a: recibido | pendiente | aceptado | reparos | rechazado.
function normalizarEstado(codigo, estadisticas = []) {
  const c = String(codigo ?? "").trim().toUpperCase();
  if (c === "REC") return { estado: "recibido" };
  if (ESTADOS_PENDIENTES.includes(c)) return { estado: "pendiente" };
  if (ESTADOS_RECHAZO.includes(c)) return { estado: "rechazado" };
  if (c === "RPR" || c === "RLV") return { estado: "reparos" };
  if (c === "EPR" || c === "DOK") {
    const suma = (k) => estadisticas.reduce((s, e) => s + (Number(e[k]) || 0), 0);
    const informados = suma("informados");
    const aceptados = suma("aceptados");
    const rechazados = suma("rechazados");
    const reparos = suma("reparos");
    if (estadisticas.length && informados === 0) return { estado: "pendiente" };
    if (rechazados > 0) return { estado: "rechazado", parcial: aceptados + reparos > 0 };
    if (reparos > 0) return { estado: "reparos" };
    return { estado: "aceptado" };
  }
  return { estado: "pendiente", desconocido: true };
}

class ClienteSii {
  constructor({
    ambiente = "certificacion",
    certificado,
    fetchImpl = globalThis.fetch,
    duracionTokenMs = 30 * 60 * 1000,
    ahora = () => Date.now(),
  } = {}) {
    if (!AMBIENTES[ambiente]) {
      throw new ErrorDte(`Ambiente desconocido: ${ambiente} (use "certificacion" o "produccion")`, { codigo: "AMBIENTE_INVALIDO" });
    }
    if (typeof fetchImpl !== "function") throw new ErrorDte("Se requiere una función fetch", { codigo: "FETCH_REQUERIDO" });
    this.ambiente = ambiente;
    this.urls = AMBIENTES[ambiente];
    this.certificado = certificado;
    this.fetch = fetchImpl;
    this.duracionTokenMs = duracionTokenMs;
    this.ahora = ahora;
    this.tokens = { dte: null, boleta: null };
    this.pendientes = { dte: null, boleta: null };
  }

  requerirCertificado() {
    if (!this.certificado || !this.certificado.keyPem || !this.certificado.certPem) {
      throw new ErrorDte("El cliente SII requiere un certificado digital cargado", { codigo: "CERTIFICADO_REQUERIDO" });
    }
    return this.certificado;
  }

  async http(url, opciones, descripcion) {
    let respuesta;
    try {
      respuesta = await this.fetch(url, opciones);
    } catch (error) {
      throw new ErrorSii(`No se pudo conectar con el SII (${descripcion}): ${error.message}`, { codigo: "SII_SIN_CONEXION" });
    }
    let texto;
    if (typeof respuesta.arrayBuffer === "function") {
      texto = decodificarXml(Buffer.from(await respuesta.arrayBuffer()));
    } else {
      texto = await respuesta.text();
    }
    return { status: respuesta.status, ok: respuesta.ok ?? (respuesta.status >= 200 && respuesta.status < 300), texto };
  }

  // ---- SOAP (servicios DTEWS) -----------------------------------------------------------
  async soap(servicio, metodo, parametros = {}) {
    const url = `${this.urls.dte}/DTEWS/${servicio}.jws`;
    const params = Object.entries(parametros)
      .map(([k, v]) => `<${k} xsi:type="xsd:string">${escaparTexto(v)}</${k}>`).join("");
    const cuerpo = '<?xml version="1.0" encoding="UTF-8"?>'
      + '<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"'
      + ' xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
      + "<soapenv:Body>"
      + `<m:${metodo} xmlns:m="${url}" soapenv:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">${params}</m:${metodo}>`
      + "</soapenv:Body></soapenv:Envelope>";
    const { status, texto } = await this.http(url, {
      method: "POST",
      headers: { "Content-Type": "text/xml; charset=utf-8", SOAPAction: '""', Accept: "text/xml" },
      body: cuerpo,
    }, `${servicio}.${metodo}`);
    let doc;
    try {
      doc = parsearXml(texto, `Respuesta SOAP de ${servicio}`);
    } catch {
      throw new ErrorSii(`Respuesta inesperada del SII en ${servicio} (HTTP ${status})`, { codigo: "SII_RESPUESTA_INVALIDA", respuesta: texto, http: status });
    }
    const falla = textoDe(doc, "faultstring");
    if (falla) throw new ErrorSii(`El SII respondió un error SOAP en ${servicio}: ${falla}`, { codigo: "SII_SOAP_FAULT", respuesta: texto, http: status });
    const retorno = doc.getElementsByTagName(`${metodo}Return`)[0]
      || doc.getElementsByTagNameNS("*", `${metodo}Return`)[0];
    if (!retorno) throw new ErrorSii(`La respuesta de ${servicio} no trae ${metodo}Return`, { codigo: "SII_RESPUESTA_INVALIDA", respuesta: texto, http: status });
    const interno = retorno.textContent.trim();
    return { interno, doc: parsearXml(interno, `Contenido de ${metodo}Return`), raw: texto };
  }

  // ---- Autenticación ---------------------------------------------------------------------
  async obtenerSemilla({ esBoleta = false } = {}) {
    let doc;
    let raw;
    if (esBoleta) {
      const r = await this.http(`${this.urls.boletaApi}/boleta.electronica.semilla`, {
        method: "GET",
        headers: { Accept: "application/xml" },
      }, "semilla boleta");
      raw = r.texto;
      if (!r.ok) throw new ErrorSii(`El SII rechazó la solicitud de semilla (HTTP ${r.status})`, { codigo: "SII_SEMILLA", respuesta: raw, http: r.status });
      doc = parsearXml(raw, "Respuesta de semilla");
    } else {
      ({ doc, raw } = await this.soap("CrSeed", "getSeed"));
    }
    const estado = textoDe(doc, "ESTADO")?.trim();
    const semilla = textoDe(doc, "SEMILLA")?.trim();
    if (!["00", "0"].includes(estado) || !semilla) {
      throw new ErrorSii(`El SII no entregó semilla (estado ${estado ?? "desconocido"})`, { codigo: "SII_SEMILLA", estado, respuesta: raw });
    }
    return semilla;
  }

  // XML <getToken> firmado con el certificado (Reference URI="" + enveloped-signature).
  firmarSemilla(semilla, { esBoleta = false } = {}) {
    const certificado = this.requerirCertificado();
    const declaracion = esBoleta ? '<?xml version="1.0" encoding="UTF-8"?>\n' : '<?xml version="1.0"?>\n';
    return firmarXml(`${declaracion}<getToken><item><Semilla>${escaparTexto(semilla)}</Semilla></item></getToken>`, "", certificado);
  }

  async solicitarToken(esBoleta) {
    const semilla = await this.obtenerSemilla({ esBoleta });
    const firmado = this.firmarSemilla(semilla, { esBoleta });
    let doc;
    let raw;
    if (esBoleta) {
      const r = await this.http(`${this.urls.boletaApi}/boleta.electronica.token`, {
        method: "POST",
        headers: { "Content-Type": "application/xml", Accept: "application/xml" },
        body: firmado,
      }, "token boleta");
      raw = r.texto;
      if (!r.ok) throw new ErrorSii(`El SII rechazó la solicitud de token (HTTP ${r.status})`, { codigo: "SII_TOKEN", respuesta: raw, http: r.status });
      doc = parsearXml(raw, "Respuesta de token");
    } else {
      ({ doc, raw } = await this.soap("GetTokenFromSeed", "getToken", { pszXml: firmado }));
    }
    const estado = textoDe(doc, "ESTADO")?.trim();
    const token = textoDe(doc, "TOKEN")?.trim();
    if (!["00", "0"].includes(estado) || !token) {
      const glosa = textoDe(doc, "GLOSA")?.trim();
      const mensaje = MENSAJES_TOKEN[estado] || MENSAJES_TOKEN[Number(estado)] || glosa || "error desconocido";
      throw new ErrorSii(`El SII no entregó token: ${mensaje} (estado ${estado ?? "?"})`, { codigo: "SII_TOKEN", estado, detalle: glosa, respuesta: raw });
    }
    return token;
  }

  // Token cacheado por tipo de servicio (DTE y boletas usan autenticaciones distintas).
  async obtenerToken({ esBoleta = false, forzar = false } = {}) {
    const clave = esBoleta ? "boleta" : "dte";
    const cache = this.tokens[clave];
    if (!forzar && cache && cache.expira > this.ahora()) return cache.valor;
    if (!this.pendientes[clave]) {
      this.pendientes[clave] = this.solicitarToken(esBoleta)
        .then((valor) => {
          this.tokens[clave] = { valor, expira: this.ahora() + this.duracionTokenMs };
          return valor;
        })
        .finally(() => {
          this.pendientes[clave] = null;
        });
    }
    return this.pendientes[clave];
  }

  invalidarToken({ esBoleta = false } = {}) {
    this.tokens[esBoleta ? "boleta" : "dte"] = null;
  }

  // ---- Envío ------------------------------------------------------------------------------
  // envio: XML firmado (string) o Buffer ISO-8859-1 (por ejemplo construirEnvioDte().buffer).
  // opciones: { rutEmisor, rutEnvia?, esBoleta?, nombreArchivo? }. Devuelve { trackId, estado, raw }.
  async enviar(envio, { rutEmisor, rutEnvia, esBoleta = false, nombreArchivo } = {}) {
    const empresa = separarRut(rutEmisor, "RUT del emisor");
    const remitente = separarRut(rutEnvia ?? this.requerirCertificado().rut, "RUT de quien envía");
    const bytes = Buffer.isBuffer(envio) ? envio : aIso88591(envio);
    const archivo = nombreArchivo || `${empresa.numero}-${empresa.dv}_${this.ahora()}.xml`;
    const url = esBoleta ? `${this.urls.boletaEnvio}/boleta.electronica.envio` : `${this.urls.dte}/cgi_dte/UPL/DTEUpload`;

    const intentar = async (reintento) => {
      const token = await this.obtenerToken({ esBoleta });
      const form = new FormData();
      form.append("rutSender", remitente.numero);
      form.append("dvSender", remitente.dv);
      form.append("rutCompany", empresa.numero);
      form.append("dvCompany", empresa.dv);
      form.append("archivo", new Blob([bytes], { type: "application/xml" }), archivo);
      const r = await this.http(url, {
        method: "POST",
        headers: {
          Cookie: `TOKEN=${token}`,
          "User-Agent": USER_AGENT_SII,
          Accept: esBoleta ? "application/json" : "*/*",
        },
        body: form,
      }, "envío");
      return esBoleta ? this.procesarEnvioBoleta(r, reintento, intentar) : this.procesarEnvioDte(r, reintento, intentar);
    };
    return intentar(false);
  }

  async procesarEnvioDte(r, reintento, intentar) {
    let doc;
    try {
      doc = parsearXml(r.texto, "Respuesta de envío");
    } catch {
      throw new ErrorSii(`Respuesta inesperada del SII al enviar (HTTP ${r.status})`, { codigo: "SII_RESPUESTA_INVALIDA", respuesta: r.texto, http: r.status });
    }
    const status = textoDe(doc, "STATUS")?.trim();
    if (status === undefined || status === null || status === "") {
      throw new ErrorSii("La respuesta del SII no trae STATUS", { codigo: "SII_RESPUESTA_INVALIDA", respuesta: r.texto, http: r.status });
    }
    if (Number(status) === 0) {
      return {
        trackId: textoDe(doc, "TRACKID")?.trim(),
        estado: "recibido",
        fechaRecepcion: textoDe(doc, "TIMESTAMP")?.trim() || null,
        raw: r.texto,
      };
    }
    if (Number(status) === 5 && !reintento) {
      this.invalidarToken({ esBoleta: false });
      return intentar(true);
    }
    const errores = Array.from(doc.getElementsByTagName("ERROR")).map((e) => e.textContent.trim());
    throw new ErrorSii(`El SII rechazó el envío: ${MENSAJES_UPLOAD[Number(status)] || `estado ${status}`}`, {
      codigo: "SII_ENVIO_RECHAZADO",
      estado: status,
      detalle: errores,
      respuesta: r.texto,
      http: r.status,
    });
  }

  async procesarEnvioBoleta(r, reintento, intentar) {
    if (r.status === 401 && !reintento) {
      this.invalidarToken({ esBoleta: true });
      return intentar(true);
    }
    let json = null;
    try {
      json = JSON.parse(r.texto);
    } catch {
      json = null;
    }
    if (!r.ok || !json || json.trackid === undefined || json.trackid === null) {
      const detalle = json?.error?.descripcion || json?.descripcion || json?.message || r.texto;
      throw new ErrorSii(`El SII rechazó el envío de boletas (HTTP ${r.status}): ${typeof detalle === "string" ? detalle.slice(0, 300) : "sin detalle"}`, {
        codigo: r.status === 401 ? "SII_NO_AUTORIZADO" : "SII_ENVIO_RECHAZADO",
        detalle: json,
        respuesta: r.texto,
        http: r.status,
      });
    }
    return {
      trackId: String(json.trackid),
      estado: normalizarEstado(json.estado).estado,
      codigoSii: json.estado,
      fechaRecepcion: json.fecha_recepcion || null,
      raw: r.texto,
    };
  }

  // ---- Consulta de estado -------------------------------------------------------------------
  // Devuelve { trackId, estado, codigoSii, glosa, estadisticas, documentos, raw }.
  async consultarEstado(trackId, { rutEmisor, esBoleta = false } = {}) {
    if (!trackId) throw new ErrorDte("Falta el trackId a consultar", { codigo: "DATOS_INCOMPLETOS" });
    const empresa = separarRut(rutEmisor, "RUT del emisor");
    return esBoleta
      ? this.consultarEstadoBoleta(String(trackId), empresa, false)
      : this.consultarEstadoDte(String(trackId), empresa, false);
  }

  async consultarEstadoDte(trackId, empresa, reintento) {
    const token = await this.obtenerToken({ esBoleta: false });
    const { doc, interno } = await this.soap("QueryEstUp", "getEstUp", {
      RutCompania: empresa.numero,
      DvCompania: empresa.dv,
      TrackId: trackId,
      Token: token,
    });
    const codigo = textoDe(doc, "ESTADO")?.trim() ?? "";
    const glosa = textoDe(doc, "GLOSA")?.trim() || null;
    if (ERRORES_TOKEN_ESTADO.includes(codigo)) {
      if (!reintento) {
        this.invalidarToken({ esBoleta: false });
        return this.consultarEstadoDte(trackId, empresa, true);
      }
      throw new ErrorSii("El SII rechazó el token al consultar el estado", { codigo: "SII_NO_AUTORIZADO", estado: codigo, respuesta: interno });
    }
    if (/^-\d+$/.test(codigo) && codigo !== "-11") {
      throw new ErrorSii(`Error del SII al consultar el estado (estado ${codigo}, ERR_CODE ${textoDe(doc, "ERR_CODE") ?? "-"})`, {
        codigo: "SII_CONSULTA_ESTADO",
        estado: codigo,
        respuesta: interno,
      });
    }
    // La respuesta trae grupos repetidos TIPO_DOCTO/INFORMADOS/ACEPTADOS/RECHAZADOS/REPAROS.
    const leer = (nombre) => Array.from(doc.getElementsByTagName(nombre)).map((n) => Number(n.textContent.trim()));
    const tipos = leer("TIPO_DOCTO");
    const informados = leer("INFORMADOS");
    const aceptados = leer("ACEPTADOS");
    const rechazados = leer("RECHAZADOS");
    const reparos = leer("REPAROS");
    const estadisticas = tipos.map((tipo, i) => ({
      tipo,
      informados: informados[i] ?? 0,
      aceptados: aceptados[i] ?? 0,
      rechazados: rechazados[i] ?? 0,
      reparos: reparos[i] ?? 0,
    }));
    const normal = codigo === "-11"
      ? { estado: "pendiente", advertencia: "El SII aún no registra el envío (estado -11); reintente en unos minutos" }
      : normalizarEstado(codigo, estadisticas);
    return {
      trackId: textoDe(doc, "TRACKID")?.trim() || trackId,
      ...normal,
      codigoSii: codigo,
      glosa,
      estadisticas,
      documentos: [],
      raw: interno,
    };
  }

  async consultarEstadoBoleta(trackId, empresa, reintento) {
    const token = await this.obtenerToken({ esBoleta: true });
    const url = `${this.urls.boletaApi}/boleta.electronica.envio/${empresa.numero}-${empresa.dv}-${trackId}`;
    const r = await this.http(url, {
      method: "GET",
      headers: { Cookie: `TOKEN=${token}`, Accept: "application/json", "User-Agent": USER_AGENT_SII },
    }, "estado boleta");
    if (r.status === 401 && !reintento) {
      this.invalidarToken({ esBoleta: true });
      return this.consultarEstadoBoleta(trackId, empresa, true);
    }
    let json = null;
    try {
      json = JSON.parse(r.texto);
    } catch {
      json = null;
    }
    if (!r.ok || !json) {
      throw new ErrorSii(`Error del SII al consultar el estado de boletas (HTTP ${r.status})`, {
        codigo: r.status === 401 ? "SII_NO_AUTORIZADO" : "SII_CONSULTA_ESTADO",
        detalle: json,
        respuesta: r.texto,
        http: r.status,
      });
    }
    const estadisticas = (json.estadistica || []).map((e) => ({
      tipo: Number(e.tipo),
      informados: Number(e.informados) || 0,
      aceptados: Number(e.aceptados) || 0,
      rechazados: Number(e.rechazados) || 0,
      reparos: Number(e.reparos) || 0,
    }));
    const documentos = (json.detalle_rep_rech || []).map((d) => ({
      tipo: d.tipo ?? null,
      folio: d.folio ?? null,
      estado: d.estado,
      descripcion: d.descripcion || null,
      errores: (d.error || []).map((e) => ({
        seccion: e.seccion,
        linea: e.linea,
        nivel: e.nivel,
        codigo: e.codigo,
        descripcion: e.descripcion,
        detalle: e.detalle,
      })),
    }));
    return {
      trackId: String(json.trackid ?? trackId),
      ...normalizarEstado(json.estado, estadisticas),
      codigoSii: json.estado,
      glosa: null,
      fechaRecepcion: json.fecha_recepcion || null,
      estadisticas,
      documentos,
      raw: r.texto,
    };
  }
}

module.exports = { ClienteSii, normalizarEstado, USER_AGENT_SII };
