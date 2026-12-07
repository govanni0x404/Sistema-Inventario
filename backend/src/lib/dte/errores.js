// Errores propios de la librería DTE. Llevan un `codigo` estable para que las capas
// superiores (controladores, UI) puedan reaccionar sin depender del texto del mensaje.

class ErrorDte extends Error {
  constructor(mensaje, { codigo = "DTE_INVALIDO", detalle } = {}) {
    super(mensaje);
    this.name = "ErrorDte";
    this.codigo = codigo;
    if (detalle !== undefined) this.detalle = detalle;
  }
}

// Error devuelto (o provocado) por los servicios del SII: autenticación, envío o consulta.
class ErrorSii extends Error {
  constructor(mensaje, { codigo = "SII_ERROR", estado, detalle, respuesta, http } = {}) {
    super(mensaje);
    this.name = "ErrorSii";
    this.codigo = codigo;
    if (estado !== undefined) this.estado = estado;
    if (detalle !== undefined) this.detalle = detalle;
    if (respuesta !== undefined) this.respuesta = respuesta;
    if (http !== undefined) this.http = http;
  }
}

module.exports = { ErrorDte, ErrorSii };
