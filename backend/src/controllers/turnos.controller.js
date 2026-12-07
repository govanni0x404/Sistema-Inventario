const { z } = require("zod");
const prisma = require("../lib/prisma");
const HttpError = require("../lib/HttpError");
const { bloquearTurnoExclusivo } = require("../lib/turnoLock");
const { fechaDeQuery } = require("../lib/rangoFechas");
const { aCentavos, montoEnCentavos } = require("../lib/dinero");
const { buscarTurnoAbierto, verificarDuenoTurno } = require("../lib/turnoAbierto");
const { registrarAuditoria } = require("../lib/auditoria");
const { efectivoDisponibleCentavos } = require("../lib/efectivoTurno");

const FONDO_MAXIMO_CENTAVOS = 10_000_000 * 100;

function validarFondoMaximo(centavos) {
  if (centavos > FONDO_MAXIMO_CENTAVOS) throw new HttpError(400, "El fondo no puede superar $10.000.000");
}

const INCLUDE = {
  caja: { select: { id: true, nombre: true } },
  tipoTurno: { select: { id: true, nombre: true } },
  usuarioApertura: { select: { id: true, nombre: true } },
  usuarioCierre: { select: { id: true, nombre: true } },
};

function serialize(t) {
  return {
    ...t,
    estado: t.fechaCierre ? "cerrado" : "abierto",
    montoInicial: Number(t.montoInicial),
    montoContado: t.montoContado != null ? Number(t.montoContado) : null,
    montoEsperado: t.montoEsperado != null ? Number(t.montoEsperado) : null,
    diferencia: t.montoContado != null && t.montoEsperado != null
      ? (aCentavos(t.montoContado) - aCentavos(t.montoEsperado)) / 100 : null,
  };
}

// El arqueo de caja necesita saber cuánto efectivo entró realmente: una venta puede estar
// pagada mitad efectivo mitad tarjeta, así que se agrupa por VentaPago (no por Venta), y
// la cantidad/total de ventas se cuenta aparte sobre Venta para no duplicar por pago.
async function resumenVentasDeTurno(turnoCajaId, db = prisma) {
  const [gruposPago, ventasAgg, gruposDevolucion, reembolsosMixtos] = await Promise.all([
    db.ventaPago.groupBy({
      by: ["metodoPago"],
      where: { venta: { turnoCajaId } },
      _sum: { monto: true },
    }),
    db.venta.aggregate({ where: { turnoCajaId, esCortesia: false }, _sum: { total: true }, _count: true }),
    // Reembolsos hechos durante este turno (de ventas de este u otro turno).
    db.devolucion.groupBy({
      by: ["metodoReembolso"],
      where: { turnoCajaId, metodoReembolso: { not: null } },
      _sum: { total: true },
    }),
    db.reembolsoDevolucion.groupBy({
      by: ["metodoPago"], where: { devolucion: { turnoCajaId } }, _sum: { monto: true },
    }),
  ]);

  const porMetodo = { efectivo: 0, tarjeta: 0, transferencia: 0 };
  for (const g of gruposPago) {
    porMetodo[g.metodoPago] = Number(g._sum.monto || 0);
  }
  const devolucionesPorMetodo = { efectivo: 0, tarjeta: 0, transferencia: 0 };
  for (const g of gruposDevolucion) {
    devolucionesPorMetodo[g.metodoReembolso] = Number(g._sum.total || 0);
  }
  for (const g of reembolsosMixtos) {
    devolucionesPorMetodo[g.metodoPago] = (devolucionesPorMetodo[g.metodoPago] ?? 0) + Number(g._sum.monto || 0);
  }

  return {
    porMetodo,
    devolucionesPorMetodo,
    cantidadVentas: ventasAgg._count,
    total: Number(ventasAgg._sum.total || 0),
  };
}

// Retiros/ingresos de efectivo que no vienen de una venta (pago a proveedor, cambio, etc.).
async function resumenMovimientosCaja(turnoCajaId, db = prisma) {
  const grupos = await db.movimientoCaja.groupBy({
    by: ["tipo"],
    where: { turnoCajaId },
    _sum: { monto: true },
  });
  const porTipo = { retiro: 0, ingreso: 0 };
  for (const g of grupos) porTipo[g.tipo] = Number(g._sum.monto || 0);

  const movimientos = await db.movimientoCaja.findMany({
    where: { turnoCajaId },
    include: { usuario: { select: { id: true, nombre: true } } },
    orderBy: { fecha: "desc" },
  });

  return {
    ingresos: porTipo.ingreso,
    retiros: porTipo.retiro,
    movimientos: movimientos.map(({ claveIdempotencia, huellaSolicitud, ...m }) => ({ ...m, monto: Number(m.monto) })),
  };
}

// GET /api/turnos?estado=&desde=&hasta= — los más recientes, con un tope para que un
// rango enorme no traiga miles de turnos de una vez.
const LIMITE_TURNOS = 500;

async function listar(req, res) {
  const { estado, desde, hasta } = req.query;
  const where = {};
  if (estado === "abierto") where.fechaCierre = null;
  else if (estado === "cerrado") where.fechaCierre = { not: null };
  else if (estado) return res.json([]);
  if (desde || hasta) {
    where.fechaApertura = {};
    if (desde) where.fechaApertura.gte = fechaDeQuery(desde, { nombre: "desde" });
    if (hasta) where.fechaApertura.lte = fechaDeQuery(hasta, { nombre: "hasta", finDelDia: true });
  }

  const turnos = await prisma.turnoCaja.findMany({
    where,
    include: INCLUDE,
    orderBy: [{ fechaApertura: "desc" }, { id: "desc" }],
    take: LIMITE_TURNOS,
  });
  res.json(turnos.map(serialize));
}

// GET /api/turnos/actual — el turno abierto ahora mismo, o null.
async function actual(req, res) {
  const parsed = z.string().uuid().optional().safeParse(req.query.cajaId);
  if (!parsed.success) throw new HttpError(400, "Caja inválida");
  const turno = await buscarTurnoAbierto(prisma, { cajaId: parsed.data, include: INCLUDE });
  res.json(turno ? serialize(turno) : null);
}

// GET /api/turnos/:id
async function obtener(req, res) {
  const turno = await prisma.turnoCaja.findUnique({ where: { id: req.params.id }, include: INCLUDE });
  if (!turno) throw new HttpError(404, "Turno no encontrado");
  // El arqueo de un turno ajeno (fondo, efectivo esperado, contado) es información de
  // supervisión: solo quien lo abrió o un rol con la sección "turnos" puede verlo.
  await verificarDuenoTurno(turno, req.user);
  const resumenVentas = await resumenVentasDeTurno(turno.id);
  const movimientosCaja = await resumenMovimientosCaja(turno.id);
  res.json({ ...serialize(turno), resumenVentas, movimientosCaja });
}

const abrirSchema = z.object({
  tipoTurnoId: z.string().uuid("Selecciona un tipo de turno"),
  cajaId: z.string().uuid().optional(),
  montoInicial: montoEnCentavos.optional(),
  fondoFijoEsperado: montoEnCentavos.optional(),
}).refine(({ montoInicial, fondoFijoEsperado }) => montoInicial !== undefined || fondoFijoEsperado !== undefined, {
  path: ["montoInicial"],
  message: "Ingresa el fondo de apertura",
});

// POST /api/turnos — admite un turno abierto por caja.
async function abrir(req, res) {
  const parsed = abrirSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Datos inválidos", detalles: parsed.error.flatten() });
  }

  const tipoTurno = await prisma.tipoTurno.findUnique({ where: { id: parsed.data.tipoTurnoId } });
  if (!tipoTurno || !tipoTurno.activo) throw new HttpError(404, "Tipo de turno no encontrado o inactivo");

  // Con el candado exclusivo, dos aperturas al mismo tiempo se hacen una después de la otra:
  // la segunda ya ve el turno que abrió la primera y responde 409.
  const turno = await prisma.$transaction(async (tx) => {
    await bloquearTurnoExclusivo(tx);
    const { cajaId, montoInicial, fondoFijoEsperado } = parsed.data;
    const caja = await tx.caja.findFirst({ where: cajaId ? { id: cajaId, activa: true } : { principal: true, activa: true } });
    if (!caja) throw new HttpError(404, "Caja no encontrada o inactiva");
    const abierto = await buscarTurnoAbierto(tx, { cajaId: caja.id });
    if (abierto) throw new HttpError(409, "Ya hay un turno de caja abierto");
    // Si una pantalla anterior envía el fondo esperado, se conserva su comprobación.
    const fondo = montoInicial !== undefined ? montoInicial / 100 : Number(caja.fondoFijo ?? 0);
    if (montoInicial === undefined && aCentavos(fondo) !== fondoFijoEsperado) {
      throw new HttpError(409, "Cambió el fondo fijo. Revisa el monto actualizado antes de abrir la caja");
    }
    validarFondoMaximo(aCentavos(fondo));

    return tx.turnoCaja.create({
      data: {
        cajaId: caja.id,
        tipoTurnoId: parsed.data.tipoTurnoId,
        montoInicial: fondo,
        usuarioAperturaId: req.user?.id,
      },
      include: INCLUDE,
    });
  });

  res.status(201).json(serialize(turno));
}

const datosTurnoSchema = z.object({
  tipoTurnoId: z.string().uuid(),
  montoInicial: montoEnCentavos,
});
const editarSchema = datosTurnoSchema.extend({ anterior: datosTurnoSchema });

async function editar(req, res) {
  const parsed = editarSchema.safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, "Selecciona un tipo de turno e ingresa un fondo válido");
  const { tipoTurnoId, montoInicial, anterior } = parsed.data;

  const actualizado = await prisma.$transaction(async (tx) => {
    await bloquearTurnoExclusivo(tx);
    const turno = await tx.turnoCaja.findUnique({ where: { id: req.params.id }, include: INCLUDE });
    if (!turno) throw new HttpError(404, "Turno no encontrado");
    if (turno.fechaCierre) throw new HttpError(409, "Este turno ya está cerrado");
    await verificarDuenoTurno(turno, req.user);

    const fondoActual = aCentavos(turno.montoInicial);
    if (turno.tipoTurnoId === tipoTurnoId && fondoActual === montoInicial) return turno;
    if (turno.tipoTurnoId !== anterior.tipoTurnoId || fondoActual !== anterior.montoInicial) {
      throw new HttpError(409, "El turno cambió en otra sesión. Revisa los datos actualizados");
    }
    if (montoInicial !== fondoActual) validarFondoMaximo(montoInicial);
    if (turno.tipoTurnoId !== tipoTurnoId) {
      const tipo = await tx.tipoTurno.findFirst({ where: { id: tipoTurnoId, activo: true }, select: { id: true } });
      if (!tipo) throw new HttpError(404, "Tipo de turno no encontrado o inactivo");
    }

    const nuevo = await tx.turnoCaja.update({
      where: { id: turno.id }, data: { tipoTurnoId, montoInicial: montoInicial / 100 }, include: INCLUDE,
    });
    await registrarAuditoria(tx, {
      accion: "turno_caja_editado",
      usuarioId: req.user.id,
      usuarioAfectadoId: turno.usuarioAperturaId,
      detalle: `${turno.caja.nombre} · Turno ${turno.id}`,
      valorAnterior: `${turno.tipoTurno.nombre} · Fondo inicial: ${fondoActual / 100} CLP`,
      valorNuevo: `${nuevo.tipoTurno.nombre} · Fondo inicial: ${montoInicial / 100} CLP`,
    });
    return nuevo;
  });

  res.json(serialize(actualizado));
}

const cerrarSchema = z.object({
  // Vacío o null es un error (antes "" se convertía en 0 y cerraba la caja en cero).
  montoContado: montoEnCentavos,
  notas: z.string().trim().max(500, "Las notas no pueden superar los 500 caracteres").optional().nullable(),
});

// POST /api/turnos/:id/cerrar — arqueo: calcula el esperado y la diferencia contra lo contado.
async function cerrar(req, res) {
  const parsed = cerrarSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Datos inválidos", detalles: parsed.error.flatten() });
  }

  // Candado exclusivo: mientras se calcula el arqueo no entra ninguna venta, devolución
  // ni movimiento de caja (todas esas operaciones toman el candado compartido).
  const actualizado = await prisma.$transaction(async (tx) => {
    await bloquearTurnoExclusivo(tx);
    const turno = await tx.turnoCaja.findUnique({ where: { id: req.params.id } });
    if (!turno) throw new HttpError(404, "Turno no encontrado");
    if (turno.fechaCierre) throw new HttpError(409, "Este turno ya está cerrado");
    await verificarDuenoTurno(turno, req.user);

    const montoEsperado = (await efectivoDisponibleCentavos(tx, turno)) / 100;
    const montoContado = parsed.data.montoContado / 100;

    return tx.turnoCaja.update({
      where: { id: turno.id },
      data: {
        fechaCierre: new Date(),
        usuarioCierreId: req.user?.id,
        montoContado,
        montoEsperado,
        notas: parsed.data.notas || null,
      },
      include: INCLUDE,
    });
  });

  const resumenVentas = await resumenVentasDeTurno(actualizado.id);
  const movimientosCaja = await resumenMovimientosCaja(actualizado.id);
  res.json({ ...serialize(actualizado), resumenVentas, movimientosCaja });
}

module.exports = { listar, actual, obtener, abrir, editar, cerrar };
