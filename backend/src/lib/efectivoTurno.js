const { aCentavos } = require("./dinero");

async function efectivoDisponibleCentavos(db, turno) {
  const [{ neto }] = await db.$queryRaw`
    SELECT COALESCE(SUM(operaciones.monto), 0) AS neto FROM (
      SELECT p.monto FROM venta_pagos p JOIN ventas v ON v.id = p."ventaId"
      WHERE v."turnoCajaId" = ${turno.id} AND p."metodoPago" = 'efectivo'
      UNION ALL
      SELECT CASE WHEN m.tipo = 'ingreso' THEN m.monto ELSE -m.monto END
      FROM movimientos_caja m WHERE m."turnoCajaId" = ${turno.id}
      UNION ALL
      SELECT -d.total FROM devoluciones d
      WHERE d."turnoCajaId" = ${turno.id} AND d."metodoReembolso" = 'efectivo'
      UNION ALL
      SELECT -r.monto FROM reembolsos_devolucion r JOIN devoluciones d ON d.id = r."devolucionId"
      WHERE d."turnoCajaId" = ${turno.id} AND r."metodoPago" = 'efectivo'
    ) operaciones
  `;
  return aCentavos(turno.montoInicial) + aCentavos(neto);
}

module.exports = { efectivoDisponibleCentavos };
