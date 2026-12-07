// Generadores de material de PRUEBA: certificado PKCS#12 autofirmado y CAF falso.
// Sirven para tests y para un "modo prueba" en desarrollo. NADA de esto es válido ante el
// SII: el certificado no lo emite una autoridad acreditada y el CAF no está firmado por el SII.
const crypto = require("node:crypto");
const forge = require("node-forge");
const { OID_RUT_TITULAR } = require("../certificado");
const { normalizarRut } = require("../rut");
const { IDK_CAF } = require("../constantes");
const { escaparTexto, fechaChile, aplanar, sanearTexto } = require("../xml");

function otherNameRut(rut) {
  const { asn1 } = forge;
  return asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [
    asn1.create(asn1.Class.CONTEXT_SPECIFIC, 0, true, [
      asn1.create(asn1.Class.UNIVERSAL, asn1.Type.OID, false, asn1.oidToDer(OID_RUT_TITULAR).getBytes()),
      asn1.create(asn1.Class.CONTEXT_SPECIFIC, 0, true, [
        asn1.create(asn1.Class.UNIVERSAL, asn1.Type.IA5STRING, false, rut),
      ]),
    ]),
  ]);
}

// Crea un certificado autofirmado con el RUT del titular en subjectAltName (como los
// certificados chilenos reales) y lo empaqueta en un PKCS#12 protegido con `password`.
function crearCertificadoPrueba({
  rut = "11111111-1",
  nombre = "Titular de Prueba",
  email = "prueba@example.com",
  password = "prueba",
  diasValidez = 365,
  desde = new Date(),
  bits = 2048,
} = {}) {
  const rutNormal = normalizarRut(rut);
  const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: bits });
  const keyPem = privateKey.export({ type: "pkcs1", format: "pem" });
  const llave = forge.pki.privateKeyFromPem(keyPem);
  const publica = forge.pki.setRsaPublicKey(llave.n, llave.e);

  const cert = forge.pki.createCertificate();
  cert.publicKey = publica;
  cert.serialNumber = `01${crypto.randomBytes(8).toString("hex")}`;
  const inicio = new Date(desde);
  cert.validity.notBefore = inicio;
  cert.validity.notAfter = new Date(inicio.getTime() + diasValidez * 86_400_000);
  const sujeto = [
    { shortName: "C", value: "CL" },
    { shortName: "O", value: "Kardexia Pruebas" },
    { shortName: "CN", value: forge.util.encodeUtf8(nombre) },
    { name: "emailAddress", value: email },
  ];
  cert.setSubject(sujeto);
  cert.setIssuer([
    { shortName: "C", value: "CL" },
    { shortName: "O", value: "Kardexia Pruebas" },
    { shortName: "CN", value: "CA de Prueba Kardexia (NO VALIDA)" },
  ]);
  cert.setExtensions([
    { name: "basicConstraints", cA: false },
    { name: "keyUsage", digitalSignature: true, nonRepudiation: true, keyEncipherment: true },
    { id: "2.5.29.17", critical: false, value: otherNameRut(rutNormal) },
  ]);
  cert.sign(llave, forge.md.sha256.create());

  const p12Asn1 = forge.pkcs12.toPkcs12Asn1(llave, [cert], String(password), {
    algorithm: "3des",
    friendlyName: `Certificado de prueba ${rutNormal}`,
  });
  const pfx = Buffer.from(forge.asn1.toDer(p12Asn1).getBytes(), "binary");
  return { pfx, password: String(password), certPem: forge.pki.certificateToPem(cert), keyPem, rut: rutNormal };
}

// Crea un archivo CAF con la misma estructura que entrega el SII:
// <AUTORIZACION><CAF version="1.0"><DA>...</DA><FRMA/></CAF><RSASK/><RSAPUBK/></AUTORIZACION>.
// La llave del CAF es RSA de 512 bits con exponente 3, como las del SII. FRMA se firma con
// una llave "SII" falsa generada al vuelo (no verificable por el SII). IDK por defecto 666.
function crearCafPrueba({
  rutEmisor = "11111111-1",
  razonSocial = "EMPRESA DE PRUEBA",
  tipoDte = 33,
  folioDesde = 1,
  folioHasta = 100,
  fechaAutorizacion = fechaChile(),
  idk = IDK_CAF.prueba,
  bits = 512,
} = {}) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: bits, publicExponent: 3 });
  const jwk = publicKey.export({ format: "jwk" });
  const modulo = Buffer.from(jwk.n, "base64url").toString("base64");
  const exponente = Buffer.from(jwk.e, "base64url").toString("base64");
  const rs = sanearTexto(razonSocial, 40);
  const da = "<DA>\n"
    + `<RE>${normalizarRut(rutEmisor)}</RE>\n`
    + `<RS>${escaparTexto(rs)}</RS>\n`
    + `<TD>${Number(tipoDte)}</TD>\n`
    + `<RNG><D>${Number(folioDesde)}</D><H>${Number(folioHasta)}</H></RNG>\n`
    + `<FA>${fechaAutorizacion}</FA>\n`
    + `<RSAPK><M>${modulo}</M><E>${exponente}</E></RSAPK>\n`
    + `<IDK>${Number(idk)}</IDK>\n`
    + "</DA>";
  const { privateKey: llaveSii } = crypto.generateKeyPairSync("rsa", { modulusLength: 1024 });
  const frma = crypto.sign("sha1", Buffer.from(aplanar(da), "latin1"), llaveSii).toString("base64");
  const privateKeyPem = privateKey.export({ type: "pkcs1", format: "pem" });
  const publicKeyPem = publicKey.export({ type: "spki", format: "pem" });
  const xml = '<?xml version="1.0"?>\n'
    + "<AUTORIZACION>\n"
    + '<CAF version="1.0">\n'
    + `${da}\n`
    + `<FRMA algoritmo="SHA1withRSA">${frma}</FRMA>\n`
    + "</CAF>\n"
    + `<RSASK>${privateKeyPem.trim()}</RSASK>\n`
    + `<RSAPUBK>${publicKeyPem.trim()}</RSAPUBK>\n`
    + "</AUTORIZACION>\n";
  return { xml, buffer: Buffer.from(xml, "latin1"), privateKeyPem, publicKeyPem };
}

module.exports = { crearCertificadoPrueba, crearCafPrueba };
