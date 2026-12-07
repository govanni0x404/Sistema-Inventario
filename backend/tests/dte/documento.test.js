const iconv = require("iconv-lite");
const { construirDte } = require("../../src/lib/dte/documento");
const { construirEnvioDte, construirEnvioBoleta } = require("../../src/lib/dte/envio");
const { verificarFirma } = require("../../src/lib/dte/firma");
const { verificarTimbres } = require("../../src/lib/dte/timbre");
const { validarXsd } = require("../../src/lib/dte/validador-xsd");
const { tedParaPdf417, bytesPdf417, PARAMETROS_PDF417 } = require("../../src/lib/dte/pdf417");
const { parsearXml, textoDe } = require("../../src/lib/dte/xml");
const {
  TIMESTAMP, FECHA, EMISOR, RECEPTOR, certificadoPrueba, cafPrueba, verificarConXmlCrypto,
} = require("./helpers");

const CARATULA = { rutEmisor: EMISOR.rut, fechaResolucion: "2026-01-20", numeroResolucion: 0, timestamp: TIMESTAMP };

function dte(tipo, extra = {}) {
  const { cert } = certificadoPrueba();
  return construirDte({
    tipo,
    folio: 7,
    fechaEmision: FECHA,
    timestamp: TIMESTAMP,
    emisor: EMISOR,
    receptor: RECEPTOR,
    items: [{ nombre: "Taladro percutor 800W", codigo: "TAL-800", unidad: "UN", cantidad: 2, precio: 45990, descuentoPct: 5 }],
    caf: cafPrueba(tipo).caf,
    certificado: cert,
    ...extra,
  });
}

function campo(xml, tag) {
  return textoDe(parsearXml(xml), tag);
}

describe("Construcción de DTE", () => {
  const { cert } = certificadoPrueba();

  test("factura 33: estructura, timbre y firma", () => {
    const r = dte(33, {
      items: [
        { nombre: "Taladro percutor 800W", codigo: "TAL-800", unidad: "UN", cantidad: 2, precio: 45990, descuentoPct: 5 },
        { nombre: "Manual de uso (exento)", cantidad: 1, precio: 3000, exento: true },
      ],
      descuentosGlobales: [{ tipo: "$", valor: 1000, glosa: "Descuento apertura" }],
      formaPago: 2,
    });
    expect(r.id).toBe("F7T33");
    expect(r.xml.startsWith('<DTE version="1.0"><Documento ID="F7T33">')).toBe(true);
    expect(r.xml).not.toMatch(/xmlns="http:\/\/www\.sii\.cl\/SiiDte"/);
    expect(r.totales).toEqual({ mntNeto: 86381, mntExe: 3000, tasaIva: "19", iva: 16412, mntTotal: 105793 });
    expect(campo(r.xml, "FmaPago")).toBe("2");
    expect(campo(r.xml, "RznSoc")).toBe(EMISOR.razonSocial);
    expect(campo(r.xml, "RUTEmisor")).toBe("76123456-0");
    expect(campo(r.xml, "RUTRecep")).toBe("77777777-7");
    expect(campo(r.xml, "RznSocRecep")).toBe("Constructora <El Roble> S.A.");
    expect(r.xml).toContain("<RznSocRecep>Constructora &lt;El Roble&gt; S.A.</RznSocRecep>");
    expect(r.xml).toContain("<RznSoc>Comercial Ñandú &amp; Cía. Ltda.</RznSoc>");
    expect(campo(r.xml, "TmstFirma")).toBe("2026-03-10T12:30:00");
    expect(campo(r.xml, "TSTED")).toBe("2026-03-10T12:30:00");
    expect(r.xml).toContain("<CdgItem><TpoCodigo>INT1</TpoCodigo><VlrCodigo>TAL-800</VlrCodigo></CdgItem>");
    expect(r.xml).toContain("<IndExe>1</IndExe>");
    expect(r.xml).toContain("<DscRcgGlobal><NroLinDR>1</NroLinDR><TpoMov>D</TpoMov><GlosaDR>Descuento apertura</GlosaDR><TpoValor>$</TpoValor><ValorDR>1000</ValorDR></DscRcgGlobal>");

    const timbre = verificarTimbres(r.xml);
    expect(timbre).toEqual([{ tipo: 33, folio: 7, valido: true }]);
    const ted = parsearXml(r.ted);
    expect(textoDe(ted, "RR")).toBe("77777777-7");
    expect(textoDe(ted, "RSR")).toBe("Constructora <El Roble> S.A.");
    expect(textoDe(ted, "MNT")).toBe(String(r.totales.mntTotal));
    expect(textoDe(ted, "IT1")).toBe("Taladro percutor 800W");
    expect(r.ted).not.toMatch(/>\s+</);

    expect(verificarFirma(r.xml).valido).toBe(true);
    expect(verificarConXmlCrypto(r.xml, cert.certPem)).toEqual([true]);
  });

  test("boleta 39: tags de boleta, receptor genérico, IndServicio y precios brutos", () => {
    const r = dte(39, { receptor: undefined, items: [{ nombre: "Bebida 1.5L", cantidad: 2, precio: 1590 }] });
    expect(r.rutReceptor).toBe("66666666-6");
    expect(r.xml).toContain("<IndServicio>3</IndServicio>");
    expect(r.xml).toContain("<RznSocEmisor>");
    expect(r.xml).toContain("<GiroEmisor>");
    expect(r.xml).not.toContain("<RznSoc>");
    expect(r.xml).not.toContain("<Acteco>");
    expect(r.xml).not.toContain("<TasaIVA>");
    expect(r.xml).not.toContain("<FmaPago>");
    expect(r.xml).toContain("<RUTRecep>66666666-6</RUTRecep><RznSocRecep>CONSUMIDOR FINAL</RznSocRecep>");
    expect(r.totales).toEqual({ mntNeto: 2672, mntExe: null, tasaIva: "19", iva: 508, mntTotal: 3180 });
    expect(verificarTimbres(r.xml)[0].valido).toBe(true);
    expect(verificarFirma(r.xml).valido).toBe(true);
  });

  test("boleta exenta 41", () => {
    const r = dte(41, { receptor: undefined, items: [{ nombre: "Clase de guitarra", precio: 15000 }] });
    expect(r.totales).toEqual({ mntNeto: null, mntExe: 15000, tasaIva: null, iva: null, mntTotal: 15000 });
    expect(r.xml).not.toContain("<IVA>");
    expect(r.xml).not.toContain("<IndExe>");
    expect(verificarFirma(r.xml).valido).toBe(true);
  });

  test("guía de despacho 52 con traslado y transporte", () => {
    const r = dte(52, {
      items: [{ nombre: "Cemento 25kg", cantidad: 40 }],
      traslado: {
        indicador: 5,
        tipoDespacho: 2,
        patente: "ABCD12",
        rutTransportista: "77.777.777-7",
        chofer: { rut: "11.111.111-1", nombre: "Juan Chofer" },
        direccionDestino: "Bodega Sur 99",
        comunaDestino: "San Bernardo",
        ciudadDestino: "Santiago",
      },
    });
    expect(r.xml).toContain("<TipoDespacho>2</TipoDespacho><IndTraslado>5</IndTraslado>");
    expect(r.xml).toContain("<Transporte><Patente>ABCD12</Patente>");
    expect(r.xml).toContain("<Chofer><RUTChofer>11111111-1</RUTChofer><NombreChofer>Juan Chofer</NombreChofer></Chofer>");
    expect(r.xml).not.toContain("<PrcItem>");
    expect(r.totales.mntTotal).toBe(0);
    expect(verificarFirma(r.xml).valido).toBe(true);
    expect(() => dte(52, { traslado: {} })).toThrow(/IndTraslado/);
  });

  test("nota de crédito 61 que anula una factura y nota de débito 56", () => {
    const referencias = [{ tipoDocumento: 33, folio: 60, fecha: "2026-03-01", codigo: 1, razon: "Anula factura por error en datos" }];
    const nc = dte(61, { referencias });
    expect(nc.xml).toContain("<Referencia><NroLinRef>1</NroLinRef><TpoDocRef>33</TpoDocRef><FolioRef>60</FolioRef><FchRef>2026-03-01</FchRef><CodRef>1</CodRef><RazonRef>Anula factura por error en datos</RazonRef></Referencia>");
    expect(verificarTimbres(nc.xml)[0]).toMatchObject({ tipo: 61, valido: true });
    const texto = dte(61, {
      referencias: [{ tipoDocumento: 33, folio: 60, fecha: "2026-03-01", codigo: 2, razon: "Corrige giro" }],
      items: [{ nombre: "Donde dice Comercio debe decir Construcción" }],
    });
    expect(texto.totales.mntTotal).toBe(0);
    expect(texto.xml).toContain("<MontoItem>0</MontoItem>");
    const nd = dte(56, {
      referencias: [{ tipoDocumento: 33, folio: 60, fecha: "2026-03-01", codigo: 3, razon: "Intereses" }],
      items: [{ nombre: "Intereses por mora", precio: 2500 }],
    });
    expect(nd.totales.mntTotal).toBe(2975);
    expect(() => dte(61)).toThrow(/referenciar/);
    expect(() => dte(61, { referencias: [{ tipoDocumento: 33, folio: 1, fecha: FECHA, codigo: 7 }] })).toThrow(/CodRef/);
    expect(() => dte(61, { referencias: [{ tipoDocumento: 33, folio: 1, codigo: 1 }] })).toThrow(/FchRef/);
  });

  test("sobre EnvioDTE con 33, 52, 56 y 61 valida contra el XSD oficial y sus firmas verifican", async () => {
    const referencias = [{ tipoDocumento: 33, folio: 7, fecha: FECHA, codigo: 3, razon: "Corrige montos" }];
    const docs = [
      dte(33),
      dte(52, { traslado: { indicador: 1 } }),
      dte(56, { referencias }),
      dte(61, { referencias }),
    ];
    const envio = construirEnvioDte(docs, CARATULA, cert);
    const xsd = await validarXsd(envio.buffer);
    expect(xsd.errores).toEqual([]);
    expect(xsd.valido).toBe(true);
    const firmas = verificarFirma(envio.xml);
    expect(firmas.valido).toBe(true);
    expect(firmas.firmas).toHaveLength(5);
    expect(verificarTimbres(envio.xml).every((t) => t.valido)).toBe(true);
  });

  test("sobre EnvioBOLETA con 39 y 41 valida contra EnvioBOLETA_v11.xsd", async () => {
    const docs = [dte(39, { receptor: undefined }), dte(41, { receptor: undefined, items: [{ nombre: "Exento", precio: 1000 }] })];
    const envio = construirEnvioBoleta(docs, CARATULA, cert);
    const xsd = await validarXsd(envio.buffer);
    expect(xsd.errores).toEqual([]);
    expect(xsd.valido).toBe(true);
    expect(verificarFirma(envio.xml).valido).toBe(true);
  });

  test("textos: truncado a largos máximos, escape y caracteres fuera de ISO-8859-1", async () => {
    const r = dte(33, {
      receptor: { ...RECEPTOR, razonSocial: `Empresa “Comillas” — ${"X".repeat(150)}`, giro: "G".repeat(60) },
      items: [{ nombre: `Martillo 🔨 de carpintero ${"M".repeat(100)}`, precio: 1000 }],
    });
    const nombre = campo(r.xml, "NmbItem");
    expect(nombre.length).toBe(80);
    expect(nombre.startsWith("Martillo de carpintero")).toBe(true);
    expect(campo(r.xml, "RznSocRecep")).toHaveLength(100);
    expect(campo(r.xml, "RznSocRecep").startsWith('Empresa "Comillas" - XXX')).toBe(true);
    expect(campo(r.xml, "GiroRecep")).toHaveLength(40);
    expect(textoDe(parsearXml(r.ted), "RSR")).toHaveLength(40);
    expect(textoDe(parsearXml(r.ted), "IT1")).toHaveLength(40);
    // Todo el XML es representable en ISO-8859-1.
    expect(iconv.decode(iconv.encode(r.xml, "latin1"), "latin1")).toBe(r.xml);
    expect(verificarTimbres(r.xml)[0].valido).toBe(true);
    const envio = construirEnvioDte([r], CARATULA, cert);
    expect((await validarXsd(envio.buffer)).valido).toBe(true);
    expect(verificarFirma(envio.xml).valido).toBe(true);
  });

  test("validaciones de CAF, emisor y receptor", () => {
    expect(() => dte(33, { folio: 51 })).toThrow(expect.objectContaining({ codigo: "CAF_FOLIO_FUERA_DE_RANGO" }));
    expect(() => dte(33, { caf: cafPrueba(39).caf })).toThrow(expect.objectContaining({ codigo: "CAF_TIPO" }));
    expect(() => dte(33, { emisor: { ...EMISOR, rut: "11.111.111-1" } })).toThrow(expect.objectContaining({ codigo: "CAF_RUT" }));
    expect(() => dte(33, { fechaEmision: "2026-09-01" })).toThrow(expect.objectContaining({ codigo: "CAF_VENCIDO" }));
    expect(() => dte(33, { receptor: { ...RECEPTOR, giro: "" } })).toThrow(/giro del receptor/);
    expect(() => dte(33, { receptor: { ...RECEPTOR, rut: "77777777-8" } })).toThrow(/RUT del receptor inválido/);
    expect(() => dte(33, { emisor: { ...EMISOR, acteco: [] } })).toThrow(/Acteco/);
    expect(() => dte(33, { certificado: undefined })).toThrow(expect.objectContaining({ codigo: "CERTIFICADO_REQUERIDO" }));
    expect(() => dte(34)).toThrow(/no soportado/);
    // El CAF también puede entregarse como XML crudo.
    expect(dte(33, { caf: cafPrueba(33).generado.xml }).id).toBe("F7T33");
  });

  test("campos opcionales (MntBruto, plazos, sucursal, transporte, referencias de boleta) respetan el XSD", async () => {
    const emisorCompleto = { ...EMISOR, telefono: ["+56 2 1111 1111", "+56 9 2222 2222"], acteco: [475201, 479100], codigoSucursalSii: 81234567, sucursal: "Casa Matriz", codigoVendedor: "V01" };
    const factura = dte(33, {
      emisor: emisorCompleto,
      receptor: { ...RECEPTOR, contacto: "Ana", correo: "ana@example.cl", codigoInterno: "CLI-9" },
      montosBrutos: true,
      formaPago: 2,
      terminoPago: "30 días",
      fechaVencimiento: "2026-04-09",
      items: [{ nombre: "Pintura", descripcion: "Galón blanco", codigo: { tipo: "EAN13", valor: "7801234567890" }, unidad: "GL", cantidad: 1.25, precio: 23990, recargoPct: 2 }],
      descuentosGlobales: [{ tipo: "%", valor: 3.5, glosa: "Pronto pago" }, { movimiento: "R", tipo: "$", valor: 990, glosa: "Despacho" }],
      referencias: [{ tipoDocumento: 801, folio: "OC-2026-15", fecha: "2026-03-05", razon: "Orden de compra" }],
    });
    expect(factura.xml).toContain("<MntBruto>1</MntBruto><FmaPago>2</FmaPago><TermPagoGlosa>30 días</TermPagoGlosa><FchVenc>2026-04-09</FchVenc>");
    const guia = dte(52, {
      emisor: emisorCompleto,
      items: [{ nombre: "Cemento", cantidad: 10, precio: 5200 }],
      traslado: { indicador: 1, tipoDespacho: 1, patente: "XY1234", rutTransportista: "77777777-7", chofer: { rut: "11111111-1", nombre: "Pedro" }, direccionDestino: "Obra 1", comunaDestino: "Maipú", ciudadDestino: "Santiago" },
    });
    const envio = construirEnvioDte([factura, guia], CARATULA, cert);
    const xsd = await validarXsd(envio.buffer);
    expect(xsd.errores).toEqual([]);

    const boletaNeta = dte(39, {
      receptor: { rut: "12.345.678-5", razonSocial: "Cliente identificado", correo: "c@example.cl", direccion: "Calle 2", comuna: "Ñuñoa" },
      montosBrutos: false,
      items: [{ nombre: "Servicio", precio: 1000 }],
      referencias: [{ codigo: "CAJA-1", razon: "Venta en caja 1", codigoCaja: "C1", codigoVendedor: "V7" }],
    });
    expect(boletaNeta.xml).toContain("<IndMntNeto>2</IndMntNeto>");
    expect(boletaNeta.totales).toEqual({ mntNeto: 1000, mntExe: null, tasaIva: "19", iva: 190, mntTotal: 1190 });
    const envioBoleta = construirEnvioBoleta([boletaNeta], CARATULA, cert);
    expect((await validarXsd(envioBoleta.buffer)).errores).toEqual([]);
    expect(verificarFirma(envio.xml).valido && verificarFirma(envioBoleta.xml).valido).toBe(true);
  });

  test("un DTE alterado después de firmado deja de verificar (firma y timbre)", () => {
    const r = dte(33);
    const alterado = r.xml.replace("<MntTotal>", "<MntTotal>1");
    expect(verificarFirma(alterado).valido).toBe(false);
    const tedAlterado = r.xml.replace(/<MNT>(\d+)<\/MNT>/, "<MNT>1</MNT>");
    expect(verificarTimbres(tedAlterado)[0].valido).toBe(false);
  });

  test("datos para el PDF417", () => {
    const r = dte(33);
    const ted = tedParaPdf417(r.xml);
    expect(ted).toBe(r.ted);
    expect(ted.startsWith('<TED version="1.0"><DD><RE>76123456-0</RE>')).toBe(true);
    expect(bytesPdf417(r.xml).equals(iconv.encode(r.ted, "latin1"))).toBe(true);
    expect(PARAMETROS_PDF417.eclevel).toBe(5);
    expect(() => tedParaPdf417("<DTE/>")).toThrow(/timbre/);
  });
});
