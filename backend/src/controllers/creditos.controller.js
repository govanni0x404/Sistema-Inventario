const { Prisma } = require("@prisma/client");
const { z } = require("zod");
const prisma = require("../lib/prisma");
const HttpError = require("../lib/HttpError");
const { aCentavos, montoEnCentavos, MAX_CENTAVOS } = require("../lib/dinero");
const { bloquearTurnoCompartido } = require("../lib/turnoLock");
const { buscarTurnoAbierto, verificarDuenoTurno } = require("../lib/turnoAbierto");
const { registrarAuditoria } = require("../lib/auditoria");
const METODOS_PAGO = require("../lib/metodosPago");
const { saldoCreditoPendienteCentavos } = require("../lib/creditoCliente");

const selectVenta = {
  id: true, fecha: true, total: true,
  devoluciones: { select: { total: true } },
  cobroCreditoItem: { select: { monto: true, cobro: { select: { fecha: true, metodoPago: true } } } },
};

function saldoCentavos(venta) {
  if (venta.cobroCreditoItem) return 0;
  return aCentavos(venta.total) - venta.devoluciones.reduce((suma, devolucion) => suma + aCentavos(devolucion.total), 0);
}

async function listar(req, res) {
  const ventas = await prisma.venta.findMany({
    where: { clienteId: req.params.clienteId, esFiado: true }, select: selectVenta,
    orderBy: [{ fecha: "desc" }, { id: "desc" }],
  });
  res.json(ventas.map((venta) => ({
    id: venta.id, fecha: venta.fecha, total: Number(venta.total), saldo: saldoCentavos(venta) / 100,
    pago: venta.cobroCreditoItem ? {
      monto: Number(venta.cobroCreditoItem.monto), ...venta.cobroCreditoItem.cobro,
    } : null,
  })));
}

async function resumen(req, res) {
  const clienteId = req.params.clienteId;
  const [cliente, pendiente] = await Promise.all([
    prisma.cliente.findUnique({ where: { id: clienteId }, select: { limiteCredito: true } }),
    saldoCreditoPendienteCentavos(prisma, clienteId),
  ]);
  if (!cliente) throw new HttpError(404, "Cliente no encontrado");
  const limite = aCentavos(cliente.limiteCredito);
  res.json({ limite: limite / 100, pendiente: pendiente / 100, disponible: Math.max(0, limite - pendiente) / 100 });
}

const cobroSchema = z.object({
  id: z.string().uuid().transform((id) => id.toLowerCase()),
  turnoCajaId: z.string().uuid(),
  metodoPago: z.enum(METODOS_PAGO),
  items: z.array(z.object({ ventaId: z.string().uuid(), saldo: montoEnCentavos.refine((saldo) => saldo > 0) }))
    .min(1).refine((items) => new Set(items.map((item) => item.ventaId)).size === items.length),
});

function respuesta(cobro) {
  return { id: cobro.id, total: cobro.items.reduce((suma, item) => suma + aCentavos(item.monto), 0) / 100 };
}

async function cobrar(req, res) {
  const entrada = cobroSchema.safeParse(req.body);
  if (!entrada.success) throw new HttpError(400, "Selecciona las ventas y un medio de pago válido");
  const { id, turnoCajaId, metodoPago, items } = entrada.data;
  const clienteId = req.params.clienteId;
  const usuarioId = req.user.id;
  const saldos = new Map(items.map((item) => [item.ventaId, item.saldo]));
  const ids = [...saldos.keys()].sort();

  const cobro = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(72100011, hashtext(${id}))::text`;
    const anterior = await tx.cobroCredito.findUnique({ where: { id }, include: { items: true } });
    if (anterior) {
      if (anterior.usuarioId !== usuarioId || anterior.clienteId !== clienteId || anterior.turnoCajaId !== turnoCajaId ||
        anterior.metodoPago !== metodoPago || anterior.items.length !== ids.length ||
        anterior.items.some((item) => saldos.get(item.ventaId) !== aCentavos(item.monto))) {
        throw new HttpError(409, "Este identificador ya corresponde a otro cobro");
      }
      return anterior;
    }

    await bloquearTurnoCompartido(tx);
    const turno = await buscarTurnoAbierto(tx, { turnoCajaId });
    if (!turno) throw new HttpError(409, "Abre un turno para cobrar créditos");
    await verificarDuenoTurno(turno, req.user);
    await tx.$queryRaw`SELECT id FROM ventas WHERE id IN (${Prisma.join(ids)}) ORDER BY id COLLATE "C" FOR NO KEY UPDATE`;
    const ventas = await tx.venta.findMany({ where: { id: { in: ids }, clienteId, esFiado: true }, select: selectVenta });
    const detalles = ventas.map((venta) => ({ ventaId: venta.id, saldo: saldoCentavos(venta) }));
    if (detalles.length !== ids.length || detalles.some(({ ventaId, saldo }) => saldo <= 0 || saldos.get(ventaId) !== saldo)) {
      throw new HttpError(409, "Los saldos cambiaron. Revisa las ventas pendientes y vuelve a seleccionarlas");
    }
    const total = detalles.reduce((suma, item) => suma + item.saldo, 0);
    if (total > MAX_CENTAVOS) throw new HttpError(400, "El cobro supera el máximo permitido. Selecciona menos ventas");
    const creado = await tx.cobroCredito.create({
      data: { id, clienteId, turnoCajaId, usuarioId, metodoPago,
        items: { create: detalles.map(({ ventaId, saldo }) => ({ ventaId, monto: saldo / 100 })) },
      }, include: { items: true },
    });
    if (metodoPago === "efectivo") {
      await tx.movimientoCaja.create({ data: {
        turnoCajaId, usuarioId, tipo: "ingreso", monto: total / 100, motivo: `Cobro de crédito ${id.slice(0, 8).toUpperCase()}`,
      } });
    }
    await registrarAuditoria(tx, { accion: "credito_cobrado", usuarioId, detalle: `${id} · ${total / 100} CLP · ${metodoPago}` });
    return creado;
  });
  res.status(201).json(respuesta(cobro));
}

module.exports = { listar, resumen, cobrar };
