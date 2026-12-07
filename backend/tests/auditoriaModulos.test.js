const { randomUUID } = require("node:crypto");
const request = require("supertest");
const app = require("../src/app");
const { hoy } = require("../src/lib/cotizaciones");
const {
  prisma, stockDeProducto, resetDb, crearUsuario, crearProducto, crearTipoTurno, crearBodegaPrincipal,
} = require("./helpers");

// Casos de la auditoría posterior a la 1.9.0: correcciones de dinero (CLP en pesos enteros),
// permisos y concurrencia, más los caminos de error de compras, cotizaciones, créditos y
// planificación que no estaban cubiertos.

let admin, adminAuth, principal;

beforeEach(async () => {
  await resetDb();
  admin = await crearUsuario({ rol: "admin" });
  adminAuth = { Authorization: `Bearer ${admin.token}` };
  principal = await crearBodegaPrincipal();
});

afterAll(async () => {
  await prisma.$disconnect();
});

function bearer(usuario) {
  return { Authorization: `Bearer ${usuario.token}` };
}

async function abrirTurno(headers = adminAuth) {
  const tipo = await crearTipoTurno();
  const res = await request(app).post("/api/turnos").set(headers).send({ tipoTurnoId: tipo.id, montoInicial: 0 });
  expect(res.status).toBe(201);
  return res.body;
}

async function cambiarPermiso(rol, seccion, permitido) {
  const res = await request(app).put("/api/permisos").set(adminAuth).send({ cambios: [{ rol, seccion, permitido }] });
  expect(res.status).toBe(200);
}

describe("Ventas en pesos enteros", () => {
  test("un precio con decimales se cobra redondeado a pesos enteros, igual que en Caja", async () => {
    const turno = await abrirTurno();
    const producto = await crearProducto({ stock: 5, precioVenta: 990.5 });
    const vender = (monto) => request(app).post("/api/ventas").set(adminAuth).send({
      turnoCajaId: turno.id, pagos: [{ metodoPago: "efectivo", monto }], items: [{ productoId: producto.id, cantidad: 2 }],
    });
    // Caja muestra y cobra $991 por unidad: antes el servidor esperaba 1981 y rechazaba la venta.
    expect((await vender(1981)).status).toBe(400);
    const venta = await vender(1982);
    expect(venta.status).toBe(201);
    expect(venta.body).toMatchObject({ total: 1982, items: [{ precioUnitario: 991, subtotal: 1982 }] });
    expect(await stockDeProducto(producto.id)).toBe(3);
  });

  test("los precios de lista con decimales también se cobran en pesos enteros", async () => {
    const turno = await abrirTurno();
    const producto = await crearProducto({ stock: 5, precioVenta: 1000 });
    const lista = await prisma.listaPrecio.create({ data: { nombre: "Mayorista" } });
    await prisma.precioLista.create({ data: { listaPrecioId: lista.id, productoId: producto.id, precio: 900.49 } });
    const res = await request(app).post("/api/ventas").set(adminAuth).send({
      turnoCajaId: turno.id, listaPrecioId: lista.id,
      pagos: [{ metodoPago: "efectivo", monto: 900 }], items: [{ productoId: producto.id, cantidad: 1 }],
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ total: 900, items: [{ precioUnitario: 900 }] });
  });
});

describe("Turnos", () => {
  test("solo quien abrió el turno o un supervisor puede ver su arqueo", async () => {
    const duena = await crearUsuario();
    const otra = await crearUsuario();
    await cambiarPermiso("cajero", "turnos", false);
    const turno = await abrirTurno(bearer(duena));
    expect((await request(app).get(`/api/turnos/${turno.id}`).set(bearer(otra))).status).toBe(403);
    const propio = await request(app).get(`/api/turnos/${turno.id}`).set(bearer(duena));
    expect(propio.status).toBe(200);
    expect(propio.body.resumenVentas).toBeDefined();
    expect((await request(app).get(`/api/turnos/${turno.id}`).set(adminAuth)).status).toBe(200);
    await cambiarPermiso("cajero", "turnos", true);
    expect((await request(app).get(`/api/turnos/${turno.id}`).set(bearer(otra))).status).toBe(200);
  });
});

describe("Productos", () => {
  test("dos cambios de precio simultáneos dejan un historial encadenado sin perder el valor anterior", async () => {
    const producto = await crearProducto({ precioVenta: 100, precioCompra: 50 });
    const cambiar = (precioVenta) => request(app).put(`/api/productos/${producto.id}/precios`).set(adminAuth).send({ precioVenta });
    const respuestas = await Promise.all([cambiar(200), cambiar(300)]);
    expect(respuestas.map((r) => r.status)).toEqual([200, 200]);
    const historial = await prisma.historialPrecio.findMany({ where: { productoId: producto.id }, orderBy: { fecha: "asc" } });
    expect(historial).toHaveLength(2);
    const [primero, segundo] = historial.map((h) => [Number(h.precioVentaAnterior), Number(h.precioVentaNuevo)]);
    expect(primero[0]).toBe(100);
    // El segundo cambio parte del precio que dejó el primero, no del leído antes de bloquear.
    expect(segundo[0]).toBe(primero[1]);
    const final = await prisma.producto.findUnique({ where: { id: producto.id } });
    expect(Number(final.precioVenta)).toBe(segundo[1]);
  });
});

describe("Créditos", () => {
  let cajero, cliente, producto, turno;

  beforeEach(async () => {
    cajero = await crearUsuario();
    turno = await abrirTurno(bearer(cajero));
    cliente = await prisma.cliente.create({ data: { nombre: "Cliente con crédito", limiteCredito: 3000 } });
    producto = await crearProducto({ stock: 20, precioVenta: 1000 });
  });

  function venderFiado(cantidad, headers = bearer(cajero)) {
    return request(app).post("/api/ventas").set(headers).send({
      turnoCajaId: turno.id, esFiado: true, clienteId: cliente.id, claveIdempotencia: randomUUID(),
      items: [{ productoId: producto.id, cantidad }],
    });
  }

  test("dos ventas a crédito simultáneas no superan juntas el límite del cliente", async () => {
    const resultado = await Promise.all([venderFiado(2), venderFiado(2)]);
    expect(resultado.map((r) => r.status).sort()).toEqual([201, 409]);
    const { body } = await request(app).get(`/api/creditos/${cliente.id}/resumen`).set(bearer(cajero)).expect(200);
    expect(body).toEqual({ limite: 3000, pendiente: 2000, disponible: 1000 });
    expect(await stockDeProducto(producto.id)).toBe(18);
  });

  test("el cobro valida datos, exige un turno abierto propio y no altera saldos si falla", async () => {
    const { body: venta } = await venderFiado(1).expect(201);
    const url = `/api/creditos/${cliente.id}`;
    const cobrar = (datos, headers = bearer(cajero)) => request(app).post(url).set(headers)
      .send({ id: randomUUID(), turnoCajaId: turno.id, metodoPago: "efectivo", items: [{ ventaId: venta.id, saldo: 1000 }], ...datos });

    expect((await cobrar({ metodoPago: "cheque" })).status).toBe(400);
    expect((await cobrar({ items: [] })).status).toBe(400);
    expect((await cobrar({ items: [{ ventaId: venta.id, saldo: 0 }] })).status).toBe(400);
    expect((await cobrar({ turnoCajaId: randomUUID() })).status).toBe(409);

    await cambiarPermiso("cajero", "turnos", false);
    const ajena = await crearUsuario();
    expect((await cobrar({}, bearer(ajena))).status).toBe(403);
    expect(await prisma.cobroCredito.count()).toBe(0);
    expect(await prisma.movimientoCaja.count()).toBe(0);

    const pago = await cobrar({});
    expect(pago.status).toBe(201);
    expect(pago.body.total).toBe(1000);
    expect(await prisma.movimientoCaja.count({ where: { tipo: "ingreso", turnoCajaId: turno.id } })).toBe(1);
  });

  test("el resumen responde 404 para un cliente inexistente y sin permiso de Caja no se consulta", async () => {
    expect((await request(app).get(`/api/creditos/${randomUUID()}/resumen`).set(adminAuth)).status).toBe(404);
    await cambiarPermiso("cajero", "caja", false);
    expect((await request(app).get(`/api/creditos/${cliente.id}/resumen`).set(bearer(cajero))).status).toBe(403);
  });
});

describe("Cotizaciones", () => {
  let cliente, producto;

  beforeEach(async () => {
    cliente = await prisma.cliente.create({ data: { nombre: "Ferretería Sur" } });
    producto = await crearProducto({ stock: 10, precioVenta: 1990.5 });
  });

  function cotizar(extra = {}) {
    return request(app).post("/api/cotizaciones").set(adminAuth).send({
      id: randomUUID(), clienteId: cliente.id, vigenteHasta: hoy(),
      items: [{ productoId: producto.id, cantidad: 2 }], ...extra,
    });
  }

  test("valida vigencia, pesos enteros, cliente, lista y productos disponibles", async () => {
    expect((await cotizar({ vigenteHasta: "2000-01-01" })).status).toBe(400);
    expect((await cotizar({ descuento: 0.5 })).status).toBe(400);
    expect((await cotizar({ items: [{ productoId: producto.id, cantidad: 1, descuento: 10.25 }] })).status).toBe(400);
    expect((await cotizar({ clienteId: randomUUID() })).status).toBe(404);
    const inactiva = await prisma.listaPrecio.create({ data: { nombre: "Antigua", activo: false } });
    expect((await cotizar({ listaPrecioId: inactiva.id })).status).toBe(409);
    const oculto = await crearProducto({ stock: 1, ventaPublico: false });
    expect((await cotizar({ items: [{ productoId: oculto.id, cantidad: 1 }] })).status).toBe(409);
    expect((await cotizar({ items: [{ productoId: producto.id, cantidad: 1, descuento: 1991 }] })).status).toBe(400);
    expect(await prisma.cotizacion.count()).toBe(0);
  });

  test("cotiza en pesos enteros y la venta convertida cobra exactamente ese total", async () => {
    const { body: cotizacion } = await cotizar({ descuento: 2 }).expect(201);
    expect(cotizacion).toMatchObject({ estado: "vigente", total: 3980, items: [{ precio: 199100 }] });
    const filtradas = await request(app).get("/api/cotizaciones").query({ q: "ferre", estado: "vigente" }).set(adminAuth);
    expect(filtradas.body).toMatchObject({ total: 1, filas: [{ id: cotizacion.id }] });
    expect((await request(app).get("/api/cotizaciones").query({ q: "otro" }).set(adminAuth)).body.total).toBe(0);
    const turno = await abrirTurno();
    const venta = await request(app).post("/api/ventas").set(adminAuth).send({
      turnoCajaId: turno.id, cotizacionId: cotizacion.id, clienteId: cliente.id, descuento: 2,
      items: [{ productoId: producto.id, cantidad: 2 }], pagos: [{ metodoPago: "debito", monto: 3980 }],
    });
    expect(venta.status).toBe(201);
    expect(venta.body.total).toBe(3980);
  });

  test("un cajero sin la sección Caja no puede cotizar", async () => {
    const cajero = await crearUsuario();
    await cambiarPermiso("cajero", "caja", false);
    const res = await request(app).post("/api/cotizaciones").set(bearer(cajero)).send({
      id: randomUUID(), clienteId: cliente.id, vigenteHasta: hoy(), items: [{ productoId: producto.id, cantidad: 1 }],
    });
    expect(res.status).toBe(403);
  });
});

describe("Compras", () => {
  let proveedor, producto, auth;

  beforeEach(async () => {
    auth = adminAuth;
    proveedor = await prisma.proveedor.create({ data: { nombre: "Distribuidora" } });
    producto = await crearProducto({ stock: 0, precioCompra: 500 });
  });

  function crearOrden(extra = {}) {
    return request(app).post("/api/compras").set(auth).send({
      id: randomUUID(), proveedorId: proveedor.id, bodegaId: principal.id,
      items: [{ productoId: producto.id, cantidad: 5, costoUnitario: 450 }], ...extra,
    });
  }

  const estado = (orden, accion, motivo) => request(app).post(`/api/compras/${orden.id}/estado`).set(auth)
    .send({ accion, motivo, revision: orden.actualizadoEn });
  const recibir = (orden, cantidad) => request(app).post(`/api/compras/${orden.id}/operaciones`).set(auth)
    .send({ id: randomUUID(), documento: "Guía 1", items: [{ itemId: orden.items[0].id, cantidad }] });

  test("rechaza líneas repetidas, productos sin inventario y proveedores inexistentes", async () => {
    const linea = { productoId: producto.id, cantidad: 1, costoUnitario: 1 };
    expect((await crearOrden({ items: [linea, linea] })).status).toBe(400);
    expect((await crearOrden({ items: [{ ...linea, costoUnitario: 1.234 }] })).status).toBe(400);
    const servicio = await crearProducto({ inventariable: false });
    expect((await crearOrden({ items: [{ ...linea, productoId: servicio.id }] })).status).toBe(409);
    expect((await crearOrden({ proveedorId: randomUUID() })).status).toBe(404);
    expect(await prisma.ordenCompra.count()).toBe(0);
  });

  test("no recibe borradores ni más de lo pedido, y una orden anulada no admite recepciones", async () => {
    const { body: borrador } = await crearOrden().expect(201);
    expect((await recibir(borrador, 1)).status).toBe(409);
    const { body: emitida } = await estado(borrador, "emitir").expect(200);
    expect((await recibir(emitida, 6)).status).toBe(409);
    expect((await estado(emitida, "anular")).status).toBe(400);
    expect((await estado(emitida, "cerrar", "Sin saldo")).status).toBe(409);
    const { body: anulada } = await estado(emitida, "anular", "Proveedor canceló").expect(200);
    expect(anulada).toMatchObject({ estado: "anulada", motivoCierre: "Proveedor canceló" });
    expect((await recibir(anulada, 1)).status).toBe(409);
    expect(await stockDeProducto(producto.id)).toBe(0);
    expect(await prisma.registroAuditoria.count({ where: { accion: "compra_anulada" } })).toBe(1);
  });

  test("sin la sección Compras no se pueden crear órdenes", async () => {
    const cajero = await crearUsuario();
    auth = bearer(cajero);
    expect((await crearOrden()).status).toBe(403);
  });
});

describe("Planificación", () => {
  let producto, secundaria;

  beforeEach(async () => {
    producto = await crearProducto({ nombre: "Harina", stock: 2, stockMinimo: 5, precioCompra: 0 });
    // Al crear la bodega, cada producto existente recibe su fila de stock en 0.
    const { body } = await request(app).post("/api/bodegas").set(adminAuth).send({ nombre: "Sucursal" }).expect(201);
    secundaria = body;
  });

  const informe = (query = {}) => request(app).get("/api/planificacion").query(query).set(adminAuth);
  const minimo = (bodegaId, productoId, stockMinimo) => request(app)
    .put(`/api/planificacion/${bodegaId}/productos/${productoId}/minimo`).set(adminAuth).send({ stockMinimo });

  test("lista existencias con sugerencias y filtros por estado", async () => {
    const res = await informe({ bodegaId: principal.id });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ filasPorPagina: 40, resumen: { total: 1, reponer: 1, negativos: 0 } });
    expect(res.body.filas[0]).toMatchObject({ productoNombre: "Harina", cantidad: 2, minimo: 5, sugerido: "3", costoUnitario: "0.00" });
    expect((await informe({ estado: "sin_costo", bodegaId: principal.id })).body.resumen.total).toBe(1);
    expect((await informe({ estado: "negativo" })).body.resumen.total).toBe(0);
    // La bodega secundaria no hereda el mínimo del producto.
    expect((await informe({ bodegaId: secundaria.id })).body.filas[0]).toMatchObject({ minimo: 0, sugerido: "0" });
    expect((await informe({ estado: "inventado" })).status).toBe(400);
    expect((await informe({ pagina: 0 })).status).toBe(400);
    expect((await informe({ pagina: 2 })).body.filas).toEqual([]);
  });

  test("valida el mínimo, la bodega y el producto, y audita solo los cambios reales", async () => {
    expect((await minimo(secundaria.id, producto.id, -1)).status).toBe(400);
    expect((await minimo(secundaria.id, producto.id, 1.5)).status).toBe(400);
    expect((await minimo(secundaria.id, producto.id, "4")).status).toBe(400);
    expect((await minimo("no-es-uuid", producto.id, 4)).status).toBe(400);
    expect((await minimo(secundaria.id, producto.id, 4)).status).toBe(204);
    expect((await minimo(secundaria.id, producto.id, 4)).status).toBe(204);
    expect(await prisma.registroAuditoria.count({ where: { accion: "stock_minimo_actualizado" } })).toBe(1);
    expect((await informe({ bodegaId: secundaria.id, estado: "reponer" })).body.filas[0]).toMatchObject({ minimo: 4, sugerido: "4" });

    const sinFila = await prisma.bodega.create({ data: { nombre: "Sin existencias" } });
    expect((await minimo(sinFila.id, producto.id, 1)).status).toBe(404);
    await prisma.bodega.update({ where: { id: sinFila.id }, data: { activo: false } });
    expect((await minimo(sinFila.id, producto.id, 1)).status).toBe(409);
    await prisma.producto.update({ where: { id: producto.id }, data: { activo: false } });
    expect((await minimo(secundaria.id, producto.id, 1)).status).toBe(409);
  });

  test("un rol sin la sección Planificación no ve costos ni cambia mínimos", async () => {
    const cajero = await crearUsuario();
    expect((await request(app).get("/api/planificacion").set(bearer(cajero))).status).toBe(403);
    const res = await request(app).put(`/api/planificacion/${principal.id}/productos/${producto.id}/minimo`)
      .set(bearer(cajero)).send({ stockMinimo: 1 });
    expect(res.status).toBe(403);
  });
});
