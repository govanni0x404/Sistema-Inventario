const { createHash } = require("node:crypto");
const { z } = require("zod");
const prisma = require("../lib/prisma");
const HttpError = require("../lib/HttpError");
const { bodegaPrincipal, ajustarStockBodega, bloquearProductos, stockTotal, validarStockTotal } = require("../lib/stockBodega");
const { bloquearTurnoCompartido } = require("../lib/turnoLock");
const { buscarTurnoAbierto, verificarDuenoTurno } = require("../lib/turnoAbierto");
const { fechaDeQuery } = require("../lib/rangoFechas");
const { filtroFolio } = require("../lib/folioVenta");
const { aCentavos, MAX_CENTAVOS, montoEnCentavos, pesosEnteros, proporcionRedondeada, subtotalLineaCentavos } = require("../lib/dinero");
const { obtenerNegocio, DOCUMENTOS_VENTA } = require("./negocio.controller");
const { bloquearCotizacion, estadoCotizacion, lineasCotizacion } = require("../lib/cotizaciones");
const { registrarAuditoria } = require("../lib/auditoria");
const { saldoCreditoPendienteCentavos } = require("../lib/creditoCliente");
const {
  DOCUMENTO_RESUMEN_SELECT, TIPO_POR_DOCUMENTO, emitirDocumentoVenta, emitirNotaCreditoDevolucion, resumenDocumento,
} = require("../services/dteEmision");

const METODOS_PAGO = require("../lib/metodosPago");
const cantidadSchema = z.coerce.number().int().positive("La cantidad debe ser mayor a 0").max(2_147_483_647);
const VENTA_INCLUDE = {
  cliente: { select: { id: true, nombre: true } },
  items: { include: { producto: { select: { id: true, nombre: true, codigoBarras: true } } } },
  turnoCaja: { select: { id: true, caja: { select: { nombre: true } }, tipoTurno: { select: { nombre: true } } } },
  pagos: true,
  documentoTributario: { select: DOCUMENTO_RESUMEN_SELECT },
};
// Detalle de una venta: incluye el timbre (TED) para imprimir el PDF417.
const VENTA_DETALLE_INCLUDE = {
  ...VENTA_INCLUDE,
  documentoTributario: { select: { ...DOCUMENTO_RESUMEN_SELECT, ted: true } },
};

const ventaSchema = z
  .object({
    claveIdempotencia: z.string().uuid().transform((clave) => clave.toLowerCase()).optional(),
    turnoCajaId: z.string().uuid().optional(),
    clienteId: z.string().uuid().optional().nullable(),
    cotizacionId: z.string().uuid().optional(),
    listaPrecioId: z.string().uuid().optional().nullable(),
    tipoDocumento: z.enum(DOCUMENTOS_VENTA).optional(),
    esCortesia: z.boolean().optional().default(false),
    esFiado: z.boolean().optional().default(false),
    motivoCortesia: z.string().trim().max(500, "El motivo no puede superar los 500 caracteres").optional().nullable(),
    pagos: z
      .array(
        z.object({
          metodoPago: z.enum(METODOS_PAGO, { errorMap: () => ({ message: "Método de pago inválido" }) }),
          monto: montoEnCentavos.refine((monto) => monto > 0, "El monto del pago debe ser mayor a 0"),
        })
      )
      .max(METODOS_PAGO.length)
      .refine((pagos) => new Set(pagos.map((p) => p.metodoPago)).size === pagos.length, {
        message: "No puedes repetir la misma forma de pago",
      })
      .optional()
      .default([]),
    descuento: montoEnCentavos.optional().default(0),
    items: z
      .array(
        z.object({
          productoId: z.string().uuid(),
          cantidad: cantidadSchema,
          descuento: montoEnCentavos.optional().default(0),
        })
      )
      .min(1, "La venta debe tener al menos un producto"),
  })
  .refine((data) => data.esCortesia || data.esFiado || data.pagos.length >= 1, {
    message: "Indica al menos una forma de pago",
    path: ["pagos"],
  })
  .refine((data) => !data.esFiado || (data.clienteId && !data.esCortesia && data.pagos.length === 0), {
    message: "Selecciona un cliente para la venta a crédito y registra el cobro cuando pague",
    path: ["clienteId"],
  })
  .refine((data) => !data.esCortesia || (data.motivoCortesia && data.motivoCortesia.trim().length > 0), {
    message: "Indica el motivo de la cortesía",
    path: ["motivoCortesia"],
  });

function serializeVenta({ claveIdempotencia, huellaSolicitud, cobroCreditoItem, documentoTributario, ...venta }, importesPorItem) {
  return {
    ...venta,
    documento: resumenDocumento(documentoTributario, { conTed: true }),
    subtotal: (aCentavos(venta.total) + aCentavos(venta.descuento)) / 100,
    descuento: Number(venta.descuento),
    total: Number(venta.total),
    pagos: venta.pagos?.map((p) => ({ ...p, monto: Number(p.monto) })),
    ...(cobroCreditoItem && { pagoCredito: { monto: Number(cobroCreditoItem.monto), metodoPago: cobroCreditoItem.cobro.metodoPago } }),
    items: venta.items.map(({ costoUnitario, ...it }) => ({
      ...it,
      precioUnitario: Number(it.precioUnitario),
      descuento: Number(it.descuento),
      subtotal: subtotalLineaCentavos(it) / 100,
      ...(importesPorItem && { importeCobrado: importesPorItem.get(it.id) }),
    })),
    devoluciones: venta.devoluciones?.map((d) => (d.items ? serializeDevolucion(d) : { ...d, total: Number(d.total) })),
  };
}

function serializeDevolucion({ claveIdempotencia, huellaSolicitud, documentoTributario, ...d }) {
  return {
    ...d,
    documento: resumenDocumento(documentoTributario, { conTed: true }),
    total: Number(d.total),
    items: d.items.map((it) => ({ ...it, subtotal: Number(it.subtotal) })),
    reembolsos: d.reembolsos?.map(({ metodoPago, monto }) => ({ metodoPago, monto: Number(monto) })),
  };
}

const DEVOLUCION_INCLUDE = {
  usuario: { select: { id: true, nombre: true } },
  items: true,
  reembolsos: true,
  documentoTributario: { select: { ...DOCUMENTO_RESUMEN_SELECT, ted: true } },
};

const devolucionSchema = z.object({
  // Opcional: con la misma clave, un reintento devuelve la devolución ya registrada.
  claveIdempotencia: z.string().uuid().transform((clave) => clave.toLowerCase()).optional(),
  turnoCajaId: z.string().uuid().optional(),
  motivo: z.string().max(500, "El motivo no puede superar los 500 caracteres").optional().nullable(),
  // Con más de una forma de pago se debe elegir el método de reembolso.
  metodoReembolso: z
    .enum(METODOS_PAGO, { errorMap: () => ({ message: "Método de reembolso inválido" }) })
    .optional()
    .nullable(),
  items: z
    .array(
      z.object({
        ventaItemId: z.string().uuid(),
        cantidad: cantidadSchema,
      })
    )
    .min(1, "Debes indicar al menos un producto a devolver")
    .refine((items) => new Set(items.map((item) => item.ventaItemId)).size === items.length, {
      message: "Indica una sola cantidad por producto de la venta",
    }),
});
const anularSchema = devolucionSchema.omit({ items: true, metodoReembolso: true }).extend({ turnoCajaId: z.string().uuid() });

function ordenarItems(venta) {
  return [...venta.items].sort((a, b) => a.productoId.localeCompare(b.productoId) || a.id.localeCompare(b.id));
}

// Distribuye el total cobrado entre líneas. El redondeo del importe acumulado
// garantiza que la suma de las líneas coincide con el total del ticket.
// `escala`: 100 reparte en centavos; 1 en pesos enteros (ventas con boleta/factura).
function importesDeVenta(venta, items, escala = 100) {
  const total = venta.esCortesia ? 0 : Math.round(Number(venta.total) * escala);
  const subtotales = items.map(subtotalLineaCentavos);
  const sumaSubtotales = subtotales.reduce((suma, importe) => suma + importe, 0);
  const pesos = sumaSubtotales > 0 ? subtotales : items.map((it) => it.cantidad);
  const pesoTotal = pesos.reduce((suma, peso) => suma + peso, 0);
  const importes = new Map();
  let pesoAcumulado = 0;
  let importeAcumulado = 0;
  for (const [indice, item] of items.entries()) {
    pesoAcumulado += pesos[indice];
    const importe = proporcionRedondeada(total, pesoAcumulado, pesoTotal);
    importes.set(item.id, importe - importeAcumulado);
    importeAcumulado = importe;
  }
  return importes;
}

// Ventas con boleta o factura electrónica: la nota de crédito se emite en pesos enteros, así
// que el reembolso se calcula en pesos enteros con el mismo reparto (descuentos de línea y
// descuento de ticket prorrateado). Así el total devuelto coincide con el MntTotal de la NC.
function escalaDevolucion(venta) {
  return [33, 39].includes(venta.documentoTributario?.tipoDte) ? 1 : 100;
}

function calcularDevolucion(venta, cantidades) {
  const escala = escalaDevolucion(venta);
  const enUnidades = (monto) => Math.round(Number(monto) * escala);
  const items = ordenarItems(venta);
  const importes = importesDeVenta(venta, items, escala);
  let debido = -venta.devoluciones.reduce((suma, dev) => suma + enUnidades(dev.total), 0);
  const lineas = [];

  for (const item of items) {
    const devuelto = item.devolucionItems.reduce((suma, dev) => suma + dev.cantidad, 0);
    const importe = importes.get(item.id);
    const anterior = proporcionRedondeada(importe, Math.min(devuelto, item.cantidad), item.cantidad);
    debido += anterior;

    const cantidad = cantidades.get(item.id);
    if (cantidad === undefined) continue;
    cantidades.delete(item.id);
    const disponible = item.cantidad - devuelto;
    if (cantidad > disponible) {
      throw new HttpError(409, `Cantidad a devolver excede lo disponible (disponible: ${disponible})`);
    }
    lineas.push({
      ventaItemId: item.id,
      productoId: item.productoId,
      cantidad,
      incremento: proporcionRedondeada(importe, devuelto + cantidad, item.cantidad) - anterior,
    });
  }
  if (cantidades.size > 0) throw new HttpError(404, "Producto de venta no encontrado");

  // Compensa los redondeos de devoluciones previas sin generar importes negativos.
  let total = 0;
  const itemsData = lineas.map(({ incremento, ...linea }) => {
    debido += incremento;
    const importe = Math.max(0, debido);
    debido -= importe;
    total += importe;
    return { ...linea, subtotal: importe / escala };
  });
  return { total: total / escala, itemsData };
}

// GET /api/ventas?fecha=YYYY-MM-DD&desde=YYYY-MM-DD&hasta=YYYY-MM-DD&clienteId=&metodoPago=&turnoCajaId=
// `fecha` (un solo día) tiene prioridad sobre `desde`/`hasta` (rango) si ambos llegan.
// `limite`: máximo de ventas a devolver (las más recientes). Por defecto 1000, tope 5000,
// para que un rango de fechas enorme no traiga decenas de miles de ventas de una vez.
const LIMITE_VENTAS_DEFECTO = 1000;
const LIMITE_VENTAS_MAXIMO = 5000;

async function listar(req, res) {
  const { fecha, desde, hasta, clienteId, metodoPago, turnoCajaId, folio, tipo } = req.query;
  const where = filtroFolio(folio);
  const limitePedido = parseInt(req.query.limite, 10);
  const limite = Number.isFinite(limitePedido) && limitePedido > 0
    ? Math.min(limitePedido, LIMITE_VENTAS_MAXIMO)
    : LIMITE_VENTAS_DEFECTO;

  if (clienteId) where.clienteId = String(clienteId);
  if (metodoPago) where.pagos = { some: { metodoPago: String(metodoPago) } };
  if (turnoCajaId) where.turnoCajaId = String(turnoCajaId);
  if (tipo === "cortesia") where.esCortesia = true;
  if (tipo === "cobrada") {
    where.esCortesia = false;
    where.OR = [{ esFiado: false }, { cobroCreditoItem: { isNot: null } }];
  }
  if (tipo === "fiado") where.esFiado = true;
  if (tipo === "con-devolucion") where.devoluciones = { some: {} };
  if (fecha) {
    const inicio = fechaDeQuery(fecha, { nombre: "fecha" });
    const fin = fechaDeQuery(fecha, { nombre: "fecha", finDelDia: true });
    where.fecha = { gte: inicio, lte: fin };
  } else if (desde || hasta) {
    where.fecha = {};
    if (desde) where.fecha.gte = fechaDeQuery(desde, { nombre: "desde" });
    if (hasta) where.fecha.lte = fechaDeQuery(hasta, { nombre: "hasta", finDelDia: true });
  }

  const ventas = await prisma.venta.findMany({
    where,
    include: {
      ...VENTA_INCLUDE,
      devoluciones: { select: { id: true, total: true } },
    },
    orderBy: [{ fecha: "desc" }, { id: "desc" }],
    take: limite,
  });

  res.json(ventas.map((venta) => serializeVenta(venta)));
}

// GET /api/ventas/:id
async function obtener(req, res) {
  const venta = await prisma.venta.findUnique({
    where: { id: req.params.id },
    include: {
      ...VENTA_DETALLE_INCLUDE,
      cobroCreditoItem: { include: { cobro: true } },
      devoluciones: { include: DEVOLUCION_INCLUDE, orderBy: { fecha: "desc" } },
    },
  });
  if (!venta) throw new HttpError(404, "Venta no encontrada");
  // Importe cobrado por línea con la misma escala que usan las devoluciones (pesos enteros con DTE).
  const escala = escalaDevolucion(venta);
  const importes = new Map([...importesDeVenta(venta, ordenarItems(venta), escala)].map(([id, importe]) => [id, importe / escala]));
  res.json(serializeVenta(venta, importes));
}

async function listarCaja(req, res) {
  const filtro = z.object({
    pagina: z.coerce.number().int().min(1).max(100_000).default(1),
    folio: z.string().optional(),
  }).safeParse(req.query);
  if (!filtro.success) throw new HttpError(400, "Página inválida");
  const { pagina, folio } = filtro.data;
  const where = { turnoCaja: { cajaId: req.params.cajaId }, ...filtroFolio(folio) };
  const porPagina = 15;
  const [total, ventas] = await prisma.$transaction([
    prisma.venta.count({ where }),
    prisma.venta.findMany({
      where, include: { ...VENTA_INCLUDE, devoluciones: { include: DEVOLUCION_INCLUDE, orderBy: { fecha: "desc" } } },
      orderBy: [{ fecha: "desc" }, { id: "desc" }], skip: (pagina - 1) * porPagina, take: porPagina,
    }),
  ]);
  res.json({ total, porPagina, filas: ventas.map((venta) => serializeVenta(venta)) });
}

// POST /api/ventas — crea la venta, descuenta stock; todo en una transacción atómica.
async function crear(req, res) {
  const parsed = ventaSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Datos inválidos", detalles: parsed.error.flatten() });
  }
  const {
    claveIdempotencia, turnoCajaId, clienteId, listaPrecioId, tipoDocumento, pagos, items, descuento: descuentoTicket, esCortesia, esFiado, motivoCortesia, cotizacionId,
  } = parsed.data;
  const usuarioId = req.user.id;

  // Sumar cantidades y descuentos si el mismo producto aparece más de una vez en el ticket.
  const cantidadPorProducto = new Map();
  const descuentoPorProducto = new Map();
  for (const item of items) {
    cantidadPorProducto.set(item.productoId, (cantidadPorProducto.get(item.productoId) || 0) + item.cantidad);
    descuentoPorProducto.set(item.productoId, (descuentoPorProducto.get(item.productoId) || 0) + item.descuento);
  }

  const productoIds = [...cantidadPorProducto.keys()].sort();
  const huellaSolicitud = claveIdempotencia ? createHash("sha256").update(JSON.stringify({
    turnoCajaId,
    clienteId: clienteId ?? null,
    listaPrecioId: listaPrecioId ?? null,
    ...(cotizacionId && { cotizacionId }),
    ...(tipoDocumento !== undefined && { tipoDocumento }),
    esCortesia,
    ...(esFiado && { esFiado }),
    motivoCortesia: esCortesia ? motivoCortesia : null,
    descuentoTicket,
    pagos: esCortesia ? [] : [...pagos].sort((a, b) => a.metodoPago.localeCompare(b.metodoPago)),
    items: productoIds.map((id) => [id, cantidadPorProducto.get(id), descuentoPorProducto.get(id)]),
    ...(tipoDocumento !== undefined && items.length !== productoIds.length && { lineas: items }),
  })).digest("hex") : null;

  const venta = await prisma.$transaction(async (tx) => {
    if (claveIdempotencia) {
      const claveUsuario = `${usuarioId}:${claveIdempotencia}`;
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(72100002, hashtext(${claveUsuario}))::text`;
      const existente = await tx.venta.findUnique({
        where: { usuarioId_claveIdempotencia: { usuarioId, claveIdempotencia } },
        include: VENTA_DETALLE_INCLUDE,
      });
      if (existente) {
        if (existente.huellaSolicitud !== huellaSolicitud) {
          throw new HttpError(409, "Esta clave ya corresponde a una venta con otros datos");
        }
        return existente;
      }
    }

    await bloquearTurnoCompartido(tx);
    const turnoAbierto = await buscarTurnoAbierto(tx, { turnoCajaId });
    if (!turnoAbierto) {
      throw new HttpError(409, "Debes abrir un turno de caja antes de vender");
    }
    await verificarDuenoTurno(turnoAbierto, req.user);
    const configuracion = await obtenerNegocio(tx);
    // Cortesía: no hay cobro, por lo que nunca emite boleta ni factura (queda como documento interno).
    if (esCortesia && tipoDocumento && tipoDocumento !== "interno") {
      throw new HttpError(400, "Las cortesías no emiten boleta ni factura: se registran como documento interno");
    }
    const documentoFinal = esCortesia ? "interno" : (tipoDocumento ?? configuracion.documentoVentaDefecto);
    const cotizacion = cotizacionId ? await bloquearCotizacion(tx, cotizacionId) : null;
    const lineasCotizadas = cotizacion ? lineasCotizacion(cotizacion) : null;
    if (cotizacion) {
      if (estadoCotizacion(cotizacion) !== "vigente") throw new HttpError(409, "La cotización ya no está disponible para cobrar");
      if (esCortesia || listaPrecioId || clienteId !== cotizacion.clienteId || descuentoTicket !== aCentavos(cotizacion.descuento)) {
        throw new HttpError(409, "El cobro debe conservar el cliente y los importes de la cotización");
      }
      const saldos = new Map([...cantidadPorProducto].map(([id, cantidad]) => [id, [cantidad, descuentoPorProducto.get(id)]]));
      for (const it of lineasCotizadas) {
        const saldo = saldos.get(it.productoId);
        if (!saldo) throw new HttpError(409, "El cobro debe conservar los productos de la cotización");
        saldo[0] -= it.cantidad;
        saldo[1] -= it.descuento;
      }
      if ([...saldos.values()].some(([cantidad, descuento]) => cantidad !== 0 || descuento !== 0)) {
        throw new HttpError(409, "El cobro debe conservar las cantidades y descuentos de la cotización");
      }
    }

    let limiteCredito;
    let clienteVenta = null;
    if (esFiado) {
      const [cliente] = await tx.$queryRaw`SELECT "limiteCredito" FROM clientes WHERE id = ${clienteId} FOR NO KEY UPDATE`;
      if (!cliente) throw new HttpError(404, "Cliente no encontrado");
      limiteCredito = aCentavos(cliente.limiteCredito);
    }
    if (clienteId) {
      clienteVenta = await tx.cliente.findUnique({ where: { id: clienteId } });
      if (!clienteVenta) throw new HttpError(404, "Cliente no encontrado");
    }

    const precioListaPorProducto = new Map();
    if (listaPrecioId) {
      const lista = await tx.listaPrecio.findUnique({ where: { id: listaPrecioId } });
      if (!lista || !lista.activo) throw new HttpError(404, "Lista de precios no encontrada o inactiva");
      const precios = await tx.precioLista.findMany({ where: { listaPrecioId, productoId: { in: productoIds } } });
      for (const p of precios) precioListaPorProducto.set(p.productoId, aCentavos(p.precio));
    }

    await bloquearProductos(tx, productoIds);
    const productos = await tx.producto.findMany({ where: { id: { in: productoIds } } });
    const productoPorId = new Map(productos.map((producto) => [producto.id, producto]));

    let subtotalVenta = 0;
    let brutoVenta = 0;
    const itemsData = [];
    const stockResultantePorProducto = new Map();

    for (const productoId of productoIds) {
      const cantidad = cantidadPorProducto.get(productoId);
      const producto = productoPorId.get(productoId);
      if (!producto || !producto.activo) {
        throw new HttpError(404, `Producto no encontrado o inactivo (${productoId})`);
      }
      if (!producto.ventaPublico) {
        throw new HttpError(409, `"${producto.nombre}" no está habilitado para venta al público`);
      }
      if (cantidad > 2_147_483_647) {
        throw new HttpError(400, `Cantidad fuera de rango para "${producto.nombre}"`);
      }
      if (producto.inventariable) {
        const disponible = await stockTotal(tx, productoId);
        if (disponible - cantidad < -2_147_483_648) {
          throw new HttpError(400, `Cantidad fuera de rango para "${producto.nombre}"`);
        }
        if (!configuracion.venderSinStock && disponible < cantidad) {
          throw new HttpError(409, `Stock insuficiente para "${producto.nombre}" (disponible: ${disponible})`);
        }
        stockResultantePorProducto.set(productoId, disponible - cantidad);
      }
    }

    const lineas = lineasCotizadas ?? (configuracion.agruparProductosCaja
      ? [...cantidadPorProducto].map(([productoId, cantidad]) => ({ productoId, cantidad, descuento: descuentoPorProducto.get(productoId) }))
      : items);
    const maximoDescuento = cotizacion ? 100 : configuracion.descuentoMaximoCaja;
    for (const { productoId, cantidad, descuento: descuentoItem, precio } of lineas) {
      const producto = productoPorId.get(productoId);
      // CLP sin centavos: igual que Caja y Cotizaciones, el precio unitario se cobra en pesos
      // enteros. Sin esto, un precio con decimales (p. ej. 990,50) hacía que el total del
      // servidor no coincidiera con el que Caja muestra y cobra, y la venta se rechazaba.
      const precioUnitario = precio ?? pesosEnteros(precioListaPorProducto.get(productoId) ?? aCentavos(producto.precioVenta));
      const bruto = precioUnitario * cantidad;
      if (descuentoItem > bruto) {
        throw new HttpError(400, `El descuento de "${producto.nombre}" no puede superar su subtotal (${bruto / 100})`);
      }
      const subtotal = bruto - descuentoItem;
      subtotalVenta += subtotal;
      brutoVenta += bruto;
      if (brutoVenta > MAX_CENTAVOS || subtotalVenta > MAX_CENTAVOS) {
        throw new HttpError(400, "El importe del ticket supera el máximo permitido");
      }
      if (descuentoItem > Math.floor(bruto * maximoDescuento / 100)) {
        throw new HttpError(400, `El descuento de "${producto.nombre}" supera el máximo de ${maximoDescuento} %`);
      }
      itemsData.push({
        productoId,
        inventariable: producto.inventariable,
        cantidad,
        precioUnitario: precioUnitario / 100,
        costoUnitario: producto.precioCompra,
        descuento: descuentoItem / 100,
      });
    }

    if (descuentoTicket > subtotalVenta) {
      throw new HttpError(400, `El descuento no puede superar el subtotal del ticket (${subtotalVenta / 100})`);
    }
    const total = subtotalVenta - descuentoTicket;
    if (brutoVenta - total > Math.floor(brutoVenta * maximoDescuento / 100)) {
      throw new HttpError(400, `El descuento total supera el máximo de ${maximoDescuento} %`);
    }

    if (esFiado && total <= 0) throw new HttpError(400, "El monto de una venta a crédito debe ser mayor que cero");
    if (esFiado) {
      const pendiente = await saldoCreditoPendienteCentavos(tx, clienteId);
      if (total > limiteCredito - pendiente) {
        const disponible = new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP", maximumFractionDigits: 2 })
          .format(Math.max(0, limiteCredito - pendiente) / 100);
        throw new HttpError(409, `La venta supera el crédito disponible del cliente (${disponible})`);
      }
    }
    if (!esCortesia && !esFiado) {
      const sumaPagos = pagos.reduce((s, p) => s + p.monto, 0);
      if (sumaPagos !== total) {
        throw new HttpError(400, `La suma de los pagos (${(sumaPagos / 100).toFixed(2)}) no coincide con el total (${(total / 100).toFixed(2)})`);
      }
    }

    const itemsConStock = productoIds.filter((id) => productoPorId.get(id).inventariable)
      .map((productoId) => ({ productoId, cantidad: cantidadPorProducto.get(productoId) }));
    const bodega = itemsConStock.length ? await bodegaPrincipal(tx) : null;
    for (const { productoId, cantidad } of itemsConStock) {
      await ajustarStockBodega(tx, bodega.id, productoId, -cantidad, configuracion.venderSinStock);
    }

    const ventaCreada = await tx.venta.create({
      data: {
        clienteId: clienteId || null,
        cotizacionId,
        descuento: descuentoTicket / 100,
        total: total / 100,
        tipoDocumento: documentoFinal,
        esCortesia,
        esFiado,
        motivoCortesia: esCortesia ? motivoCortesia.trim() : null,
        usuarioId,
        claveIdempotencia,
        huellaSolicitud,
        turnoCajaId: turnoAbierto.id,
        items: { create: itemsData },
        ...(pagos.length && !esCortesia && { pagos: { create: pagos.map((p) => ({ metodoPago: p.metodoPago, monto: p.monto / 100 })) } }),
      },
      include: VENTA_INCLUDE,
    });
    if (cotizacion) await registrarAuditoria(tx, {
      accion: "cotizacion_cobrada", usuarioId, detalle: `Cotización #${cotizacion.folio}`,
    });

    // Registro de auditoría: cada venta deja su propio rastro en el historial de movimientos de stock.
    for (const item of itemsConStock) {
      await tx.movimientoStock.create({
        data: {
          productoId: item.productoId,
          tipo: "salida",
          origen: "venta",
          cantidad: item.cantidad,
          stockResultante: stockResultantePorProducto.get(item.productoId),
          ventaId: ventaCreada.id,
          usuarioId,
          bodegaId: bodega.id,
        },
      });
    }

    // Boleta o factura electrónica: se genera y firma en la misma transacción, así una venta
    // nunca existe sin su documento y, si la firma falla, se revierte todo (incluido el folio).
    if (TIPO_POR_DOCUMENTO[documentoFinal]) {
      const documento = await emitirDocumentoVenta(tx, {
        tipoDocumento: documentoFinal,
        venta: ventaCreada,
        productos: productoPorId,
        cliente: clienteVenta,
        descuentoTicketCentavos: descuentoTicket,
        esFiado,
        usuario: req.user,
      });
      ventaCreada.documentoTributario = documento;
    }

    return ventaCreada;
  }, { isolationLevel: "ReadCommitted", timeout: 20000 });

  res.status(201).json(serializeVenta(venta));
}

// POST /api/ventas/:id/devolucion — devuelve items (total o parcial) de una venta,
// restaura stock y deja registro de auditoría. Venta.total original nunca se modifica.
async function procesarDevolucion(req, res, anular) {
  const parsed = (anular ? anularSchema : devolucionSchema).safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Datos inválidos", detalles: parsed.error.flatten() });
  }
  const { claveIdempotencia, motivo, items = [], turnoCajaId, metodoReembolso: metodoPedido } = parsed.data;
  const ventaId = req.params.id;
  const usuarioId = req.user.id;
  const huellaSolicitud = claveIdempotencia ? createHash("sha256").update(JSON.stringify({
    ventaId,
    turnoCajaId: turnoCajaId ?? null,
    motivo: motivo || null,
    ...(anular && { anular }),
    metodoReembolso: metodoPedido ?? null,
    items: [...items].sort((a, b) => a.ventaItemId.localeCompare(b.ventaItemId)).map((it) => [it.ventaItemId, it.cantidad]),
  })).digest("hex") : null;

  const devolucion = await prisma.$transaction(async (tx) => {
    // Igual que en ventas: el candado por usuario+clave serializa los reintentos simultáneos.
    if (claveIdempotencia) {
      const claveUsuario = `${usuarioId}:${claveIdempotencia}`;
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(72100004, hashtext(${claveUsuario}))::text`;
      const existente = await tx.devolucion.findUnique({
        where: { usuarioId_claveIdempotencia: { usuarioId, claveIdempotencia } },
        include: DEVOLUCION_INCLUDE,
      });
      if (existente) {
        if (existente.huellaSolicitud !== huellaSolicitud) {
          throw new HttpError(409, "Esta clave ya corresponde a una devolución con otros datos");
        }
        return existente;
      }
    }

    await bloquearTurnoCompartido(tx);
    // Las devoluciones de un mismo ticket consultan las cantidades una a la vez.
    await tx.$queryRaw`SELECT id FROM ventas WHERE id = ${ventaId} FOR NO KEY UPDATE`;
    const venta = await tx.venta.findUnique({
      where: { id: ventaId },
      include: {
        items: { include: { devolucionItems: true } },
        pagos: true,
        cobroCreditoItem: { include: { cobro: true } },
        turnoCaja: { select: { cajaId: true } },
        devoluciones: { select: { total: true, metodoReembolso: true, reembolsos: true } },
        documentoTributario: { select: { tipoDte: true } },
      },
    });
    if (!venta) throw new HttpError(404, "Venta no encontrada");

    const creditoPagado = venta.cobroCreditoItem;
    const pagosOriginales = creditoPagado ? [{ monto: creditoPagado.monto, metodoPago: creditoPagado.cobro.metodoPago }] : venta.pagos;
    // Una devolución de fiado pendiente reduce la deuda. Un crédito cobrado se reembolsa por su medio de cobro.
    let metodoReembolso = null;
    if (venta.esFiado && !creditoPagado && metodoPedido) throw new HttpError(400, "La devolución se descontará de la deuda pendiente");
    if (!anular && !venta.esCortesia && (!venta.esFiado || creditoPagado)) {
      if (pagosOriginales.length === 1) {
        metodoReembolso = pagosOriginales[0].metodoPago;
        if (metodoPedido && metodoPedido !== metodoReembolso) {
          throw new HttpError(400, "Usa el método de pago original para esta devolución");
        }
      } else {
        if (!metodoPedido) throw new HttpError(400, "Indica el método de reembolso");
        if (pagosOriginales.length > 0 && !pagosOriginales.some((pago) => pago.metodoPago === metodoPedido)) {
          throw new HttpError(400, "Selecciona uno de los métodos de pago del ticket");
        }
        metodoReembolso = metodoPedido;
      }
    }

    // El efectivo devuelto sale de la caja del turno abierto (y se resta en su arqueo).
    const turnoAbierto = await buscarTurnoAbierto(tx, { turnoCajaId });
    if (turnoCajaId && !turnoAbierto) throw new HttpError(409, "El turno seleccionado ya no está abierto");
    if (anular && venta.turnoCaja?.cajaId !== turnoAbierto.cajaId) {
      throw new HttpError(409, "La venta corresponde a otra caja");
    }
    if (metodoReembolso === "efectivo" && !turnoAbierto) {
      throw new HttpError(409, "Abre un turno de caja para devolver efectivo");
    }
    await verificarDuenoTurno(turnoAbierto, req.user);

    const cantidades = new Map(items.map((it) => [it.ventaItemId, it.cantidad]));
    if (anular) {
      for (const item of venta.items) {
        const restante = item.cantidad - item.devolucionItems.reduce((suma, dev) => suma + dev.cantidad, 0);
        if (restante > 0) cantidades.set(item.id, restante);
      }
      if (!cantidades.size) throw new HttpError(409, "La venta ya fue devuelta por completo");
    }
    const { total, itemsData } = calcularDevolucion(venta, cantidades);

    const disponiblePorMetodo = new Map(pagosOriginales.map((pago) => [pago.metodoPago, aCentavos(pago.monto)]));
    for (const dev of venta.devoluciones) {
      const pagosDevueltos = dev.metodoReembolso ? [{ metodoPago: dev.metodoReembolso, monto: dev.total }] : dev.reembolsos;
      for (const pago of pagosDevueltos) {
        const anterior = disponiblePorMetodo.get(pago.metodoPago) ?? 0;
        disponiblePorMetodo.set(pago.metodoPago, anterior - aCentavos(pago.monto));
      }
    }

    let reembolsos = [];
    if (anular && total > 0 && (!venta.esFiado || creditoPagado)) {
      let pendiente = aCentavos(total);
      for (const [metodoPago, disponible] of disponiblePorMetodo) {
        const monto = Math.min(pendiente, disponible);
        if (monto <= 0) continue;
        reembolsos.push({ metodoPago, monto: monto / 100 });
        pendiente -= monto;
      }
      if (pendiente > 0) throw new HttpError(409, "El ticket no tiene un desglose suficiente. Emite la nota desde Historial de ventas");
      if (reembolsos.length === 1) {
        metodoReembolso = reembolsos[0].metodoPago;
        reembolsos = [];
      }
    }

    // Con pago dividido, lo reembolsado con un método no puede superar lo que se pagó con
    // ese método (descontando reembolsos anteriores con el mismo método). Ventas antiguas
    // sin filas de pago no tienen el desglose, así que no se limitan aquí.
    if (metodoReembolso && pagosOriginales.length > 0) {
      const disponible = Math.max(0, disponiblePorMetodo.get(metodoReembolso) ?? 0);
      if (aCentavos(total) > disponible) {
        throw new HttpError(
          409,
          `El reembolso (${(aCentavos(total) / 100).toFixed(2)}) supera lo que queda por devolver con ${metodoReembolso} en este ticket (${(disponible / 100).toFixed(2)}). Elige otro método de reembolso.`
        );
      }
    }
    const inventariables = new Set(venta.items.filter((item) => item.inventariable).map((item) => item.id));
    const itemsConStock = itemsData.filter((item) => inventariables.has(item.ventaItemId));
    if (itemsConStock.length) await bloquearProductos(tx, [...new Set(itemsConStock.map((item) => item.productoId))]);
    const bodega = itemsConStock.length ? await bodegaPrincipal(tx) : null;

    const devolucionCreada = await tx.devolucion.create({
      data: {
        ventaId,
        motivo: motivo || (anular ? "Anulación de venta" : null),
        total,
        metodoReembolso,
        turnoCajaId: turnoAbierto?.id ?? null,
        usuarioId,
        claveIdempotencia,
        huellaSolicitud,
        ...(reembolsos.length > 0 && { reembolsos: { create: reembolsos } }),
        items: {
          create: itemsData.map(({ ventaItemId, cantidad, subtotal }) => ({ ventaItemId, cantidad, subtotal })),
        },
      },
      include: DEVOLUCION_INCLUDE,
    });

    // Registro de auditoría: la devolución también deja su rastro en movimientos de stock.
    for (const { productoId, cantidad } of itemsConStock) {
      await ajustarStockBodega(tx, bodega.id, productoId, cantidad);
      const stock = validarStockTotal(await stockTotal(tx, productoId));
      await tx.movimientoStock.create({
        data: {
          productoId,
          tipo: "entrada",
          origen: "devolucion",
          cantidad,
          stockResultante: stock,
          ventaId,
          usuarioId: req.user?.id,
          bodegaId: bodega.id,
        },
      });
    }

    // Si la venta tiene boleta/factura electrónica, la devolución emite su nota de crédito (61).
    const completa = venta.devoluciones.length === 0 && venta.items.every((item) =>
      item.devolucionItems.length === 0 && itemsData.some((d) => d.ventaItemId === item.id && d.cantidad === item.cantidad));
    const nota = await emitirNotaCreditoDevolucion(tx, {
      ventaId,
      devolucion: devolucionCreada,
      itemsData,
      completa,
      motivo,
      usuario: req.user,
    });
    if (nota) devolucionCreada.documentoTributario = nota;

    return devolucionCreada;
  }, { isolationLevel: "ReadCommitted", timeout: 20000 });

  res.status(201).json(serializeDevolucion(devolucion));
}

const crearDevolucion = (req, res) => procesarDevolucion(req, res, false);
const anular = (req, res) => procesarDevolucion(req, res, true);

module.exports = { listar, listarCaja, obtener, crear, crearDevolucion, anular };
