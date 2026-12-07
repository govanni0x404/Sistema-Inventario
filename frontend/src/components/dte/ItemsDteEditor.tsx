import { useEffect, useId, useMemo, useState } from "react";
import { Plus, Search, Trash2 } from "lucide-react";
import { productosApi } from "@/api/productos";
import { ApiError } from "@/api/client";
import type { Producto } from "@/types/producto";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { matchesSearch, normalizeSearch } from "@/lib/search";
import { money } from "@/lib/format";
import { itemVacio, nuevaClave, type ItemEditable } from "@/lib/itemsDte";

/** Lista editable de ítems: buscar productos del catálogo o agregar líneas manuales. */
export default function ItemsDteEditor({ items, cambiar, ayudaPrecio, sinCodigo = false }: {
  items: ItemEditable[];
  cambiar: (items: ItemEditable[]) => void;
  ayudaPrecio?: string;
  sinCodigo?: boolean;
}) {
  const id = useId();
  const [productos, setProductos] = useState<Producto[] | null>(null);
  const [errorProductos, setErrorProductos] = useState<string | null>(null);
  const [intento, setIntento] = useState(0);
  const [q, setQ] = useState("");

  useEffect(() => {
    let vigente = true;
    productosApi.listar()
      .then((lista) => { if (vigente) { setProductos(lista); setErrorProductos(null); } })
      .catch((e) => { if (vigente) setErrorProductos(e instanceof ApiError ? e.message : "No se pudieron cargar los productos"); });
    return () => { vigente = false; };
  }, [intento]);

  const resultados = useMemo(() => {
    const term = normalizeSearch(q);
    if (!term || !productos) return [];
    return productos.filter((p) => p.activo && matchesSearch(term, [p.nombre, p.codigoBarras])).slice(0, 8);
  }, [q, productos]);

  const agregarProducto = (p: Producto) => {
    const existente = items.find((it) => it.productoId === p.id);
    if (existente) {
      cambiar(items.map((it) => it === existente ? { ...it, cantidad: String((Number(it.cantidad) || 0) + 1) } : it));
    } else {
      cambiar([...items, {
        clave: nuevaClave(), productoId: p.id, nombre: p.nombre, codigo: p.codigoBarras ?? "", cantidad: "1",
        precio: String(Math.round(p.precioVenta)), exento: p.tipoImpuesto === "exento",
      }]);
    }
    setQ("");
  };

  const actualizar = (clave: string, cambios: Partial<ItemEditable>) => cambiar(items.map((it) => it.clave === clave ? { ...it, ...cambios } : it));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-56 flex-1">
          <Search size={16} aria-hidden="true" className="absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar producto por nombre o código"
            aria-label="Buscar producto para agregar" aria-controls={`${id}-resultados`} disabled={!productos}
            onKeyDown={(e) => { if (e.key === "Enter" && resultados[0]) { e.preventDefault(); agregarProducto(resultados[0]); } }} />
        </div>
        <Button type="button" variant="outline" onClick={() => cambiar([...items, itemVacio()])}><Plus size={16} /> Línea manual</Button>
      </div>
      {!productos && !errorProductos && <p role="status" className="text-xs text-muted-foreground">Cargando productos…</p>}
      {errorProductos && (
        <p role="alert" className="text-xs text-destructive">
          {errorProductos}. <button type="button" className="underline" onClick={() => { setErrorProductos(null); setIntento((n) => n + 1); }}>Reintentar</button>
        </p>
      )}
      {resultados.length > 0 && (
        <ul id={`${id}-resultados`} aria-label="Productos encontrados" className="max-h-56 divide-y overflow-y-auto rounded-lg border bg-card">
          {resultados.map((p) => (
            <li key={p.id}>
              <button type="button" className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
                onClick={() => agregarProducto(p)}>
                <span className="min-w-0">
                  <span className="block truncate font-medium">{p.nombre}</span>
                  <span className="block font-mono text-xs text-muted-foreground">{p.codigoBarras ?? "Sin código"}{p.tipoImpuesto === "exento" ? " · exento" : ""}</span>
                </span>
                <span className="money shrink-0 font-mono text-xs">{money(p.precioVenta)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {items.length === 0 ? (
        <p className="rounded-lg border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">Sin ítems. Busca un producto o agrega una línea manual.</p>
      ) : (
        <ol className="space-y-2">
          {items.map((it, i) => {
            const base = `${id}-${it.clave}`;
            return (
              <li key={it.clave} className="grid gap-2 rounded-xl border bg-card p-3 sm:grid-cols-2 sm:items-end lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_6rem_8rem_auto]">
                <div className={sinCodigo ? "space-y-1 sm:col-span-2 lg:col-span-2" : "space-y-1 sm:col-span-2 lg:col-span-1"}>
                  <Label htmlFor={`${base}-nombre`} className="text-xs">Ítem {i + 1}{it.productoId ? " · del catálogo" : ""}</Label>
                  <Input id={`${base}-nombre`} value={it.nombre} maxLength={80} required={!it.productoId}
                    onChange={(e) => actualizar(it.clave, { nombre: e.target.value })} placeholder="Descripción" />
                </div>
                {!sinCodigo && (
                  <div className="space-y-1 sm:col-span-2 lg:col-span-1">
                    <Label htmlFor={`${base}-codigo`} className="text-xs">Código</Label>
                    <Input id={`${base}-codigo`} value={it.codigo} maxLength={35} onChange={(e) => actualizar(it.clave, { codigo: e.target.value })} />
                  </div>
                )}
                <div className="space-y-1">
                  <Label htmlFor={`${base}-cantidad`} className="text-xs">Cantidad</Label>
                  <Input id={`${base}-cantidad`} type="number" min={0} step="any" inputMode="decimal" value={it.cantidad} required
                    onChange={(e) => actualizar(it.clave, { cantidad: e.target.value })} className="text-right" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`${base}-precio`} className="text-xs">Precio unit. (IVA incl.)</Label>
                  <Input id={`${base}-precio`} type="number" min={0} step={1} inputMode="numeric" value={it.precio} placeholder="0"
                    onChange={(e) => actualizar(it.clave, { precio: e.target.value })} className="money text-right" />
                </div>
                <div className="flex items-center justify-between gap-3 sm:col-span-2 sm:justify-end lg:col-span-1">
                  <label className="flex items-center gap-2 text-xs">
                    <Checkbox checked={it.exento} onCheckedChange={(v) => actualizar(it.clave, { exento: v === true })} aria-label={`Ítem ${i + 1} exento de IVA`} />
                    Exento
                  </label>
                  <span className="money min-w-20 text-right font-mono text-sm font-semibold">{money(Math.round((Number(it.cantidad) || 0) * (Number(it.precio) || 0)))}</span>
                  <Button type="button" variant="ghost" size="icon" className="text-destructive hover:text-destructive" aria-label={`Quitar ítem ${i + 1}`}
                    onClick={() => cambiar(items.filter((x) => x.clave !== it.clave))}><Trash2 size={15} /></Button>
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {ayudaPrecio && <p className="text-xs text-muted-foreground">{ayudaPrecio}</p>}
    </div>
  );
}
