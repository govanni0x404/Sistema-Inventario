const { randomUUID } = require("node:crypto");
const request = require("supertest");
const app = require("../src/app");
const dte = require("../src/lib/dte");
const dteService = require("../src/services/dte.service");
const { verificarConXmlCrypto } = require("./dte/helpers");
const {
  prisma, resetDb, crearUsuario, crearProducto, crearTipoTurno, crearBodegaPrincipal, stockDeProducto,
} = require("./helpers");
const {
  EMISOR, PASSWORD_CERT, certificado, caf, autorizacion, configurarEmisor, crearSiiSimulado, respuesta, estadoDte, UPLOAD_RECHAZADO,
} = require("./helpersDte");

jest.setTimeout(60000);

const CARATULA = { rutEmisor: EMISOR.rut, fechaResolucion: EMISOR.fechaResolucion, numeroResolucion: 0 };

function cargarCert() {
  return dte.cargarCertificado(certificado().pfx, PASSWORD_CERT);
}

async function validarEnSobre(xml, esBoleta) {
  const sobre = (esBoleta ? dte.construirEnvioBoleta : dte.construirEnvioDte)([xml], CARATULA, cargarCert());
  return dte.validarXsd(sobre.buffer);
}

describe("Facturación electrónica", () => {
  let admin, cajero, auth, authCajero, tipoTurno, producto, exento;

  beforeEach(async () => {
    await resetDb();
    await crearBodegaPrincipal();
    admin = await crearUsuario({ rol: "admin" });
    cajero = await crearUsuario({ rol: "cajero" });
    auth = autorizacion(admin);
    authCajero = autorizacion(cajero);
    tipoTurno = await crearTipoTurno();
    producto = await crearProducto({ stock: 100, precioVenta: 11900, nombre: "Taladro Percutor" });
    exento = await crearProducto({ stock: 100, precioVenta: 5000, nombre: "Libro técnico", tipoImpuesto: "exento" });
    dteService.configurarSii({});
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  async function abrirTurno(authUsuario = auth) {
    await request(app).post("/api/turnos").set(authUsuario).send({ tipoTurnoId: tipoTurno.id, montoInicial: 0 }).expect(201);
  }

  function vender(datos, authUsuario = auth) {
    return request(app).post("/api/ventas").set(authUsuario).send(datos);
  }

  async function clienteFactura(extra = {}) {
    return prisma.cliente.create({
      data: {
        nombre: "Constructora El Roble", rut: "77.777.777-7", razonSocial: "Constructora El Roble S.A.",
        giro: "Construcción", direccion: "Los Carrera 456", comuna: "Concepción", ciudad: "Concepción", ...extra,
      },
    });
  }

  describe("configuración del emisor y certificado", () => {
    test("guarda el emisor, el certificado cifrado y nunca expone secretos", async () => {
      const inicial = await request(app).get("/api/dte/emisor").set(auth).expect(200);
      expect(inicial.body.configurado).toBe(false);

      await request(app).put("/api/dte/emisor").set(auth).send({ ...EMISOR, rut: "76.123.456-1" }).expect(400);
      await request(app).put("/api/dte/emisor").set(auth).send(EMISOR).expect(200);
      const sinCert = await request(app).put("/api/dte/emisor").set(auth).send({ ...EMISOR, habilitado: true });
      expect(sinCert.status).toBe(409);
      expect(sinCert.body.error).toMatch(/certificado digital/);

      const pfx = certificado().pfx;
      const malo = await request(app).post("/api/dte/certificado").set(auth).send({ archivo: pfx.toString("base64"), password: "otra" });
      expect(malo.status).toBe(400);
      expect(malo.body.error).toMatch(/contraseña/i);

      const res = await request(app).post("/api/dte/certificado").set(auth).send({ archivo: pfx.toString("base64"), password: PASSWORD_CERT });
      expect(res.status).toBe(201);
      expect(res.body.certificado).toMatchObject({ cargado: true, rut: "12345678-5", vencido: false });
      expect(res.body.rut).toBe("76123456-0");
      expect(res.body.rutEnvia).toBe("12345678-5");
      const texto = JSON.stringify(res.body);
      expect(texto).not.toContain(PASSWORD_CERT);
      expect(texto).not.toContain(pfx.toString("base64").slice(0, 40));
      expect(res.body).not.toHaveProperty("certificadoPassword");
      const get = await request(app).get("/api/dte/emisor").set(auth).expect(200);
      expect(JSON.stringify(get.body)).not.toContain(PASSWORD_CERT);
      expect(get.body.certificado.cargado).toBe(true);

      const fila = await prisma.emisorDte.findUnique({ where: { id: 1 } });
      expect(Buffer.from(fila.certificado).equals(pfx)).toBe(false);
      expect(Buffer.from(fila.certificadoPassword).toString("latin1")).not.toContain(PASSWORD_CERT);

      const acciones = (await prisma.registroAuditoria.findMany()).map((r) => r.accion);
      expect(acciones).toEqual(expect.arrayContaining(["dte_emisor_actualizado", "dte_certificado_cargado"]));
      expect(JSON.stringify(await prisma.registroAuditoria.findMany())).not.toContain(PASSWORD_CERT);

      await request(app).delete("/api/dte/certificado").set(auth).expect(200);
      expect((await prisma.emisorDte.findUnique({ where: { id: 1 } })).certificado).toBeNull();
    });

    test("valida CAF: RUT, ambiente, IDK de prueba, vencimiento y rangos superpuestos", async () => {
      await request(app).put("/api/dte/emisor").set(auth).send(EMISOR).expect(200);
      await request(app).post("/api/dte/cafs").set(auth).send({ xml: caf(39, { folioDesde: 1, folioHasta: 100 }) }).expect(201);
      const solapado = await request(app).post("/api/dte/cafs").set(auth).send({ xml: caf(39, { folioDesde: 50, folioHasta: 150 }) });
      expect(solapado.status).toBe(409);
      expect(solapado.body.error).toMatch(/superpone/);
      await request(app).post("/api/dte/cafs").set(auth).send({ xml: caf(39, { folioDesde: 101, folioHasta: 200 }) }).expect(201);

      const otroRut = await request(app).post("/api/dte/cafs").set(auth).send({ xml: caf(33, { rutEmisor: "77.777.777-7" }) });
      expect(otroRut.status).toBe(400);
      expect(otroRut.body.error).toMatch(/RUT/);
      const produccion = await request(app).post("/api/dte/cafs").set(auth).send({ xml: caf(33, { idk: 300 }) });
      expect(produccion.body.error).toMatch(/ambiente/);
      const prueba = await request(app).post("/api/dte/cafs").set(auth).send({ xml: caf(33, { idk: 666 }) });
      expect(prueba.body.error).toMatch(/prueba/);
      const vencido = await request(app).post("/api/dte/cafs").set(auth).send({ xml: caf(33, { fechaAutorizacion: "2025-01-01" }) });
      expect(vencido.status).toBe(400);
      expect(vencido.body.error).toMatch(/venció/);
      await request(app).post("/api/dte/cafs").set(auth).send({ xml: "<nada/>" }).expect(400);

      const folios = await request(app).get("/api/dte/folios").set(auth).expect(200);
      const boletas = folios.body.tipos.find((t) => t.tipoDte === 39);
      expect(boletas).toMatchObject({ disponibles: 200, proximoFolio: 1, cafsActivos: 2 });
      expect(folios.body.tipos.find((t) => t.tipoDte === 33).alertas).toContain("sin_folios");
      const cafs = await request(app).get("/api/dte/cafs").set(auth).expect(200);
      expect(cafs.body).toHaveLength(2);
      expect(cafs.body[0]).not.toHaveProperty("xml");
      expect(await prisma.registroAuditoria.count({ where: { accion: "dte_caf_cargado" } })).toBe(2);
    });
  });

  describe("ventas con boleta y factura", () => {
    test("emite boleta firmada y timbrada con descuentos y exentos; XSD válido", async () => {
      await configurarEmisor(admin);
      await abrirTurno();
      // bruto 2*11900 + 5000 = 28800; descuento línea 900; descuento ticket 1000 -> total 26900
      const res = await vender({
        tipoDocumento: "boleta",
        descuento: 1000,
        pagos: [{ metodoPago: "efectivo", monto: 26900 }],
        items: [{ productoId: producto.id, cantidad: 2, descuento: 900 }, { productoId: exento.id, cantidad: 1 }],
      });
      expect(res.status).toBe(201);
      expect(res.body.total).toBe(26900);
      expect(res.body.tipoDocumento).toBe("boleta");
      expect(res.body.documento).toMatchObject({ tipoDte: 39, tipo: "boleta", folio: 1, estado: "generado", esPrueba: false, montoTotal: 26900 });
      expect(res.body.documento.ted).toMatch(/^<TED version="1.0">/);

      const doc = await prisma.documentoTributario.findUnique({ where: { ventaId: res.body.id } });
      expect(doc.montoTotal).toBe(26900);
      expect(doc.montoExento).toBeGreaterThan(0);
      expect(doc.montoNeto + doc.iva + doc.montoExento).toBe(26900);
      expect(dte.verificarFirma(doc.xml).valido).toBe(true);
      expect(verificarConXmlCrypto(doc.xml, certificado().certPem)).toEqual([true]);
      expect(dte.verificarTimbres(doc.xml)).toEqual([expect.objectContaining({ tipo: 39, folio: 1, valido: true })]);
      expect(await validarEnSobre(doc.xml, true)).toEqual({ valido: true, errores: [] });

      const detalle = await request(app).get(`/api/ventas/${res.body.id}`).set(auth).expect(200);
      expect(detalle.body.documento).toMatchObject({ folio: 1, tipoDte: 39 });
      expect(detalle.body.documento.ted).toContain("<TED");
      expect(await prisma.registroAuditoria.count({ where: { accion: "dte_emitido" } })).toBe(1);
    });

    test("emite factura con datos del cliente (MntBruto) y venta a crédito con FmaPago 2", async () => {
      await configurarEmisor(admin);
      await abrirTurno();
      const cliente = await clienteFactura({ limiteCredito: 100000 });
      const res = await vender({ tipoDocumento: "factura", clienteId: cliente.id, esFiado: true, items: [{ productoId: producto.id, cantidad: 1 }] });
      expect(res.status).toBe(201);
      expect(res.body.documento).toMatchObject({ tipoDte: 33, folio: 1, montoTotal: 11900 });
      const doc = await prisma.documentoTributario.findUnique({ where: { ventaId: res.body.id } });
      expect(doc).toMatchObject({ receptorRut: "77777777-7", montoNeto: 10000, iva: 1900, montoTotal: 11900 });
      expect(doc.xml).toContain("<MntBruto>1</MntBruto>");
      expect(doc.xml).toContain("<FmaPago>2</FmaPago>");
      expect(doc.xml).toContain("<RUTRecep>77777777-7</RUTRecep>");
      expect(dte.verificarFirma(doc.xml).valido).toBe(true);
      expect(dte.verificarTimbres(doc.xml)[0].valido).toBe(true);
      expect(await validarEnSobre(doc.xml, false)).toEqual({ valido: true, errores: [] });
    });

    test("factura sin datos tributarios del receptor responde 400 con errores por campo y no consume folio", async () => {
      await configurarEmisor(admin);
      await abrirTurno();
      const incompleto = await prisma.cliente.create({ data: { nombre: "Juan", rut: "11.111.111-1" } });
      const res = await vender({ tipoDocumento: "factura", clienteId: incompleto.id, pagos: [{ metodoPago: "efectivo", monto: 11900 }], items: [{ productoId: producto.id, cantidad: 1 }] });
      expect(res.status).toBe(400);
      expect(res.body.detalles.fieldErrors).toEqual(expect.objectContaining({
        "cliente.giro": expect.any(Array), "cliente.direccion": expect.any(Array), "cliente.comuna": expect.any(Array),
      }));
      const sinCliente = await vender({ tipoDocumento: "factura", pagos: [{ metodoPago: "efectivo", monto: 11900 }], items: [{ productoId: producto.id, cantidad: 1 }] });
      expect(sinCliente.status).toBe(400);
      expect(sinCliente.body.detalles.fieldErrors.clienteId).toBeDefined();
      expect(await prisma.venta.count()).toBe(0);
      expect(await stockDeProducto(producto.id)).toBe(100);
      expect((await prisma.caf.findFirst({ where: { tipoDte: 33 } })).siguienteFolio).toBe(1);
    });

    test("ventas simultáneas reciben folios distintos y consecutivos", async () => {
      await configurarEmisor(admin, { tipos: [39] });
      await abrirTurno();
      const otro = await crearProducto({ stock: 100, precioVenta: 1000 });
      const respuestas = await Promise.all([producto, otro, producto, otro].map((p) => vender({
        tipoDocumento: "boleta",
        pagos: [{ metodoPago: "efectivo", monto: Number(p.precioVenta) }],
        items: [{ productoId: p.id, cantidad: 1 }],
      })));
      expect(respuestas.map((r) => r.status)).toEqual([201, 201, 201, 201]);
      const folios = respuestas.map((r) => r.body.documento.folio).sort((a, b) => a - b);
      expect(folios).toEqual([1, 2, 3, 4]);
      expect((await prisma.caf.findFirst({ where: { tipoDte: 39 } })).siguienteFolio).toBe(5);
    });

    test("sin folios responde 409 y revierte la venta; CAF vencido también 409", async () => {
      await configurarEmisor(admin, { tipos: [39], folios: { 39: 1 } });
      await abrirTurno();
      const datos = { tipoDocumento: "boleta", pagos: [{ metodoPago: "efectivo", monto: 11900 }], items: [{ productoId: producto.id, cantidad: 1 }] };
      await vender(datos).expect(201);
      const sin = await vender(datos);
      expect(sin.status).toBe(409);
      expect(sin.body.error).toBe("No quedan folios autorizados para Boleta electrónica");
      expect(await prisma.venta.count()).toBe(1);
      expect(await stockDeProducto(producto.id)).toBe(99);
      expect(await prisma.caf.count({ where: { activo: true } })).toBe(0);

      // CAF de facturas vencido (insertado directo: la carga lo rechaza).
      const xml = caf(33, { fechaAutorizacion: "2025-01-01" });
      await prisma.caf.create({
        data: {
          tipoDte: 33, folioDesde: 1, folioHasta: 50, siguienteFolio: 1, xml, ambiente: "certificacion",
          fechaAutorizacion: new Date("2025-01-01T00:00:00Z"), venceEn: new Date("2025-06-30T00:00:00Z"),
        },
      });
      const cliente = await clienteFactura();
      const vencido = await vender({ ...datos, tipoDocumento: "factura", clienteId: cliente.id });
      expect(vencido.status).toBe(409);
      expect(vencido.body.error).toMatch(/^CAF vencido/);
      expect(await prisma.venta.count()).toBe(1);
    });

    test("emisor sin habilitar o sin configurar: 409 y la venta no se crea", async () => {
      await abrirTurno();
      const datos = { tipoDocumento: "boleta", pagos: [{ metodoPago: "efectivo", monto: 11900 }], items: [{ productoId: producto.id, cantidad: 1 }] };
      const sinEmisor = await vender(datos);
      expect(sinEmisor.status).toBe(409);
      expect(sinEmisor.body.error).toMatch(/Emisor no configurado/);
      await configurarEmisor(admin, { tipos: [39], habilitar: false });
      const deshabilitado = await vender(datos);
      expect(deshabilitado.status).toBe(409);
      expect(deshabilitado.body.error).toMatch(/no está habilitada/);
      expect(await prisma.venta.count()).toBe(0);
      const estado = await request(app).get("/api/dte/estado").set(authCajero).expect(200);
      expect(estado.body.boleta).toMatchObject({ disponible: false });
    });

    test("reintento idempotente devuelve el mismo documento; cortesías no emiten DTE", async () => {
      await configurarEmisor(admin, { tipos: [39] });
      await abrirTurno();
      const clave = randomUUID();
      const datos = { claveIdempotencia: clave, tipoDocumento: "boleta", pagos: [{ metodoPago: "efectivo", monto: 11900 }], items: [{ productoId: producto.id, cantidad: 1 }] };
      const a = await vender(datos).expect(201);
      const b = await vender(datos);
      expect([200, 201]).toContain(b.status);
      expect(b.body.documento).toEqual(a.body.documento);
      expect(await prisma.documentoTributario.count()).toBe(1);

      const cortesia = { esCortesia: true, motivoCortesia: "Regalo", items: [{ productoId: producto.id, cantidad: 1 }] };
      const rechazada = await vender({ ...cortesia, tipoDocumento: "boleta" });
      expect(rechazada.status).toBe(400);
      await request(app).put("/api/negocio").set(auth).send({ nombre: "Mi tienda", documentoVentaDefecto: "boleta" }).expect(200);
      const ok = await vender(cortesia).expect(201);
      expect(ok.body.tipoDocumento).toBe("interno");
      expect(ok.body.documento).toBeNull();
      // Con boleta por defecto, una venta normal sin tipo emite boleta.
      const normal = await vender({ pagos: [{ metodoPago: "efectivo", monto: 11900 }], items: [{ productoId: producto.id, cantidad: 1 }] }).expect(201);
      expect(normal.body.documento).toMatchObject({ tipoDte: 39, folio: 2 });
    });

    test("no permite boleta por defecto si no hay emisor listo; rechaza descuentos con centavos", async () => {
      const res = await request(app).put("/api/negocio").set(auth).send({ nombre: "Mi tienda", documentoVentaDefecto: "boleta" });
      expect(res.status).toBe(409);
      const factura = await request(app).put("/api/negocio").set(auth).send({ nombre: "Mi tienda", documentoVentaDefecto: "factura" });
      expect(factura.status).toBe(400);
      await configurarEmisor(admin, { tipos: [39] });
      await abrirTurno();
      const centavos = await vender({ tipoDocumento: "boleta", descuento: 0.5, pagos: [{ metodoPago: "efectivo", monto: 11899.5 }], items: [{ productoId: producto.id, cantidad: 1 }] });
      expect(centavos.status).toBe(400);
      expect(centavos.body.error).toMatch(/pesos enteros/);
    });
  });

  describe("devoluciones y notas", () => {
    test("devolución parcial emite NC 61 CodRef 3 y la anulación CodRef 1, referenciando la boleta", async () => {
      await configurarEmisor(admin);
      await abrirTurno();
      const venta = (await vender({
        tipoDocumento: "boleta",
        pagos: [{ metodoPago: "efectivo", monto: 28800 }],
        items: [{ productoId: producto.id, cantidad: 2 }, { productoId: exento.id, cantidad: 1 }],
      }).expect(201)).body;
      const lineaTaladro = venta.items.find((it) => it.productoId === producto.id);
      const dev = await request(app).post(`/api/ventas/${venta.id}/devolucion`).set(auth)
        .send({ items: [{ ventaItemId: lineaTaladro.id, cantidad: 1 }], motivo: "Producto defectuoso" });
      expect(dev.status).toBe(201);
      expect(dev.body.documento).toMatchObject({ tipoDte: 61, folio: 1, montoTotal: 11900 });
      const nc = await prisma.documentoTributario.findUnique({ where: { devolucionId: dev.body.id } });
      expect(nc.xml).toContain("<TpoDocRef>39</TpoDocRef>");
      expect(nc.xml).toContain(`<FolioRef>${venta.documento.folio}</FolioRef>`);
      expect(nc.xml).toContain("<CodRef>3</CodRef>");
      expect(nc.xml).toContain("<RUTRecep>66666666-6</RUTRecep>");
      expect(dte.verificarTimbres(nc.xml)[0].valido).toBe(true);
      expect(await validarEnSobre(nc.xml, false)).toEqual({ valido: true, errores: [] });
      const original = await prisma.documentoTributario.findUnique({ where: { ventaId: venta.id } });
      expect(nc.documentoReferenciaId).toBe(original.id);

      // Anulación completa de otra venta -> CodRef 1 con los mismos montos.
      const otra = (await vender({ tipoDocumento: "boleta", descuento: 900, pagos: [{ metodoPago: "efectivo", monto: 11000 }], items: [{ productoId: producto.id, cantidad: 1 }] }).expect(201)).body;
      const turno = await prisma.turnoCaja.findFirst({ where: { fechaCierre: null } });
      const anul = await request(app).post(`/api/ventas/${otra.id}/anular`).set(auth).send({ turnoCajaId: turno.id });
      expect(anul.status).toBe(201);
      expect(anul.body.documento).toMatchObject({ tipoDte: 61, folio: 2, montoTotal: 11000 });
      const nc2 = await prisma.documentoTributario.findUnique({ where: { devolucionId: anul.body.id } });
      expect(nc2.xml).toContain("<CodRef>1</CodRef>");
      expect(nc2.xml).toContain(`<FolioRef>${otra.documento.folio}</FolioRef>`);
      expect(await validarEnSobre(nc2.xml, false)).toEqual({ valido: true, errores: [] });

      const detalle = await request(app).get(`/api/ventas/${venta.id}`).set(auth).expect(200);
      expect(detalle.body.devoluciones[0].documento).toMatchObject({ tipoDte: 61, folio: 1 });
    });

    test("guía de despacho 52 sin mover stock y notas manuales sobre factura", async () => {
      await configurarEmisor(admin);
      const guia = await request(app).post("/api/dte/guias").set(auth).send({
        indTraslado: 5,
        tipoDespacho: 2,
        items: [{ productoId: producto.id, cantidad: 3 }, { nombre: "Embalaje", cantidad: 1, precio: 1190 }],
        transporte: { patente: "ABCD12", rutChofer: "11.111.111-1", nombreChofer: "Pedro Soto", direccionDestino: "Bodega 2, Ruta 5", comunaDestino: "Quilicura" },
      });
      expect(guia.status).toBe(201);
      expect(guia.body).toMatchObject({ tipoDte: 52, folio: 1, traslado: expect.objectContaining({ indicador: 5 }) });
      const docGuia = await prisma.documentoTributario.findUnique({ where: { id: guia.body.id } });
      expect(docGuia.xml).toContain("<IndTraslado>5</IndTraslado>");
      expect(docGuia.xml).toContain("<Patente>ABCD12</Patente>");
      expect(await validarEnSobre(docGuia.xml, false)).toEqual({ valido: true, errores: [] });
      expect(await stockDeProducto(producto.id)).toBe(100);
      await request(app).post("/api/dte/guias").set(auth).send({ indTraslado: 10, items: [{ nombre: "X", cantidad: 1 }] }).expect(400);
      const sinReceptor = await request(app).post("/api/dte/guias").set(auth).send({ indTraslado: 1, items: [{ nombre: "X", cantidad: 1 }] });
      expect(sinReceptor.status).toBe(400);

      await abrirTurno();
      const cliente = await clienteFactura();
      const venta = (await vender({ tipoDocumento: "factura", clienteId: cliente.id, pagos: [{ metodoPago: "efectivo", monto: 11900 }], items: [{ productoId: producto.id, cantidad: 1 }] }).expect(201)).body;
      const texto = await request(app).post("/api/dte/notas").set(auth)
        .send({ tipoDte: 61, documentoId: venta.documento.id, codRef: 2, razon: "Corrige giro del receptor" });
      expect(texto.status).toBe(201);
      expect(texto.body).toMatchObject({ tipoDte: 61, montoTotal: 0, documentoReferencia: expect.objectContaining({ folio: venta.documento.folio }) });
      const debito = await request(app).post("/api/dte/notas").set(auth)
        .send({ tipoDte: 56, documentoId: venta.documento.id, codRef: 3, razon: "Flete no cobrado", items: [{ nombre: "Flete", cantidad: 1, precio: 5950 }] });
      expect(debito.status).toBe(201);
      expect(debito.body).toMatchObject({ tipoDte: 56, folio: 1, montoTotal: 5950 });
      const docNd = await prisma.documentoTributario.findUnique({ where: { id: debito.body.id } });
      expect(await validarEnSobre(docNd.xml, false)).toEqual({ valido: true, errores: [] });
      const boleta = await request(app).post("/api/dte/guias").set(auth).send({ indTraslado: 5, items: [{ nombre: "X", cantidad: 1 }] }).expect(201);
      await request(app).post("/api/dte/notas").set(auth)
        .send({ tipoDte: 61, documentoId: boleta.body.id, codRef: 2, razon: "x" }).expect(400);

      const impresion = await request(app).get(`/api/dte/documentos/${venta.documento.id}/impresion`).set(authCajero).expect(200);
      expect(impresion.body).toMatchObject({
        documento: { tipoDte: 33, folio: 1, nombreTipo: "FACTURA ELECTRÓNICA" },
        emisor: { rut: "76123456-0" },
        receptor: { rut: "77777777-7" },
        totales: { total: 11900, neto: 10000, iva: 1900 },
        timbre: { leyenda: "Timbre Electrónico SII", resolucion: "Res. Ex. SII N° 0 de 2026", verificacion: "Verifique documento: www.sii.cl" },
        leyendaPrueba: null,
      });
      expect(impresion.body.timbre.ted).toMatch(/^<TED version="1.0"><DD>/);
      expect(impresion.body.timbre.pdf417.eclevel).toBe(5);
      expect(Buffer.from(impresion.body.timbre.tedBase64, "base64").toString("latin1")).toBe(impresion.body.timbre.ted);

      const xml = await request(app).get(`/api/dte/documentos/${venta.documento.id}/xml`).set(auth).expect(200);
      expect(xml.headers["content-type"]).toMatch(/ISO-8859-1/i);
      const lista = await request(app).get("/api/dte/documentos?tipo=33").set(auth).expect(200);
      expect(lista.body).toMatchObject({ total: 1, filas: [expect.objectContaining({ folio: 1, tipoDte: 33 })] });
      expect(lista.body.filas[0]).not.toHaveProperty("xml");
    });
  });

  describe("devoluciones en pesos enteros = nota de crédito", () => {
    async function turnoId() {
      return (await prisma.turnoCaja.findFirst({ where: { fechaCierre: null } })).id;
    }

    function verificarDevolucion(dev) {
      expect(dev.status).toBe(201);
      expect(Number.isInteger(dev.body.total)).toBe(true);
      for (const item of dev.body.items) expect(Number.isInteger(Number(item.subtotal))).toBe(true);
      const suma = dev.body.items.reduce((s, it) => s + Number(it.subtotal), 0);
      expect(suma).toBe(dev.body.total);
      expect(dev.body.documento).toMatchObject({ tipoDte: 61 });
      expect(dev.body.documento.montoTotal).toBe(dev.body.total);
    }

    test("parciales con descuento de ticket, varias líneas y montos impares: reembolso === MntTotal de la NC", async () => {
      await configurarEmisor(admin);
      await abrirTurno();
      const impar = await crearProducto({ stock: 100, precioVenta: 3333, nombre: "Tornillos x100" });
      // 3*11900 + 5000 + (7*3333 - 1) = 64030; descuento ticket 1001 -> 63029
      const venta = (await vender({
        tipoDocumento: "boleta",
        descuento: 1001,
        pagos: [{ metodoPago: "efectivo", monto: 63029 }],
        items: [
          { productoId: producto.id, cantidad: 3 },
          { productoId: exento.id, cantidad: 1 },
          { productoId: impar.id, cantidad: 7, descuento: 1 },
        ],
      }).expect(201)).body;
      expect(venta.total).toBe(63029);
      const linea = (id) => venta.items.find((it) => it.productoId === id).id;

      const detalle = await request(app).get(`/api/ventas/${venta.id}`).set(auth).expect(200);
      expect(detalle.body.items.every((it) => Number.isInteger(it.importeCobrado))).toBe(true);
      expect(detalle.body.items.reduce((s, it) => s + it.importeCobrado, 0)).toBe(63029);

      const d1 = await request(app).post(`/api/ventas/${venta.id}/devolucion`).set(auth)
        .send({ items: [{ ventaItemId: linea(producto.id), cantidad: 1 }, { ventaItemId: linea(impar.id), cantidad: 2 }] });
      verificarDevolucion(d1);
      const d2 = await request(app).post(`/api/ventas/${venta.id}/devolucion`).set(auth)
        .send({ items: [{ ventaItemId: linea(impar.id), cantidad: 3 }, { ventaItemId: linea(exento.id), cantidad: 1 }] });
      verificarDevolucion(d2);
      const d3 = await request(app).post(`/api/ventas/${venta.id}/devolucion`).set(auth)
        .send({ items: [{ ventaItemId: linea(producto.id), cantidad: 1 }] });
      verificarDevolucion(d3);
      const resto = await request(app).post(`/api/ventas/${venta.id}/anular`).set(auth).send({ turnoCajaId: await turnoId() });
      verificarDevolucion(resto);

      // Todo lo devuelto suma exactamente lo cobrado, y lo mismo las notas de crédito.
      const totales = [d1, d2, d3, resto].map((d) => d.body.total);
      expect(totales.reduce((s, t) => s + t, 0)).toBe(63029);
      const notas = await prisma.documentoTributario.findMany({ where: { tipoDte: 61 } });
      expect(notas.reduce((s, n) => s + n.montoTotal, 0)).toBe(63029);
      for (const nota of notas) {
        expect(nota.xml).toContain("<CodRef>3</CodRef>");
        expect(dte.verificarTimbres(nota.xml)[0].valido).toBe(true);
        expect(await validarEnSobre(nota.xml, false)).toEqual({ valido: true, errores: [] });
      }
      const devoluciones = await prisma.devolucion.findMany({ where: { ventaId: venta.id } });
      expect(devoluciones.every((d) => Number.isInteger(Number(d.total)))).toBe(true);
    });

    test("una sola unidad de varias con descuento prorrateado y factura exenta mixta", async () => {
      await configurarEmisor(admin);
      await abrirTurno();
      const cliente = await clienteFactura();
      // 2*11900 - 7 + 3*5000 = 38793; descuento ticket 997 -> 37796
      const venta = (await vender({
        tipoDocumento: "factura",
        clienteId: cliente.id,
        descuento: 997,
        pagos: [{ metodoPago: "efectivo", monto: 37796 }],
        items: [{ productoId: producto.id, cantidad: 2, descuento: 7 }, { productoId: exento.id, cantidad: 3 }],
      }).expect(201)).body;
      const lineaExento = venta.items.find((it) => it.productoId === exento.id).id;
      const lineaAfecta = venta.items.find((it) => it.productoId === producto.id).id;
      for (const [ventaItemId, cantidad] of [[lineaExento, 1], [lineaAfecta, 1], [lineaExento, 1]]) {
        const dev = await request(app).post(`/api/ventas/${venta.id}/devolucion`).set(auth).send({ items: [{ ventaItemId, cantidad }] });
        verificarDevolucion(dev);
        const nc = await prisma.documentoTributario.findUnique({ where: { devolucionId: dev.body.id } });
        expect(nc.xml).toContain("<TpoDocRef>33</TpoDocRef>");
        expect(await validarEnSobre(nc.xml, false)).toEqual({ valido: true, errores: [] });
      }
    });

    test("ventas sin documento tributario siguen calculándose en centavos", async () => {
      await abrirTurno();
      const impar = await crearProducto({ stock: 100, precioVenta: 3333, nombre: "Tornillos x100" });
      const venta = (await vender({
        tipoDocumento: "interno",
        descuento: 1001,
        pagos: [{ metodoPago: "efectivo", monto: 58029 }],
        items: [{ productoId: producto.id, cantidad: 3 }, { productoId: impar.id, cantidad: 7, descuento: 1 }],
      }).expect(201)).body;
      const linea = venta.items.find((it) => it.productoId === producto.id).id;
      const dev = await request(app).post(`/api/ventas/${venta.id}/devolucion`).set(auth).send({ items: [{ ventaItemId: linea, cantidad: 1 }] });
      expect(dev.status).toBe(201);
      expect(dev.body.documento).toBeNull();
      expect(Number.isInteger(dev.body.total)).toBe(false); // reparto en centavos, como antes
    });
  });

  describe("reemisión de documentos rechazados o con error", () => {
    test("boleta rechazada: nuevo folio, la venta apunta al nuevo y el anterior queda reemplazado", async () => {
      await configurarEmisor(admin);
      await abrirTurno();
      const venta = (await vender({
        tipoDocumento: "boleta", descuento: 100,
        pagos: [{ metodoPago: "efectivo", monto: 16800 }],
        items: [{ productoId: producto.id, cantidad: 1 }, { productoId: exento.id, cantidad: 1 }],
      }).expect(201)).body;
      const viejo = venta.documento;

      // Solo rechazados o con error.
      const generado = await request(app).post(`/api/dte/documentos/${viejo.id}/reemitir`).set(auth);
      expect(generado.status).toBe(409);
      expect(generado.body.error).toMatch(/rechazados o con error/);
      await request(app).post(`/api/dte/documentos/${randomUUID()}/reemitir`).set(auth).expect(404);

      await prisma.documentoTributario.update({ where: { id: viejo.id }, data: { estado: "rechazado", glosaSii: "Monto mal calculado" } });
      // Sin la sección facturación el cajero no puede reemitir.
      await request(app).post(`/api/dte/documentos/${viejo.id}/reemitir`).set(authCajero).expect(403);

      const res = await request(app).post(`/api/dte/documentos/${viejo.id}/reemitir`).set(auth);
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        tipoDte: 39, folio: viejo.folio + 1, estado: "generado", montoTotal: 16800, ventaId: venta.id,
        reemplazaAId: viejo.id, reemplazadoPorId: null,
        reemplazaA: expect.objectContaining({ id: viejo.id, folio: viejo.folio, estado: "reemplazado" }),
      });
      const nuevo = await prisma.documentoTributario.findUnique({ where: { id: res.body.id } });
      expect(dte.verificarTimbres(nuevo.xml)).toEqual([expect.objectContaining({ tipo: 39, folio: viejo.folio + 1, valido: true })]);
      expect(await validarEnSobre(nuevo.xml, true)).toEqual({ valido: true, errores: [] });
      const anterior = await request(app).get(`/api/dte/documentos/${viejo.id}`).set(auth).expect(200);
      expect(anterior.body).toMatchObject({ estado: "reemplazado", ventaId: null, reemplazadoPorId: nuevo.id });
      expect(anterior.body.reemplazadoPor).toMatchObject({ id: nuevo.id });
      const detalleVenta = await request(app).get(`/api/ventas/${venta.id}`).set(auth).expect(200);
      expect(detalleVenta.body.documento).toMatchObject({ id: nuevo.id, folio: viejo.folio + 1 });
      expect(await prisma.registroAuditoria.count({ where: { accion: "dte_reemitido" } })).toBe(1);
      const listado = await request(app).get("/api/dte/documentos?estado=reemplazado").set(auth).expect(200);
      expect(listado.body.filas.map((f) => f.id)).toEqual([viejo.id]);

      // No se reemite dos veces.
      const otraVez = await request(app).post(`/api/dte/documentos/${viejo.id}/reemitir`).set(auth);
      expect(otraVez.status).toBe(409);
      expect(otraVez.body.error).toMatch(/ya fue reemplazado/);

      // La devolución posterior emite la NC sobre la boleta vigente.
      const dev = await request(app).post(`/api/ventas/${venta.id}/devolucion`).set(auth)
        .send({ items: [{ ventaItemId: venta.items.find((it) => it.productoId === exento.id).id, cantidad: 1 }] });
      expect(dev.status).toBe(201);
      const nc = await prisma.documentoTributario.findUnique({ where: { devolucionId: dev.body.id } });
      expect(nc.documentoReferenciaId).toBe(nuevo.id);
      expect(nc.xml).toContain(`<FolioRef>${nuevo.folio}</FolioRef>`);

      // Con una nota que lo referencia, ya no se puede reemitir.
      await prisma.documentoTributario.update({ where: { id: nuevo.id }, data: { estado: "rechazado" } });
      const conNota = await request(app).post(`/api/dte/documentos/${nuevo.id}/reemitir`).set(auth);
      expect(conNota.status).toBe(409);
      expect(conNota.body.error).toMatch(/notas que lo referencian/);
    });

    test("factura con error conserva receptor y forma de pago; con track ID abierto no se reemite; sin folios no consume nada", async () => {
      await configurarEmisor(admin, { folios: { 33: 2 } });
      await abrirTurno();
      const cliente = await clienteFactura({ limiteCredito: 100000 });
      const venta = (await vender({ tipoDocumento: "factura", clienteId: cliente.id, esFiado: true, items: [{ productoId: producto.id, cantidad: 1 }] }));
      expect(venta.status).toBe(201);
      const viejo = venta.body.documento;
      const envio = await prisma.envioSii.create({ data: { tipo: "dte", ambiente: "certificacion", trackId: "777", estado: "recibido", xml: "<x/>" } });
      await prisma.documentoTributario.update({ where: { id: viejo.id }, data: { estado: "error", envioId: envio.id } });
      const abierto = await request(app).post(`/api/dte/documentos/${viejo.id}/reemitir`).set(auth);
      expect(abierto.status).toBe(409);
      expect(abierto.body.error).toMatch(/aún está procesando/);

      await prisma.documentoTributario.update({ where: { id: viejo.id }, data: { envioId: null } });
      const res = await request(app).post(`/api/dte/documentos/${viejo.id}/reemitir`).set(auth);
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ tipoDte: 33, folio: 2, formaPago: 2, receptor: expect.objectContaining({ rut: "77777777-7", giro: "Construcción", comuna: "Concepción" }) });
      const nuevo = await prisma.documentoTributario.findUnique({ where: { id: res.body.id } });
      expect(nuevo.xml).toContain("<RUTRecep>77777777-7</RUTRecep>");
      expect(nuevo.xml).toContain("<FmaPago>2</FmaPago>");
      expect(await validarEnSobre(nuevo.xml, false)).toEqual({ valido: true, errores: [] });

      // Sin folios: 409 y el documento sigue rechazado y vinculado a la venta.
      await prisma.documentoTributario.update({ where: { id: nuevo.id }, data: { estado: "rechazado" } });
      const sinFolios = await request(app).post(`/api/dte/documentos/${nuevo.id}/reemitir`).set(auth);
      expect(sinFolios.status).toBe(409);
      expect(sinFolios.body.error).toMatch(/No quedan folios/);
      expect(await prisma.documentoTributario.findUnique({ where: { id: nuevo.id } })).toMatchObject({ estado: "rechazado", ventaId: venta.body.id });
    });

    test("nota de crédito de una devolución rechazada: la devolución apunta a la nueva", async () => {
      await configurarEmisor(admin);
      await abrirTurno();
      const venta = (await vender({ tipoDocumento: "boleta", pagos: [{ metodoPago: "efectivo", monto: 23800 }], items: [{ productoId: producto.id, cantidad: 2 }] }).expect(201)).body;
      const dev = (await request(app).post(`/api/ventas/${venta.id}/devolucion`).set(auth)
        .send({ items: [{ ventaItemId: venta.items[0].id, cantidad: 1 }] }).expect(201)).body;
      await prisma.documentoTributario.update({ where: { id: dev.documento.id }, data: { estado: "rechazado" } });
      const res = await request(app).post(`/api/dte/documentos/${dev.documento.id}/reemitir`).set(auth);
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ tipoDte: 61, folio: 2, montoTotal: 11900, devolucionId: dev.id, documentoReferenciaId: venta.documento.id });
      const nueva = await prisma.documentoTributario.findUnique({ where: { id: res.body.id } });
      expect(nueva.xml).toContain("<CodRef>3</CodRef>");
      expect(nueva.xml).toContain(`<FolioRef>${venta.documento.folio}</FolioRef>`);
      const detalle = await request(app).get(`/api/ventas/${venta.id}`).set(auth).expect(200);
      expect(detalle.body.devoluciones[0].documento).toMatchObject({ id: nueva.id, folio: 2 });
    });

    test("los documentos de prueba no se reemiten", async () => {
      await request(app).put("/api/dte/emisor").set(auth).send(EMISOR).expect(200);
      await request(app).post("/api/dte/modo-prueba/activar").set(auth).expect(200);
      await abrirTurno();
      const venta = (await vender({ tipoDocumento: "boleta", pagos: [{ metodoPago: "efectivo", monto: 11900 }], items: [{ productoId: producto.id, cantidad: 1 }] }).expect(201)).body;
      await prisma.documentoTributario.update({ where: { id: venta.documento.id }, data: { estado: "error" } });
      const res = await request(app).post(`/api/dte/documentos/${venta.documento.id}/reemitir`).set(auth);
      expect(res.status).toBe(409);
      expect(res.body.error).toMatch(/prueba/);
    });
  });

  describe("consulta de estados", () => {
    test("un envío con respuesta inválida no bloquea la consulta de los demás", async () => {
      const sii = crearSiiSimulado();
      dteService.configurarSii({ fetchImpl: sii.fetch });
      await configurarEmisor(admin);
      await abrirTurno();
      const cliente = await clienteFactura();
      await vender({ tipoDocumento: "boleta", pagos: [{ metodoPago: "efectivo", monto: 11900 }], items: [{ productoId: producto.id, cantidad: 1 }] }).expect(201);
      await vender({ tipoDocumento: "factura", clienteId: cliente.id, pagos: [{ metodoPago: "efectivo", monto: 11900 }], items: [{ productoId: producto.id, cantidad: 1 }] }).expect(201);
      const envio = await dteService.enviarPendientes();
      expect(envio.envios.every((e) => e.enviado)).toBe(true);

      sii.estadoBoleta = () => respuesta("<html>Error interno</html>", 500);
      sii.estadoDte = () => estadoDte(33);
      await prisma.envioSii.updateMany({ data: { proximaConsulta: new Date(Date.now() - 1000) } });
      const consulta = await dteService.consultarPendientes();
      expect(consulta.consultas).toHaveLength(2);
      expect(consulta.consultas.find((c) => c.error)).toBeTruthy();
      const envioBoleta = await prisma.envioSii.findFirst({ where: { tipo: "boleta" } });
      expect(envioBoleta.intentosConsulta).toBe(1);
      expect(envioBoleta.proximaConsulta.getTime()).toBeGreaterThan(Date.now());
      expect(envioBoleta.glosa).toMatch(/HTTP 500/);
      expect((await prisma.documentoTributario.findFirst({ where: { tipoDte: 33 } })).estado).toBe("aceptado");
    });

    test("en un sobre de boletas, solo la boleta que no cumple el esquema queda en error", async () => {
      const sii = crearSiiSimulado();
      dteService.configurarSii({ fetchImpl: sii.fetch });
      await configurarEmisor(admin);
      await abrirTurno();
      const b1 = (await vender({ tipoDocumento: "boleta", pagos: [{ metodoPago: "efectivo", monto: 11900 }], items: [{ productoId: producto.id, cantidad: 1 }] }).expect(201)).body;
      const b2 = (await vender({ tipoDocumento: "boleta", pagos: [{ metodoPago: "efectivo", monto: 5000 }], items: [{ productoId: exento.id, cantidad: 1 }] }).expect(201)).body;
      const doc2 = await prisma.documentoTributario.findUnique({ where: { id: b2.documento.id } });
      // Daña el XML de una boleta (elemento desconocido): el sobre completo no cumple el XSD.
      await prisma.documentoTributario.update({ where: { id: doc2.id }, data: { xml: doc2.xml.replace("<TipoDTE>39</TipoDTE>", "<TipoDTE>39</TipoDTE><Intruso>1</Intruso>") } });
      const res = await dteService.enviarPendientes();
      expect(res.envios).toEqual([expect.objectContaining({ enviado: true, documentos: 1 })]);
      expect(await prisma.documentoTributario.findUnique({ where: { id: b1.documento.id } })).toMatchObject({ estado: "enviado" });
      const danado = await prisma.documentoTributario.findUnique({ where: { id: b2.documento.id } });
      expect(danado.estado).toBe("error");
      expect(danado.glosaSii).toMatch(/esquema/);
    });
  });

  describe("envío al SII", () => {
    test("agrupa boletas, envía facturas por separado, consulta estados y registra rechazos", async () => {
      const sii = crearSiiSimulado();
      dteService.configurarSii({ fetchImpl: sii.fetch });
      await configurarEmisor(admin);
      await abrirTurno();
      const cliente = await clienteFactura();
      const b1 = (await vender({ tipoDocumento: "boleta", pagos: [{ metodoPago: "efectivo", monto: 11900 }], items: [{ productoId: producto.id, cantidad: 1 }] }).expect(201)).body;
      const b2 = (await vender({ tipoDocumento: "boleta", pagos: [{ metodoPago: "efectivo", monto: 5000 }], items: [{ productoId: exento.id, cantidad: 1 }] }).expect(201)).body;
      const f1 = (await vender({ tipoDocumento: "factura", clienteId: cliente.id, pagos: [{ metodoPago: "efectivo", monto: 11900 }], items: [{ productoId: producto.id, cantidad: 1 }] }).expect(201)).body;

      const envio = await request(app).post("/api/dte/envios/pendientes").set(auth).expect(200);
      expect(envio.body.envios).toHaveLength(2);
      expect(envio.body.envios.every((e) => e.enviado)).toBe(true);
      expect(sii.llamadas.filter((l) => l.url.endsWith("boleta.electronica.envio"))).toHaveLength(1);
      expect(sii.llamadas.filter((l) => l.url.endsWith("DTEUpload"))).toHaveLength(1);
      const docs = await prisma.documentoTributario.findMany({ orderBy: { folio: "asc" } });
      expect(docs.every((d) => d.estado === "enviado" && d.envioId)).toBe(true);
      const envioBoletas = await prisma.envioSii.findFirst({ where: { tipo: "boleta" }, include: { documentos: true } });
      expect(envioBoletas).toMatchObject({ trackId: "9001", estado: "enviado" });
      expect(envioBoletas.documentos).toHaveLength(2);
      const { valido } = await dte.validarXsd(dte.aIso88591(envioBoletas.xml));
      expect(valido).toBe(true);

      // Reenvío: los documentos con trackId no se vuelven a enviar.
      const llamadasAntes = sii.llamadas.length;
      const otraVez = await request(app).post("/api/dte/envios/pendientes").set(auth).expect(200);
      expect(otraVez.body.envios).toHaveLength(0);
      expect(sii.llamadas.length).toBe(llamadasAntes);
      await request(app).post(`/api/dte/documentos/${f1.documento.id}/enviar`).set(auth).expect(409);

      // Estado: boleta 2 rechazada en el detalle; factura aceptada.
      sii.estadoBoleta = () => respuesta(JSON.stringify({
        trackid: 9001, estado: "EPR",
        estadistica: [{ tipo: 39, informados: 2, aceptados: 1, rechazados: 1, reparos: 0 }],
        detalle_rep_rech: [{ tipo: 39, folio: b2.documento.folio, estado: "RCH", descripcion: "Dte Rechazado", error: [{ codigo: 100, descripcion: "Monto mal calculado" }] }],
      }));
      sii.estadoDte = () => estadoDte(33);
      await prisma.envioSii.updateMany({ data: { proximaConsulta: new Date(Date.now() - 1000) } });
      const consulta = await dteService.consultarPendientes();
      expect(consulta.consultas).toHaveLength(2);
      const estados = Object.fromEntries((await prisma.documentoTributario.findMany()).map((d) => [`${d.tipoDte}-${d.folio}`, d]));
      expect(estados[`39-${b1.documento.folio}`].estado).toBe("aceptado");
      expect(estados[`39-${b2.documento.folio}`].estado).toBe("rechazado");
      expect(estados[`39-${b2.documento.folio}`].glosaSii).toMatch(/Monto mal calculado/);
      expect(estados["33-1"].estado).toBe("aceptado");

      // Consulta manual del envío de facturas con reparos.
      const envioFactura = await prisma.envioSii.findFirst({ where: { tipo: "dte" } });
      await prisma.envioSii.update({ where: { id: envioFactura.id }, data: { estado: "enviado" } });
      sii.estadoDte = () => estadoDte(33, { aceptados: 0, reparos: 1 });
      const manual = await request(app).post(`/api/dte/envios/${envioFactura.id}/consultar`).set(auth).expect(200);
      expect(manual.body.estado).toBe("reparos");
      expect((await prisma.documentoTributario.findFirst({ where: { tipoDte: 33 } })).estado).toBe("reparos");

      // Rechazo de la subida (STATUS 7): sin trackId, se reintenta y queda la glosa.
      const f2 = (await vender({ tipoDocumento: "factura", clienteId: cliente.id, pagos: [{ metodoPago: "efectivo", monto: 11900 }], items: [{ productoId: producto.id, cantidad: 1 }] }).expect(201)).body;
      sii.uploadDte = () => UPLOAD_RECHAZADO;
      const rechazo = await request(app).post(`/api/dte/documentos/${f2.documento.id}/enviar`).set(auth);
      expect(rechazo.status).toBe(422);
      const docF2 = await prisma.documentoTributario.findUnique({ where: { id: f2.documento.id } });
      expect(docF2).toMatchObject({ estado: "generado", envioId: null, intentos: 1 });
      expect(docF2.glosaSii).toMatch(/rechazó/);
      expect(await prisma.envioSii.count({ where: { estado: "error" } })).toBe(1);
      const envios = await request(app).get("/api/dte/envios").set(auth).expect(200);
      expect(envios.body.total).toBe(3);
      expect(envios.body.filas[0]).not.toHaveProperty("xml");
    });
  });

  describe("modo prueba", () => {
    test("emite documentos de prueba que nunca se envían; reglas de activación", async () => {
      const sii = crearSiiSimulado();
      dteService.configurarSii({ fetchImpl: sii.fetch });
      await request(app).post("/api/dte/modo-prueba/activar").set(auth).expect(409); // sin emisor
      await request(app).put("/api/dte/emisor").set(auth).send({ ...EMISOR, ambiente: "produccion" }).expect(200);
      const prod = await request(app).post("/api/dte/modo-prueba/activar").set(auth);
      expect(prod.status).toBe(409);
      await request(app).put("/api/dte/emisor").set(auth).send(EMISOR).expect(200);
      await request(app).post("/api/dte/modo-prueba/activar").set(authCajero).expect(403);
      const activo = await request(app).post("/api/dte/modo-prueba/activar").set(auth).expect(200);
      expect(activo.body).toMatchObject({ modoPrueba: true, certificadoPruebaCargado: true });
      expect(activo.body.disponibilidad).toMatchObject({ modoPrueba: true, boleta: { disponible: true }, factura: { disponible: true } });
      expect(await prisma.caf.count({ where: { esPrueba: true, ambiente: "prueba" } })).toBe(5);

      const real = await request(app).post("/api/dte/cafs").set(auth).send({ xml: caf(39) });
      expect(real.status).toBe(409);
      expect(real.body.error).toMatch(/modo prueba/);

      await abrirTurno();
      const venta = await vender({ tipoDocumento: "boleta", pagos: [{ metodoPago: "efectivo", monto: 11900 }], items: [{ productoId: producto.id, cantidad: 1 }] }).expect(201);
      expect(venta.body.documento).toMatchObject({ tipoDte: 39, folio: 1, estado: "prueba", esPrueba: true, ambiente: "prueba" });
      const doc = await prisma.documentoTributario.findUnique({ where: { ventaId: venta.body.id } });
      expect(dte.verificarTimbres(doc.xml)[0].valido).toBe(true);
      const imp = await request(app).get(`/api/dte/documentos/${doc.id}/impresion`).set(auth).expect(200);
      expect(imp.body.leyendaPrueba).toMatch(/PRUEBA/);

      const resumen = await dteService.enviarPendientes();
      expect(resumen.omitido).toMatch(/Modo prueba/);
      await request(app).post(`/api/dte/documentos/${doc.id}/enviar`).set(auth).expect(409);
      expect(sii.llamadas).toHaveLength(0);

      await request(app).post("/api/dte/modo-prueba/desactivar").set(auth).expect(200);
      expect(await prisma.caf.count({ where: { esPrueba: true } })).toBe(0);
      expect(await prisma.documentoTributario.count({ where: { esPrueba: true } })).toBe(1);
      const sinPrueba = await vender({ tipoDocumento: "boleta", pagos: [{ metodoPago: "efectivo", monto: 11900 }], items: [{ productoId: producto.id, cantidad: 1 }] });
      expect(sinPrueba.status).toBe(409);

      // Reactivar continúa los folios de prueba sin chocar con los ya emitidos.
      await request(app).post("/api/dte/modo-prueba/activar").set(auth).expect(200);
      const otra = await vender({ tipoDocumento: "boleta", pagos: [{ metodoPago: "efectivo", monto: 11900 }], items: [{ productoId: producto.id, cantidad: 1 }] }).expect(201);
      expect(otra.body.documento.folio).toBe(2);
      await request(app).post("/api/dte/modo-prueba/desactivar").set(auth).expect(200);

      // Con CAF reales cargados ya no se puede activar.
      await request(app).post("/api/dte/cafs").set(auth).send({ xml: caf(39) }).expect(201);
      const conReales = await request(app).post("/api/dte/modo-prueba/activar").set(auth);
      expect(conReales.status).toBe(409);
      expect(sii.llamadas).toHaveLength(0);
    });
  });

  describe("permisos", () => {
    test("la sección facturación está desactivada por defecto para roles no admin; Caja puede emitir", async () => {
      await configurarEmisor(admin, { tipos: [39] });
      await request(app).get("/api/dte/emisor").set(authCajero).expect(403);
      await request(app).get("/api/dte/documentos").set(authCajero).expect(403);
      await request(app).put("/api/dte/emisor").set(authCajero).send(EMISOR).expect(403);
      await request(app).get("/api/dte/estado").set(authCajero).expect(200);

      await abrirTurno(authCajero);
      const venta = await vender({ tipoDocumento: "boleta", pagos: [{ metodoPago: "efectivo", monto: 11900 }], items: [{ productoId: producto.id, cantidad: 1 }] }, authCajero);
      expect(venta.status).toBe(201);
      await request(app).get(`/api/dte/documentos/${venta.body.documento.id}/impresion`).set(authCajero).expect(200);

      await request(app).put("/api/permisos").set(auth).send({ cambios: [{ rol: "cajero", seccion: "facturacion", permitido: true }] }).expect(200);
      await request(app).get("/api/dte/documentos").set(authCajero).expect(200);
      await request(app).get("/api/dte/emisor").set(authCajero).expect(200);
      await request(app).post("/api/dte/cafs").set(authCajero).send({ xml: caf(33) }).expect(403);
      await request(app).post("/api/dte/certificado").set(authCajero).send({ archivo: "AAAA", password: "x" }).expect(403);
    });
  });
});
