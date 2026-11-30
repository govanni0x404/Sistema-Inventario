const prisma = require("../lib/prisma");
const METODOS_PAGO = require("../lib/metodosPago");
const { resolverRango, claveDia } = require("../lib/rangoFechas");
const HttpError = require("../lib/HttpError");
const { filtroFolio } = require("../lib/folioVenta");
const { agruparProductosVendidos, agruparCobrosPorMetodo, subtotalLineaSql } = require("../lib/reportesVenta");
const { subtotalLineaCentavos } = require("../lib/dinero");

const LIMITE_DETALLE = 1000;
const CLIENTE = { select: { nombre: true } };

// GET /api/consultas/productos-top?dias=|desde=&hasta=&limite=
async function productosTop(req, res) {
  const ahora = new Date();
  const { rangoInicio, rangoFin } = resolverRango(req.query, ahora);
  const limite = Math.min(100, Math.max(1, parseInt(req.query.limite, 10) || 20));

  const itemsRaw = await agruparProductosVendidos(rangoInicio, rangoFin, limite);

  const productos = await prisma.producto.findMany({
    where: { id: { in: itemsRaw.map((i) => i.productoId) } },
    select: { id: true, nombre: true, codigoBarras: true },
  });
  const productoPorId = new Map(productos.map((p) => [p.id, p]));

  res.json({
    rango: { desde: claveDia(rangoInicio), hasta: claveDia(rangoFin) },
    productos: itemsRaw.map((it) => ({
      productoId: it.productoId,
      nombre: productoPorId.get(it.productoId)?.nombre ?? "Producto eliminado",
      codigoBarras: productoPorId.get(it.productoId)?.codigoBarras ?? null,
      cantidad: it.cantidad,
      subtotal: it.subtotal,
    })),
  });
}

// GET /api/consultas/ventas-por-metodo?dias=|desde=&hasta=
async function ventasPorMetodo(req, res) {
  const ahora = new Date();
  const { rangoInicio, rangoFin } = resolverRango(req.query, ahora);

  res.json({
    rango: { desde: claveDia(rangoInicio), hasta: claveDia(rangoFin) },
    metodos: await agruparCobrosPorMetodo(rangoInicio, rangoFin),
  });
}

// GET /api/consultas/ventas-por-usuario?dias=|desde=&hasta=
async function ventasPorUsuario(req, res) {
  const ahora = new Date();
  const { rangoInicio, rangoFin } = resolverRango(req.query, ahora);

  const [ventasGrupos, cortesiasGrupos] = await Promise.all([
    prisma.venta.groupBy({
      by: ["usuarioId"],
      where: { fecha: { gte: rangoInicio, lte: rangoFin }, esCortesia: false },
      _sum: { total: true },
      _count: true,
    }),
    prisma.venta.groupBy({
      by: ["usuarioId"],
      where: { fecha: { gte: rangoInicio, lte: rangoFin }, esCortesia: true },
      _count: true,
    }),
  ]);

  const usuarioIds = [...new Set([...ventasGrupos, ...cortesiasGrupos].map((g) => g.usuarioId))];
  const usuarios = await prisma.usuario.findMany({ where: { id: { in: usuarioIds.filter(Boolean) } }, select: { id: true, nombre: true } });
  const usuarioPorId = new Map(usuarios.map((u) => [u.id, u]));
  const ventasPorUsuarioId = new Map(ventasGrupos.map((g) => [g.usuarioId, g]));
  const cortesiasPorUsuario = new Map(cortesiasGrupos.map((g) => [g.usuarioId, g._count]));

  const filas = usuarioIds
    .map((usuarioId) => {
      const ventas = ventasPorUsuarioId.get(usuarioId);
      return {
        usuarioId,
        nombre: usuarioPorId.get(usuarioId)?.nombre ?? "Sin usuario asignado",
        cantidadVentas: ventas?._count ?? 0,
        total: Number(ventas?._sum.total ?? 0),
        cantidadCortesias: cortesiasPorUsuario.get(usuarioId) ?? 0,
      };
    })
    .sort((a, b) => b.total - a.total);

  res.json({ rango: { desde: claveDia(rangoInicio), hasta: claveDia(rangoFin) }, usuarios: filas });
}

// GET /api/consultas/productos-margen?dias=|desde=&hasta=&limite=
// Margen de los tickets cobrados en el período, con descuentos y antes de reembolsos.
// Las ventas anteriores al registro del costo unitario usan el costo actual como estimación.
async function productosMargen(req, res) {
  const ahora = new Date();
  const { rangoInicio, rangoFin } = resolverRango(req.query, ahora);
  const limite = Math.min(50, Math.max(1, parseInt(req.query.limite, 10) || 15));

  // Reparte el importe cobrado en centavos usando los mismos pesos y orden que las devoluciones.
  const grupos = await prisma.$queryRaw`
    WITH pesos AS (
      SELECT i.id, i."ventaId", i."productoId", i.cantidad, i."costoUnitario",
             v.total * 100 AS "totalCentavos",
             CASE WHEN SUM(${subtotalLineaSql}) OVER (PARTITION BY i."ventaId") > 0
                  THEN ${subtotalLineaSql} * 100 ELSE i.cantidad END AS peso
      FROM venta_items i JOIN ventas v ON v.id = i."ventaId"
      WHERE v.fecha BETWEEN (${rangoInicio} AT TIME ZONE 'UTC') AND (${rangoFin} AT TIME ZONE 'UTC')
        AND NOT v."esCortesia"
    ), acumulados AS (
      SELECT *, SUM(peso) OVER (PARTITION BY "ventaId") AS "pesoTotal",
             SUM(peso) OVER (PARTITION BY "ventaId" ORDER BY "productoId", id ROWS UNBOUNDED PRECEDING) AS "pesoAcumulado"
      FROM pesos
    ), importes AS (
      SELECT *, COALESCE(
        div("totalCentavos" * "pesoAcumulado" + div("pesoTotal", 2), NULLIF("pesoTotal", 0)) -
        div("totalCentavos" * ("pesoAcumulado" - peso) + div("pesoTotal", 2), NULLIF("pesoTotal", 0)), 0
      ) / 100 AS ingreso
      FROM acumulados
    )
    SELECT p.id AS "productoId", p.nombre, p."codigoBarras", SUM(i.cantidad) AS cantidad,
           SUM(i.ingreso) AS ingreso,
           SUM(COALESCE(i."costoUnitario", p."precioCompra") * i.cantidad) AS costo,
           SUM(i.ingreso - COALESCE(i."costoUnitario", p."precioCompra") * i.cantidad) AS margen,
           BOOL_OR(i."costoUnitario" IS NULL) AS "costoEstimado"
    FROM importes i JOIN productos p ON p.id = i."productoId"
    GROUP BY p.id, p.nombre, p."codigoBarras"
    ORDER BY margen DESC, p.nombre, p.id
    LIMIT ${limite}
  `;

  const filas = grupos.map(({ cantidad, ingreso, costo, margen, ...producto }) => ({
    ...producto,
    cantidad: Number(cantidad),
    ingreso: Number(ingreso),
    costo: Number(costo),
    margen: Number(margen),
    margenPct: Number(ingreso) > 0 ? (Number(margen) / Number(ingreso)) * 100 : 0,
  }));

  res.json({ rango: { desde: claveDia(rangoInicio), hasta: claveDia(rangoFin) }, productos: filas });
}

async function detallePagos(req, res) {
  const { rangoInicio, rangoFin } = resolverRango(req.query, new Date());
  const { metodo, folio } = req.query;
  if (metodo !== undefined && !METODOS_PAGO.includes(metodo)) {
    throw new HttpError(400, "Selecciona una forma de pago válida.");
  }
  const fecha = { gte: rangoInicio, lte: rangoFin };
  const venta = { ...filtroFolio(folio), esCortesia: false };
  const datosVenta = { select: { fecha: true, cliente: CLIENTE } };
  const [pagos, creditos, reembolsos, reembolsosMixtos] = await Promise.all([
    prisma.ventaPago.findMany({
      where: { venta: { ...venta, fecha }, ...(metodo && { metodoPago: metodo }) },
      select: { id: true, ventaId: true, metodoPago: true, monto: true, venta: datosVenta },
      orderBy: [{ venta: { fecha: "desc" } }, { id: "desc" }],
      take: LIMITE_DETALLE + 1,
    }),
    prisma.cobroCreditoItem.findMany({
      where: { venta, cobro: { fecha, ...(metodo && { metodoPago: metodo }) } },
      select: { ventaId: true, monto: true, venta: datosVenta, cobro: { select: { fecha: true, metodoPago: true } } },
      orderBy: [{ cobro: { fecha: "desc" } }, { ventaId: "desc" }],
      take: LIMITE_DETALLE + 1,
    }),
    prisma.devolucion.findMany({
      where: { venta, fecha, total: { gt: 0 }, reembolsos: { none: {} }, OR: [{ venta: { esFiado: false } }, { metodoReembolso: { not: null } }],
        ...(metodo && { metodoReembolso: metodo }) },
      select: { id: true, ventaId: true, metodoReembolso: true, total: true, fecha: true, venta: datosVenta },
      orderBy: [{ fecha: "desc" }, { id: "desc" }],
      take: LIMITE_DETALLE + 1,
    }),
    prisma.reembolsoDevolucion.findMany({
      where: { devolucion: { venta, fecha }, ...(metodo && { metodoPago: metodo }) },
      select: { metodoPago: true, monto: true, devolucion: { select: { id: true, ventaId: true, fecha: true, venta: datosVenta } } },
      orderBy: [{ devolucion: { fecha: "desc" } }, { devolucionId: "desc" }, { metodoPago: "desc" }],
      take: LIMITE_DETALLE + 1,
    }),
  ]);
  const filas = [
    ...pagos.map((p) => ({
      id: p.id, ventaId: p.ventaId, fecha: p.venta.fecha, cliente: p.venta.cliente?.nombre ?? null,
      operacion: "cobro", metodoPago: p.metodoPago, monto: Number(p.monto),
    })),
    ...creditos.map((p) => ({
      id: `credito-${p.ventaId}`, ventaId: p.ventaId, fecha: p.cobro.fecha, cliente: p.venta.cliente?.nombre ?? null,
      operacion: "cobro", metodoPago: p.cobro.metodoPago, monto: Number(p.monto),
    })),
    ...reembolsos.map((d) => ({
      id: d.id, ventaId: d.ventaId, fecha: d.fecha, cliente: d.venta.cliente?.nombre ?? null,
      operacion: "reembolso", metodoPago: d.metodoReembolso, monto: -Number(d.total),
    })),
    ...reembolsosMixtos.map(({ metodoPago, monto, devolucion: d }) => ({
      id: `${d.id}-${metodoPago}`, ventaId: d.ventaId, fecha: d.fecha, cliente: d.venta.cliente?.nombre ?? null,
      operacion: "reembolso", metodoPago, monto: -Number(monto),
    })),
  ].sort((a, b) => b.fecha - a.fecha || b.id.localeCompare(a.id));

  res.json({ filas: filas.slice(0, LIMITE_DETALLE), truncado: filas.length > LIMITE_DETALLE });
}

async function detalleProductos(req, res) {
  const { rangoInicio, rangoFin } = resolverRango(req.query, new Date());
  const { producto, folio } = req.query;
  if (producto !== undefined && (typeof producto !== "string" || producto.length > 150)) {
    throw new HttpError(400, "La búsqueda de producto debe tener hasta 150 caracteres.");
  }
  const busqueda = producto?.trim();
  const coincide = { contains: busqueda, mode: "insensitive" };
  const items = await prisma.ventaItem.findMany({
    where: {
      venta: { ...filtroFolio(folio), fecha: { gte: rangoInicio, lte: rangoFin } },
      ...(busqueda && { producto: { OR: [{ nombre: coincide }, { codigoBarras: coincide }] } }),
    },
    select: {
      id: true, ventaId: true, cantidad: true, precioUnitario: true, descuento: true,
      producto: { select: { nombre: true, codigoBarras: true } },
      venta: { select: { fecha: true, esCortesia: true } },
      devolucionItems: { select: { cantidad: true } },
    },
    orderBy: [{ venta: { fecha: "desc" } }, { id: "desc" }],
    take: LIMITE_DETALLE + 1,
  });
  const filas = items.slice(0, LIMITE_DETALLE).map((it) => ({
    id: it.id, ventaId: it.ventaId, fecha: it.venta.fecha, esCortesia: it.venta.esCortesia,
    producto: it.producto.nombre, codigoBarras: it.producto.codigoBarras, cantidad: it.cantidad,
    cantidadDevuelta: it.devolucionItems.reduce((total, devolucion) => total + devolucion.cantidad, 0),
    subtotal: subtotalLineaCentavos(it) / 100,
  }));
  res.json({ filas, truncado: items.length > LIMITE_DETALLE });
}

module.exports = { productosTop, ventasPorMetodo, ventasPorUsuario, productosMargen, detallePagos, detalleProductos };
