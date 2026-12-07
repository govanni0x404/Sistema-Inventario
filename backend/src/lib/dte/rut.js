// RUT en el formato que exige el SII en los XML: sin puntos, sin ceros a la izquierda,
// con guion y dígito verificador en mayúscula (ej. "76123456-K"). Patrón del esquema:
// [0-9]+-([0-9]|K), largo 3 a 10.
const { ErrorDte } = require("./errores");

function digitoVerificador(cuerpo) {
  let suma = 0;
  let multiplicador = 2;
  for (let i = cuerpo.length - 1; i >= 0; i--) {
    suma += Number(cuerpo[i]) * multiplicador;
    multiplicador = multiplicador === 7 ? 2 : multiplicador + 1;
  }
  const resto = 11 - (suma % 11);
  if (resto === 11) return "0";
  if (resto === 10) return "K";
  return String(resto);
}

function limpiar(rut) {
  return String(rut ?? "").replace(/[.\s-]/g, "").toUpperCase();
}

function rutValido(rut) {
  const limpio = limpiar(rut);
  if (!/^\d{1,8}[0-9K]$/.test(limpio)) return false;
  return digitoVerificador(limpio.slice(0, -1)) === limpio.slice(-1);
}

// Devuelve el RUT normalizado "12345678-5" o lanza ErrorDte si es inválido.
function normalizarRut(rut, campo = "RUT") {
  const limpio = limpiar(rut);
  if (!rutValido(limpio)) {
    throw new ErrorDte(`${campo} inválido: "${rut ?? ""}"`, { codigo: "RUT_INVALIDO" });
  }
  const cuerpo = String(Number(limpio.slice(0, -1)));
  return `${cuerpo}-${limpio.slice(-1)}`;
}

function separarRut(rut, campo) {
  const normal = normalizarRut(rut, campo);
  const [numero, dv] = normal.split("-");
  return { numero, dv };
}

module.exports = { digitoVerificador, rutValido, normalizarRut, separarRut };
