const { z } = require("zod");
const { Prisma } = require("@prisma/client");
const prisma = require("../lib/prisma");
const HttpError = require("../lib/HttpError");
const { registrarAuditoria } = require("../lib/auditoria");
const { montoEnPesos } = require("../lib/dinero");
const nombreLista = z.string().trim().min(1, "El nombre es obligatorio").refine(
  (nombre) => nombre.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/\s+/g, " ") !== "lista publico",
  "Lista Publico es el nombre de la lista predeterminada",
);

async function bloquearLista(tx, id, obligatoria = true) {
  const [lista] = await tx.$queryRaw`SELECT id, nombre FROM listas_precio WHERE id = ${id} FOR NO KEY UPDATE`;
  if (!lista && obligatoria) throw new HttpError(404, "Lista de precios no encontrada");
  return lista;
}

function serialize(l) {
  return { ...l };
}

function serializePrecio(p) {
  return {
    ...p,
    precio: Number(p.precio),
    producto: p.producto && { ...p.producto, precioVenta: Number(p.producto.precioVenta) },
  };
}

// GET /api/listas-precio?activo=true
async function listar(req, res) {
  const { activo } = req.query;
  const where = {};
  if (activo === "true") where.activo = true;
  if (activo === "false") where.activo = false;

  const listas = await prisma.listaPrecio.findMany({ where, orderBy: { nombre: "asc" } });
  res.json(listas.map(serialize));
}

const crearSchema = z.object({
  nombre: nombreLista,
  copiarPrecios: z.boolean().optional().default(false),
});

// POST /api/listas-precio — al crear, el usuario decide si copia los precios actuales
// (punto de partida editable) o arranca vacía (todo usa el precio base hasta que se
// edite explícitamente).
async function crear(req, res) {
  const parsed = crearSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Datos inválidos", detalles: parsed.error.flatten() });
  }

  const existente = await prisma.listaPrecio.findUnique({ where: { nombre: parsed.data.nombre } });
  if (existente) throw new HttpError(409, "Ya existe una lista de precios con ese nombre");

  const lista = await prisma.$transaction(async (tx) => {
    const creada = await tx.listaPrecio.create({ data: { nombre: parsed.data.nombre } });

    if (parsed.data.copiarPrecios) {
      const productos = await tx.producto.findMany({ where: { activo: true }, select: { id: true, precioVenta: true } });
      if (productos.length > 0) {
        await tx.precioLista.createMany({
          data: productos.map((p) => ({ listaPrecioId: creada.id, productoId: p.id, precio: p.precioVenta })),
        });
      }
    }

    return creada;
  });

  res.status(201).json(serialize(lista));
}

const actualizarSchema = z.object({
  nombre: nombreLista.optional(),
  activo: z.boolean().optional(),
});

// PUT /api/listas-precio/:id
async function actualizar(req, res) {
  const parsed = actualizarSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Datos inválidos", detalles: parsed.error.flatten() });
  }

  const existente = await prisma.listaPrecio.findUnique({ where: { id: req.params.id } });
  if (!existente) throw new HttpError(404, "Lista de precios no encontrada");

  if (parsed.data.nombre && parsed.data.nombre !== existente.nombre) {
    const duplicado = await prisma.listaPrecio.findUnique({ where: { nombre: parsed.data.nombre } });
    if (duplicado) throw new HttpError(409, "Ya existe una lista de precios con ese nombre");
  }

  const actualizada = await prisma.listaPrecio.update({ where: { id: req.params.id }, data: parsed.data });
  res.json(serialize(actualizada));
}

// DELETE /api/listas-precio/:id — si la lista ya tiene precios propios (o los tuvo
// alguna vez, según su historial), se desactiva en vez de borrarse (mismo patrón que
// Categoría/Unidad/Rol/Tipo de Turno: evita perder en silencio esa configuración de
// precios). Solo se borra de verdad una lista que nunca se llegó a usar.
async function eliminar(req, res) {
  const desactivada = await prisma.$transaction(async (tx) => {
    const lista = await bloquearLista(tx, req.params.id);
    const [tienePrecios, tieneHistorial] = await Promise.all([
      tx.precioLista.findFirst({ where: { listaPrecioId: lista.id } }),
      tx.historialPrecioLista.findFirst({ where: { listaPrecioId: lista.id } }),
    ]);
    if (tienePrecios || tieneHistorial) return tx.listaPrecio.update({ where: { id: lista.id }, data: { activo: false } });
    await tx.listaPrecio.delete({ where: { id: lista.id } });
    await registrarAuditoria(tx, { accion: "lista_precio_eliminada", usuarioId: req.user.id, detalle: lista.nombre });
    return null;
  });
  if (desactivada) return res.json({ ...serialize(desactivada), _desactivado: true });
  res.status(204).send();
}

// GET /api/listas-precio/:id/precios — todos los overrides de la lista, con datos del producto.
async function listarPrecios(req, res) {
  const lista = await prisma.listaPrecio.findUnique({ where: { id: req.params.id } });
  if (!lista) throw new HttpError(404, "Lista de precios no encontrada");

  const precios = await prisma.precioLista.findMany({
    where: { listaPrecioId: req.params.id },
    include: { producto: { select: { id: true, nombre: true, codigoBarras: true, precioVenta: true } } },
    orderBy: { producto: { nombre: "asc" } },
  });
  res.json(precios.map(serializePrecio));
}

const precioSchema = z.object({
  precio: montoEnPesos,
});

const copiarSchema = z.object({
  origenId: z.string().uuid().nullable(),
  productoIds: z.array(z.string().uuid()).min(1).optional(),
});

async function copiarPrecios(req, res) {
  const parsed = copiarSchema.safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, "Selecciona el origen y los productos que quieres copiar");
  const { origenId, productoIds } = parsed.data;
  const destinoId = req.params.id;
  if (origenId === destinoId) throw new HttpError(400, "Elige una lista de destino distinta de la de origen");
  const ids = productoIds && [...new Set(productoIds)];
  const filtro = ids ? Prisma.sql`WHERE p.id IN (SELECT jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))` : Prisma.empty;
  const resultado = await prisma.$transaction(async (tx) => {
    await bloquearLista(tx, destinoId);
    if (origenId) {
      const [origen] = await tx.$queryRaw`SELECT id FROM listas_precio WHERE id = ${origenId} FOR KEY SHARE`;
      if (!origen) throw new HttpError(404, "La lista de origen no existe");
    }
    const [datos] = await tx.$queryRaw`
      WITH productos_copia AS MATERIALIZED (
        SELECT p.id, d.precio AS anterior, COALESCE(o.precio, p."precioVenta") AS precio
        FROM productos p
        LEFT JOIN precios_lista o ON o."productoId" = p.id AND o."listaPrecioId" = ${origenId}::text
        LEFT JOIN precios_lista d ON d."productoId" = p.id AND d."listaPrecioId" = ${destinoId}
        ${filtro}
      ), cambios AS (
        INSERT INTO precios_lista (id, "listaPrecioId", "productoId", precio)
        SELECT gen_random_uuid()::text, ${destinoId}, id, precio FROM productos_copia
        WHERE anterior IS DISTINCT FROM precio ORDER BY id
        ON CONFLICT ("listaPrecioId", "productoId") DO UPDATE SET precio = EXCLUDED.precio
        RETURNING "productoId", precio
      ), historial AS (
        INSERT INTO historial_precios_lista (id, "listaPrecioId", "productoId", "precioAnterior", "precioNuevo", "usuarioId")
        SELECT gen_random_uuid()::text, ${destinoId}, c."productoId", p.anterior, c.precio, ${req.user.id}
        FROM cambios c JOIN productos_copia p ON p.id = c."productoId" RETURNING id
      )
      SELECT (SELECT COUNT(*) FROM productos_copia)::int AS total, (SELECT COUNT(*) FROM historial)::int AS cambios
    `;
    if (ids && datos.total !== ids.length) throw new HttpError(409, "Cambió el catálogo. Actualiza los productos antes de copiar");
    return datos;
  });
  res.json(resultado);
}

// PUT /api/listas-precio/:id/precios/:productoId — crea o actualiza el precio del producto en esta lista.
async function guardarPrecio(req, res) {
  const parsed = precioSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Datos inválidos", detalles: parsed.error.flatten() });
  }

  const guardado = await prisma.$transaction(async (tx) => {
    await bloquearLista(tx, req.params.id);
    const producto = await tx.producto.findUnique({ where: { id: req.params.productoId } });
    if (!producto) throw new HttpError(404, "Producto no encontrado");
    const anterior = await tx.precioLista.findUnique({
      where: { listaPrecioId_productoId: { listaPrecioId: req.params.id, productoId: req.params.productoId } },
    });
    const upd = await tx.precioLista.upsert({
      where: { listaPrecioId_productoId: { listaPrecioId: req.params.id, productoId: req.params.productoId } },
      update: { precio: parsed.data.precio },
      create: { listaPrecioId: req.params.id, productoId: req.params.productoId, precio: parsed.data.precio },
      include: { producto: { select: { id: true, nombre: true, codigoBarras: true, precioVenta: true } } },
    });
    await tx.historialPrecioLista.create({
      data: {
        listaPrecioId: req.params.id,
        productoId: req.params.productoId,
        precioAnterior: anterior?.precio ?? null,
        precioNuevo: parsed.data.precio,
        usuarioId: req.user?.id,
      },
    });
    return upd;
  });

  res.json(serializePrecio(guardado));
}

// DELETE /api/listas-precio/:id/precios/:productoId — quita el override (vuelve a usar el precio base).
async function quitarPrecio(req, res) {
  await prisma.$transaction(async (tx) => {
    if (!await bloquearLista(tx, req.params.id, false)) return;
    const anterior = await tx.precioLista.findUnique({
      where: { listaPrecioId_productoId: { listaPrecioId: req.params.id, productoId: req.params.productoId } },
    });
    if (!anterior) return;
    await tx.precioLista.delete({ where: { id: anterior.id } });
    await tx.historialPrecioLista.create({
      data: {
        listaPrecioId: req.params.id,
        productoId: req.params.productoId,
        precioAnterior: anterior.precio,
        precioNuevo: null,
        usuarioId: req.user?.id,
      },
    });
  });
  res.status(204).send();
}

// GET /api/listas-precio/:id/precios/:productoId/historial
async function historialPrecio(req, res) {
  const historial = await prisma.historialPrecioLista.findMany({
    where: { listaPrecioId: req.params.id, productoId: req.params.productoId },
    include: { usuario: { select: { id: true, nombre: true } } },
    orderBy: { fecha: "desc" },
  });
  res.json(
    historial.map((h) => ({
      ...h,
      precioAnterior: h.precioAnterior === null ? null : Number(h.precioAnterior),
      precioNuevo: h.precioNuevo === null ? null : Number(h.precioNuevo),
    }))
  );
}

module.exports = { listar, crear, actualizar, eliminar, listarPrecios, copiarPrecios, guardarPrecio, quitarPrecio, historialPrecio };
