const { randomUUID } = require("node:crypto");
const request = require("supertest");
const app = require("../src/app");
const { prisma, resetDb, crearUsuario, crearProducto, crearTipoTurno, crearRolesBase, crearBodegaPrincipal } = require("./helpers");

// Fechas locales del negocio (los tests corren con la zona horaria del equipo, America/Santiago,
// igual que resolverRango). Noviembre de 2026.
const nov = (dia, hora = 12, minuto = 0) => new Date(2026, 10, dia, hora, minuto);
const RANGO = { desde: "2026-11-01", hasta: "2026-11-30" };
const DIA = 86_400_000;

describe("Reportes de gestión", () => {
  let admin, cajero, principal, sala, cajaA, cajaB, cafe, libro, antiguo, sur, norte;
  const get = (ruta, query = {}, token = admin.token) =>
    request(app).get(`/api/reportes/${ruta}`).query(query).set("Authorization", `Bearer ${token}`);

  async function venta({ fecha, turno, usuario, items, descuento = 0, esCortesia = false, esFiado = false, clienteId, pagos = [] }) {
    const total = esCortesia ? 0
      : items.reduce((suma, it) => suma + it.precioUnitario * it.cantidad - (it.descuento ?? 0), 0) - descuento;
    return prisma.venta.create({
      data: {
        fecha, total, descuento, esCortesia, esFiado, clienteId, usuarioId: usuario.id, turnoCajaId: turno.id,
        motivoCortesia: esCortesia ? "Prueba" : null,
        items: { create: items },
        ...(pagos.length && { pagos: { create: pagos } }),
      },
      include: { items: true },
    });
  }

  beforeAll(async () => {
    await resetDb();
    await crearRolesBase();
    admin = (await crearUsuario({ rol: "admin" }));
    cajero = (await crearUsuario({ rol: "cajero" }));
    principal = await crearBodegaPrincipal();
    sala = await prisma.bodega.create({ data: { nombre: "Sala de ventas" } });
    cajaA = await prisma.caja.findFirst({ where: { principal: true } })
      ?? await prisma.caja.create({ data: { nombre: "Caja principal", principal: true } });
    cajaB = await prisma.caja.create({ data: { nombre: "Caja 2" } });
    const tipo = await crearTipoTurno();
    const turnoA = await prisma.turnoCaja.create({ data: { cajaId: cajaA.id, tipoTurnoId: tipo.id, montoInicial: 0 } });
    const turnoB = await prisma.turnoCaja.create({ data: { cajaId: cajaB.id, tipoTurnoId: tipo.id, montoInicial: 0 } });
    const bebidas = await prisma.categoria.create({ data: { nombre: "Bebidas" } });
    const cliente = await prisma.cliente.create({ data: { nombre: "Cliente crédito" } });

    cafe = await crearProducto({ nombre: "Café", categoriaId: bebidas.id, precioCompra: 500, precioVenta: 1190, stock: 50, stockMinimo: 60 });
    libro = await crearProducto({ nombre: "Libro", tipoImpuesto: "exento", precioCompra: 3000, precioVenta: 5000, stock: 10 });
    antiguo = await crearProducto({ nombre: "Antiguo", precioCompra: 250, precioVenta: 400, stock: 4 });
    await prisma.producto.update({ where: { id: antiguo.id }, data: { creadoEn: new Date(Date.now() - 200 * DIA) } });
    await prisma.stockBodega.createMany({
      data: [
        { bodegaId: sala.id, productoId: cafe.id, cantidad: 5, stockMinimo: 5 },
        { bodegaId: sala.id, productoId: libro.id, cantidad: 0 },
      ],
    });
    await prisma.movimientoStock.createMany({
      data: [
        { productoId: cafe.id, bodegaId: principal.id, tipo: "entrada", cantidad: 1, stockResultante: 55 },
        { productoId: libro.id, bodegaId: principal.id, tipo: "entrada", cantidad: 1, stockResultante: 10, fecha: new Date(Date.now() - 120 * DIA) },
      ],
    });

    // V1: caja A, cajero. Bruto 2×1190 + 5000 = 7380, descuento de ticket 380 → total 7000.
    const v1 = await venta({
      fecha: nov(3, 12), turno: turnoA, usuario: cajero.usuario, descuento: 380,
      items: [
        { productoId: cafe.id, cantidad: 2, precioUnitario: 1190, costoUnitario: 500 },
        { productoId: libro.id, cantidad: 1, precioUnitario: 5000, costoUnitario: 3000 },
      ],
      pagos: [{ metodoPago: "efectivo", monto: 7000 }],
    });
    // V2: caja B, admin. 1190 con descuento de línea 190 → total 1000. Sin costo registrado.
    await venta({
      fecha: nov(3, 18), turno: turnoB, usuario: admin.usuario,
      items: [{ productoId: cafe.id, cantidad: 1, precioUnitario: 1190, descuento: 190 }],
      pagos: [{ metodoPago: "tarjeta", monto: 1000 }],
    });
    // V3: cortesía (no suma ingresos).
    await venta({
      fecha: nov(10, 10), turno: turnoA, usuario: cajero.usuario, esCortesia: true,
      items: [{ productoId: cafe.id, cantidad: 1, precioUnitario: 1190, costoUnitario: 500 }],
    });
    // V4: fiado de 10000, cobrado por transferencia el 25.
    const v4 = await venta({
      fecha: nov(20, 10), turno: turnoA, usuario: cajero.usuario, esFiado: true, clienteId: cliente.id,
      items: [{ productoId: libro.id, cantidad: 2, precioUnitario: 5000, costoUnitario: 3000 }],
    });
    await prisma.cobroCredito.create({
      data: {
        id: randomUUID(), clienteId: cliente.id, turnoCajaId: turnoA.id, usuarioId: cajero.usuario.id, metodoPago: "transferencia",
        fecha: nov(25, 9), items: { create: [{ ventaId: v4.id, monto: 10000 }] },
      },
    });
    // V5: fuera del rango (31 de octubre, hora local).
    await venta({
      fecha: new Date(2026, 9, 31, 23, 30), turno: turnoA, usuario: cajero.usuario,
      items: [{ productoId: cafe.id, cantidad: 1, precioUnitario: 1190, costoUnitario: 500 }],
      pagos: [{ metodoPago: "efectivo", monto: 1190 }],
    });
    // Devolución de 1 café de V1 el día 5, reembolsada en efectivo.
    await prisma.devolucion.create({
      data: {
        ventaId: v1.id, total: 1129, metodoReembolso: "efectivo", turnoCajaId: turnoA.id, usuarioId: cajero.usuario.id, fecha: nov(5, 11),
        items: { create: [{ ventaItemId: v1.items.find((it) => it.productoId === cafe.id).id, cantidad: 1, subtotal: 1129 }] },
      },
    });
    // El costo actual cambia después de vender: V2 (sin costo registrado) usa el costo actual.
    await prisma.producto.update({ where: { id: cafe.id }, data: { precioCompra: 600 } });

    // Compras.
    sur = await prisma.proveedor.create({ data: { nombre: "Distribuidora Sur" } });
    norte = await prisma.proveedor.create({ data: { nombre: "Editorial Norte" } });
    const orden = (proveedor, bodega, estado, creadoEn, items) => prisma.ordenCompra.create({
      data: {
        estado, proveedorId: proveedor.id, proveedorNombre: proveedor.nombre, bodegaId: bodega.id, bodegaNombre: bodega.nombre,
        creadoPor: "Test", creadoEn,
        items: { create: items.map(([producto, cantidad, costoUnitario]) => ({ productoId: producto.id, productoNombre: producto.nombre, sku: producto.sku, cantidad, costoUnitario })) },
      },
      include: { items: true },
    });
    const o1 = await orden(sur, principal, "parcial", nov(4), [[cafe, 100, 450]]);
    await orden(sur, principal, "anulada", nov(7), [[cafe, 10, 450]]);
    await orden(norte, sala, "emitida", nov(15), [[libro, 20, 2800]]);
    await orden(norte, sala, "borrador", nov(15), [[libro, 99, 2800]]);
    const recepcion = await prisma.operacionCompra.create({
      data: {
        id: randomUUID(), ordenId: o1.id, documento: "GD-1", usuarioNombre: "Test", fecha: nov(6),
        items: { create: [{ itemId: o1.items[0].id, cantidad: 40 }] },
      },
    });
    await prisma.operacionCompra.create({
      data: {
        id: randomUUID(), ordenId: o1.id, recepcionId: recepcion.id, documento: "NC-1", usuarioNombre: "Test", fecha: nov(8),
        items: { create: [{ itemId: o1.items[0].id, cantidad: 5 }] },
      },
    });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe("permisos y validación", () => {
    test("la sección reportes está deshabilitada por defecto para roles no admin", async () => {
      expect((await get("ventas-periodo", RANGO, cajero.token)).status).toBe(403);
      const rol = await prisma.rol.findUnique({ where: { nombre: "cajero" } });
      await prisma.rolPermiso.create({ data: { rolId: rol.id, seccion: "reportes", permitido: true } });
      try {
        expect((await get("ventas-periodo", RANGO, cajero.token)).status).toBe(200);
      } finally {
        await prisma.rolPermiso.deleteMany({ where: { rolId: rol.id, seccion: "reportes" } });
      }
    });

    test("rechaza filtros inválidos con 400", async () => {
      expect((await get("ventas-periodo", { ...RANGO, agrupacion: "anio" })).status).toBe(400);
      expect((await get("ventas-periodo", { ...RANGO, cajaId: "no-es-uuid" })).status).toBe(400);
      expect((await get("ventas-periodo", { desde: "2025-01-01", hasta: "2026-11-30" })).status).toBe(400);
      expect((await get("productos", { ...RANGO, limite: 0 })).status).toBe(400);
      expect((await get("inventario", { diasSinMovimiento: "x" })).status).toBe(400);
    });

    test("entrega los catálogos para los filtros", async () => {
      const res = await get("filtros");
      expect(res.status).toBe(200);
      expect(res.body.cajas.map((c) => c.nombre)).toEqual([cajaA.nombre, "Caja 2"]);
      expect(res.body.bodegas.map((b) => b.nombre)).toEqual([principal.nombre, "Sala de ventas"]);
      expect(res.body.categorias.map((c) => c.nombre)).toEqual(["Bebidas"]);
    });
  });

  describe("ventas por período", () => {
    test("agrupa por día con bruto, descuentos, devoluciones, IVA y ticket promedio", async () => {
      const res = await get("ventas-periodo", RANGO);
      expect(res.status).toBe(200);
      expect(res.body.rango).toEqual({ desde: "2026-11-01", hasta: "2026-11-30", dias: 30 });
      expect(res.body.filas).toHaveLength(30);
      const dia = (fecha) => res.body.filas.find((f) => f.periodo === fecha);
      expect(dia("2026-11-03")).toEqual({
        periodo: "2026-11-03", cantidadVentas: 2, bruto: 8570, descuentos: 570, devoluciones: 0,
        neto: 7480, iva: 520, total: 8000, ticketPromedio: 4000, cantidadDevoluciones: 0, cortesias: 0,
      });
      expect(dia("2026-11-05")).toEqual({
        periodo: "2026-11-05", cantidadVentas: 0, bruto: 0, descuentos: 0, devoluciones: 1129,
        neto: -949, iva: -180, total: -1129, ticketPromedio: 0, cantidadDevoluciones: 1, cortesias: 0,
      });
      expect(dia("2026-11-10")).toMatchObject({ cantidadVentas: 0, total: 0, cortesias: 1 });
      expect(dia("2026-11-20")).toMatchObject({ cantidadVentas: 1, bruto: 10000, iva: 0, neto: 10000, total: 10000 });
      expect(dia("2026-11-01")).toMatchObject({ cantidadVentas: 0, total: 0 });
      expect(res.body.resumen).toEqual({
        cantidadVentas: 3, bruto: 18570, descuentos: 570, devoluciones: 1129,
        neto: 16531, iva: 340, total: 16871, ticketPromedio: 6000, cantidadDevoluciones: 1, cortesias: 1,
      });
    });

    test("agrupa por semana (lunes) y por mes", async () => {
      const semanas = await get("ventas-periodo", { ...RANGO, agrupacion: "semana" });
      expect(semanas.status).toBe(200);
      expect(semanas.body.filas.map((f) => f.periodo)).toEqual(["2026-10-26", "2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23", "2026-11-30"]);
      expect(semanas.body.filas[1]).toMatchObject({ cantidadVentas: 2, devoluciones: 1129, total: 6871 });
      expect(semanas.body.filas[3]).toMatchObject({ cantidadVentas: 1, total: 10000 });

      const meses = await get("ventas-periodo", { ...RANGO, agrupacion: "mes" });
      expect(meses.body.filas).toEqual([{ periodo: "2026-11-01", ...meses.body.resumen }]);
      expect(meses.body.resumen.total).toBe(16871);
    });

    test("filtra por caja", async () => {
      const res = await get("ventas-periodo", { ...RANGO, cajaId: cajaB.id });
      expect(res.body.resumen).toEqual({
        cantidadVentas: 1, bruto: 1190, descuentos: 190, devoluciones: 0,
        neto: 840, iva: 160, total: 1000, ticketPromedio: 1000, cantidadDevoluciones: 0, cortesias: 0,
      });
    });
  });

  describe("ventas y utilidad por producto y categoría", () => {
    test("calcula venta neta sin IVA, costo registrado o estimado, utilidad y margen", async () => {
      const res = await get("productos", RANGO);
      expect(res.status).toBe(200);
      expect(res.body.truncado).toBe(false);
      expect(res.body.filas).toEqual([
        {
          productoId: libro.id, nombre: "Libro", sku: libro.sku, codigoBarras: null, categoria: null,
          unidadesVendidas: 3, unidadesDevueltas: 0, unidades: 3, ventaTotal: 14743, ventaNeta: 14743, iva: 0,
          costo: 9000, utilidad: 5743, margenPct: 39, costoEstimado: false,
        },
        {
          productoId: cafe.id, nombre: "Café", sku: cafe.sku, codigoBarras: null, categoria: "Bebidas",
          unidadesVendidas: 3, unidadesDevueltas: 1, unidades: 2, ventaTotal: 2128, ventaNeta: 1789, iva: 339,
          costo: 1100, utilidad: 689, margenPct: 38.5, costoEstimado: true,
        },
      ]);
      expect(res.body.resumen).toEqual({
        productos: 2, unidadesVendidas: 6, unidadesDevueltas: 1, unidades: 5, ventaTotal: 16871, ventaNeta: 16531,
        iva: 340, costo: 10100, utilidad: 6431, margenPct: 38.9, costoEstimado: true,
      });
    });

    test("ordena, limita y filtra por categoría", async () => {
      const porMargen = await get("productos", { ...RANGO, orden: "margen", limite: 1 });
      expect(porMargen.body.filas.map((f) => f.nombre)).toEqual(["Libro"]);
      expect(porMargen.body.truncado).toBe(true);
      expect(porMargen.body.resumen.productos).toBe(2);

      const sinCategoria = await get("productos", { ...RANGO, categoriaId: "sin-categoria" });
      expect(sinCategoria.body.filas.map((f) => f.nombre)).toEqual(["Libro"]);
      expect(sinCategoria.body.resumen).toMatchObject({ productos: 1, ventaTotal: 14743, utilidad: 5743 });
    });

    test("agrupa por categoría", async () => {
      const res = await get("categorias", RANGO);
      expect(res.status).toBe(200);
      expect(res.body.filas.map(({ categoria, productos, ventaTotal, ventaNeta, costo, utilidad }) => ({ categoria, productos, ventaTotal, ventaNeta, costo, utilidad })))
        .toEqual([
          { categoria: "Sin categoría", productos: 1, ventaTotal: 14743, ventaNeta: 14743, costo: 9000, utilidad: 5743 },
          { categoria: "Bebidas", productos: 1, ventaTotal: 2128, ventaNeta: 1789, costo: 1100, utilidad: 689 },
        ]);
      expect(res.body.resumen).toMatchObject({ ventaTotal: 16871, ventaNeta: 16531, utilidad: 6431, margenPct: 38.9, costoEstimado: true });
    });
  });

  test("ventas por vendedor", async () => {
    const res = await get("vendedores", RANGO);
    expect(res.status).toBe(200);
    expect(res.body.filas).toEqual([
      {
        usuarioId: cajero.usuario.id, nombre: cajero.usuario.nombre, cantidadVentas: 2, ventas: 17000, descuentos: 380,
        devoluciones: 1129, neto: 15871, ticketPromedio: 8500, cortesias: 1,
      },
      {
        usuarioId: admin.usuario.id, nombre: admin.usuario.nombre, cantidadVentas: 1, ventas: 1000, descuentos: 190,
        devoluciones: 0, neto: 1000, ticketPromedio: 1000, cortesias: 0,
      },
    ]);
    expect(res.body.resumen).toEqual({ cantidadVentas: 3, ventas: 18000, descuentos: 570, devoluciones: 1129, neto: 16871, ticketPromedio: 6000, cortesias: 1 });
  });

  test("ventas por medio de pago, con reembolsos y cobros de crédito", async () => {
    const res = await get("medios-pago", RANGO);
    expect(res.status).toBe(200);
    expect(res.body.filas).toEqual([
      { metodoPago: "transferencia", operaciones: 1, cobrado: 10000, reembolsado: 0, neto: 10000, participacionPct: 59.3 },
      { metodoPago: "efectivo", operaciones: 1, cobrado: 7000, reembolsado: 1129, neto: 5871, participacionPct: 34.8 },
      { metodoPago: "tarjeta", operaciones: 1, cobrado: 1000, reembolsado: 0, neto: 1000, participacionPct: 5.9 },
    ]);
    expect(res.body.resumen).toEqual({ operaciones: 3, cobrado: 18000, reembolsado: 1129, neto: 16871 });
    expect(res.body.ventasCredito).toEqual({ cantidad: 1, total: 10000 });

    const cajaDos = await get("medios-pago", { ...RANGO, cajaId: cajaB.id });
    expect(cajaDos.body.filas.map((f) => [f.metodoPago, f.neto])).toEqual([["tarjeta", 1000]]);
    expect(cajaDos.body.ventasCredito).toEqual({ cantidad: 0, total: 0 });
  });

  describe("inventario", () => {
    test("valoriza por bodega y detecta productos sin movimiento y bajo el mínimo", async () => {
      const res = await get("inventario");
      expect(res.status).toBe(200);
      expect(res.body.bodegas).toEqual([
        { bodegaId: principal.id, nombre: principal.nombre, principal: true, activo: true, productos: 3, unidades: 64, valor: 61000, sinCosto: 0, negativos: 0 },
        { bodegaId: sala.id, nombre: "Sala de ventas", principal: false, activo: true, productos: 1, unidades: 5, valor: 3000, sinCosto: 0, negativos: 0 },
      ]);
      expect(res.body.resumen).toEqual({ productos: 4, unidades: 69, valor: 64000, sinCosto: 0, negativos: 0 });

      expect(res.body.sinMovimiento).toMatchObject({ dias: 90, total: 2, valor: 31000, truncado: false });
      expect(res.body.sinMovimiento.filas.map((f) => [f.nombre, f.bodega, f.cantidad, f.valor, f.ultimoMovimiento === null]))
        .toEqual([["Libro", principal.nombre, 10, 30000, false], ["Antiguo", principal.nombre, 4, 1000, true]]);

      expect(res.body.bajoMinimo).toMatchObject({ total: 2, truncado: false });
      expect(res.body.bajoMinimo.filas.map((f) => [f.nombre, f.bodega, f.cantidad, f.minimo, f.faltante, f.costoReposicion]))
        .toEqual([["Café", principal.nombre, 50, 60, 10, 6000], ["Café", "Sala de ventas", 5, 5, 0, 0]]);
    });

    test("filtra por bodega, cambia los días sin movimiento y limita filas", async () => {
      const res = await get("inventario", { bodegaId: sala.id, diasSinMovimiento: 150 });
      expect(res.body.bodegas.map((b) => b.nombre)).toEqual(["Sala de ventas"]);
      expect(res.body.resumen.valor).toBe(3000);
      expect(res.body.sinMovimiento.total).toBe(0);
      expect(res.body.bajoMinimo.filas.map((f) => f.bodega)).toEqual(["Sala de ventas"]);

      const antiguos = await get("inventario", { diasSinMovimiento: 150, limite: 1 });
      expect(antiguos.body.sinMovimiento).toMatchObject({ total: 1, valor: 1000, truncado: false });
      const limitado = await get("inventario", { limite: 1 });
      expect(limitado.body.sinMovimiento).toMatchObject({ total: 2, truncado: true });
      expect(limitado.body.sinMovimiento.filas).toHaveLength(1);
    });
  });

  test("compras por proveedor: ordenado, recibido, devuelto y anuladas", async () => {
    const res = await get("compras", RANGO);
    expect(res.status).toBe(200);
    expect(res.body.filas).toEqual([
      {
        proveedorId: sur.id, nombre: "Distribuidora Sur", ordenes: 1, ordenado: 45000, anuladas: 1, recepciones: 1,
        unidadesRecibidas: 40, recibido: 18000, devoluciones: 1, unidadesDevueltas: 5, devuelto: 2250, neto: 15750,
      },
      {
        proveedorId: norte.id, nombre: "Editorial Norte", ordenes: 1, ordenado: 56000, anuladas: 0, recepciones: 0,
        unidadesRecibidas: 0, recibido: 0, devoluciones: 0, unidadesDevueltas: 0, devuelto: 0, neto: 0,
      },
    ]);
    expect(res.body.resumen).toMatchObject({ ordenes: 2, ordenado: 101000, recibido: 18000, devuelto: 2250, neto: 15750 });

    const sala_ = await get("compras", { ...RANGO, bodegaId: sala.id });
    expect(sala_.body.filas.map((f) => f.nombre)).toEqual(["Editorial Norte"]);
    const fuera = await get("compras", { desde: "2026-10-01", hasta: "2026-10-31" });
    expect(fuera.body.filas).toEqual([]);
  });
});
