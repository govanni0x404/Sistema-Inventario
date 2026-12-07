// Datos para imprimir el timbre electrónico como código PDF417 en la representación impresa.
// Reglas SII (Instructivo de emisión, A.2.5): modo de compactación binario (Byte Compaction),
// nivel de corrección de errores (ECL) 5, X mínimo 6,7 mils, relación alto/ancho de fila 3:1,
// zona de silencio de 0,25", tamaño impreso recomendado máx. 3 cm x 9 cm, no usar "truncated".
// El dibujo del código se deja al frontend/PDF; se recomienda la librería bwip-js
// (bcid "pdf417", eclevel 5), que admite datos binarios.
const iconv = require("iconv-lite");
const { ErrorDte } = require("./errores");
const { aplanar } = require("./xml");

const PARAMETROS_PDF417 = Object.freeze({
  eclevel: 5,
  compactacion: "byte",
  columnasSugeridas: 12,
  xDimMinMils: 6.7,
  relacionFila: 3,
  zonaSilencioPulgadas: 0.25,
});

// Devuelve el <TED> aplanado (string) a codificar. Acepta el XML de un DTE o un TED suelto.
function tedParaPdf417(xml) {
  const m = /<TED[\s>][\s\S]*?<\/TED>/.exec(String(xml));
  if (!m) throw new ErrorDte("El XML no contiene un timbre electrónico (<TED>)", { codigo: "TED_INVALIDO" });
  return aplanar(m[0]);
}

// Mismo contenido en bytes ISO-8859-1, listo para codificar en modo binario.
function bytesPdf417(xml) {
  return iconv.encode(tedParaPdf417(xml), "latin1");
}

module.exports = { tedParaPdf417, bytesPdf417, PARAMETROS_PDF417 };
