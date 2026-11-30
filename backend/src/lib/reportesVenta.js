const { Prisma } = require("@prisma/client");
const prisma = require("./prisma");

const subtotalLineaSql = Prisma.sql`(i."precioUnitario" * i.cantidad - i.descuento)`;

async function agruparCobrosPorMetodo(desde, hasta) {
  const grupos = await prisma.$queryRaw`
    SELECT "metodoPago", SUM(monto) AS total, COUNT(*) AS cantidad
    FROM (
      SELECT p."metodoPago", p.monto FROM venta_pagos p JOIN ventas v ON v.id = p."ventaId"
      WHERE v.fecha BETWEEN (${desde} AT TIME ZONE 'UTC') AND (${hasta} AT TIME ZONE 'UTC')
        AND NOT v."esCortesia"
      UNION ALL
      SELECT c."metodoPago", i.monto FROM cobro_credito_items i JOIN cobros_credito c ON c.id = i."cobroId"
      WHERE c.fecha BETWEEN (${desde} AT TIME ZONE 'UTC') AND (${hasta} AT TIME ZONE 'UTC')
    ) pagos GROUP BY "metodoPago" ORDER BY total DESC, "metodoPago"
  `;
  return grupos.map((grupo) => ({ metodoPago: grupo.metodoPago, total: Number(grupo.total), cantidad: Number(grupo.cantidad) }));
}

async function agruparProductosVendidos(desde, hasta, limite) {
  const grupos = await prisma.$queryRaw`
    SELECT i."productoId", sum(i.cantidad) AS cantidad, sum(${subtotalLineaSql}) AS subtotal
    FROM venta_items i JOIN ventas v ON v.id = i."ventaId"
    WHERE v.fecha BETWEEN (${desde} AT TIME ZONE 'UTC') AND (${hasta} AT TIME ZONE 'UTC')
      AND NOT v."esCortesia"
    GROUP BY i."productoId"
    ORDER BY subtotal DESC, i."productoId"
    LIMIT ${limite}
  `;
  return grupos.map(({ productoId, cantidad, subtotal }) => ({ productoId, cantidad: Number(cantidad), subtotal: Number(subtotal) }));
}

module.exports = { agruparProductosVendidos, agruparCobrosPorMetodo, subtotalLineaSql };
