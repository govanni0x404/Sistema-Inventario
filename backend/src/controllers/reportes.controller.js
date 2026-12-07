const { Prisma } = require("@prisma/client");
const { z } = require("zod");
const prisma = require("../lib/prisma");
const HttpError = require("../lib/HttpError");
const { resolverRango, claveDia } = require("../lib/rangoFechas");

// Reportes de gestión. Todo se agrega en SQL (nunca se cargan las filas completas en memoria)
// y los montos se entregan en pesos enteros.
//
// Criterios comunes:
// - Las ventas cuentan por la fecha del ticket y las devoluciones por la fecha en que se
//   registraron. Una anulación es una devolución total, así que se descuenta igual.
// - Las cortesías no son ingresos: se excluyen de montos y se informan como conteo aparte.
// - Los precios de venta incluyen IVA (19 %) en los productos gravados; el neto se obtiene
//   descontando el IVA de la parte gravada según el tipo de impuesto ACTUAL del producto.
// - El costo de una línea es el costo unitario registrado al vender (VentaItem.costoUnitario);
//   las ventas antiguas sin ese dato usan el costo actual del producto (marcadas "estimado").

const ZONA_HORARIA = "America/Santiago";
const ZONA = Prisma.raw(`'${ZONA_HORARIA}'`);
const LIMITE_FILAS = 1000;
const AGRUPACIONES = { dia: "day", semana: "week", mes: "month" };

const id = z.string().uuid();
const limite = (porDefecto, maximo) => z.coerce.number().int().min(1).max(maximo).default(porDefecto);

function validar(esquema, query) {
  const resultado = esquema.safeParse(query);
  if (!resultado.success) {
    const problema = resultado.error.issues[0];
    throw new HttpError(400, `Revisa el filtro "${problema.path.join(".")}": ${problema.message}`);
  }
  return resultado.data;
}

function rangoDe(query) {
  const { rangoInicio, rangoFin, dias } = resolverRango(query, new Date());
  return { inicio: rangoInicio, fin: rangoFin, rango: { desde: claveDia(rangoInicio), hasta: claveDia(rangoFin), dias } };
}

const pesos = (valor) => Math.round(Number(valor ?? 0));
const entero = (valor) => Number(valor ?? 0);
const porcentaje = (parte, total) => (total > 0 ? Math.round((parte / total) * 1000) / 10 : 0);

// Columna timestamp (UTC sin zona) → hora local del negocio.
const local = (columna) => Prisma.sql`((${Prisma.raw(columna)} AT TIME ZONE 'UTC') AT TIME ZONE ${ZONA})`;
const entre = (columna, inicio, fin) =>
  Prisma.sql`${Prisma.raw(columna)} BETWEEN (${inicio}::timestamptz AT TIME ZONE 'UTC') AND (${fin}::timestamptz AT TIME ZONE 'UTC')`;
const deCaja = (columnaTurno, cajaId) => cajaId
  ? Prisma.sql`AND ${Prisma.raw(columnaTurno)} IN (SELECT t.id FROM turnos_caja t WHERE t."cajaId" = ${cajaId})`
  : Prisma.empty;
// Una devolución pertenece a la caja del turno en que se registró o, si no lo tiene, a la de la venta.
const devolucionDeCaja = (cajaId) => cajaId
  ? Prisma.sql`AND COALESCE(d."turnoCajaId", v."turnoCajaId") IN (SELECT t.id FROM turnos_caja t WHERE t."cajaId" = ${cajaId})`
  : Prisma.empty;
const gravado = Prisma.sql`(p."tipoImpuesto" <> 'exento')`;

// ─── 1. Ventas por período ────────────────────────────────────────────────────────────────

const esquemaPeriodo = z.object({ agrupacion: z.enum(["dia", "semana", "mes"]).default("dia"), cajaId: id.optional() });

function filaPeriodo(f) {
  const bruto = pesos(f.bruto);
  const descuentos = pesos(f.descuentos);
  const devoluciones = pesos(f.devoluciones);
  const total = bruto - descuentos - devoluciones;
  const iva = pesos((Number(f.gravadoVentas ?? 0) - Number(f.gravadoDevoluciones ?? 0)) * 19 / 119);
  const cantidadVentas = entero(f.cantidadVentas);
  return {
    cantidadVentas,
    bruto,
    descuentos,
    devoluciones,
    neto: total - iva,
    iva,
    total,
    ticketPromedio: cantidadVentas > 0 ? pesos((bruto - descuentos) / cantidadVentas) : 0,
    cantidadDevoluciones: entero(f.cantidadDevoluciones),
    cortesias: entero(f.cortesias),
  };
}

// GET /api/reportes/ventas-periodo?dias=|desde=&hasta=&agrupacion=dia|semana|mes&cajaId=
async function ventasPeriodo(req, res) {
  const { agrupacion, cajaId } = validar(esquemaPeriodo, req.query);
  const { inicio, fin, rango } = rangoDe(req.query);
  const unidad = Prisma.raw(`'${AGRUPACIONES[agrupacion]}'`);
  const paso = Prisma.raw(`'1 ${AGRUPACIONES[agrupacion]}'`);

  const filas = await prisma.$queryRaw`
    WITH ventas_rango AS (
      SELECT v.id, v.fecha, v.total, v.descuento, v."esCortesia"
      FROM ventas v
      WHERE ${entre('v.fecha', inicio, fin)} ${deCaja('v."turnoCajaId"', cajaId)}
    ), lineas AS (
      SELECT i."ventaId",
             SUM(i."precioUnitario" * i.cantidad) AS bruto,
             SUM(i.descuento) AS descuento,
             SUM(i."precioUnitario" * i.cantidad - i.descuento) AS subtotal,
             SUM(CASE WHEN ${gravado} THEN i."precioUnitario" * i.cantidad - i.descuento ELSE 0 END) AS "subtotalGravado"
      FROM venta_items i
      JOIN ventas_rango v ON v.id = i."ventaId"
      JOIN productos p ON p.id = i."productoId"
      GROUP BY i."ventaId"
    ), por_venta AS (
      SELECT date_trunc(${unidad}, ${local('v.fecha')}) AS periodo,
             COUNT(*) FILTER (WHERE NOT v."esCortesia") AS "cantidadVentas",
             COUNT(*) FILTER (WHERE v."esCortesia") AS cortesias,
             COALESCE(SUM(COALESCE(l.bruto, v.total + v.descuento)) FILTER (WHERE NOT v."esCortesia"), 0) AS bruto,
             COALESCE(SUM(COALESCE(l.descuento, 0) + v.descuento) FILTER (WHERE NOT v."esCortesia"), 0) AS descuentos,
             COALESCE(SUM(CASE WHEN l.subtotal > 0 THEN v.total * l."subtotalGravado" / l.subtotal ELSE 0 END)
               FILTER (WHERE NOT v."esCortesia"), 0) AS "gravadoVentas"
      FROM ventas_rango v
      LEFT JOIN lineas l ON l."ventaId" = v.id
      GROUP BY 1
    ), devoluciones_gravadas AS (
      SELECT di."devolucionId", SUM(di.subtotal) AS gravado
      FROM devolucion_items di
      JOIN venta_items i ON i.id = di."ventaItemId"
      JOIN productos p ON p.id = i."productoId"
      WHERE ${gravado}
      GROUP BY di."devolucionId"
    ), por_devolucion AS (
      SELECT date_trunc(${unidad}, ${local('d.fecha')}) AS periodo,
             COUNT(*) FILTER (WHERE d.total > 0) AS "cantidadDevoluciones",
             SUM(d.total) AS devoluciones,
             SUM(COALESCE(g.gravado, 0)) AS "gravadoDevoluciones"
      FROM devoluciones d
      JOIN ventas v ON v.id = d."ventaId"
      LEFT JOIN devoluciones_gravadas g ON g."devolucionId" = d.id
      WHERE ${entre('d.fecha', inicio, fin)} AND NOT v."esCortesia" ${devolucionDeCaja(cajaId)}
      GROUP BY 1
    ), serie AS (
      SELECT generate_series(
        date_trunc(${unidad}, ${inicio}::timestamptz AT TIME ZONE ${ZONA}),
        date_trunc(${unidad}, ${fin}::timestamptz AT TIME ZONE ${ZONA}),
        ${paso}::interval
      ) AS periodo
    )
    SELECT to_char(s.periodo, 'YYYY-MM-DD') AS periodo,
           COALESCE(pv."cantidadVentas", 0) AS "cantidadVentas", COALESCE(pv.cortesias, 0) AS cortesias,
           COALESCE(pv.bruto, 0) AS bruto, COALESCE(pv.descuentos, 0) AS descuentos,
           COALESCE(pv."gravadoVentas", 0) AS "gravadoVentas",
           COALESCE(pd."cantidadDevoluciones", 0) AS "cantidadDevoluciones",
           COALESCE(pd.devoluciones, 0) AS devoluciones, COALESCE(pd."gravadoDevoluciones", 0) AS "gravadoDevoluciones"
    FROM serie s
    LEFT JOIN por_venta pv ON pv.periodo = s.periodo
    LEFT JOIN por_devolucion pd ON pd.periodo = s.periodo
    ORDER BY s.periodo
  `;

  const suma = (campo) => filas.reduce((total, fila) => total + Number(fila[campo] ?? 0), 0);
  const resumen = filaPeriodo(Object.fromEntries(
    ["cantidadVentas", "cortesias", "bruto", "descuentos", "gravadoVentas", "cantidadDevoluciones", "devoluciones", "gravadoDevoluciones"]
      .map((campo) => [campo, suma(campo)]),
  ));
  res.json({
    rango,
    agrupacion,
    zonaHoraria: ZONA_HORARIA,
    filas: filas.map((fila) => ({ periodo: fila.periodo, ...filaPeriodo(fila) })),
    resumen,
  });
}

// ─── 2 y 3a. Ventas y utilidad por producto / categoría ──────────────────────────────────

// Une las líneas vendidas (con el total del ticket prorrateado según el subtotal de cada línea,
// para que el descuento del ticket quede repartido) y las líneas devueltas en el período (en
// negativo). Devuelve el CTE "movimientos" con una fila por línea.
function movimientosProductos(inicio, fin, cajaId) {
  return Prisma.sql`
    WITH vendidas AS (
      SELECT i."productoId", i.cantidad,
             COALESCE(i."costoUnitario", p."precioCompra") AS "costoUnitario",
             i."costoUnitario" IS NULL AS estimado,
             ${gravado} AS gravado,
             CASE WHEN SUM(i."precioUnitario" * i.cantidad - i.descuento) OVER w > 0
                  THEN v.total * (i."precioUnitario" * i.cantidad - i.descuento) / SUM(i."precioUnitario" * i.cantidad - i.descuento) OVER w
                  ELSE 0 END AS importe
      FROM venta_items i
      JOIN ventas v ON v.id = i."ventaId"
      JOIN productos p ON p.id = i."productoId"
      WHERE ${entre('v.fecha', inicio, fin)} AND NOT v."esCortesia" ${deCaja('v."turnoCajaId"', cajaId)}
      WINDOW w AS (PARTITION BY i."ventaId")
    ), devueltas AS (
      SELECT i."productoId", di.cantidad, di.subtotal AS importe,
             COALESCE(i."costoUnitario", p."precioCompra") AS "costoUnitario",
             i."costoUnitario" IS NULL AS estimado,
             ${gravado} AS gravado
      FROM devolucion_items di
      JOIN devoluciones d ON d.id = di."devolucionId"
      JOIN ventas v ON v.id = d."ventaId"
      JOIN venta_items i ON i.id = di."ventaItemId"
      JOIN productos p ON p.id = i."productoId"
      WHERE ${entre('d.fecha', inicio, fin)} AND NOT v."esCortesia" ${devolucionDeCaja(cajaId)}
    ), movimientos AS (
      SELECT "productoId", cantidad AS vendidas, 0 AS devueltas, importe, "costoUnitario" * cantidad AS costo, gravado, estimado FROM vendidas
      UNION ALL
      SELECT "productoId", 0, cantidad, -importe, -"costoUnitario" * cantidad, gravado, estimado FROM devueltas
    ), por_producto AS (
      SELECT "productoId",
             SUM(vendidas) AS "unidadesVendidas", SUM(devueltas) AS "unidadesDevueltas",
             SUM(importe) AS "ventaTotal",
             SUM(CASE WHEN gravado THEN importe * 100 / 119 ELSE importe END) AS "ventaNeta",
             SUM(costo) AS costo,
             BOOL_OR(estimado) AS "costoEstimado"
      FROM movimientos
      GROUP BY "productoId"
    )
  `;
}

function metricasVenta(f) {
  const ventaTotal = pesos(f.ventaTotal);
  const ventaNeta = pesos(f.ventaNeta);
  const costo = pesos(f.costo);
  const utilidad = ventaNeta - costo;
  const unidadesVendidas = entero(f.unidadesVendidas);
  const unidadesDevueltas = entero(f.unidadesDevueltas);
  return {
    unidadesVendidas,
    unidadesDevueltas,
    unidades: unidadesVendidas - unidadesDevueltas,
    ventaTotal,
    ventaNeta,
    iva: ventaTotal - ventaNeta,
    costo,
    utilidad,
    margenPct: porcentaje(utilidad, ventaNeta),
    costoEstimado: Boolean(f.costoEstimado),
  };
}

const ORDEN_PRODUCTOS = {
  utilidad: Prisma.sql`(a."ventaNeta" - a.costo) DESC`,
  venta: Prisma.sql`a."ventaTotal" DESC`,
  unidades: Prisma.sql`(a."unidadesVendidas" - a."unidadesDevueltas") DESC`,
  margen: Prisma.sql`CASE WHEN a."ventaNeta" > 0 THEN (a."ventaNeta" - a.costo) / a."ventaNeta" ELSE NULL END DESC NULLS LAST`,
};

const esquemaProductos = z.object({
  cajaId: id.optional(),
  categoriaId: z.union([id, z.literal("sin-categoria")]).optional(),
  orden: z.enum(["utilidad", "venta", "unidades", "margen"]).default("venta"),
  limite: limite(500, LIMITE_FILAS),
});

// GET /api/reportes/productos?dias=|desde=&hasta=&cajaId=&categoriaId=&orden=&limite=
async function productos(req, res) {
  const { cajaId, categoriaId, orden, limite: tope } = validar(esquemaProductos, req.query);
  const { inicio, fin, rango } = rangoDe(req.query);
  const base = movimientosProductos(inicio, fin, cajaId);
  const filtroCategoria = categoriaId === "sin-categoria"
    ? Prisma.sql`WHERE p."categoriaId" IS NULL`
    : categoriaId ? Prisma.sql`WHERE p."categoriaId" = ${categoriaId}` : Prisma.empty;

  const [filas, [totales]] = await prisma.$transaction([
    prisma.$queryRaw`
      ${base}
      SELECT a.*, p.nombre, p.sku, p."codigoBarras", c.nombre AS categoria, p."precioCompra" AS "costoActual"
      FROM por_producto a
      JOIN productos p ON p.id = a."productoId"
      LEFT JOIN categorias c ON c.id = p."categoriaId"
      ${filtroCategoria}
      ORDER BY ${ORDEN_PRODUCTOS[orden]}, p.nombre, p.id
      LIMIT ${tope + 1}
    `,
    prisma.$queryRaw`
      ${base}
      SELECT COUNT(*) AS productos, SUM(a."unidadesVendidas") AS "unidadesVendidas", SUM(a."unidadesDevueltas") AS "unidadesDevueltas",
             SUM(a."ventaTotal") AS "ventaTotal", SUM(a."ventaNeta") AS "ventaNeta", SUM(a.costo) AS costo,
             BOOL_OR(a."costoEstimado") AS "costoEstimado"
      FROM por_producto a JOIN productos p ON p.id = a."productoId"
      ${filtroCategoria}
    `,
  ], { isolationLevel: "RepeatableRead" });

  res.json({
    rango,
    orden,
    filas: filas.slice(0, tope).map((f) => ({
      productoId: f.productoId,
      nombre: f.nombre,
      sku: f.sku,
      codigoBarras: f.codigoBarras,
      categoria: f.categoria,
      ...metricasVenta(f),
    })),
    truncado: filas.length > tope,
    resumen: { productos: entero(totales.productos), ...metricasVenta(totales) },
  });
}

const esquemaCaja = z.object({ cajaId: id.optional() });

// GET /api/reportes/categorias?dias=|desde=&hasta=&cajaId=
async function categorias(req, res) {
  const { cajaId } = validar(esquemaCaja, req.query);
  const { inicio, fin, rango } = rangoDe(req.query);
  const filas = await prisma.$queryRaw`
    ${movimientosProductos(inicio, fin, cajaId)}
    SELECT p."categoriaId", c.nombre AS categoria, COUNT(*) AS productos,
           SUM(a."unidadesVendidas") AS "unidadesVendidas", SUM(a."unidadesDevueltas") AS "unidadesDevueltas",
           SUM(a."ventaTotal") AS "ventaTotal", SUM(a."ventaNeta") AS "ventaNeta", SUM(a.costo) AS costo,
           BOOL_OR(a."costoEstimado") AS "costoEstimado"
    FROM por_producto a
    JOIN productos p ON p.id = a."productoId"
    LEFT JOIN categorias c ON c.id = p."categoriaId"
    GROUP BY p."categoriaId", c.nombre
    ORDER BY SUM(a."ventaTotal") DESC, c.nombre NULLS LAST
    LIMIT ${LIMITE_FILAS}
  `;
  const suma = (campo) => filas.reduce((total, fila) => total + Number(fila[campo] ?? 0), 0);
  res.json({
    rango,
    filas: filas.map((f) => ({
      categoriaId: f.categoriaId,
      categoria: f.categoria ?? "Sin categoría",
      productos: entero(f.productos),
      ...metricasVenta(f),
    })),
    resumen: metricasVenta({
      ...Object.fromEntries(["unidadesVendidas", "unidadesDevueltas", "ventaTotal", "ventaNeta", "costo"].map((c) => [c, suma(c)])),
      costoEstimado: filas.some((f) => f.costoEstimado),
    }),
  });
}

// ─── 3b. Ventas por vendedor / cajero ─────────────────────────────────────────────────────

// GET /api/reportes/vendedores?dias=|desde=&hasta=&cajaId=
async function vendedores(req, res) {
  const { cajaId } = validar(esquemaCaja, req.query);
  const { inicio, fin, rango } = rangoDe(req.query);
  const filas = await prisma.$queryRaw`
    WITH por_venta AS (
      SELECT v."usuarioId",
             COUNT(*) FILTER (WHERE NOT v."esCortesia") AS "cantidadVentas",
             COUNT(*) FILTER (WHERE v."esCortesia") AS cortesias,
             COALESCE(SUM(v.total) FILTER (WHERE NOT v."esCortesia"), 0) AS ventas,
             COALESCE(SUM(v.descuento + COALESCE(l.descuento, 0)) FILTER (WHERE NOT v."esCortesia"), 0) AS descuentos
      FROM ventas v
      LEFT JOIN LATERAL (SELECT SUM(i.descuento) AS descuento FROM venta_items i WHERE i."ventaId" = v.id) l ON true
      WHERE ${entre('v.fecha', inicio, fin)} ${deCaja('v."turnoCajaId"', cajaId)}
      GROUP BY v."usuarioId"
    ), por_devolucion AS (
      SELECT v."usuarioId", SUM(d.total) AS devoluciones
      FROM devoluciones d JOIN ventas v ON v.id = d."ventaId"
      WHERE ${entre('d.fecha', inicio, fin)} AND NOT v."esCortesia" ${devolucionDeCaja(cajaId)}
      GROUP BY v."usuarioId"
    ), claves AS (
      SELECT "usuarioId" FROM por_venta UNION SELECT "usuarioId" FROM por_devolucion
    )
    SELECT k."usuarioId", u.nombre,
           COALESCE(pv."cantidadVentas", 0) AS "cantidadVentas", COALESCE(pv.cortesias, 0) AS cortesias,
           COALESCE(pv.ventas, 0) AS ventas, COALESCE(pv.descuentos, 0) AS descuentos,
           COALESCE(pd.devoluciones, 0) AS devoluciones
    FROM claves k
    LEFT JOIN usuarios u ON u.id = k."usuarioId"
    LEFT JOIN por_venta pv ON pv."usuarioId" IS NOT DISTINCT FROM k."usuarioId"
    LEFT JOIN por_devolucion pd ON pd."usuarioId" IS NOT DISTINCT FROM k."usuarioId"
    ORDER BY COALESCE(pv.ventas, 0) - COALESCE(pd.devoluciones, 0) DESC, u.nombre NULLS LAST
    LIMIT ${LIMITE_FILAS}
  `;
  const convertir = (f) => {
    const cantidadVentas = entero(f.cantidadVentas);
    const ventas = pesos(f.ventas);
    const devoluciones = pesos(f.devoluciones);
    return {
      cantidadVentas,
      ventas,
      descuentos: pesos(f.descuentos),
      devoluciones,
      neto: ventas - devoluciones,
      ticketPromedio: cantidadVentas > 0 ? pesos(ventas / cantidadVentas) : 0,
      cortesias: entero(f.cortesias),
    };
  };
  const convertidas = filas.map((f) => ({ usuarioId: f.usuarioId, nombre: f.nombre ?? "Sin usuario asignado", ...convertir(f) }));
  const suma = (campo) => filas.reduce((total, fila) => total + Number(fila[campo] ?? 0), 0);
  res.json({
    rango,
    filas: convertidas,
    resumen: convertir(Object.fromEntries(["cantidadVentas", "cortesias", "ventas", "descuentos", "devoluciones"].map((c) => [c, suma(c)]))),
  });
}

// ─── 3c. Ventas por medio de pago ─────────────────────────────────────────────────────────

// GET /api/reportes/medios-pago?dias=|desde=&hasta=&cajaId=
// Lo cobrado por cada medio en el período (pagos de tickets y cobros de créditos) menos lo
// reembolsado por ese medio. Las ventas a crédito se informan aparte: se cobran después.
async function mediosPago(req, res) {
  const { cajaId } = validar(esquemaCaja, req.query);
  const { inicio, fin, rango } = rangoDe(req.query);
  const [filas, [credito]] = await prisma.$transaction([
    prisma.$queryRaw`
      SELECT "metodoPago", SUM(cobrado) AS cobrado, SUM(operaciones) AS operaciones, SUM(reembolsado) AS reembolsado
      FROM (
        SELECT p."metodoPago", p.monto AS cobrado, 1 AS operaciones, 0 AS reembolsado
        FROM venta_pagos p JOIN ventas v ON v.id = p."ventaId"
        WHERE ${entre('v.fecha', inicio, fin)} AND NOT v."esCortesia" ${deCaja('v."turnoCajaId"', cajaId)}
        UNION ALL
        SELECT c."metodoPago", i.monto, 1, 0
        FROM cobro_credito_items i JOIN cobros_credito c ON c.id = i."cobroId"
        WHERE ${entre('c.fecha', inicio, fin)} ${deCaja('c."turnoCajaId"', cajaId)}
        UNION ALL
        SELECT d."metodoReembolso", 0, 0, d.total
        FROM devoluciones d JOIN ventas v ON v.id = d."ventaId"
        WHERE ${entre('d.fecha', inicio, fin)} AND d."metodoReembolso" IS NOT NULL AND NOT v."esCortesia" ${devolucionDeCaja(cajaId)}
        UNION ALL
        SELECT r."metodoPago", 0, 0, r.monto
        FROM reembolsos_devolucion r JOIN devoluciones d ON d.id = r."devolucionId" JOIN ventas v ON v.id = d."ventaId"
        WHERE ${entre('d.fecha', inicio, fin)} AND NOT v."esCortesia" ${devolucionDeCaja(cajaId)}
      ) movimientos
      GROUP BY "metodoPago"
      ORDER BY SUM(cobrado) - SUM(reembolsado) DESC, "metodoPago"
    `,
    prisma.$queryRaw`
      SELECT COUNT(*) AS cantidad, COALESCE(SUM(v.total), 0) AS total
      FROM ventas v
      WHERE ${entre('v.fecha', inicio, fin)} AND v."esFiado" AND NOT v."esCortesia" ${deCaja('v."turnoCajaId"', cajaId)}
    `,
  ], { isolationLevel: "RepeatableRead" });

  const convertidas = filas.map((f) => {
    const cobrado = pesos(f.cobrado);
    const reembolsado = pesos(f.reembolsado);
    return { metodoPago: f.metodoPago, operaciones: entero(f.operaciones), cobrado, reembolsado, neto: cobrado - reembolsado };
  });
  const neto = convertidas.reduce((total, fila) => total + fila.neto, 0);
  res.json({
    rango,
    filas: convertidas.map((fila) => ({ ...fila, participacionPct: porcentaje(fila.neto, neto) })),
    resumen: {
      operaciones: convertidas.reduce((total, fila) => total + fila.operaciones, 0),
      cobrado: convertidas.reduce((total, fila) => total + fila.cobrado, 0),
      reembolsado: convertidas.reduce((total, fila) => total + fila.reembolsado, 0),
      neto,
    },
    ventasCredito: { cantidad: entero(credito.cantidad), total: pesos(credito.total) },
  });
}

// ─── 4. Inventario valorizado, sin movimiento y bajo mínimo ──────────────────────────────

const esquemaInventario = z.object({
  bodegaId: id.optional(),
  diasSinMovimiento: limite(90, 3650),
  limite: limite(200, LIMITE_FILAS),
});

// GET /api/reportes/inventario?bodegaId=&diasSinMovimiento=90&limite=200
// Foto actual de las existencias (no depende del rango de fechas). Valoriza con el costo
// actual del producto (Producto.precioCompra): no hay historial de costo promedio.
async function inventario(req, res) {
  const { bodegaId, diasSinMovimiento, limite: tope } = validar(esquemaInventario, req.query);
  const deBodega = bodegaId ? Prisma.sql`AND s."bodegaId" = ${bodegaId}` : Prisma.empty;
  const corte = new Date(Date.now() - diasSinMovimiento * 86_400_000);

  const sinMovimientoBase = Prisma.sql`
    WITH candidatos AS (
      SELECT s."bodegaId", b.nombre AS bodega, s."productoId", p.nombre, p.sku, p."codigoBarras", s.cantidad,
             p."precioCompra" AS "costoUnitario", s.cantidad * p."precioCompra" AS valor, p."creadoEn",
             (SELECT MAX(m.fecha) FROM movimientos_stock m
               WHERE m."productoId" = s."productoId" AND (m."bodegaId" = s."bodegaId" OR m."bodegaId" IS NULL)) AS "ultimoMovimiento"
      FROM stock_bodega s
      JOIN productos p ON p.id = s."productoId"
      JOIN bodegas b ON b.id = s."bodegaId"
      WHERE s.cantidad > 0 AND p.inventariable ${deBodega}
    ), sin_movimiento AS (
      SELECT * FROM candidatos
      WHERE COALESCE("ultimoMovimiento", "creadoEn") < (${corte}::timestamptz AT TIME ZONE 'UTC')
    )
  `;
  const bajoMinimoBase = Prisma.sql`
    WITH niveles AS (
      SELECT s."bodegaId", b.nombre AS bodega, s."productoId", p.nombre, p.sku, p."codigoBarras", s.cantidad,
             COALESCE(s."stockMinimo", CASE WHEN b.principal THEN p."stockMinimo" ELSE 0 END) AS minimo,
             p."precioCompra" AS "costoUnitario"
      FROM stock_bodega s
      JOIN productos p ON p.id = s."productoId"
      JOIN bodegas b ON b.id = s."bodegaId"
      WHERE p.activo AND p.inventariable AND b.activo ${deBodega}
    ), bajo_minimo AS (
      SELECT * FROM niveles WHERE minimo > 0 AND cantidad <= minimo
    )
  `;

  const [bodegas, sinMovimiento, [sinMovimientoTotal], bajoMinimo, [bajoMinimoTotal]] = await prisma.$transaction([
    prisma.$queryRaw`
      SELECT b.id AS "bodegaId", b.nombre, b.principal, b.activo,
             COUNT(*) FILTER (WHERE s.cantidad <> 0) AS productos,
             COALESCE(SUM(s.cantidad), 0) AS unidades,
             COALESCE(SUM(s.cantidad * p."precioCompra"), 0) AS valor,
             COUNT(*) FILTER (WHERE s.cantidad > 0 AND p."precioCompra" = 0) AS "sinCosto",
             COUNT(*) FILTER (WHERE s.cantidad < 0) AS negativos
      FROM bodegas b
      LEFT JOIN stock_bodega s ON s."bodegaId" = b.id
      LEFT JOIN productos p ON p.id = s."productoId" AND p.inventariable
      WHERE (p.id IS NOT NULL OR s.id IS NULL) ${bodegaId ? Prisma.sql`AND b.id = ${bodegaId}` : Prisma.empty}
      GROUP BY b.id, b.nombre, b.principal, b.activo
      ORDER BY b.principal DESC, b.nombre
    `,
    prisma.$queryRaw`
      ${sinMovimientoBase}
      SELECT * FROM sin_movimiento ORDER BY valor DESC, nombre, bodega LIMIT ${tope}
    `,
    prisma.$queryRaw`${sinMovimientoBase} SELECT COUNT(*) AS cantidad, COALESCE(SUM(valor), 0) AS valor FROM sin_movimiento`,
    prisma.$queryRaw`
      ${bajoMinimoBase}
      SELECT * FROM bajo_minimo ORDER BY (minimo - cantidad) DESC, nombre, bodega LIMIT ${tope}
    `,
    prisma.$queryRaw`${bajoMinimoBase} SELECT COUNT(*) AS cantidad FROM bajo_minimo`,
  ], { isolationLevel: "RepeatableRead" });

  const filasBodega = bodegas.map((b) => ({
    bodegaId: b.bodegaId,
    nombre: b.nombre,
    principal: b.principal,
    activo: b.activo,
    productos: entero(b.productos),
    unidades: entero(b.unidades),
    valor: pesos(b.valor),
    sinCosto: entero(b.sinCosto),
    negativos: entero(b.negativos),
  }));
  const suma = (campo) => filasBodega.reduce((total, fila) => total + fila[campo], 0);

  res.json({
    generadoEn: new Date().toISOString(),
    bodegas: filasBodega,
    resumen: { productos: suma("productos"), unidades: suma("unidades"), valor: suma("valor"), sinCosto: suma("sinCosto"), negativos: suma("negativos") },
    sinMovimiento: {
      dias: diasSinMovimiento,
      total: entero(sinMovimientoTotal.cantidad),
      valor: pesos(sinMovimientoTotal.valor),
      truncado: entero(sinMovimientoTotal.cantidad) > sinMovimiento.length,
      filas: sinMovimiento.map((f) => ({
        bodegaId: f.bodegaId, bodega: f.bodega, productoId: f.productoId, nombre: f.nombre, sku: f.sku, codigoBarras: f.codigoBarras,
        cantidad: f.cantidad, costoUnitario: pesos(f.costoUnitario), valor: pesos(f.valor),
        ultimoMovimiento: f.ultimoMovimiento ? f.ultimoMovimiento.toISOString() : null,
      })),
    },
    bajoMinimo: {
      total: entero(bajoMinimoTotal.cantidad),
      truncado: entero(bajoMinimoTotal.cantidad) > bajoMinimo.length,
      filas: bajoMinimo.map((f) => ({
        bodegaId: f.bodegaId, bodega: f.bodega, productoId: f.productoId, nombre: f.nombre, sku: f.sku, codigoBarras: f.codigoBarras,
        cantidad: f.cantidad, minimo: entero(f.minimo), faltante: entero(f.minimo) - f.cantidad,
        costoReposicion: pesos((entero(f.minimo) - f.cantidad) * Number(f.costoUnitario)),
      })),
    },
  });
}

// ─── 5. Compras por proveedor ─────────────────────────────────────────────────────────────

const esquemaCompras = z.object({ bodegaId: id.optional(), proveedorId: id.optional() });

// GET /api/reportes/compras?dias=|desde=&hasta=&bodegaId=&proveedorId=
// "Ordenado": órdenes creadas en el período que no están en borrador ni anuladas.
// "Recibido"/"Devuelto": recepciones y devoluciones registradas en el período, valorizadas al
// costo unitario de la orden.
async function compras(req, res) {
  const { bodegaId, proveedorId } = validar(esquemaCompras, req.query);
  const { inicio, fin, rango } = rangoDe(req.query);
  const filtros = Prisma.sql`
    ${bodegaId ? Prisma.sql`AND o."bodegaId" = ${bodegaId}` : Prisma.empty}
    ${proveedorId ? Prisma.sql`AND o."proveedorId" = ${proveedorId}` : Prisma.empty}
  `;
  const filas = await prisma.$queryRaw`
    WITH operaciones AS (
      SELECT o."proveedorId", op.id, op."recepcionId" IS NULL AS recepcion,
             SUM(oi.cantidad) AS unidades, SUM(oi.cantidad * it."costoUnitario") AS monto
      FROM operaciones_compra op
      JOIN ordenes_compra o ON o.id = op."ordenId"
      JOIN operacion_compra_items oi ON oi."operacionId" = op.id
      JOIN orden_compra_items it ON it.id = oi."itemId"
      WHERE ${entre('op.fecha', inicio, fin)} ${filtros}
      GROUP BY o."proveedorId", op.id, op."recepcionId"
    ), movimiento AS (
      SELECT "proveedorId",
             COUNT(*) FILTER (WHERE recepcion) AS recepciones,
             COALESCE(SUM(unidades) FILTER (WHERE recepcion), 0) AS "unidadesRecibidas",
             COALESCE(SUM(monto) FILTER (WHERE recepcion), 0) AS recibido,
             COUNT(*) FILTER (WHERE NOT recepcion) AS devoluciones,
             COALESCE(SUM(unidades) FILTER (WHERE NOT recepcion), 0) AS "unidadesDevueltas",
             COALESCE(SUM(monto) FILTER (WHERE NOT recepcion), 0) AS devuelto
      FROM operaciones GROUP BY "proveedorId"
    ), totales_orden AS (
      SELECT o.id, o."proveedorId", o.estado, COALESCE(SUM(it.cantidad * it."costoUnitario"), 0) AS monto
      FROM ordenes_compra o
      LEFT JOIN orden_compra_items it ON it."ordenId" = o.id
      WHERE ${entre('o."creadoEn"', inicio, fin)} AND o.estado <> 'borrador' ${filtros}
      GROUP BY o.id, o."proveedorId", o.estado
    ), ordenes AS (
      SELECT "proveedorId",
             COUNT(*) FILTER (WHERE estado <> 'anulada') AS ordenes,
             COALESCE(SUM(monto) FILTER (WHERE estado <> 'anulada'), 0) AS ordenado,
             COUNT(*) FILTER (WHERE estado = 'anulada') AS anuladas
      FROM totales_orden GROUP BY "proveedorId"
    ), claves AS (
      SELECT "proveedorId" FROM movimiento UNION SELECT "proveedorId" FROM ordenes
    )
    SELECT k."proveedorId", pr.nombre,
           COALESCE(od.ordenes, 0) AS ordenes, COALESCE(od.ordenado, 0) AS ordenado, COALESCE(od.anuladas, 0) AS anuladas,
           COALESCE(m.recepciones, 0) AS recepciones, COALESCE(m."unidadesRecibidas", 0) AS "unidadesRecibidas",
           COALESCE(m.recibido, 0) AS recibido, COALESCE(m.devoluciones, 0) AS devoluciones,
           COALESCE(m."unidadesDevueltas", 0) AS "unidadesDevueltas", COALESCE(m.devuelto, 0) AS devuelto
    FROM claves k
    JOIN proveedores pr ON pr.id = k."proveedorId"
    LEFT JOIN movimiento m ON m."proveedorId" = k."proveedorId"
    LEFT JOIN ordenes od ON od."proveedorId" = k."proveedorId"
    ORDER BY COALESCE(m.recibido, 0) - COALESCE(m.devuelto, 0) DESC, COALESCE(od.ordenado, 0) DESC, pr.nombre
    LIMIT ${LIMITE_FILAS}
  `;
  const convertidas = filas.map((f) => {
    const recibido = pesos(f.recibido);
    const devuelto = pesos(f.devuelto);
    return {
      proveedorId: f.proveedorId,
      nombre: f.nombre,
      ordenes: entero(f.ordenes),
      ordenado: pesos(f.ordenado),
      anuladas: entero(f.anuladas),
      recepciones: entero(f.recepciones),
      unidadesRecibidas: entero(f.unidadesRecibidas),
      recibido,
      devoluciones: entero(f.devoluciones),
      unidadesDevueltas: entero(f.unidadesDevueltas),
      devuelto,
      neto: recibido - devuelto,
    };
  });
  const suma = (campo) => convertidas.reduce((total, fila) => total + fila[campo], 0);
  res.json({
    rango,
    filas: convertidas,
    resumen: Object.fromEntries(
      ["ordenes", "ordenado", "anuladas", "recepciones", "unidadesRecibidas", "recibido", "devoluciones", "unidadesDevueltas", "devuelto", "neto"]
        .map((campo) => [campo, suma(campo)]),
    ),
  });
}

// GET /api/reportes/filtros — catálogos para los selectores de la página de reportes.
async function filtros(req, res) {
  const [cajas, bodegas, categoriasLista, proveedores] = await prisma.$transaction([
    prisma.caja.findMany({ select: { id: true, nombre: true, activa: true }, orderBy: [{ principal: "desc" }, { nombre: "asc" }], take: 200 }),
    prisma.bodega.findMany({ select: { id: true, nombre: true, activo: true }, orderBy: [{ principal: "desc" }, { nombre: "asc" }], take: 200 }),
    prisma.categoria.findMany({ select: { id: true, nombre: true, activo: true }, orderBy: { nombre: "asc" }, take: 500 }),
    prisma.proveedor.findMany({ select: { id: true, nombre: true }, orderBy: { nombre: "asc" }, take: 500 }),
  ]);
  res.json({ cajas, bodegas, categorias: categoriasLista, proveedores });
}

module.exports = { ventasPeriodo, productos, categorias, vendedores, mediosPago, inventario, compras, filtros };
