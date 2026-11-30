import { useEffect, useMemo, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Copy, Ellipsis, Plus, Search } from "lucide-react";
import { productosApi } from "@/api/productos";
import { listasPrecioApi } from "@/api/listasPrecio";
import { ApiError } from "@/api/client";
import type { Producto } from "@/types/producto";
import { NOMBRE_LISTA_PUBLICO, nombreListaVisible, type HistorialPrecioLista, type ListaPrecio, type PrecioLista } from "@/types/listaPrecio";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import ConfirmDialog from "@/components/ConfirmDialog";
import PrecioForm from "@/components/PrecioForm";
import CopiarPreciosDialog from "@/components/CopiarPreciosDialog";
import DataPagination from "@/components/DataPagination";
import { usePagedList } from "@/hooks/usePagedList";
import { matchesSearch, normalizeSearch } from "@/lib/search";
import { cn } from "@/lib/utils";
import { LOCALE, money } from "@/lib/format";

const PUBLICO = "publico";

export default function PreciosPage() {
  const [productos, setProductos] = useState<Producto[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [editando, setEditando] = useState<Producto | null>(null);
  const [saving, setSaving] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]> | undefined>();
  const [modalLista, setModalLista] = useState<"crear" | "copiar" | "renombrar" | null>(null);
  const [nombreLista, setNombreLista] = useState("");
  const [creando, setCreando] = useState(false);
  const [errorLista, setErrorLista] = useState("");
  const [listas, setListas] = useState<ListaPrecio[]>([]);
  const [errorCatalogo, setErrorCatalogo] = useState("");
  const [listaId, setListaId] = useState(PUBLICO);
  const [recargaPrecios, setRecargaPrecios] = useState(0);
  const [resultado, setResultado] = useState<{ clave: string; items?: PrecioLista[]; error?: string }>();
  const [listaPorEliminar, setListaPorEliminar] = useState<ListaPrecio | null>(null);
  const [cambiandoLista, setCambiandoLista] = useState(false);
  const [resultadoHistorial, setHistorial] = useState<{ clave: string; datos: HistorialPrecioLista[] | "cargando" | "error" } | null>(null);
  const lista = listas.find((item) => item.id === listaId);
  const clavePrecios = `${listaId}:${recargaPrecios}`;
  const preciosLista = resultado?.clave === clavePrecios ? resultado : undefined;
  const preciosPorProducto = useMemo(() => new Map(preciosLista?.items?.map((item) => [item.productoId, item.precio])), [preciosLista]);
  const claveHistorial = `${listaId}:${editando?.id ?? ""}`;
  const historial = resultadoHistorial?.clave === claveHistorial ? resultadoHistorial.datos : null;

  async function cargar() {
    try {
      setLoadError(null);
      setProductos(await productosApi.listar());
    } catch (e) {
      setLoadError(e instanceof ApiError ? e.message : "No se pudo conectar con el servidor");
    }
  }

  async function cargarListas() {
    setErrorCatalogo("");
    try {
      setListas(await listasPrecioApi.listar());
    } catch {
      setErrorCatalogo("No se pudieron cargar las listas adicionales.");
    }
  }

  useEffect(() => { void cargar(); void cargarListas(); }, []);

  useEffect(() => {
    if (listaId === PUBLICO) return;
    let vigente = true;
    listasPrecioApi.precios(listaId).then((items) => {
      if (vigente) setResultado({ clave: clavePrecios, items });
    }).catch((e) => {
      if (vigente) setResultado({ clave: clavePrecios, error: e instanceof ApiError ? e.message : "No se pudieron cargar los precios de la lista" });
    });
    return () => { vigente = false; };
  }, [listaId, clavePrecios]);

  const filtrados = useMemo(() => {
    const consulta = normalizeSearch(q);
    return (productos ?? []).filter((p) => matchesSearch(consulta, [p.nombre, p.codigoBarras, p.categoria?.nombre]));
  }, [productos, q]);

  const { page, setPage, pageItems, totalItems, pageSize } = usePagedList(filtrados, 10, q);

  function editar(p: Producto) {
    setFieldErrors(undefined);
    setHistorial(null);
    setEditando(p);
  }

  async function guardar(data: { precioCompra: number; precioVenta: number }) {
    if (!editando || saving) return;
    setSaving(true);
    setFieldErrors(undefined);
    try {
      if (lista) {
        const actualizado = await listasPrecioApi.guardarPrecio(lista.id, editando.id, data.precioVenta);
        setResultado((prev) => prev?.clave === clavePrecios ? {
          clave: clavePrecios, items: [...(prev.items ?? []).filter((p) => p.productoId !== editando.id), actualizado],
        } : prev);
      } else {
        const actualizado = await productosApi.actualizarPrecios(editando.id, data);
        setProductos((prev) => prev?.map((p) => p.id === actualizado.id ? actualizado : p) ?? null);
      }
      toast.success("Precios actualizados");
      setEditando(null);
    } catch (e) {
      if (e instanceof ApiError) {
        setFieldErrors((e.detalles as { fieldErrors?: Record<string, string[]> })?.fieldErrors);
      }
      toast.error(e instanceof ApiError ? e.message : "Error al guardar los precios");
    } finally {
      setSaving(false);
    }
  }

  async function guardarLista(e: FormEvent) {
    e.preventDefault();
    if (!nombreLista.trim() || creando) return;
    setCreando(true);
    setErrorLista("");
    try {
      const editandoLista = modalLista === "renombrar" && lista;
      const datos = { nombre: nombreLista.trim() };
      const guardada = editandoLista ? await listasPrecioApi.actualizar(editandoLista.id, datos) : await listasPrecioApi.crear(datos);
      setListas((actual) => [...actual.filter((item) => item.id !== guardada.id), guardada].sort((a, b) => a.nombre.localeCompare(b.nombre, "es-CL")));
      setListaId(guardada.id);
      setPage(1);
      toast.success(editandoLista ? "Lista renombrada" : "Lista de precios creada");
      setModalLista(null);
    } catch (e) {
      const campo = e instanceof ApiError ? (e.detalles as { fieldErrors?: { nombre?: string[] } } | undefined)?.fieldErrors?.nombre?.[0] : undefined;
      setErrorLista(campo ?? (e instanceof ApiError ? e.message : "No se pudo guardar la lista"));
    } finally {
      setCreando(false);
    }
  }

  async function cambiarEstado(item: ListaPrecio) {
    if (cambiandoLista) return;
    setCambiandoLista(true);
    try {
      const actualizada = await listasPrecioApi.actualizar(item.id, { activo: !item.activo });
      setListas((actual) => actual.map((l) => l.id === actualizada.id ? actualizada : l));
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "No se pudo cambiar el estado de la lista");
    } finally { setCambiandoLista(false); }
  }

  async function eliminarLista(item: ListaPrecio) {
    setListaPorEliminar(null);
    setCambiandoLista(true);
    try {
      const desactivada = await listasPrecioApi.eliminar(item.id);
      if (desactivada) {
        setListas((actual) => actual.map((l) => l.id === desactivada.id ? desactivada : l));
        toast.success("Lista desactivada. Se conserva su historial.");
      } else {
        setListas((actual) => actual.filter((l) => l.id !== item.id));
        setListaId(PUBLICO);
        toast.success("Lista eliminada");
      }
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "No se pudo eliminar la lista");
    } finally { setCambiandoLista(false); }
  }

  async function quitarPrecioPropio() {
    if (!lista || !editando || saving) return;
    setSaving(true);
    try {
      await listasPrecioApi.quitarPrecio(lista.id, editando.id);
      setRecargaPrecios((n) => n + 1);
      setEditando(null);
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "No se pudo quitar el precio propio");
    } finally { setSaving(false); }
  }

  async function cargarHistorial() {
    if (!lista || !editando) return;
    setHistorial({ clave: claveHistorial, datos: "cargando" });
    try {
      const datos = await listasPrecioApi.historialPrecio(lista.id, editando.id);
      setHistorial((prev) => prev?.clave === claveHistorial ? { clave: claveHistorial, datos } : prev);
    } catch {
      setHistorial((prev) => prev?.clave === claveHistorial ? { clave: claveHistorial, datos: "error" } : prev);
    }
  }

  const cargandoPrecios = listaId !== PUBLICO && !preciosLista;
  const errorPrecios = preciosLista?.error;
  const renombrando = modalLista === "renombrar";

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:flex-1">
          <div className="flex min-w-0 items-center gap-1">
            <select aria-label="Seleccionar lista de precios" className="h-9 max-w-56 rounded-md border bg-background px-2 text-sm font-semibold"
              value={listaId} disabled={cambiandoLista} onChange={(e) => { setListaId(e.target.value); setResultado(undefined); setPage(1); }}>
              <option value={PUBLICO}>{NOMBRE_LISTA_PUBLICO}</option>
              {listas.map((item) => <option key={item.id} value={item.id}>
                {nombreListaVisible(item.nombre)}{item.activo ? "" : " (inactiva)"}
              </option>)}
            </select>
            {lista && <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="outline" size="icon" aria-label="Acciones de la lista" disabled={cambiandoLista}><Ellipsis size={17} /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem onSelect={() => { setNombreLista(lista.nombre); setErrorLista(""); setModalLista("renombrar"); }}>Renombrar lista</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void cambiarEstado(lista)}>{lista.activo ? "Desactivar lista" : "Activar lista"}</DropdownMenuItem>
                <DropdownMenuItem variant="destructive" onSelect={() => setListaPorEliminar(lista)}>Eliminar lista</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>}
          </div>
          <div className="relative w-full sm:min-w-44 sm:max-w-[25rem] sm:flex-1">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input className="pl-9" aria-label="Buscar productos" placeholder="Nombre, código o familia" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" onClick={() => { setNombreLista(""); setErrorLista(""); setModalLista("crear"); }}>
            <Plus size={16} /> Nueva lista de precios
          </Button>
          <Button type="button" variant="outline" disabled={!productos?.length || !!loadError} onClick={() => setModalLista("copiar")}>
            <Copy size={16} /> Copiar precios
          </Button>
        </div>
      </div>

      {errorCatalogo && <p role="alert" className="mb-3 text-sm text-destructive">
        {errorCatalogo} <button type="button" className="underline" onClick={cargarListas}>Reintentar</button>
      </p>}
      {loadError && <p role="alert" className="py-10 text-center text-sm text-destructive">
        {loadError} <button type="button" className="underline" onClick={cargar}>Reintentar</button>
      </p>}
      {errorPrecios && <p role="alert" className="py-10 text-center text-sm text-destructive">
        {errorPrecios} <button type="button" className="underline" onClick={() => setRecargaPrecios((n) => n + 1)}>Reintentar</button>
      </p>}
      {!loadError && !errorPrecios && (productos === null || cargandoPrecios) && <div className="space-y-2">
        {[...Array(5)].map((_, i) => <Skeleton key={i} className="h-12 w-full" />)}
      </div>}
      {!loadError && !errorPrecios && !cargandoPrecios && productos !== null && filtrados.length === 0 && (
        <p className="py-10 text-center text-sm text-muted-foreground">No hay productos que coincidan.</p>
      )}

      {!loadError && !errorPrecios && !cargandoPrecios && filtrados.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Producto</TableHead>
                <TableHead>Compra</TableHead>
                <TableHead>Margen</TableHead>
                <TableHead className="text-right">Venta</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pageItems.map((p) => {
                const precio = preciosPorProducto.get(p.id) ?? p.precioVenta;
                const margen = precio - p.precioCompra;
                return <TableRow key={p.id} className="cursor-pointer focus-within:bg-primary/5" onClick={() => editar(p)}>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-2">
                      <button type="button" className="rounded text-left font-medium hover:text-primary focus-visible:outline-2 focus-visible:outline-ring"
                        aria-label={`Editar precios de ${p.nombre}`} onClick={(e) => { e.stopPropagation(); editar(p); }}>{p.nombre}</button>
                      {p.codigoBarras && <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground">{p.codigoBarras}</span>}
                    </div>
                  </TableCell>
                  <TableCell className="font-mono text-sm text-muted-foreground">{money(p.precioCompra)}</TableCell>
                  <TableCell className={cn("font-mono text-sm", margen < 0 && "text-destructive")}>{money(margen)}</TableCell>
                  <TableCell className="text-right font-mono text-sm font-semibold text-primary">{money(precio)}</TableCell>
                </TableRow>;
              })}
            </TableBody>
          </Table>
        </div>
      )}

      {!loadError && !errorPrecios && !cargandoPrecios && <DataPagination page={page} totalItems={totalItems} pageSize={pageSize} onPageChange={setPage} />}

      <Dialog open={!!editando} onOpenChange={(o) => { if (!o && !saving) setEditando(null); }}>
        <DialogContent showCloseButton={!saving}>
          <DialogHeader>
            <DialogTitle>Editar precios</DialogTitle>
            <DialogDescription className="sr-only">{lista ? `Edita el precio de venta en ${nombreListaVisible(lista.nombre)}.` : "Actualiza el precio de compra y el precio público de venta."}</DialogDescription>
          </DialogHeader>
          {editando && <PrecioForm producto={{ ...editando, precioVenta: preciosPorProducto.get(editando.id) ?? editando.precioVenta }}
            soloVenta={!!lista} fieldErrors={fieldErrors} onCancel={() => { if (!saving) setEditando(null); }} onSave={guardar} saving={saving}
            acciones={lista && <div className="space-y-2">
              <div className="flex flex-wrap gap-2">
                {preciosPorProducto.has(editando.id) && <Button type="button" size="sm" variant="outline" disabled={saving} onClick={quitarPrecioPropio}>
                  Usar precio de {NOMBRE_LISTA_PUBLICO}
                </Button>}
                <Button type="button" size="sm" variant="ghost" disabled={saving || historial === "cargando"} onClick={cargarHistorial}>
                  {historial === "cargando" ? "Cargando historial…" : "Ver historial"}
                </Button>
              </div>
              {historial === "error" && <p role="alert" className="text-xs text-destructive">No se pudo cargar el historial.</p>}
              {Array.isArray(historial) && (historial.length ? <ul className="max-h-32 divide-y overflow-auto rounded-md border text-xs">
                {historial.map((h) => <li key={h.id} className="flex justify-between gap-2 px-2 py-1.5">
                  <span>{new Date(h.fecha).toLocaleString(LOCALE)}{h.usuario ? ` · ${h.usuario.nombre}` : ""}</span>
                  <span>{h.precioAnterior === null ? "Precio público" : money(h.precioAnterior)} → {h.precioNuevo === null ? "Precio público" : money(h.precioNuevo)}</span>
                </li>)}
              </ul> : <p className="text-xs text-muted-foreground">Sin cambios registrados.</p>)}
            </div>} />}
        </DialogContent>
      </Dialog>

      <Dialog open={modalLista === "crear" || renombrando} onOpenChange={(o) => { if (!o && !creando) setModalLista(null); }}>
        <DialogContent showCloseButton={!creando}>
          <DialogHeader>
            <DialogTitle>{renombrando ? "Renombrar lista" : "Nueva lista de precios"}</DialogTitle>
            <DialogDescription>{renombrando ? "Ingresa el nuevo nombre." : `La lista usará los precios de ${NOMBRE_LISTA_PUBLICO} hasta que asignes sus propios precios.`}</DialogDescription>
          </DialogHeader>
          <form className="space-y-4" onSubmit={guardarLista}>
            <div className="space-y-1.5">
              <Label htmlFor="precios-nombre-lista">Nombre de la lista</Label>
              <Input id="precios-nombre-lista" value={nombreLista} onChange={(e) => setNombreLista(e.target.value)} disabled={creando} required />
              {errorLista && <p role="alert" className="text-sm text-destructive">{errorLista}</p>}
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" disabled={creando} onClick={() => setModalLista(null)}>Cancelar</Button>
              <Button type="submit" disabled={creando || !nombreLista.trim()}>{creando ? "Guardando…" : renombrando ? "Guardar nombre" : "Crear lista"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {modalLista === "copiar" && productos && <CopiarPreciosDialog productos={productos} destinoInicial={lista?.id ?? ""}
        alCopiar={(destinoId) => { if (destinoId === listaId) setRecargaPrecios((n) => n + 1); }} cerrar={() => setModalLista(null)} />}
      <ConfirmDialog open={!!listaPorEliminar} title="¿Eliminar lista?"
        message={listaPorEliminar ? `Se eliminará la lista ${listaPorEliminar.nombre}. Si tiene precios o historial, se desactivará.` : ""}
        onCancel={() => setListaPorEliminar(null)} onConfirm={() => { if (listaPorEliminar) void eliminarLista(listaPorEliminar); }} />
    </div>
  );
}
