// Punto de entrada de la librería DTE (facturación electrónica SII). Ver README.md.
const constantes = require("./constantes");
const { ErrorDte, ErrorSii } = require("./errores");
const { rutValido, normalizarRut, separarRut } = require("./rut");
const { parseCaf, ambienteCaf, folioEnRango, fechaVencimientoCaf, cafVigente, validarCafParaFolio } = require("./caf");
const { cargarCertificado, certificadoVigente } = require("./certificado");
const { calcularTotales, netoDesdeBruto, ivaDesdeNeto } = require("./totales");
const { construirTed, verificarTimbres } = require("./timbre");
const { construirDte, idDocumento } = require("./documento");
const { firmarXml, verificarFirma } = require("./firma");
const { construirEnvioDte, construirEnvioBoleta } = require("./envio");
const { ClienteSii, normalizarEstado } = require("./sii-cliente");
const { tedParaPdf417, bytesPdf417, PARAMETROS_PDF417 } = require("./pdf417");
const { validarXsd } = require("./validador-xsd");
const { aIso88591, decodificarXml, sanearTexto, fechaHoraChile, fechaChile } = require("./xml");

module.exports = {
  ...constantes,
  ErrorDte,
  ErrorSii,
  rutValido,
  normalizarRut,
  separarRut,
  parseCaf,
  ambienteCaf,
  folioEnRango,
  fechaVencimientoCaf,
  cafVigente,
  validarCafParaFolio,
  cargarCertificado,
  certificadoVigente,
  calcularTotales,
  netoDesdeBruto,
  ivaDesdeNeto,
  construirTed,
  verificarTimbres,
  construirDte,
  idDocumento,
  firmarXml,
  verificarFirma,
  construirEnvioDte,
  construirEnvioBoleta,
  ClienteSii,
  normalizarEstado,
  tedParaPdf417,
  bytesPdf417,
  PARAMETROS_PDF417,
  validarXsd,
  aIso88591,
  decodificarXml,
  sanearTexto,
  fechaHoraChile,
  fechaChile,
  // Material de prueba (certificado autofirmado y CAF falso): require("./testing/generador").
};
