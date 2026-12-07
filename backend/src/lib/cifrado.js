// Cifrado simétrico AES-256-GCM para secretos guardados en la base de datos (certificado
// digital .pfx y su contraseña). La clave viene de DTE_CLAVE_CIFRADO: 32 bytes en hex (64
// caracteres) o en base64 (44 caracteres). Generar una con:
//   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
//
// - En producción (NODE_ENV=production) la clave es OBLIGATORIA: sin ella el servidor no arranca
//   (verificarClaveCifrado en server.js) y no se puede guardar ni leer nada cifrado.
// - En desarrollo/pruebas, si falta, se deriva de JWT_SECRET con una advertencia (una vez).
//
// Formato del valor cifrado (Buffer): [versión 1 byte = 1][IV 12 bytes][tag 16 bytes][datos].
// IMPORTANTE: si se pierde o cambia la clave, el certificado guardado deja de poder leerse y
// hay que volver a cargarlo.
const crypto = require("node:crypto");

const VERSION = 1;
const LARGO_IV = 12;
const LARGO_TAG = 16;
let advertido = false;

class ErrorCifrado extends Error {
  constructor(mensaje) {
    super(mensaje);
    this.name = "ErrorCifrado";
    this.status = 500;
  }
}

function claveDesdeTexto(texto) {
  const valor = String(texto).trim();
  if (/^[0-9a-fA-F]{64}$/.test(valor)) return Buffer.from(valor, "hex");
  const b64 = Buffer.from(valor, "base64");
  if (b64.length === 32 && /^[A-Za-z0-9+/]{43}=?$/.test(valor)) return b64;
  throw new ErrorCifrado("DTE_CLAVE_CIFRADO debe tener 32 bytes en hex (64 caracteres) o base64 (44 caracteres)");
}

function obtenerClave() {
  const configurada = process.env.DTE_CLAVE_CIFRADO;
  if (configurada && configurada.trim()) return claveDesdeTexto(configurada);
  if (process.env.NODE_ENV === "production") {
    throw new ErrorCifrado("Falta DTE_CLAVE_CIFRADO: es obligatoria en producción para guardar el certificado digital");
  }
  const base = process.env.JWT_SECRET;
  if (!base) throw new ErrorCifrado("Define DTE_CLAVE_CIFRADO (o al menos JWT_SECRET en desarrollo)");
  if (!advertido && process.env.NODE_ENV !== "test") {
    advertido = true;
    console.warn("[cifrado] DTE_CLAVE_CIFRADO no está definida: se usa una clave derivada de JWT_SECRET (solo desarrollo).");
  }
  return crypto.createHash("sha256").update(`kardexia-dte:${base}`).digest();
}

// Llamar al arrancar el servidor: en producción falla si la clave falta o es inválida.
function verificarClaveCifrado() {
  obtenerClave();
}

function cifrar(datos) {
  const clave = obtenerClave();
  const iv = crypto.randomBytes(LARGO_IV);
  const cifrador = crypto.createCipheriv("aes-256-gcm", clave, iv);
  const entrada = Buffer.isBuffer(datos) ? datos : Buffer.from(String(datos), "utf8");
  const cuerpo = Buffer.concat([cifrador.update(entrada), cifrador.final()]);
  return Buffer.concat([Buffer.from([VERSION]), iv, cifrador.getAuthTag(), cuerpo]);
}

function descifrar(valor) {
  const buffer = Buffer.from(valor);
  if (buffer.length < 1 + LARGO_IV + LARGO_TAG || buffer[0] !== VERSION) {
    throw new ErrorCifrado("El dato cifrado tiene un formato desconocido");
  }
  const iv = buffer.subarray(1, 1 + LARGO_IV);
  const tag = buffer.subarray(1 + LARGO_IV, 1 + LARGO_IV + LARGO_TAG);
  const cuerpo = buffer.subarray(1 + LARGO_IV + LARGO_TAG);
  try {
    const descifrador = crypto.createDecipheriv("aes-256-gcm", obtenerClave(), iv);
    descifrador.setAuthTag(tag);
    return Buffer.concat([descifrador.update(cuerpo), descifrador.final()]);
  } catch {
    throw new ErrorCifrado("No se pudo descifrar el certificado guardado (¿cambió DTE_CLAVE_CIFRADO?). Vuelve a cargarlo.");
  }
}

const cifrarTexto = (texto) => cifrar(Buffer.from(String(texto), "utf8"));
const descifrarTexto = (valor) => descifrar(valor).toString("utf8");

module.exports = { cifrar, descifrar, cifrarTexto, descifrarTexto, verificarClaveCifrado, ErrorCifrado };
