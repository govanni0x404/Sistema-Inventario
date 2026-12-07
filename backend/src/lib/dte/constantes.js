// Constantes del SII para documentos tributarios electrónicos (DTE).
// Fuentes: "Formato Documentos Tributarios Electrónicos" v2.2, "Formato Boletas Electrónicas"
// v4.00, esquemas DTE_v10.xsd / EnvioDTE_v10.xsd / EnvioBOLETA_v11.xsd y la definición OpenAPI
// del API de boletas (www4c.sii.cl/bolcoreinternetui/api/openapi.yaml).

const TIPOS_DTE = Object.freeze({
  33: "Factura electrónica",
  39: "Boleta electrónica",
  41: "Boleta exenta electrónica",
  52: "Guía de despacho electrónica",
  56: "Nota de débito electrónica",
  61: "Nota de crédito electrónica",
});

const TIPOS_BOLETA = Object.freeze([39, 41]);
const TIPOS_SOPORTADOS = Object.freeze(Object.keys(TIPOS_DTE).map(Number));

// Tasa general de IVA vigente (DL 825, art. 14).
const TASA_IVA = 19;

// RUT del SII que se usa como receptor en la carátula de los envíos.
const RUT_SII = "60803000-K";
// RUT genérico para boletas a consumidor final (Formato Boletas v4.00).
const RUT_CONSUMIDOR_FINAL = "66666666-6";

const NS_SII = "http://www.sii.cl/SiiDte";
const NS_XSI = "http://www.w3.org/2001/XMLSchema-instance";
const NS_DSIG = "http://www.w3.org/2000/09/xmldsig#";

const ALG = Object.freeze({
  C14N: "http://www.w3.org/TR/2001/REC-xml-c14n-20010315",
  RSA_SHA1: "http://www.w3.org/2000/09/xmldsig#rsa-sha1",
  SHA1: "http://www.w3.org/2000/09/xmldsig#sha1",
  ENVELOPED: "http://www.w3.org/2000/09/xmldsig#enveloped-signature",
});

// Códigos de referencia de notas de crédito/débito (<CodRef>).
const COD_REF = Object.freeze({
  ANULA: 1,
  CORRIGE_TEXTO: 2,
  CORRIGE_MONTOS: 3,
});

// Indicador de tipo de traslado de la guía de despacho (<IndTraslado>).
const IND_TRASLADO = Object.freeze({
  1: "Operación constituye venta",
  2: "Ventas por efectuar",
  3: "Consignaciones",
  4: "Entrega gratuita",
  5: "Traslados internos",
  6: "Otros traslados no venta",
  7: "Guía de devolución",
  8: "Traslado para exportación (no venta)",
  9: "Venta para exportación",
});

// CAF: los folios de estos tipos vencen 6 meses (180 días) después de la fecha de
// autorización. Lista tomada de LibreDTE (Caf::hasVencimiento). Las boletas y guías no vencen.
const TIPOS_CAF_CON_VENCIMIENTO = Object.freeze([33, 43, 46, 56, 61]);
const DIAS_VIGENCIA_CAF = 180;

// IDK del CAF según ambiente (LibreDTE: SiiEnvironment::CAF_IDKS). 666 = CAF de prueba local.
const IDK_CAF = Object.freeze({ certificacion: 100, produccion: 300, prueba: 666 });

const AMBIENTES = Object.freeze({
  certificacion: Object.freeze({
    // Servicios SOAP y upload de DTE (facturas, guías, notas).
    dte: "https://maullin.sii.cl",
    // API REST de boletas: semilla, token y consulta de estado.
    boletaApi: "https://apicert.sii.cl/recursos/v1",
    // API REST de boletas: servidor exclusivo para el POST de envío.
    boletaEnvio: "https://pangal.sii.cl/recursos/v1",
  }),
  produccion: Object.freeze({
    dte: "https://palena.sii.cl",
    boletaApi: "https://api.sii.cl/recursos/v1",
    boletaEnvio: "https://rahue.sii.cl/recursos/v1",
  }),
});

// Largos máximos (en caracteres) según DTE_v10.xsd y EnvioBOLETA_v11.xsd.
const LARGOS = Object.freeze({
  RznSoc: 100,
  GiroEmis: 80,
  Telefono: 20,
  CorreoEmisor: 80,
  Sucursal: 20,
  DirOrigen: 70,
  CmnaOrigen: 20,
  CiudadOrigen: 20,
  CdgVendedor: 60,
  RznSocRecep: 100,
  GiroRecep: 40,
  Contacto: 80,
  CorreoRecep: 80,
  DirRecep: 70,
  CmnaRecep: 20,
  CiudadRecep: 20,
  CdgIntRecep: 20,
  NmbItem: 80,
  DscItem: 1000,
  UnmdItem: 4,
  TpoCodigo: 10,
  VlrCodigo: 35,
  GlosaDR: 45,
  RazonRef: 90,
  FolioRef: 18,
  CodRefBoleta: 18,
  Patente: 8,
  NombreChofer: 30,
  DirDest: 70,
  CmnaDest: 20,
  CiudadDest: 20,
  RSR: 40,
  IT1: 40,
  TermPagoGlosa: 100,
});

module.exports = {
  TIPOS_DTE,
  TIPOS_BOLETA,
  TIPOS_SOPORTADOS,
  TASA_IVA,
  RUT_SII,
  RUT_CONSUMIDOR_FINAL,
  NS_SII,
  NS_XSI,
  NS_DSIG,
  ALG,
  COD_REF,
  IND_TRASLADO,
  TIPOS_CAF_CON_VENCIMIENTO,
  DIAS_VIGENCIA_CAF,
  IDK_CAF,
  AMBIENTES,
  LARGOS,
};
