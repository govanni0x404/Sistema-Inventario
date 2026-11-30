import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { ApiError } from "@/api/client";
import { listasPrecioApi } from "@/api/listasPrecio";
import { NOMBRE_LISTA_PUBLICO, nombreListaVisible, type ListaPrecio } from "@/types/listaPrecio";
import type { Producto } from "@/types/producto";
import { usePagedList } from "@/hooks/usePagedList";
import { matchesSearch, normalizeSearch } from "@/lib/search";
import DataPagination from "./DataPagination";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";

const BASE = "base";

export default function CopiarPreciosDialog({ productos, destinoInicial, alCopiar, cerrar }: {
  productos: Producto[];
  destinoInicial: string;
  alCopiar: (listaId: string) => void;
  cerrar: () => void;
}) {
  const [listas, setListas] = useState<ListaPrecio[] | null>(null);
  const [origen, setOrigen] = useState(BASE);
  const [destino, setDestino] = useState(destinoInicial);
  const [todos, setTodos] = useState(true);
  const [seleccion, setSeleccion] = useState<string[]>([]);
  const [q, setQ] = useState("");
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);
  const { page, setPage, pageItems, totalItems, pageSize } = usePagedList(
    productos.filter((producto) => matchesSearch(normalizeSearch(q), [producto.nombre, producto.codigoBarras])), 8, q,
  );

  useEffect(() => {
    let vigente = true;
    listasPrecioApi.listar().then((datos) => { if (vigente) setListas(datos); }).catch(() => {
      if (vigente) setError("No se pudieron cargar las listas de precios");
    });
    return () => { vigente = false; };
  }, []);

  async function copiar(e: FormEvent) {
    e.preventDefault();
    if (!destino || (!todos && !seleccion.length) || guardando) return;
    setGuardando(true);
    setError("");
    try {
      const { total, cambios } = await listasPrecioApi.copiarPrecios(destino, {
        origenId: origen === BASE ? null : origen,
        productoIds: todos ? undefined : seleccion,
      });
      toast.success(cambios ? `Precios copiados para ${cambios} de ${total} productos` : "Los precios de destino ya están actualizados");
      alCopiar(destino);
      cerrar();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "No se pudieron copiar los precios");
    } finally { setGuardando(false); }
  }

  const claseSelect = "h-9 w-full rounded-md border bg-background px-2 text-sm";
  return <Dialog open onOpenChange={(abierto) => { if (!abierto && !guardando) cerrar(); }}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto" showCloseButton={!guardando}>
      <DialogHeader>
        <DialogTitle>Copiar precios</DialogTitle>
        <DialogDescription>La copia reemplaza los precios de los productos elegidos en la lista de destino.</DialogDescription>
      </DialogHeader>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {!listas && !error && <p role="status" className="text-sm text-muted-foreground">Cargando listas…</p>}
      {listas?.length === 0 && <p className="text-sm text-muted-foreground">Crea una lista de destino primero.</p>}
      {!!listas?.length && <form className="space-y-4" onSubmit={copiar}>
        <fieldset className="space-y-3" disabled={guardando}>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1.5 text-sm font-medium">Lista de origen
              <select className={claseSelect} value={origen} onChange={(e) => {
                setOrigen(e.target.value);
                if (destino === e.target.value) setDestino("");
              }}>
                <option value={BASE}>{NOMBRE_LISTA_PUBLICO}</option>
                {listas.map((lista) => <option key={lista.id} value={lista.id}>{nombreListaVisible(lista.nombre)}{lista.activo ? "" : " (inactiva)"}</option>)}
              </select>
            </label>
            <label className="grid gap-1.5 text-sm font-medium">Lista de destino
              <select required className={claseSelect} value={destino} onChange={(e) => setDestino(e.target.value)}>
                <option value="">Selecciona una lista</option>
                {listas.filter((lista) => lista.id !== origen).map((lista) => <option key={lista.id} value={lista.id}>{nombreListaVisible(lista.nombre)}{lista.activo ? "" : " (inactiva)"}</option>)}
              </select>
            </label>
          </div>
          <fieldset className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
            <legend className="mb-2 text-sm font-medium">Productos a copiar</legend>
            <label className="flex items-center gap-2"><input type="radio" name="alcance-copia-precios" checked={todos} onChange={() => setTodos(true)} /> Todos</label>
            <label className="flex items-center gap-2"><input type="radio" name="alcance-copia-precios" checked={!todos} onChange={() => setTodos(false)} /> Solo seleccionados</label>
          </fieldset>
          {!todos && <div className="space-y-2">
            <Label htmlFor="copiar-precios-buscar">Buscar productos</Label>
            <Input id="copiar-precios-buscar" placeholder="Nombre o código de barras" value={q} onChange={(e) => { setPage(1); setQ(e.target.value); }} />
            <p className="text-xs text-muted-foreground">{seleccion.length} seleccionados</p>
            {pageItems.length > 0 ? <ul className="divide-y rounded-md border">
              {pageItems.map((producto) => <li key={producto.id}>
                <label className="flex items-center gap-2 px-3 py-2 text-sm hover:bg-muted/50">
                  <input type="checkbox" checked={seleccion.includes(producto.id)} onChange={() => setSeleccion((actual) => (
                    actual.includes(producto.id) ? actual.filter((id) => id !== producto.id) : [...actual, producto.id]
                  ))} />
                  {producto.nombre} {producto.codigoBarras && <span className="text-xs text-muted-foreground">{producto.codigoBarras}</span>}
                </label>
              </li>)}
            </ul> : <p className="text-sm text-muted-foreground">No hay productos que coincidan.</p>}
            <DataPagination page={page} pageSize={pageSize} totalItems={totalItems} onPageChange={setPage} />
          </div>}
        </fieldset>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={guardando} onClick={cerrar}>Cancelar</Button>
          <Button type="submit" disabled={guardando || !destino || !productos.length || (!todos && !seleccion.length)}>{guardando ? "Copiando…" : "Copiar precios"}</Button>
        </DialogFooter>
      </form>}
    </DialogContent>
  </Dialog>;
}
