const { aCentavos } = require("./dinero");

async function saldoCreditoPendienteCentavos(db, clienteId) {
  const [resultado] = await db.$queryRaw`
    SELECT COALESCE(SUM(v.total - COALESCE(d.devuelto, 0)), 0) AS pendiente
    FROM ventas v
    LEFT JOIN LATERAL (SELECT SUM(total) AS devuelto FROM devoluciones WHERE "ventaId" = v.id) d ON TRUE
    WHERE v."clienteId" = ${clienteId} AND v."esFiado"
      AND NOT EXISTS (SELECT 1 FROM cobro_credito_items i WHERE i."ventaId" = v.id)
  `;
  return aCentavos(resultado.pendiente);
}

module.exports = { saldoCreditoPendienteCentavos };
