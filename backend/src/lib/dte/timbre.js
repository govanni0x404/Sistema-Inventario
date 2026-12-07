// Timbre Electrónico del DTE (TED), Instructivo de emisión, Anexo 2.
// <TED version="1.0"><DD>RE TD F FE RR RSR MNT IT1 CAF TSTED</DD><FRMT algoritmo="SHA1withRSA"/></TED>
// FRMT = firma RSA-SHA1, con la llave privada del CAF (RSASK), sobre el string de <DD> aplanado
// (sin blancos/saltos entre tags, sin namespaces), en bytes ISO-8859-1 y con las 5 entidades
// XML escapadas en los textos (ej. "A&amp;B"). El CAF se incluye tal como lo entregó el SII.
const crypto = require("node:crypto");
const iconv = require("iconv-lite");
const { ErrorDte } = require("./errores");
const { LARGOS } = require("./constantes");
const { sanearTexto, escaparTexto, aplanar, fechaHoraChile, fechaChile } = require("./xml");
const { normalizarRut } = require("./rut");

function quitarNamespaces(xml) {
  return xml.replace(/\s+xmlns(:[\w.-]+)?="[^"]*"/g, "");
}

// Construye el TED. `caf` es el resultado de parseCaf().
function construirTed({ caf, tipo, folio, fechaEmision, rutEmisor, rutReceptor, razonSocialReceptor, montoTotal, item1, timestamp }) {
  if (!caf || !caf.privateKeyPem || !caf.cafXmlPlano) {
    throw new ErrorDte("Se requiere un CAF válido (resultado de parseCaf) para timbrar", { codigo: "CAF_INVALIDO" });
  }
  const rsr = sanearTexto(razonSocialReceptor, LARGOS.RSR);
  const it1 = sanearTexto(item1, LARGOS.IT1);
  if (!rsr) throw new ErrorDte("El timbre requiere la razón social del receptor (RSR)", { codigo: "TED_INVALIDO" });
  if (!it1) throw new ErrorDte("El timbre requiere el nombre del primer ítem (IT1)", { codigo: "TED_INVALIDO" });
  const dd = "<DD>"
    + `<RE>${normalizarRut(rutEmisor ?? caf.rutEmisor)}</RE>`
    + `<TD>${Number(tipo)}</TD>`
    + `<F>${Number(folio)}</F>`
    + `<FE>${fechaChile(fechaEmision)}</FE>`
    + `<RR>${normalizarRut(rutReceptor, "RUT receptor")}</RR>`
    + `<RSR>${escaparTexto(rsr)}</RSR>`
    + `<MNT>${Number(montoTotal)}</MNT>`
    + `<IT1>${escaparTexto(it1)}</IT1>`
    + caf.cafXmlPlano
    + `<TSTED>${timestamp || fechaHoraChile()}</TSTED>`
    + "</DD>";
  const ddPlano = aplanar(quitarNamespaces(dd));
  let firma;
  try {
    firma = crypto.sign("sha1", iconv.encode(ddPlano, "latin1"), caf.privateKeyPem).toString("base64");
  } catch (error) {
    throw new ErrorDte(`No se pudo firmar el timbre con la llave del CAF: ${error.message}`, { codigo: "TED_INVALIDO" });
  }
  const xml = `<TED version="1.0">${ddPlano}<FRMT algoritmo="SHA1withRSA">${firma}</FRMT></TED>`;
  return { xml, ddPlano, firma };
}

function valorTag(xml, tag) {
  const m = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`).exec(xml);
  return m ? m[1] : null;
}

// Verifica el/los timbres presentes en un XML (TED suelto, DTE o envío completo) usando la
// llave pública (RSAPK) del CAF incluido en cada DD. Devuelve [{ folio, tipo, valido }].
function verificarTimbres(xml) {
  const texto = String(xml);
  const resultados = [];
  for (const match of texto.matchAll(/<TED[\s>][\s\S]*?<\/TED>/g)) {
    const ted = match[0];
    const resultado = { tipo: null, folio: null, valido: false };
    try {
      const ddMatch = /<DD[\s>][\s\S]*<\/DD>/.exec(ted);
      if (!ddMatch) throw new Error("El TED no contiene <DD>");
      const dd = aplanar(quitarNamespaces(ddMatch[0]));
      resultado.tipo = Number(valorTag(dd, "TD"));
      resultado.folio = Number(valorTag(dd, "F"));
      const modulo = valorTag(dd, "M").replace(/\s+/g, "");
      const exponente = valorTag(dd, "E").replace(/\s+/g, "");
      const llave = crypto.createPublicKey({
        key: {
          kty: "RSA",
          n: Buffer.from(modulo, "base64").toString("base64url"),
          e: Buffer.from(exponente, "base64").toString("base64url"),
        },
        format: "jwk",
      });
      const frmt = valorTag(ted, "FRMT").replace(/\s+/g, "");
      resultado.valido = crypto.verify("sha1", iconv.encode(dd, "latin1"), llave, Buffer.from(frmt, "base64"));
    } catch (error) {
      resultado.error = error.message;
    }
    resultados.push(resultado);
  }
  return resultados;
}

module.exports = { construirTed, verificarTimbres };
