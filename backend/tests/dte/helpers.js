// Material compartido para las pruebas DTE (sin base de datos).
const { DOMParser } = require("@xmldom/xmldom");
const { SignedXml } = require("xml-crypto");
const { crearCertificadoPrueba, crearCafPrueba } = require("../../src/lib/dte/testing/generador");
const { cargarCertificado } = require("../../src/lib/dte/certificado");
const { parseCaf } = require("../../src/lib/dte/caf");
const { NS_DSIG } = require("../../src/lib/dte/constantes");

const TIMESTAMP = new Date("2026-03-10T15:30:00Z"); // 12:30:00 en Chile (UTC-3, horario de verano)
const FECHA = "2026-03-10";

const EMISOR = {
  rut: "76.123.456-0",
  razonSocial: "Comercial Ñandú & Cía. Ltda.",
  giro: "Venta al por menor de artículos de ferretería",
  acteco: [475201],
  direccion: "Av. Providencia 1234, Of. 5",
  comuna: "Providencia",
  ciudad: "Santiago",
  telefono: "+56 2 2345 6789",
  correo: "facturacion@example.cl",
};

const RECEPTOR = {
  rut: "77.777.777-7",
  razonSocial: "Constructora <El Roble> S.A.",
  giro: "Construcción de edificios",
  direccion: "Los Carrera 456",
  comuna: "Concepción",
  ciudad: "Concepción",
};

let cacheCert = null;
function certificadoPrueba() {
  if (!cacheCert) {
    const generado = crearCertificadoPrueba({ rut: "12.345.678-5", nombre: "Juana Pérez Núñez", password: "clave-prueba" });
    cacheCert = { generado, cert: cargarCertificado(generado.pfx, "clave-prueba") };
  }
  return cacheCert;
}

const cacheCaf = new Map();
function cafPrueba(tipoDte, opciones = {}) {
  const clave = `${tipoDte}-${JSON.stringify(opciones)}`;
  if (!cacheCaf.has(clave)) {
    const generado = crearCafPrueba({
      rutEmisor: EMISOR.rut,
      razonSocial: EMISOR.razonSocial,
      tipoDte,
      folioDesde: 1,
      folioHasta: 50,
      fechaAutorizacion: "2026-02-01",
      ...opciones,
    });
    cacheCaf.set(clave, { generado, caf: parseCaf(generado.buffer) });
  }
  return cacheCaf.get(clave);
}

// Verificador independiente (xml-crypto): verifica cada <Signature> del XML con C14N estándar.
function verificarConXmlCrypto(xml, certPem) {
  const doc = new DOMParser().parseFromString(xml, "text/xml");
  const firmas = doc.getElementsByTagNameNS(NS_DSIG, "Signature");
  const resultados = [];
  for (let i = 0; i < firmas.length; i++) {
    const sig = new SignedXml({ publicCert: certPem });
    sig.loadSignature(firmas[i]);
    let ok;
    try {
      ok = sig.checkSignature(xml);
    } catch {
      ok = false;
    }
    resultados.push(ok);
  }
  return resultados;
}

module.exports = { TIMESTAMP, FECHA, EMISOR, RECEPTOR, certificadoPrueba, cafPrueba, verificarConXmlCrypto };
