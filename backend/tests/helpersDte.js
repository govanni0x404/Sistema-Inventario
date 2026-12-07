// Material compartido para las pruebas de facturación electrónica con base de datos.
const request = require("supertest");
const app = require("../src/app");
const { crearCertificadoPrueba, crearCafPrueba } = require("../src/lib/dte/testing/generador");
const { escaparTexto, fechaChile } = require("../src/lib/dte/xml");

const EMISOR = {
  rut: "76.123.456-0",
  razonSocial: "Comercial Kardexia SpA",
  giro: "Venta al por menor en comercios no especializados",
  actecos: [475201],
  direccion: "Av. Providencia 1234",
  comuna: "Providencia",
  ciudad: "Santiago",
  fechaResolucion: "2026-01-20",
  numeroResolucion: 0,
  ambiente: "certificacion",
};

const PASSWORD_CERT = "clave-secreta-123";
let certCache = null;
function certificado() {
  if (!certCache) certCache = crearCertificadoPrueba({ rut: "12.345.678-5", nombre: "Juana Pérez", password: PASSWORD_CERT });
  return certCache;
}

function caf(tipoDte, { folioDesde = 1, folioHasta = 50, fechaAutorizacion = fechaChile(), idk = 100, rutEmisor = EMISOR.rut } = {}) {
  return crearCafPrueba({ rutEmisor, razonSocial: EMISOR.razonSocial, tipoDte, folioDesde, folioHasta, fechaAutorizacion, idk }).xml;
}

const autorizacion = (usuario) => ({ Authorization: `Bearer ${usuario.token}` });

// Emisor real de certificación con certificado (autofirmado, cargado como si fuera real) y CAF
// con IDK 100 para los tipos indicados. `folios` permite limitar el rango por tipo.
async function configurarEmisor(admin, { tipos = [33, 39, 52, 56, 61], folios = {}, habilitar = true } = {}) {
  const auth = autorizacion(admin);
  await request(app).put("/api/dte/emisor").set(auth).send(EMISOR).expect(200);
  await request(app).post("/api/dte/certificado").set(auth)
    .send({ archivo: certificado().pfx.toString("base64"), password: PASSWORD_CERT }).expect(201);
  for (const tipo of tipos) {
    await request(app).post("/api/dte/cafs").set(auth).send({ xml: caf(tipo, { folioHasta: folios[tipo] ?? 50 }) }).expect(201);
  }
  if (habilitar) await request(app).put("/api/dte/emisor").set(auth).send({ ...EMISOR, habilitado: true }).expect(200);
}

// ---- SII simulado (fetch) con el formato documentado por el SII ---------------------------------
function respuesta(texto, status = 200) {
  return { status, ok: status >= 200 && status < 300, text: async () => texto };
}
function soap(metodo, interno) {
  return '<?xml version="1.0" encoding="UTF-8"?>'
    + '<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
    + `<soapenv:Body><ns1:${metodo}Response soapenv:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/" xmlns:ns1="https://maullin.sii.cl/DTEWS/X.jws">`
    + `<${metodo}Return xsi:type="xsd:string">${escaparTexto(interno)}</${metodo}Return>`
    + `</ns1:${metodo}Response></soapenv:Body></soapenv:Envelope>`;
}
function siiRespuesta(hdr, body = "") {
  return '<?xml version="1.0" encoding="UTF-8"?><SII:RESPUESTA xmlns:SII="http://www.sii.cl/XMLSchema">'
    + `<SII:RESP_HDR>${hdr}</SII:RESP_HDR>${body ? `<SII:RESP_BODY>${body}</SII:RESP_BODY>` : ""}</SII:RESPUESTA>`;
}
const SEMILLA_OK = siiRespuesta("<ESTADO>00</ESTADO>", "<SEMILLA>000000000078</SEMILLA>");
const TOKEN_OK = siiRespuesta("<ESTADO>00</ESTADO><GLOSA>Token Creado</GLOSA>", "<TOKEN>TOKENPRUEBA</TOKEN>");
const uploadOk = (trackId) => `<?xml version="1.0" ?><RECEPCIONDTE><RUTSENDER>12345678-5</RUTSENDER><RUTCOMPANY>76123456-0</RUTCOMPANY><FILE>envio.xml</FILE><TIMESTAMP>2026-03-10 12:31:00</TIMESTAMP><STATUS>0</STATUS><TRACKID>${trackId}</TRACKID></RECEPCIONDTE>`;
const UPLOAD_RECHAZADO = '<?xml version="1.0" ?><RECEPCIONDTE><RUTSENDER>12345678-5</RUTSENDER><RUTCOMPANY>76123456-0</RUTCOMPANY><FILE>x.xml</FILE><TIMESTAMP>2026-03-10 12:31:00</TIMESTAMP><STATUS>7</STATUS><DETAIL><ERROR>LSX-00213: error de esquema</ERROR></DETAIL></RECEPCIONDTE>';
const estadoDte = (tipo, { aceptados = 1, rechazados = 0, reparos = 0 } = {}) => siiRespuesta(
  "<TRACKID>1</TRACKID><ESTADO>EPR</ESTADO><GLOSA>Envio Procesado</GLOSA>",
  `<TIPO_DOCTO>${tipo}</TIPO_DOCTO><INFORMADOS>${aceptados + rechazados + reparos}</INFORMADOS><ACEPTADOS>${aceptados}</ACEPTADOS><RECHAZADOS>${rechazados}</RECHAZADOS><REPAROS>${reparos}</REPAROS>`,
);

// Crea un fetch simulado. `sii` permite cambiar las respuestas durante la prueba.
function crearSiiSimulado() {
  const sii = {
    llamadas: [],
    uploadDte: () => uploadOk(String(5000 + sii.llamadas.length)),
    estadoDte: () => estadoDte(33),
    envioBoleta: () => respuesta(JSON.stringify({ rut_emisor: "76123456-0", rut_envia: "12345678-5", trackid: 9001, fecha_recepcion: "10/03/2026 12:57:42", estado: "REC" })),
    estadoBoleta: () => respuesta(JSON.stringify({ trackid: 9001, estado: "EPR", estadistica: [], detalle_rep_rech: [] })),
  };
  sii.fetch = async (url, opciones = {}) => {
    sii.llamadas.push({ url, opciones });
    if (url.endsWith("/DTEWS/CrSeed.jws")) return respuesta(soap("getSeed", SEMILLA_OK));
    if (url.endsWith("/DTEWS/GetTokenFromSeed.jws")) return respuesta(soap("getToken", TOKEN_OK));
    if (url.endsWith("/cgi_dte/UPL/DTEUpload")) return respuesta(sii.uploadDte(opciones));
    if (url.endsWith("/DTEWS/QueryEstUp.jws")) return respuesta(soap("getEstUp", sii.estadoDte(opciones)));
    if (url.endsWith("/boleta.electronica.semilla")) return respuesta(SEMILLA_OK);
    if (url.endsWith("/boleta.electronica.token")) return respuesta(TOKEN_OK);
    if (url === "https://pangal.sii.cl/recursos/v1/boleta.electronica.envio") return sii.envioBoleta(opciones);
    if (url.includes("/boleta.electronica.envio/")) return sii.estadoBoleta(url);
    throw new Error(`Sin respuesta simulada para ${url}`);
  };
  return sii;
}

module.exports = {
  EMISOR, PASSWORD_CERT, certificado, caf, autorizacion, configurarEmisor, crearSiiSimulado,
  respuesta, estadoDte, uploadOk, UPLOAD_RECHAZADO,
};
