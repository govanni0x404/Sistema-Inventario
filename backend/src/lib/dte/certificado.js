// Carga del certificado digital (firma electrónica) en formato PKCS#12 (.pfx / .p12).
// Los certificados chilenos para el SII guardan el RUT del titular en la extensión
// subjectAltName como otherName con OID 1.3.6.1.4.1.8321.1 (IA5String "12345678-9").
// Algunos emisores lo ponen además en el atributo serialNumber del sujeto.
const crypto = require("node:crypto");
const forge = require("node-forge");
const { ErrorDte } = require("./errores");
const { rutValido, normalizarRut } = require("./rut");

const OID_RUT_TITULAR = "1.3.6.1.4.1.8321.1";
const OID_SUBJECT_ALT_NAME = "2.5.29.17";

function textoAsn1(nodo) {
  if (!nodo) return null;
  if (typeof nodo.value === "string") return nodo.value;
  if (Array.isArray(nodo.value)) {
    for (const hijo of nodo.value) {
      const t = textoAsn1(hijo);
      if (t) return t;
    }
  }
  return null;
}

// Extrae el RUT desde la extensión subjectAltName (otherName OID 1.3.6.1.4.1.8321.1).
function rutDesdeSubjectAltName(cert) {
  const ext = cert.extensions.find((e) => e.id === OID_SUBJECT_ALT_NAME);
  if (!ext || !ext.value) return null;
  let asn1;
  try {
    asn1 = forge.asn1.fromDer(ext.value);
  } catch {
    return null;
  }
  for (const nombre of asn1.value || []) {
    // otherName = [0] { type-id OID, [0] EXPLICIT value }
    if (nombre.tagClass !== forge.asn1.Class.CONTEXT_SPECIFIC || nombre.type !== 0 || !Array.isArray(nombre.value)) continue;
    const [oid, valor] = nombre.value;
    if (!oid || oid.type !== forge.asn1.Type.OID) continue;
    if (forge.asn1.derToOid(oid.value) !== OID_RUT_TITULAR) continue;
    const texto = textoAsn1(valor);
    if (texto && rutValido(texto)) return normalizarRut(texto);
  }
  return null;
}

function rutDesdeSujeto(cert) {
  for (const attr of cert.subject.attributes) {
    const valor = String(attr.value || "");
    const match = /(\d{1,2}\.?\d{3}\.?\d{3}-?[\dkK])/.exec(valor);
    if ((attr.name === "serialNumber" || attr.type === "2.5.4.5" || attr.shortName === "CN") && match && rutValido(match[1])) {
      return normalizarRut(match[1]);
    }
  }
  return null;
}

function atributo(entidad, ...nombres) {
  for (const nombre of nombres) {
    const a = entidad.getField(nombre);
    if (a && a.value) return String(a.value);
  }
  return null;
}

function decodificarTexto(valor) {
  // node-forge entrega los atributos como "binary string" (bytes UTF-8 sin decodificar).
  if (!valor) return valor;
  try {
    return Buffer.from(valor, "binary").toString("utf8");
  } catch {
    return valor;
  }
}

// Carga un .pfx/.p12 y devuelve los datos necesarios para firmar.
// password: contraseña del archivo (string). Lanza ErrorDte con mensajes en español.
function cargarCertificado(buffer, password = "") {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new ErrorDte("El archivo del certificado está vacío o no es un Buffer", { codigo: "CERTIFICADO_INVALIDO" });
  }
  let p12;
  try {
    const asn1 = forge.asn1.fromDer(forge.util.createBuffer(buffer.toString("binary")));
    p12 = forge.pkcs12.pkcs12FromAsn1(asn1, false, String(password ?? ""));
  } catch (error) {
    const msg = String(error && error.message || error);
    if (/mac|password|invalid/i.test(msg)) {
      throw new ErrorDte("Contraseña del certificado incorrecta o archivo dañado", { codigo: "CERTIFICADO_PASSWORD" });
    }
    throw new ErrorDte(`No se pudo leer el certificado PKCS#12: ${msg}`, { codigo: "CERTIFICADO_INVALIDO" });
  }

  const llaves = [
    ...(p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] || []),
    ...(p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] || []),
  ].filter((b) => b.key);
  const certificados = (p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] || []).filter((b) => b.cert);
  if (!llaves.length) throw new ErrorDte("El certificado no contiene una llave privada", { codigo: "CERTIFICADO_INVALIDO" });
  if (!certificados.length) throw new ErrorDte("El archivo no contiene certificados X.509", { codigo: "CERTIFICADO_INVALIDO" });

  const llave = llaves[0].key;
  if (!llave.n) throw new ErrorDte("La llave privada del certificado no es RSA (el SII exige RSA)", { codigo: "CERTIFICADO_INVALIDO" });
  // Se elige el certificado cuya llave pública corresponde a la llave privada (el .pfx puede
  // traer la cadena completa de la autoridad certificadora).
  const bolsa = certificados.find((b) => b.cert.publicKey && b.cert.publicKey.n && b.cert.publicKey.n.equals(llave.n)) || null;
  if (!bolsa) throw new ErrorDte("Ningún certificado del archivo corresponde a la llave privada", { codigo: "CERTIFICADO_INVALIDO" });
  const cert = bolsa.cert;

  const certPem = forge.pki.certificateToPem(cert);
  const keyPem = forge.pki.privateKeyToPem(llave);
  const rut = rutDesdeSubjectAltName(cert) || rutDesdeSujeto(cert);
  const nombre = decodificarTexto(atributo(cert.subject, "CN", "O"));
  const emisor = decodificarTexto(atributo(cert.issuer, "CN", "O"));
  const email = decodificarTexto(atributo(cert.subject, "E", "emailAddress"));
  const x509 = new crypto.X509Certificate(certPem);

  return {
    certPem,
    keyPem,
    rut,
    nombre,
    email,
    emisor,
    numeroSerie: x509.serialNumber,
    huella: x509.fingerprint256,
    validoDesde: cert.validity.notBefore,
    validoHasta: cert.validity.notAfter,
  };
}

// Indica si el certificado está vigente en `fecha` (por defecto, ahora).
function certificadoVigente(certificado, fecha = new Date()) {
  const t = (fecha instanceof Date ? fecha : new Date(fecha)).getTime();
  return t >= new Date(certificado.validoDesde).getTime() && t <= new Date(certificado.validoHasta).getTime();
}

module.exports = { cargarCertificado, certificadoVigente, OID_RUT_TITULAR };
