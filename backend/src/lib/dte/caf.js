// Lectura y validación del Código de Autorización de Folios (CAF) entregado por el SII.
// Estructura (Instructivo de emisión, Anexo 1):
// <AUTORIZACION><CAF version="1.0"><DA><RE/><RS/><TD/><RNG><D/><H/></RNG><FA/>
//   <RSAPK><M/><E/></RSAPK><IDK/></DA><FRMA algoritmo="SHA1withRSA"/></CAF>
//   <RSASK>llave privada PEM</RSASK><RSAPUBK>llave pública PEM</RSAPUBK></AUTORIZACION>
const crypto = require("node:crypto");
const { ErrorDte } = require("./errores");
const { normalizarRut } = require("./rut");
const { TIPOS_CAF_CON_VENCIMIENTO, DIAS_VIGENCIA_CAF, IDK_CAF } = require("./constantes");
const { decodificarXml, parsearXml, textoDe, aplanar } = require("./xml");

function requerido(valor, campo) {
  if (valor === null || valor === undefined || String(valor).trim() === "") {
    throw new ErrorDte(`El CAF no contiene el campo ${campo}`, { codigo: "CAF_INVALIDO" });
  }
  return String(valor).trim();
}

// Lee un CAF (string o Buffer). Devuelve sus datos y el nodo <CAF> tal cual viene en el
// archivo (`cafXml`) más su versión aplanada (`cafXmlPlano`, la que se incrusta en el TED).
function parseCaf(entrada) {
  const texto = decodificarXml(entrada);
  const doc = parsearXml(texto, "CAF");
  const raiz = doc.documentElement;
  if ((raiz.localName || raiz.tagName) !== "AUTORIZACION") {
    throw new ErrorDte("El archivo no es un CAF del SII (falta <AUTORIZACION>)", { codigo: "CAF_INVALIDO" });
  }
  const inicio = texto.search(/<CAF[\s>]/);
  const fin = texto.indexOf("</CAF>", inicio);
  if (inicio < 0 || fin < 0) throw new ErrorDte("El CAF no contiene el nodo <CAF>", { codigo: "CAF_INVALIDO" });
  const cafXml = texto.slice(inicio, fin + "</CAF>".length);

  const da = raiz.getElementsByTagName("DA")[0];
  if (!da) throw new ErrorDte("El CAF no contiene el nodo <DA>", { codigo: "CAF_INVALIDO" });
  const rutEmisor = normalizarRut(requerido(textoDe(da, "RE"), "RE"), "RUT del CAF");
  const razonSocial = requerido(textoDe(da, "RS"), "RS");
  const tipoDte = Number(requerido(textoDe(da, "TD"), "TD"));
  const folioDesde = Number(requerido(textoDe(da, "D"), "RNG/D"));
  const folioHasta = Number(requerido(textoDe(da, "H"), "RNG/H"));
  const fechaAutorizacion = requerido(textoDe(da, "FA"), "FA");
  const modulo = requerido(textoDe(da, "M"), "RSAPK/M").replace(/\s+/g, "");
  const exponente = requerido(textoDe(da, "E"), "RSAPK/E").replace(/\s+/g, "");
  const idk = Number(requerido(textoDe(da, "IDK"), "IDK"));
  const privateKeyPem = requerido(textoDe(raiz, "RSASK"), "RSASK");
  const publicKeyPem = textoDe(raiz, "RSAPUBK")?.trim() || null;

  if (!Number.isInteger(folioDesde) || !Number.isInteger(folioHasta) || folioDesde < 1 || folioHasta < folioDesde) {
    throw new ErrorDte("Rango de folios del CAF inválido", { codigo: "CAF_INVALIDO" });
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fechaAutorizacion)) {
    throw new ErrorDte("Fecha de autorización (FA) del CAF inválida", { codigo: "CAF_INVALIDO" });
  }

  // La llave privada (RSASK) debe corresponder a la llave pública (RSAPK) del CAF.
  let llavePrivada;
  try {
    llavePrivada = crypto.createPrivateKey(privateKeyPem);
  } catch (error) {
    throw new ErrorDte(`La llave privada del CAF (RSASK) es inválida: ${error.message}`, { codigo: "CAF_INVALIDO" });
  }
  const jwk = crypto.createPublicKey(llavePrivada).export({ format: "jwk" });
  if (Buffer.from(jwk.n, "base64url").toString("base64") !== modulo
    || Buffer.from(jwk.e, "base64url").toString("base64") !== exponente) {
    throw new ErrorDte("La llave privada del CAF no corresponde a su llave pública (RSAPK)", { codigo: "CAF_INVALIDO" });
  }

  return {
    rutEmisor,
    razonSocial,
    tipoDte,
    folioDesde,
    folioHasta,
    fechaAutorizacion,
    idk,
    ambiente: ambienteCaf(idk),
    modulo,
    exponente,
    privateKeyPem,
    publicKeyPem,
    cafXml,
    cafXmlPlano: aplanar(cafXml),
  };
}

function ambienteCaf(idk) {
  if (idk === IDK_CAF.certificacion) return "certificacion";
  if (idk === IDK_CAF.produccion) return "produccion";
  if (idk === IDK_CAF.prueba) return "prueba";
  return null;
}

function folioEnRango(caf, folio) {
  const f = Number(folio);
  return Number.isInteger(f) && f >= caf.folioDesde && f <= caf.folioHasta;
}

// Fecha (AAAA-MM-DD) desde la cual el CAF deja de poder usarse, o null si no vence.
// Regla: facturas (33), notas de crédito (61) y débito (56), facturas de compra (46) y
// liquidaciones (43) vencen a los 6 meses (180 días) desde FA. Boletas y guías no vencen.
function fechaVencimientoCaf(caf) {
  if (!TIPOS_CAF_CON_VENCIMIENTO.includes(caf.tipoDte)) return null;
  const fa = new Date(`${caf.fechaAutorizacion}T00:00:00Z`);
  return new Date(fa.getTime() + DIAS_VIGENCIA_CAF * 86_400_000).toISOString().slice(0, 10);
}

// true si el CAF puede usarse en `fecha` (AAAA-MM-DD o Date; por defecto hoy).
function cafVigente(caf, fecha = new Date()) {
  const vence = fechaVencimientoCaf(caf);
  if (!vence) return true;
  const dia = typeof fecha === "string" ? fecha.slice(0, 10) : new Date(fecha).toISOString().slice(0, 10);
  return dia < vence;
}

// Valida que el CAF sirva para emitir `folio` de tipo `tipoDte` del emisor `rutEmisor`.
// Lanza ErrorDte con un mensaje claro si algo no calza.
function validarCafParaFolio(caf, { tipoDte, folio, rutEmisor, fecha = new Date() }) {
  if (tipoDte !== undefined && Number(tipoDte) !== caf.tipoDte) {
    throw new ErrorDte(`El CAF es para documentos tipo ${caf.tipoDte}, no ${tipoDte}`, { codigo: "CAF_TIPO" });
  }
  if (rutEmisor !== undefined && normalizarRut(rutEmisor) !== caf.rutEmisor) {
    throw new ErrorDte(`El CAF pertenece al RUT ${caf.rutEmisor}, no a ${normalizarRut(rutEmisor)}`, { codigo: "CAF_RUT" });
  }
  if (!folioEnRango(caf, folio)) {
    throw new ErrorDte(`El folio ${folio} está fuera del rango del CAF (${caf.folioDesde}-${caf.folioHasta})`, { codigo: "CAF_FOLIO_FUERA_DE_RANGO" });
  }
  if (!cafVigente(caf, fecha)) {
    throw new ErrorDte(`El CAF venció el ${fechaVencimientoCaf(caf)} (los folios tipo ${caf.tipoDte} duran 6 meses)`, { codigo: "CAF_VENCIDO" });
  }
  return true;
}

module.exports = { parseCaf, ambienteCaf, folioEnRango, fechaVencimientoCaf, cafVigente, validarCafParaFolio };
