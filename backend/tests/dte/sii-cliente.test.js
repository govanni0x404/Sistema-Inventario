const iconv = require("iconv-lite");
const { ClienteSii, normalizarEstado } = require("../../src/lib/dte/sii-cliente");
const { verificarFirma } = require("../../src/lib/dte/firma");
const { parsearXml, textoDe, escaparTexto } = require("../../src/lib/dte/xml");
const { certificadoPrueba } = require("./helpers");

// ---- Respuestas simuladas, con el formato documentado por el SII -------------------------
function respuesta(texto, status = 200) {
  return { status, ok: status >= 200 && status < 300, text: async () => texto };
}

function respuestaBinaria(buffer, status = 200) {
  return { status, ok: status < 300, arrayBuffer: async () => buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.length) };
}

function soap(metodo, interno, host = "https://maullin.sii.cl") {
  return '<?xml version="1.0" encoding="UTF-8"?>'
    + '<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
    + `<soapenv:Body><ns1:${metodo}Response soapenv:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/" xmlns:ns1="${host}/DTEWS/X.jws">`
    + `<${metodo}Return xsi:type="xsd:string">${escaparTexto(interno)}</${metodo}Return>`
    + `</ns1:${metodo}Response></soapenv:Body></soapenv:Envelope>`;
}

function siiRespuesta(hdr, body = "") {
  return '<?xml version="1.0" encoding="UTF-8"?><SII:RESPUESTA xmlns:SII="http://www.sii.cl/XMLSchema">'
    + `<SII:RESP_HDR>${hdr}</SII:RESP_HDR>${body ? `<SII:RESP_BODY>${body}</SII:RESP_BODY>` : ""}</SII:RESPUESTA>`;
}

const SEMILLA_OK = siiRespuesta("<ESTADO>00</ESTADO>", "<SEMILLA>000000000078</SEMILLA>");
const tokenOk = (t = "XAuSbYXiNh9Ik") => siiRespuesta("<ESTADO>00</ESTADO><GLOSA>Token Creado</GLOSA>", `<TOKEN>${t}</TOKEN>`);
const uploadOk = '<?xml version="1.0" ?><RECEPCIONDTE><RUTSENDER>12345678-5</RUTSENDER><RUTCOMPANY>76123456-0</RUTCOMPANY><FILE>envio.xml</FILE><TIMESTAMP>2026-03-10 12:31:00</TIMESTAMP><STATUS>0</STATUS><TRACKID>5329210</TRACKID></RECEPCIONDTE>';

// fetch simulado: cada manejador recibe (url, opciones) y devuelve una respuesta o undefined.
function crearFetch(...manejadores) {
  const llamadas = [];
  const fetch = async (url, opciones = {}) => {
    llamadas.push({ url, opciones });
    for (const m of manejadores) {
      const r = await m(url, opciones, llamadas);
      if (r) return r;
    }
    throw new Error(`Sin respuesta simulada para ${url}`);
  };
  return { fetch, llamadas };
}

const soapDte = ({ token = () => tokenOk(), upload = () => uploadOk, estado } = {}) => (url, opciones) => {
  if (url.endsWith("/DTEWS/CrSeed.jws")) return respuesta(soap("getSeed", SEMILLA_OK));
  if (url.endsWith("/DTEWS/GetTokenFromSeed.jws")) return respuesta(soap("getToken", token(opciones)));
  if (url.endsWith("/cgi_dte/UPL/DTEUpload")) return respuesta(upload(opciones));
  if (url.endsWith("/DTEWS/QueryEstUp.jws") && estado) return respuesta(soap("getEstUp", estado(opciones)));
  return undefined;
};

function pszXml(opciones) {
  const doc = parsearXml(opciones.body);
  return doc.getElementsByTagName("pszXml")[0].textContent;
}

describe("ClienteSii (fetch simulado)", () => {
  const { cert } = certificadoPrueba();
  const RUT = "76123456-0";

  test("autenticación DTE: semilla SOAP, semilla firmada y token en caché", async () => {
    let ahora = 1_000_000;
    const { fetch, llamadas } = crearFetch(soapDte());
    const cliente = new ClienteSii({ certificado: cert, fetchImpl: fetch, ahora: () => ahora });
    expect(await cliente.obtenerToken()).toBe("XAuSbYXiNh9Ik");
    expect(llamadas.map((l) => l.url)).toEqual([
      "https://maullin.sii.cl/DTEWS/CrSeed.jws",
      "https://maullin.sii.cl/DTEWS/GetTokenFromSeed.jws",
    ]);
    expect(llamadas[0].opciones.body).toContain('<m:getSeed xmlns:m="https://maullin.sii.cl/DTEWS/CrSeed.jws"');
    expect(llamadas[0].opciones.headers["Content-Type"]).toMatch(/text\/xml/);
    // La semilla viaja firmada con XMLDSig (URI="", enveloped) y la firma verifica.
    const firmado = pszXml(llamadas[1].opciones);
    expect(firmado).toContain("<getToken><item><Semilla>000000000078</Semilla></item><Signature");
    expect(verificarFirma(firmado).valido).toBe(true);
    // Caché.
    await cliente.obtenerToken();
    expect(llamadas).toHaveLength(2);
    ahora += 31 * 60 * 1000;
    await cliente.obtenerToken();
    expect(llamadas).toHaveLength(4);
  });

  test("solicitudes simultáneas de token comparten una sola autenticación", async () => {
    const { fetch, llamadas } = crearFetch(soapDte());
    const cliente = new ClienteSii({ certificado: cert, fetchImpl: fetch });
    const [a, b] = await Promise.all([cliente.obtenerToken(), cliente.obtenerToken()]);
    expect(a).toBe(b);
    expect(llamadas).toHaveLength(2);
  });

  test("errores de autenticación", async () => {
    const firmaInvalida = crearFetch(soapDte({ token: () => siiRespuesta("<ESTADO>05</ESTADO><GLOSA>Firma invalida</GLOSA>") }));
    await expect(new ClienteSii({ certificado: cert, fetchImpl: firmaInvalida.fetch }).obtenerToken())
      .rejects.toMatchObject({ name: "ErrorSii", codigo: "SII_TOKEN", estado: "05", message: expect.stringMatching(/firma inválida/) });

    const sinSemilla = crearFetch(() => respuesta(soap("getSeed", siiRespuesta("<ESTADO>-1</ESTADO>"))));
    await expect(new ClienteSii({ certificado: cert, fetchImpl: sinSemilla.fetch }).obtenerToken())
      .rejects.toMatchObject({ codigo: "SII_SEMILLA" });

    const falla = crearFetch(() => respuesta('<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><soapenv:Fault><faultcode>x</faultcode><faultstring>Servicio caido</faultstring></soapenv:Fault></soapenv:Body></soapenv:Envelope>', 500));
    await expect(new ClienteSii({ certificado: cert, fetchImpl: falla.fetch }).obtenerSemilla())
      .rejects.toMatchObject({ codigo: "SII_SOAP_FAULT", message: expect.stringMatching(/Servicio caido/) });

    const html = crearFetch(() => respuesta("<html><body>Error 503", 503));
    await expect(new ClienteSii({ certificado: cert, fetchImpl: html.fetch }).obtenerSemilla())
      .rejects.toMatchObject({ codigo: "SII_RESPUESTA_INVALIDA", http: 503 });

    const caido = crearFetch(() => { throw new Error("ECONNRESET"); });
    await expect(new ClienteSii({ certificado: cert, fetchImpl: caido.fetch }).obtenerSemilla())
      .rejects.toMatchObject({ codigo: "SII_SIN_CONEXION" });

    await expect(new ClienteSii({ fetchImpl: crearFetch(soapDte()).fetch }).obtenerToken())
      .rejects.toMatchObject({ codigo: "CERTIFICADO_REQUERIDO" });
  });

  test("envío DTE: multipart con cookie TOKEN y respuesta con TRACKID", async () => {
    const { fetch, llamadas } = crearFetch(soapDte());
    const cliente = new ClienteSii({ certificado: cert, fetchImpl: fetch });
    const envio = '<?xml version="1.0" encoding="ISO-8859-1"?>\n<EnvioDTE>Ñandú</EnvioDTE>';
    const r = await cliente.enviar(envio, { rutEmisor: "76.123.456-0" });
    expect(r).toMatchObject({ trackId: "5329210", estado: "recibido", fechaRecepcion: "2026-03-10 12:31:00" });
    const upload = llamadas[2];
    expect(upload.url).toBe("https://maullin.sii.cl/cgi_dte/UPL/DTEUpload");
    expect(upload.opciones.method).toBe("POST");
    expect(upload.opciones.headers.Cookie).toBe("TOKEN=XAuSbYXiNh9Ik");
    expect(upload.opciones.headers["User-Agent"]).toMatch(/PROG 1\.0/);
    const form = upload.opciones.body;
    expect(form.get("rutSender")).toBe("12345678");
    expect(form.get("dvSender")).toBe("5");
    expect(form.get("rutCompany")).toBe("76123456");
    expect(form.get("dvCompany")).toBe("0");
    const archivo = form.get("archivo");
    expect(archivo.name).toMatch(/^76123456-0_\d+\.xml$/);
    expect(Buffer.from(await archivo.arrayBuffer()).equals(iconv.encode(envio, "latin1"))).toBe(true);
  });

  test("envío DTE rechazado (STATUS 7) entrega el detalle de errores", async () => {
    const rechazo = '<?xml version="1.0" ?><RECEPCIONDTE><RUTSENDER>12345678-5</RUTSENDER><RUTCOMPANY>76123456-0</RUTCOMPANY><FILE>x.xml</FILE><TIMESTAMP>2026-03-10 12:31:00</TIMESTAMP><STATUS>7</STATUS><DETAIL><ERROR>LSX-00213: only 0 occurrences of particle "sequence"</ERROR><ERROR>LSX-00265: attribute "version" wrong</ERROR></DETAIL></RECEPCIONDTE>';
    const { fetch } = crearFetch(soapDte({ upload: () => rechazo }));
    const cliente = new ClienteSii({ certificado: cert, fetchImpl: fetch });
    await expect(cliente.enviar("<EnvioDTE/>", { rutEmisor: RUT })).rejects.toMatchObject({
      codigo: "SII_ENVIO_RECHAZADO",
      estado: "7",
      message: expect.stringMatching(/esquema/),
      detalle: [expect.stringMatching(/LSX-00213/), expect.stringMatching(/LSX-00265/)],
    });
  });

  test("envío DTE con token vencido (STATUS 5) renueva el token y reintenta una vez", async () => {
    let subidas = 0;
    let tokens = 0;
    const { fetch, llamadas } = crearFetch(soapDte({
      token: () => tokenOk(`TOKEN${++tokens}`),
      upload: () => (++subidas === 1 ? uploadOk.replace("<STATUS>0</STATUS><TRACKID>5329210</TRACKID>", "<STATUS>5</STATUS>") : uploadOk),
    }));
    const cliente = new ClienteSii({ certificado: cert, fetchImpl: fetch });
    const r = await cliente.enviar("<EnvioDTE/>", { rutEmisor: RUT });
    expect(r.trackId).toBe("5329210");
    const cookies = llamadas.filter((l) => l.url.endsWith("DTEUpload")).map((l) => l.opciones.headers.Cookie);
    expect(cookies).toEqual(["TOKEN=TOKEN1", "TOKEN=TOKEN2"]);
  });

  test("consulta de estado DTE (QueryEstUp.getEstUp) y normalización", async () => {
    const epr = (cuerpo) => siiRespuesta("<TRACKID>5329210</TRACKID><ESTADO>EPR</ESTADO><GLOSA>Envio Procesado</GLOSA><NUM_ATENCION>532 ( 2026/03/10 12:40:00)</NUM_ATENCION>", cuerpo);
    const casos = [
      [epr("<TIPO_DOCTO>33</TIPO_DOCTO><INFORMADOS>1</INFORMADOS><ACEPTADOS>1</ACEPTADOS><RECHAZADOS>0</RECHAZADOS><REPAROS>0</REPAROS>"), "aceptado"],
      [epr("<TIPO_DOCTO>33</TIPO_DOCTO><INFORMADOS>1</INFORMADOS><ACEPTADOS>0</ACEPTADOS><RECHAZADOS>0</RECHAZADOS><REPAROS>1</REPAROS>"), "reparos"],
      [epr("<TIPO_DOCTO>56</TIPO_DOCTO><INFORMADOS>1</INFORMADOS><ACEPTADOS>0</ACEPTADOS><RECHAZADOS>1</RECHAZADOS><REPAROS>0</REPAROS>"), "rechazado"],
      [siiRespuesta("<TRACKID>5329210</TRACKID><ESTADO>RFR</ESTADO><GLOSA>Rechazado por Error en Firma</GLOSA>"), "rechazado"],
      [siiRespuesta("<TRACKID>5329210</TRACKID><ESTADO>RSC</ESTADO><GLOSA>Rechazado por Error en Schema</GLOSA>"), "rechazado"],
      [siiRespuesta("<TRACKID>5329210</TRACKID><ESTADO>SOK</ESTADO><GLOSA>Schema Validado</GLOSA>"), "pendiente"],
      [siiRespuesta("<ESTADO>-11</ESTADO><ERR_CODE>2</ERR_CODE><SQL_CODE/><SRV_CODE/>"), "pendiente"],
    ];
    for (const [interno, esperado] of casos) {
      const { fetch, llamadas } = crearFetch(soapDte({ estado: () => interno }));
      const cliente = new ClienteSii({ certificado: cert, fetchImpl: fetch });
      const r = await cliente.consultarEstado("5329210", { rutEmisor: RUT });
      expect(r.estado).toBe(esperado);
      const consulta = llamadas[2];
      expect(consulta.url).toBe("https://maullin.sii.cl/DTEWS/QueryEstUp.jws");
      expect(consulta.opciones.body).toContain('<RutCompania xsi:type="xsd:string">76123456</RutCompania>');
      expect(consulta.opciones.body).toContain('<DvCompania xsi:type="xsd:string">0</DvCompania>');
      expect(consulta.opciones.body).toContain('<TrackId xsi:type="xsd:string">5329210</TrackId>');
      expect(consulta.opciones.body).toContain('<Token xsi:type="xsd:string">XAuSbYXiNh9Ik</Token>');
    }
    const { fetch } = crearFetch(soapDte({ estado: () => casos[2][0] }));
    const r = await new ClienteSii({ certificado: cert, fetchImpl: fetch }).consultarEstado("5329210", { rutEmisor: RUT });
    expect(r).toMatchObject({
      trackId: "5329210",
      codigoSii: "EPR",
      glosa: "Envio Procesado",
      estadisticas: [{ tipo: 56, informados: 1, aceptados: 0, rechazados: 1, reparos: 0 }],
    });
  });

  test("consulta de estado DTE: token inválido (001) se renueva; otros errores negativos lanzan", async () => {
    let consultas = 0;
    const { fetch } = crearFetch(soapDte({
      estado: () => (++consultas === 1
        ? siiRespuesta("<ESTADO>001</ESTADO><GLOSA>Token Inactivo</GLOSA>")
        : siiRespuesta("<TRACKID>1</TRACKID><ESTADO>EPR</ESTADO>", "<TIPO_DOCTO>33</TIPO_DOCTO><INFORMADOS>1</INFORMADOS><ACEPTADOS>1</ACEPTADOS><RECHAZADOS>0</RECHAZADOS><REPAROS>0</REPAROS>")),
    }));
    const r = await new ClienteSii({ certificado: cert, fetchImpl: fetch }).consultarEstado(1, { rutEmisor: RUT });
    expect(r.estado).toBe("aceptado");
    expect(consultas).toBe(2);

    const error = crearFetch(soapDte({ estado: () => siiRespuesta("<ESTADO>-7</ESTADO><ERR_CODE>1</ERR_CODE>") }));
    await expect(new ClienteSii({ certificado: cert, fetchImpl: error.fetch }).consultarEstado(1, { rutEmisor: RUT }))
      .rejects.toMatchObject({ codigo: "SII_CONSULTA_ESTADO", estado: "-7" });
  });

  describe("API REST de boletas", () => {
    const ESTADO_EJEMPLO = {
      rut_emisor: "76123456-0",
      rut_envia: "12345678-5",
      trackid: 1014,
      fecha_recepcion: "10/03/2026 12:57:42",
      estado: "EPR",
      estadistica: [
        { tipo: 39, informados: 3, aceptados: 2, rechazados: 1, reparos: 0 },
        { tipo: 41, informados: 1, aceptados: 0, rechazados: 0, reparos: 1 },
      ],
      detalle_rep_rech: [
        {
          tipo: 39,
          folio: 1202,
          estado: "RCH",
          descripcion: "Dte Rechazado",
          error: [{ seccion: "HED", linea: 222, nivel: 3, codigo: 100, descripcion: "Valor Detalle Distinto a Precio * Cantidad", detalle: "[2500 <> 3500]" }],
        },
      ],
    };

    const rest = ({ envio, estado, token = () => tokenOk("BOLTOKEN") } = {}) => (url, opciones) => {
      if (url === "https://apicert.sii.cl/recursos/v1/boleta.electronica.semilla") return respuesta(SEMILLA_OK);
      if (url === "https://apicert.sii.cl/recursos/v1/boleta.electronica.token") return respuesta(token(opciones));
      if (url === "https://pangal.sii.cl/recursos/v1/boleta.electronica.envio" && envio) return envio(opciones);
      if (url.startsWith("https://apicert.sii.cl/recursos/v1/boleta.electronica.envio/") && estado) return estado(url, opciones);
      return undefined;
    };

    test("token de boletas: GET semilla y POST del XML firmado", async () => {
      const { fetch, llamadas } = crearFetch(rest());
      const cliente = new ClienteSii({ certificado: cert, fetchImpl: fetch });
      expect(await cliente.obtenerToken({ esBoleta: true })).toBe("BOLTOKEN");
      expect(llamadas[0].opciones.method).toBe("GET");
      expect(llamadas[1].opciones.method).toBe("POST");
      expect(llamadas[1].opciones.headers["Content-Type"]).toBe("application/xml");
      const cuerpo = llamadas[1].opciones.body;
      expect(cuerpo.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<getToken><item><Semilla>000000000078</Semilla></item><Signature xmlns="http://www.w3.org/2000/09/xmldsig#">')).toBe(true);
      expect(cuerpo.endsWith("</Signature></getToken>")).toBe(true);
      expect(verificarFirma(cuerpo).valido).toBe(true);
      // El token DTE es independiente del de boletas.
      expect(cliente.tokens.dte).toBeNull();
    });

    test("envío de boletas al servidor exclusivo de envío", async () => {
      const { fetch, llamadas } = crearFetch(rest({
        envio: () => respuesta(JSON.stringify({ rut_emisor: "76123456-0", rut_envia: "12345678-5", trackid: 1014, fecha_recepcion: "2026-03-10 12:30:10", estado: "REC", file: "envio.xml" })),
      }));
      const cliente = new ClienteSii({ certificado: cert, fetchImpl: fetch });
      const r = await cliente.enviar(Buffer.from("<EnvioBOLETA/>"), { rutEmisor: RUT, esBoleta: true, nombreArchivo: "boletas.xml" });
      expect(r).toMatchObject({ trackId: "1014", estado: "recibido", codigoSii: "REC", fechaRecepcion: "2026-03-10 12:30:10" });
      const envio = llamadas[2];
      expect(envio.url).toBe("https://pangal.sii.cl/recursos/v1/boleta.electronica.envio");
      expect(envio.opciones.headers.Cookie).toBe("TOKEN=BOLTOKEN");
      expect(envio.opciones.headers["User-Agent"]).toMatch(/PROG 1\.0/);
      expect(envio.opciones.body.get("rutCompany")).toBe("76123456");
      expect(envio.opciones.body.get("archivo").name).toBe("boletas.xml");
    });

    test("envío de boletas: 401 renueva token; 400 lanza ErrorSii", async () => {
      let intentos = 0;
      const ok = crearFetch(rest({
        envio: () => (++intentos === 1 ? respuesta("", 401) : respuesta(JSON.stringify({ trackid: 99, estado: "REC" }))),
      }));
      const r = await new ClienteSii({ certificado: cert, fetchImpl: ok.fetch }).enviar("<EnvioBOLETA/>", { rutEmisor: RUT, esBoleta: true });
      expect(r.trackId).toBe("99");
      expect(intentos).toBe(2);

      const malo = crearFetch(rest({ envio: () => respuesta(JSON.stringify({ error: { codigo: 2, descripcion: "Archivo XML invalido" } }), 400) }));
      await expect(new ClienteSii({ certificado: cert, fetchImpl: malo.fetch }).enviar("<x/>", { rutEmisor: RUT, esBoleta: true }))
        .rejects.toMatchObject({ codigo: "SII_ENVIO_RECHAZADO", http: 400, message: expect.stringMatching(/Archivo XML invalido/) });
    });

    test("estado del envío de boletas con detalle de rechazos", async () => {
      const { fetch, llamadas } = crearFetch(rest({ estado: () => respuesta(JSON.stringify(ESTADO_EJEMPLO)) }));
      const r = await new ClienteSii({ certificado: cert, fetchImpl: fetch }).consultarEstado(1014, { rutEmisor: RUT, esBoleta: true });
      expect(llamadas[2].url).toBe("https://apicert.sii.cl/recursos/v1/boleta.electronica.envio/76123456-0-1014");
      expect(llamadas[2].opciones.headers.Cookie).toBe("TOKEN=BOLTOKEN");
      expect(r).toMatchObject({
        trackId: "1014",
        estado: "rechazado",
        parcial: true,
        codigoSii: "EPR",
        estadisticas: [
          { tipo: 39, informados: 3, aceptados: 2, rechazados: 1, reparos: 0 },
          { tipo: 41, informados: 1, aceptados: 0, rechazados: 0, reparos: 1 },
        ],
        documentos: [{ tipo: 39, folio: 1202, estado: "RCH", errores: [expect.objectContaining({ seccion: "HED", codigo: 100 })] }],
      });

      const aceptado = crearFetch(rest({ estado: () => respuesta(JSON.stringify({ trackid: 5, estado: "EPR", estadistica: [{ tipo: 39, informados: 2, aceptados: 2, rechazados: 0, reparos: 0 }] })) }));
      expect((await new ClienteSii({ certificado: cert, fetchImpl: aceptado.fetch }).consultarEstado(5, { rutEmisor: RUT, esBoleta: true })).estado).toBe("aceptado");

      const noEncontrado = crearFetch(rest({ estado: () => respuesta("Not found", 404) }));
      await expect(new ClienteSii({ certificado: cert, fetchImpl: noEncontrado.fetch }).consultarEstado(5, { rutEmisor: RUT, esBoleta: true }))
        .rejects.toMatchObject({ codigo: "SII_CONSULTA_ESTADO", http: 404 });
    });
  });

  test("producción usa palena, api.sii.cl y rahue", async () => {
    const urls = [];
    const fetch = async (url) => {
      urls.push(url);
      if (url.includes("CrSeed")) return respuesta(soap("getSeed", SEMILLA_OK, "https://palena.sii.cl"));
      if (url.includes("GetTokenFromSeed")) return respuesta(soap("getToken", tokenOk(), "https://palena.sii.cl"));
      if (url.endsWith("boleta.electronica.semilla")) return respuesta(SEMILLA_OK);
      if (url.endsWith("boleta.electronica.token")) return respuesta(tokenOk());
      if (url.endsWith("boleta.electronica.envio")) return respuesta(JSON.stringify({ trackid: 1, estado: "REC" }));
      return respuesta(uploadOk);
    };
    const cliente = new ClienteSii({ ambiente: "produccion", certificado: cert, fetchImpl: fetch });
    await cliente.enviar("<EnvioDTE/>", { rutEmisor: RUT });
    await cliente.enviar("<EnvioBOLETA/>", { rutEmisor: RUT, esBoleta: true });
    expect(urls).toEqual([
      "https://palena.sii.cl/DTEWS/CrSeed.jws",
      "https://palena.sii.cl/DTEWS/GetTokenFromSeed.jws",
      "https://palena.sii.cl/cgi_dte/UPL/DTEUpload",
      "https://api.sii.cl/recursos/v1/boleta.electronica.semilla",
      "https://api.sii.cl/recursos/v1/boleta.electronica.token",
      "https://rahue.sii.cl/recursos/v1/boleta.electronica.envio",
    ]);
  });

  test("decodifica respuestas ISO-8859-1 cuando fetch entrega bytes", async () => {
    const latin = iconv.encode('<?xml version="1.0" encoding="ISO-8859-1"?><RECEPCIONDTE><STATUS>7</STATUS><DETAIL><ERROR>Error en dirección</ERROR></DETAIL></RECEPCIONDTE>', "latin1");
    const { fetch } = crearFetch((url) => (url.endsWith("DTEUpload") ? respuestaBinaria(latin) : undefined), soapDte());
    await expect(new ClienteSii({ certificado: cert, fetchImpl: fetch }).enviar("<x/>", { rutEmisor: RUT }))
      .rejects.toMatchObject({ detalle: ["Error en dirección"] });
  });

  test("normalizarEstado y validaciones del constructor", () => {
    expect(normalizarEstado("REC").estado).toBe("recibido");
    expect(normalizarEstado("PDR").estado).toBe("pendiente");
    expect(normalizarEstado("RCT").estado).toBe("rechazado");
    expect(normalizarEstado("RPR").estado).toBe("reparos");
    expect(normalizarEstado("EPR", []).estado).toBe("aceptado");
    expect(normalizarEstado("XYZ")).toEqual({ estado: "pendiente", desconocido: true });
    expect(() => new ClienteSii({ ambiente: "pruebas", fetchImpl: () => {} })).toThrow(/Ambiente desconocido/);
    expect(textoDe(parsearXml(SEMILLA_OK), "SEMILLA")).toBe("000000000078");
  });
});
