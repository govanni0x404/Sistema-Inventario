// Firma XMLDSig "enveloped" tal como la exige el SII: C14N inclusivo, RSA-SHA1, digest SHA1,
// Reference URI="#ID" (o URI="" para el getToken) y KeyInfo con RSAKeyValue + X509Certificate.
//
// Particularidad del SII (verificada contra el ejemplo oficial F60T33 del SII):
//  - Cada DTE se firma "aislado", es decir, como documento independiente y SIN espacios de
//    nombres (<DTE version="1.0"> sin xmlns). Al insertarlo en el EnvioDTE (que declara
//    xmlns y xmlns:xsi) el SII sigue verificando la firma del DTE sin esos espacios heredados.
//  - La firma del sobre (SetDTE) sí se calcula con C14N inclusivo normal, incluyendo los
//    espacios de nombres heredados de <EnvioDTE>.
const crypto = require("node:crypto");
const { ALG, NS_DSIG } = require("./constantes");
const { ErrorDte } = require("./errores");
const { parsearXml, canonicalizar, buscarPorId, hijo, envolverBase64 } = require("./xml");

const MARCA_FIRMA = "__FIRMA_PENDIENTE__";

function derDesdePem(pem) {
  const match = /-----BEGIN CERTIFICATE-----([\s\S]+?)-----END CERTIFICATE-----/.exec(pem);
  if (!match) throw new ErrorDte("El certificado no está en formato PEM", { codigo: "CERTIFICADO_INVALIDO" });
  return Buffer.from(match[1].replace(/\s+/g, ""), "base64");
}

function datosLlavePublica(certPem) {
  const jwk = crypto.createPublicKey(certPem).export({ format: "jwk" });
  return {
    modulo: Buffer.from(jwk.n, "base64url").toString("base64"),
    exponente: Buffer.from(jwk.e, "base64url").toString("base64"),
  };
}

function sha1Base64(texto) {
  return crypto.createHash("sha1").update(Buffer.from(texto, "utf8")).digest("base64");
}

function construirFirma({ uri, transformaciones, digest, certPem }) {
  const { modulo, exponente } = datosLlavePublica(certPem);
  const certB64 = derDesdePem(certPem).toString("base64");
  const transforms = transformaciones.map((alg) => `<Transform Algorithm="${alg}"/>`).join("");
  return `<Signature xmlns="${NS_DSIG}">`
    + "<SignedInfo>"
    + `<CanonicalizationMethod Algorithm="${ALG.C14N}"/>`
    + `<SignatureMethod Algorithm="${ALG.RSA_SHA1}"/>`
    + `<Reference URI="${uri}">`
    + `<Transforms>${transforms}</Transforms>`
    + `<DigestMethod Algorithm="${ALG.SHA1}"/>`
    + `<DigestValue>${digest}</DigestValue>`
    + "</Reference>"
    + "</SignedInfo>"
    + `<SignatureValue>${MARCA_FIRMA}</SignatureValue>`
    + "<KeyInfo>"
    + `<KeyValue><RSAKeyValue><Modulus>${envolverBase64(modulo)}</Modulus><Exponent>${exponente}</Exponent></RSAKeyValue></KeyValue>`
    + `<X509Data><X509Certificate>${envolverBase64(certB64)}</X509Certificate></X509Data>`
    + "</KeyInfo>"
    + "</Signature>";
}

// Firma `xml` agregando <Signature> como último hijo del elemento raíz.
//  - referenciaId: valor del atributo ID del elemento a firmar (hijo directo de la raíz),
//    o "" para firmar el documento completo (transformación enveloped-signature).
//  - llaves: { keyPem, certPem } (por ejemplo, el resultado de cargarCertificado).
// Devuelve el XML firmado como string (se conserva la declaración XML si venía).
function firmarXml(xml, referenciaId, { keyPem, certPem } = {}) {
  if (!keyPem || !certPem) {
    throw new ErrorDte("Para firmar se requiere la llave privada y el certificado (keyPem y certPem)", { codigo: "CERTIFICADO_INVALIDO" });
  }
  const texto = String(xml);
  const doc = parsearXml(texto, "XML a firmar");
  const raiz = doc.documentElement;

  let objetivo;
  let uri;
  let transformaciones;
  if (referenciaId === "" || referenciaId === null || referenciaId === undefined) {
    objetivo = raiz;
    uri = "";
    transformaciones = [ALG.ENVELOPED];
  } else {
    objetivo = buscarPorId(doc, referenciaId);
    if (!objetivo) throw new ErrorDte(`No existe un elemento con ID="${referenciaId}" para firmar`, { codigo: "FIRMA_INVALIDA" });
    if (objetivo.parentNode !== raiz) {
      throw new ErrorDte("El elemento firmado debe ser hijo directo de la raíz del documento", { codigo: "FIRMA_INVALIDA" });
    }
    uri = `#${referenciaId}`;
    transformaciones = [ALG.C14N];
  }

  const digest = sha1Base64(canonicalizar(objetivo));
  const firma = construirFirma({ uri, transformaciones, digest, certPem });

  const cierre = `</${raiz.tagName}>`;
  const posicion = texto.lastIndexOf(cierre);
  if (posicion < 0) throw new ErrorDte("No se encontró el cierre del elemento raíz", { codigo: "FIRMA_INVALIDA" });
  const conFirma = texto.slice(0, posicion) + firma + texto.slice(posicion);

  // El SignedInfo se canonicaliza ya insertado, para heredar los espacios de nombres reales.
  const doc2 = parsearXml(conFirma, "XML firmado");
  const firmas = doc2.documentElement.getElementsByTagNameNS(NS_DSIG, "Signature");
  const nodoFirma = firmas[firmas.length - 1];
  const signedInfo = hijo(nodoFirma, "SignedInfo");
  const canonico = canonicalizar(signedInfo);
  let valor;
  try {
    valor = crypto.sign("sha1", Buffer.from(canonico, "utf8"), keyPem).toString("base64");
  } catch (error) {
    throw new ErrorDte(`No se pudo firmar con la llave privada: ${error.message}`, { codigo: "FIRMA_INVALIDA" });
  }
  return conFirma.replace(MARCA_FIRMA, envolverBase64(valor));
}

function llaveDesdeKeyInfo(nodoFirma) {
  const keyInfo = hijo(nodoFirma, "KeyInfo");
  if (!keyInfo) return { llave: null };
  const modulus = keyInfo.getElementsByTagNameNS(NS_DSIG, "Modulus")[0];
  const exponent = keyInfo.getElementsByTagNameNS(NS_DSIG, "Exponent")[0];
  const cert = keyInfo.getElementsByTagNameNS(NS_DSIG, "X509Certificate")[0];
  let llave = null;
  let llaveCert = null;
  if (modulus && exponent) {
    llave = crypto.createPublicKey({
      key: {
        kty: "RSA",
        n: Buffer.from(modulus.textContent.replace(/\s+/g, ""), "base64").toString("base64url"),
        e: Buffer.from(exponent.textContent.replace(/\s+/g, ""), "base64").toString("base64url"),
      },
      format: "jwk",
    });
  }
  if (cert) {
    try {
      const der = Buffer.from(cert.textContent.replace(/\s+/g, ""), "base64");
      llaveCert = new crypto.X509Certificate(der).publicKey;
    } catch {
      llaveCert = null;
    }
  }
  let coinciden = null;
  if (llave && llaveCert) {
    const a = llave.export({ format: "jwk" });
    const b = llaveCert.export({ format: "jwk" });
    coinciden = a.n === b.n && a.e === b.e;
  }
  return { llave: llave || llaveCert, coinciden };
}

// Verifica todas las firmas XMLDSig del documento.
//  - modo "sii" (por defecto): las firmas cuyo padre es <DTE> se verifican con el DTE aislado
//    (ignorando espacios de nombres heredados del sobre), como hace el SII.
//  - modo "estricto": C14N inclusivo estándar para todas las firmas.
//  - certPem: si se indica, se verifica con esa llave en vez de la del KeyInfo.
function verificarFirma(xml, { modo = "sii", certPem } = {}) {
  const doc = parsearXml(String(xml), "XML a verificar");
  const nodos = doc.getElementsByTagNameNS(NS_DSIG, "Signature");
  const firmas = [];
  for (let i = 0; i < nodos.length; i++) {
    const nodoFirma = nodos[i];
    const resultado = { referencia: null, digestValido: false, firmaValida: false, valido: false };
    try {
      const signedInfo = hijo(nodoFirma, "SignedInfo");
      const reference = hijo(signedInfo, "Reference");
      const uri = reference.getAttribute("URI");
      resultado.referencia = uri;
      const padre = nodoFirma.parentNode;
      const aislado = modo === "sii" && padre && (padre.localName || padre.tagName) === "DTE";
      const detenerEn = aislado ? padre : null;
      resultado.modo = aislado ? "dte-aislado" : "estandar";

      let objetivo;
      let excluir = null;
      if (uri === "") {
        objetivo = doc.documentElement;
        excluir = nodoFirma;
      } else {
        objetivo = buscarPorId(doc, uri.replace(/^#/, ""));
        if (!objetivo) throw new Error(`No existe el elemento referenciado ${uri}`);
      }
      const esperado = hijo(reference, "DigestValue").textContent.replace(/\s+/g, "");
      const calculado = sha1Base64(canonicalizar(objetivo, { detenerEn, excluir }));
      resultado.digestValido = esperado === calculado;

      const valorFirma = Buffer.from(hijo(nodoFirma, "SignatureValue").textContent.replace(/\s+/g, ""), "base64");
      const { llave, coinciden } = llaveDesdeKeyInfo(nodoFirma);
      resultado.llaveCoincideConCertificado = coinciden;
      const llaveVerificacion = certPem ? crypto.createPublicKey(certPem) : llave;
      if (!llaveVerificacion) throw new Error("La firma no trae llave pública (KeyInfo)");
      const canonico = canonicalizar(signedInfo, { detenerEn });
      resultado.firmaValida = crypto.verify("sha1", Buffer.from(canonico, "utf8"), llaveVerificacion, valorFirma);
      resultado.valido = resultado.digestValido && resultado.firmaValida;
    } catch (error) {
      resultado.error = error.message;
    }
    firmas.push(resultado);
  }
  return { valido: firmas.length > 0 && firmas.every((f) => f.valido), firmas };
}

module.exports = { firmarXml, verificarFirma, datosLlavePublica };
