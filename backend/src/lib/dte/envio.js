// Sobres de envío al SII: EnvioDTE (33, 52, 56, 61) y EnvioBOLETA (39, 41).
// <EnvioDTE xmlns="http://www.sii.cl/SiiDte" ... version="1.0"><SetDTE ID="SetDoc">
//   <Caratula version="1.0">RutEmisor RutEnvia RutReceptor FchResol NroResol TmstFirmaEnv
//   SubTotDTE*</Caratula> DTE+ </SetDTE> <Signature/> </EnvioDTE>
const { ErrorDte } = require("./errores");
const { NS_SII, NS_XSI, RUT_SII, TIPOS_BOLETA } = require("./constantes");
const { el, quitarDeclaracion, fechaHoraChile, fechaChile, aIso88591, DECLARACION_ISO } = require("./xml");
const { normalizarRut } = require("./rut");
const { firmarXml } = require("./firma");

const ID_SET = "SetDoc";

function textoDte(dte) {
  const xml = typeof dte === "string" ? dte : dte && dte.xml;
  if (!xml) throw new ErrorDte("Cada DTE del envío debe ser un string XML o un objeto { xml }", { codigo: "ENVIO_INVALIDO" });
  return quitarDeclaracion(xml).trim();
}

function datoDte(xml, tag) {
  const m = new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(xml);
  return m ? m[1].trim() : null;
}

function construirSobre({ raiz, esquema, maxDtes, maxSubtotales, permitido, dtes, caratula = {}, certificado }) {
  if (!Array.isArray(dtes) || dtes.length === 0) {
    throw new ErrorDte("El envío debe contener al menos un documento", { codigo: "ENVIO_INVALIDO" });
  }
  if (dtes.length > maxDtes) {
    throw new ErrorDte(`Un ${raiz} admite máximo ${maxDtes} documentos`, { codigo: "ENVIO_INVALIDO" });
  }
  if (!certificado || !certificado.keyPem || !certificado.certPem) {
    throw new ErrorDte("Falta el certificado digital para firmar el envío", { codigo: "CERTIFICADO_REQUERIDO" });
  }
  const rutEmisor = normalizarRut(caratula.rutEmisor, "RUT emisor de la carátula");
  const rutEnvia = normalizarRut(caratula.rutEnvia ?? certificado.rut, "RUT de quien envía (titular del certificado)");
  const rutReceptor = normalizarRut(caratula.rutReceptor ?? RUT_SII, "RUT receptor de la carátula");
  if (!caratula.fechaResolucion) {
    throw new ErrorDte("Falta la fecha de resolución (FchResol) del emisor", { codigo: "ENVIO_INVALIDO" });
  }
  const numeroResolucion = Number(caratula.numeroResolucion ?? 0);
  if (!Number.isInteger(numeroResolucion) || numeroResolucion < 0) {
    throw new ErrorDte("Número de resolución inválido (use 0 en certificación)", { codigo: "ENVIO_INVALIDO" });
  }

  const textos = dtes.map(textoDte);
  const conteo = new Map();
  for (const xml of textos) {
    const tipo = Number(datoDte(xml, "TipoDTE"));
    if (!permitido(tipo)) {
      throw new ErrorDte(`El documento tipo ${tipo} no puede ir en un ${raiz}`, { codigo: "ENVIO_INVALIDO" });
    }
    const rut = datoDte(xml, "RUTEmisor");
    if (rut && normalizarRut(rut) !== rutEmisor) {
      throw new ErrorDte(`El DTE ${datoDte(xml, "Folio")} es del emisor ${rut}, distinto a la carátula (${rutEmisor})`, { codigo: "ENVIO_INVALIDO" });
    }
    conteo.set(tipo, (conteo.get(tipo) || 0) + 1);
  }
  if (conteo.size > maxSubtotales) {
    throw new ErrorDte(`Un ${raiz} admite máximo ${maxSubtotales} tipos de documento`, { codigo: "ENVIO_INVALIDO" });
  }
  const subtotales = [...conteo.entries()].sort((a, b) => a[0] - b[0]);
  const timestamp = fechaHoraChile(caratula.timestamp ? new Date(caratula.timestamp) : new Date());

  const xmlCaratula = el("Caratula", [
    el("RutEmisor", rutEmisor),
    el("RutEnvia", rutEnvia),
    el("RutReceptor", rutReceptor),
    el("FchResol", fechaChile(caratula.fechaResolucion)),
    el("NroResol", String(numeroResolucion)),
    el("TmstFirmaEnv", timestamp),
    ...subtotales.map(([tipo, cantidad]) => el("SubTotDTE", [el("TpoDTE", tipo), el("NroDTE", cantidad)])),
  ], { version: "1.0" });

  const sinFirmar = `${DECLARACION_ISO}\n`
    + `<${raiz} xmlns="${NS_SII}" xmlns:xsi="${NS_XSI}" xsi:schemaLocation="${NS_SII} ${esquema}" version="1.0">`
    + `<SetDTE ID="${ID_SET}">${xmlCaratula}${textos.join("")}</SetDTE>`
    + `</${raiz}>`;
  const xml = firmarXml(sinFirmar, ID_SET, certificado);
  return {
    xml,
    buffer: aIso88591(xml),
    id: ID_SET,
    timestamp,
    rutEmisor,
    rutEnvia,
    subtotales: subtotales.map(([tipo, cantidad]) => ({ tipo, cantidad })),
  };
}

// Sobre para facturas, guías y notas (EnvioDTE_v10.xsd, máx. 2000 DTE y 20 subtotales).
// caratula: { rutEmisor, rutEnvia?, rutReceptor? (60803000-K), fechaResolucion, numeroResolucion, timestamp? }
// certificado: resultado de cargarCertificado() (keyPem, certPem, rut).
function construirEnvioDte(dtes, caratula, certificado) {
  return construirSobre({
    raiz: "EnvioDTE",
    esquema: "EnvioDTE_v10.xsd",
    maxDtes: 2000,
    maxSubtotales: 20,
    permitido: (tipo) => !TIPOS_BOLETA.includes(tipo),
    dtes,
    caratula,
    certificado,
  });
}

// Sobre para boletas 39/41 (EnvioBOLETA_v11.xsd, máx. 500 boletas y 2 subtotales).
function construirEnvioBoleta(dtes, caratula, certificado) {
  return construirSobre({
    raiz: "EnvioBOLETA",
    esquema: "EnvioBOLETA_v11.xsd",
    maxDtes: 500,
    maxSubtotales: 2,
    permitido: (tipo) => TIPOS_BOLETA.includes(tipo),
    dtes,
    caratula,
    certificado,
  });
}

module.exports = { construirEnvioDte, construirEnvioBoleta };
