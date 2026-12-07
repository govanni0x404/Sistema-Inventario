const { randomUUID } = require("node:crypto");
const { z } = require("zod");
const { Prisma } = require("@prisma/client");
const prisma = require("../lib/prisma");
const HttpError = require("../lib/HttpError");
const { montoEnPesos } = require("../lib/dinero");
const { imagenArchivo, imagenUrl } = require("../lib/productoImagen");
const { bloquearCatalogoBodegas, bloquearProductos, inicializarStockProducto, stockCajaInclude, conStockCaja, crearProductoCatalogo } = require("../lib/stockBodega");

const PRODUCTO_RELACIONES = {
  proveedor: { select: { id: true, nombre: true } },
  categoria: { select: { id: true, nombre: true } },
  unidad: { select: { id: true, nombre: true } },
  foto: { select: { actualizadoEn: true } },
};
const PRODUCTO_INCLUDE = { ...PRODUCTO_RELACIONES, stockBodegas: stockCajaInclude };
// Precios: hasta dos decimales y dentro del máximo de Decimal(10, 2). En campos opcionales
// un texto vacío cuenta como "no enviado" (igual que antes), no como 0.
const precioOpcional = z.preprocess((v) => (v === "" ? undefined : v), montoEnPesos.optional());
const preciosListasSchema = z.array(z.object({ listaPrecioId: z.string().uuid(), precio: montoEnPesos }))
  .refine((precios) => new Set(precios.map(({ listaPrecioId }) => listaPrecioId)).size === precios.length,
    "Ingresa un solo precio por lista")
  .default([]);
const fichaSchema = {
  subfamilia: z.string().trim().max(120).optional().nullable(),
  tipoImpuesto: z.enum(["iva19", "exento"]).optional(),
  ventaPublico: z.boolean().optional(),
  inventariable: z.boolean().optional(),
  mostrarPrecio: z.boolean().optional(),
  ventaVolumen: z.boolean().optional(),
  esPack: z.boolean().optional(),
  imagenUrl: imagenUrl.optional().nullable(),
  imagenArchivo: imagenArchivo.optional().nullable(),
};

const productoSchema = z.object({
  ...fichaSchema,
  codigoBarras: z.preprocess(
    (v) => (v === "" ? null : v),
    z.string().trim().min(1).nullable().optional()
  ),
  nombre: z.string().trim().min(1, "El nombre es obligatorio"),
  categoriaId: z.string().uuid().optional().nullable(),
  precioCompra: precioOpcional.default(0),
  precioVenta: montoEnPesos,
  preciosListas: preciosListasSchema,
  stock: z.coerce.number().int().nonnegative().optional().default(0),
  stockMinimo: z.coerce.number().int().nonnegative().optional().default(0),
  unidadId: z.string().uuid("Selecciona una unidad"),
  proveedorId: z.string().uuid().optional().nullable(),
  activo: z.boolean().optional(),
});

// Esquema de actualización aparte (no derivado de .partial()): los campos con .default() en
// productoSchema aplicarían ese default en cada PUT que los omita, pisando el valor guardado.
// El stock tampoco se actualiza aquí: solo a través de /movimientos, para mantener el registro de auditoría.
const productoUpdateSchema = z.object({
  ...fichaSchema,
  codigoBarras: z.preprocess(
    (v) => (v === "" ? null : v),
    z.string().trim().min(1).nullable().optional()
  ),
  nombre: z.string().trim().min(1, "El nombre es obligatorio").optional(),
  categoriaId: z.string().uuid().optional().nullable(),
  precioCompra: precioOpcional,
  precioVenta: precioOpcional,
  stockMinimo: z.coerce.number().int().nonnegative().optional(),
  unidadId: z.string().uuid("Selecciona una unidad").optional(),
  proveedorId: z.string().uuid().optional().nullable(),
  activo: z.boolean().optional(),
});

function serialize({ foto, imagenExterna, sku, ...producto }) {
  return {
    ...(producto.stockBodegas ? conStockCaja(producto) : producto),
    precioCompra: Number(producto.precioCompra),
    precioVenta: Number(producto.precioVenta),
    imagenUrl: foto ? `/api/productos/${producto.id}/imagen?v=${foto.actualizadoEn.getTime()}` : imagenExterna ?? null,
  };
}

async function guardarFoto(tx, productoId, archivo, enlace) {
  if (archivo) {
    await tx.productoImagen.upsert({ where: { productoId }, create: { productoId, ...archivo }, update: archivo });
  } else if (archivo !== undefined || enlace !== undefined) {
    await tx.productoImagen.deleteMany({ where: { productoId } });
  }
}

async function obtenerImagen(req, res) {
  const foto = await prisma.productoImagen.findUnique({ where: { productoId: req.params.id } });
  if (!foto) throw new HttpError(404, "La imagen del producto no existe");
  res.set({ "Cache-Control": "private, no-cache", "X-Content-Type-Options": "nosniff" });
  res.type(foto.mime).send(foto.datos);
}

async function siguienteCodigo(db) {
  for (;;) {
    const [{ numero }] = await db.$queryRaw`SELECT nextval('producto_ean13_seq') AS numero`;
    const base = `20${String(numero).padStart(10, "0")}`;
    const suma = [...base].reduce((total, digito, i) => total + Number(digito) * (i % 2 === 0 ? 1 : 3), 0);
    const codigoBarras = `${base}${(10 - suma % 10) % 10}`;
    const existe = await db.producto.findUnique({ where: { codigoBarras }, select: { id: true } });
    if (!existe) return codigoBarras;
  }
}

async function generarCodigo(req, res) {
  res.json({ codigoBarras: await siguienteCodigo(prisma) });
}

// GET /api/productos?q=&stockBajo=&activo=
async function listar(req, res) {
  const { q, stockBajo, activo } = req.query;

  const where = {};
  if (activo === "true") where.activo = true;
  if (activo === "false") where.activo = false;
  if (q) {
    where.OR = [
      { nombre: { contains: String(q), mode: "insensitive" } },
      { categoria: { nombre: { contains: String(q), mode: "insensitive" } } },
      { subfamilia: { contains: String(q), mode: "insensitive" } },
      { codigoBarras: { contains: String(q), mode: "insensitive" } },
    ];
  }

  const productos = (await prisma.producto.findMany({
    where,
    include: PRODUCTO_INCLUDE,
    orderBy: { nombre: "asc" },
  })).map(serialize);
  res.json(stockBajo === "true" ? productos.filter((p) => p.stock <= p.stockMinimo) : productos);
}

// GET /api/productos/:id
async function obtener(req, res) {
  const producto = await prisma.producto.findUnique({
    where: { id: req.params.id },
    include: PRODUCTO_INCLUDE,
  });
  if (!producto) return res.status(404).json({ error: "Producto no encontrado" });
  res.json(serialize(producto));
}

async function stockPorBodega(req, res) {
  const producto = await prisma.producto.findUnique({
    where: { id: req.params.id },
    select: {
      stockBodegas: {
        select: { cantidad: true, bodega: { select: { id: true, nombre: true, principal: true, activo: true } } },
        orderBy: [{ bodega: { principal: "desc" } }, { bodega: { nombre: "asc" } }],
      },
    },
  });
  if (!producto) throw new HttpError(404, "Producto no encontrado");
  res.json(producto.stockBodegas);
}

// POST /api/productos
async function crear(req, res) {
  const parsed = productoSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Datos inválidos", detalles: parsed.error.flatten() });
  }

  if (parsed.data.codigoBarras) {
    const dupBarras = await prisma.producto.findUnique({ where: { codigoBarras: parsed.data.codigoBarras } });
    if (dupBarras) return res.status(409).json({ error: "Ya existe un producto con ese código de barras" });
  }

  const producto = await prisma.$transaction(async (tx) => {
    await bloquearCatalogoBodegas(tx);
    const { imagenArchivo: archivo, imagenUrl: enlace, stock, preciosListas, ...datos } = parsed.data;
    if (preciosListas.length) {
      const ids = preciosListas.map(({ listaPrecioId }) => listaPrecioId);
      const listas = await tx.$queryRaw`
        SELECT id FROM listas_precio
        WHERE activo AND id IN (${Prisma.join(ids)})
        ORDER BY id FOR SHARE
      `;
      if (listas.length !== ids.length) throw new HttpError(409, "Una lista de precios ya no está disponible. Vuelve a abrir la ficha para actualizar las listas.");
    }
    const creado = await crearProductoCatalogo(tx, {
      ...datos, sku: randomUUID(), codigoBarras: datos.codigoBarras ?? await siguienteCodigo(tx), imagenExterna: archivo ? null : enlace,
    });
    if (preciosListas.length) {
      const precios = preciosListas.map((precio) => ({ ...precio, productoId: creado.id }));
      await tx.precioLista.createMany({ data: precios });
      await tx.historialPrecioLista.createMany({
        data: precios.map(({ listaPrecioId, productoId, precio }) => ({
          listaPrecioId, productoId, precioNuevo: precio, usuarioId: req.user.id,
        })),
      });
    }
    await inicializarStockProducto(tx, creado.id, stock, req.user.id);
    await guardarFoto(tx, creado.id, archivo, enlace);
    return tx.producto.findUniqueOrThrow({ where: { id: creado.id }, include: PRODUCTO_INCLUDE });
  });
  res.status(201).json(serialize(producto));
}

// PUT /api/productos/:id
async function actualizarProducto(req, res, schema) {
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Datos inválidos", detalles: parsed.error.flatten() });
  }

  const producto = await prisma.producto.findUnique({ where: { id: req.params.id } });
  if (!producto) return res.status(404).json({ error: "Producto no encontrado" });

  if (parsed.data.codigoBarras && parsed.data.codigoBarras !== producto.codigoBarras) {
    const dupBarras = await prisma.producto.findUnique({ where: { codigoBarras: parsed.data.codigoBarras } });
    if (dupBarras) return res.status(409).json({ error: "Ya existe un producto con ese código de barras" });
  }

  const actualizado = await prisma.$transaction(async (tx) => {
    // Bloquea la fila y relee los precios dentro de la transacción: con dos ediciones
    // simultáneas, el historial debe registrar el precio realmente anterior a cada cambio.
    await bloquearProductos(tx, [producto.id]);
    const previo = await tx.producto.findUniqueOrThrow({ where: { id: producto.id } });
    const cambiaPrecio =
      (parsed.data.precioCompra !== undefined && parsed.data.precioCompra !== Number(previo.precioCompra)) ||
      (parsed.data.precioVenta !== undefined && parsed.data.precioVenta !== Number(previo.precioVenta));
    const { imagenArchivo: archivo, imagenUrl: enlace, ...datos } = parsed.data;
    const upd = await tx.producto.update({
      where: { id: req.params.id },
      data: { ...datos, ...(archivo !== undefined || enlace !== undefined ? { imagenExterna: archivo ? null : enlace ?? null } : {}) },
    });
    await guardarFoto(tx, upd.id, archivo, enlace);

    if (cambiaPrecio) {
      await tx.historialPrecio.create({
        data: {
          productoId: producto.id,
          precioCompraAnterior: previo.precioCompra,
          precioCompraNuevo: upd.precioCompra,
          precioVentaAnterior: previo.precioVenta,
          precioVentaNuevo: upd.precioVenta,
          usuarioId: req.user?.id,
        },
      });
    }

    return tx.producto.findUniqueOrThrow({ where: { id: upd.id }, include: PRODUCTO_INCLUDE });
  });

  res.json(serialize(actualizado));
}

// GET /api/productos/:id/historial-precios
async function historialPrecios(req, res) {
  const producto = await prisma.producto.findUnique({ where: { id: req.params.id } });
  if (!producto) throw new HttpError(404, "Producto no encontrado");

  const historial = await prisma.historialPrecio.findMany({
    where: { productoId: req.params.id },
    include: { usuario: { select: { id: true, nombre: true } } },
    orderBy: { fecha: "desc" },
  });

  res.json(
    historial.map((h) => ({
      ...h,
      precioCompraAnterior: Number(h.precioCompraAnterior),
      precioCompraNuevo: Number(h.precioCompraNuevo),
      precioVentaAnterior: Number(h.precioVentaAnterior),
      precioVentaNuevo: Number(h.precioVentaNuevo),
    }))
  );
}

// DELETE /api/productos/:id
// Si el producto ya tiene historia (ventas, ventas en espera, movimientos de stock) o
// todavía tiene stock, se desactiva en lugar de borrarse físicamente: borrarlo eliminaría
// en cascada su kardex y dejaría unidades "desaparecidas" sin registro.
async function eliminar(req, res) {
  const productoId = req.params.id;
  const desactivado = await prisma.$transaction(async (tx) => {
    const [producto] = await bloquearProductos(tx, [productoId]);
    if (!producto) throw new HttpError(404, "Producto no encontrado");

    const dependencias = await Promise.all([
      tx.ventaItem.findFirst({ where: { productoId }, select: { id: true } }),
      tx.ventaEnEsperaItem.findFirst({ where: { productoId }, select: { id: true } }),
      tx.movimientoStock.findFirst({ where: { productoId }, select: { id: true } }),
      tx.ordenCompraItem.findFirst({ where: { productoId }, select: { id: true } }),
      tx.stockBodega.findFirst({ where: { productoId, cantidad: { not: 0 } }, select: { id: true } }),
    ]);
    if (dependencias.some(Boolean)) return tx.producto.update({
      where: { id: productoId }, data: { activo: false }, include: { stockBodegas: stockCajaInclude },
    });

    await tx.producto.delete({ where: { id: productoId } });
    return null;
  });
  if (desactivado) return res.json({ ...serialize(desactivado), _desactivado: true });
  res.status(204).send();
}

// Fila de importación masiva: el frontend ya parseó el CSV/Excel a JSON, aquí solo se valida
// y persiste. Si el código de barras ya existe se actualiza (sin tocar stock); si no,
// se crea con el stock inicial que traiga la fila.
// Una celda vacía (o columna ausente) queda `undefined`: al ACTUALIZAR no se toca ese campo
// (no se pisa con 0/null), y al CREAR se usa 0 para precioCompra, stock y stockMinimo.
const vacioAUndefined = (v) => (v === "" || v == null ? undefined : v);
const filaImportSchema = z.object({
  codigoBarras: z.string({ required_error: "Código de barras obligatorio" }).trim().min(1, "Código de barras obligatorio"),
  nombre: z.string().trim().min(1, "Nombre obligatorio"),
  categoria: z.preprocess((v) => (v === "" ? null : v), z.string().trim().optional().nullable()),
  precioCompra: z.preprocess(vacioAUndefined, montoEnPesos.optional()),
  precioVenta: z.preprocess(
    (v) => (v === "" || v == null ? undefined : v),
    montoEnPesos
  ),
  stock: z.preprocess(vacioAUndefined, z.coerce.number().int().nonnegative("Stock inválido").optional()),
  stockMinimo: z.preprocess(vacioAUndefined, z.coerce.number().int().nonnegative("Stock mínimo inválido").optional()),
  unidad: z.preprocess((v) => (v === "" ? null : v), z.string().trim().optional().nullable()),
  proveedor: z.preprocess((v) => (v === "" ? null : v), z.string().trim().optional().nullable()),
});

const importarSchema = z.object({
  productos: z.array(z.record(z.string(), z.unknown())).min(1, "El archivo no tiene filas").max(2000, "Máximo 2000 filas por importación"),
});

// POST /api/productos/importar — recibe filas ya parseadas (CSV/Excel leído en el navegador).
// Se procesa fila por fila (no en una sola transacción) para poder reportar éxito/error por fila.
async function importar(req, res) {
  const parsed = importarSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Datos inválidos", detalles: parsed.error.flatten() });
  }

  const resultados = [];
  let creados = 0;
  let actualizados = 0;
  let errores = 0;

  // unidadId es obligatorio en Producto: si una fila de creación no trae unidad (o no
  // coincide con ninguna existente), cae en esta por defecto.
  const unidadDefecto =
    (await prisma.unidad.findFirst({ where: { nombre: { equals: "pieza", mode: "insensitive" } } })) ??
    (await prisma.unidad.findFirst({ orderBy: { nombre: "asc" } }));

  for (let i = 0; i < parsed.data.productos.length; i++) {
    const fila = i + 1;
    const raw = parsed.data.productos[i];
    const filaParsed = filaImportSchema.safeParse(raw);

    if (!filaParsed.success) {
      errores++;
      const mensaje = Object.values(filaParsed.error.flatten().fieldErrors).flat().join("; ") || "Datos inválidos";
      resultados.push({ fila, codigoBarras: typeof raw.codigoBarras === "string" ? raw.codigoBarras : null, ok: false, error: mensaje });
      continue;
    }

    const { proveedor: proveedorNombre, categoria: categoriaNombre, unidad: unidadNombre, ...datos } = filaParsed.data;

    try {
      let proveedorId;
      let categoriaId;
      let unidadId;
      const notas = [];
      if (proveedorNombre) {
        const prov = await prisma.proveedor.findFirst({ where: { nombre: { equals: proveedorNombre, mode: "insensitive" } } });
        if (prov) proveedorId = prov.id;
        else notas.push(`Proveedor "${proveedorNombre}" no encontrado, se dejó sin asignar`);
      }
      if (categoriaNombre) {
        const cat = await prisma.categoria.findFirst({ where: { nombre: { equals: categoriaNombre, mode: "insensitive" } } });
        if (cat) categoriaId = cat.id;
        else notas.push(`Categoría "${categoriaNombre}" no encontrada, se dejó sin asignar`);
      }
      if (unidadNombre) {
        const uni = await prisma.unidad.findFirst({ where: { nombre: { equals: unidadNombre, mode: "insensitive" } } });
        if (uni) unidadId = uni.id;
        else notas.push(`Unidad "${unidadNombre}" no encontrada, se usó la unidad por defecto`);
      }
      const nota = notas.length > 0 ? notas.join("; ") : undefined;

      const existente = await prisma.producto.findUnique({ where: { codigoBarras: datos.codigoBarras } });

      if (existente) {
        // El stock nunca se toca al actualizar (se mueve con entradas/salidas); los campos
        // vacíos en la fila quedan undefined y Prisma los ignora.
        const { stock, ...actualizables } = datos;
        const cambiaPrecio =
          (actualizables.precioCompra !== undefined && actualizables.precioCompra !== Number(existente.precioCompra)) ||
          actualizables.precioVenta !== Number(existente.precioVenta);
        const actualizado = await prisma.$transaction(async (tx) => {
          const upd = await tx.producto.update({
            where: { id: existente.id },
            data: {
              ...actualizables,
              ...(proveedorId !== undefined ? { proveedorId } : {}),
              ...(categoriaId !== undefined ? { categoriaId } : {}),
              ...(unidadId !== undefined ? { unidadId } : {}),
            },
          });
          // Igual que la edición manual: un cambio de precio por importación queda en el historial.
          if (cambiaPrecio) {
            await tx.historialPrecio.create({
              data: {
                productoId: existente.id,
                precioCompraAnterior: existente.precioCompra,
                precioCompraNuevo: upd.precioCompra,
                precioVentaAnterior: existente.precioVenta,
                precioVentaNuevo: upd.precioVenta,
                usuarioId: req.user?.id,
              },
            });
          }
          return upd;
        });
        actualizados++;
        resultados.push({ fila, codigoBarras: actualizado.codigoBarras, ok: true, accion: "actualizado", nota });
      } else {
        const unidadFinal = unidadId ?? unidadDefecto?.id;
        if (!unidadFinal) throw new HttpError(409, "No hay unidades configuradas en el sistema");
        const creado = await prisma.$transaction(async (tx) => {
          await bloquearCatalogoBodegas(tx);
          const { stock = 0, ...campos } = datos;
          const p = await crearProductoCatalogo(tx, {
            precioCompra: 0,
            stockMinimo: 0,
            ...Object.fromEntries(Object.entries(campos).filter(([, v]) => v !== undefined)),
            sku: randomUUID(),
            proveedorId: proveedorId ?? null,
            categoriaId: categoriaId ?? null,
            unidadId: unidadFinal,
          });
          await inicializarStockProducto(tx, p.id, stock, req.user.id);
          return p;
        });
        creados++;
        resultados.push({ fila, codigoBarras: creado.codigoBarras, ok: true, accion: "creado", nota });
      }
    } catch (e) {
      errores++;
      // Solo se muestran los mensajes pensados para el usuario; un error inesperado se
      // registra en el servidor y la fila informa un texto genérico (sin detalles internos).
      let error = "No se pudo guardar la fila";
      if (e.code === "P2002") error = "El código de barras ya existe";
      else if (e instanceof HttpError) error = e.message;
      else console.error(`Importación de productos, fila ${fila}:`, e);
      resultados.push({ fila, codigoBarras: datos.codigoBarras, ok: false, error });
    }
  }

  res.json({ resumen: { total: parsed.data.productos.length, creados, actualizados, errores }, resultados });
}

const preciosUpdateSchema = productoUpdateSchema.pick({ precioCompra: true, precioVenta: true }).strict();
const actualizar = (req, res) => actualizarProducto(req, res, productoUpdateSchema);
const actualizarPrecios = (req, res) => actualizarProducto(req, res, preciosUpdateSchema);

module.exports = { listar, obtener, stockPorBodega, obtenerImagen, generarCodigo, crear, actualizar, actualizarPrecios, eliminar, historialPrecios, importar };
