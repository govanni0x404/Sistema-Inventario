import { Fragment, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Search, Plus, Pencil, Trash2, ChevronDown } from "lucide-react";
import { clientesApi } from "../api/clientes";
import { ApiError } from "../api/client";
import type { Cliente, ClienteConVentas } from "../types/cliente";
import { ETIQUETAS_PAGO } from "../types/venta";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import ConfirmDialog from "../components/ConfirmDialog";
import ClienteDialog from "../components/ClienteDialog";
import { faltantesFactura } from "../lib/clienteFactura";
import { Badge } from "@/components/ui/badge";
import DataPagination from "../components/DataPagination";
import { usePagedList } from "../hooks/usePagedList";
import { cn } from "@/lib/utils";
import { LOCALE, money } from "../lib/format";


type ModalState = { mode: "new" } | { mode: "edit"; data: Cliente } | null;

export default function ClientesPage() {
  const [clientes, setClientes] = useState<Cliente[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [modal, setModal] = useState<ModalState>(null);
  const [deleteTarget, setDeleteTarget] = useState<Cliente | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [detalle, setDetalle] = useState<ClienteConVentas | null>(null);
  const [detalleCargando, setDetalleCargando] = useState(false);

  const cargar = async () => {
    try {
      setLoadError(null);
      setClientes(await clientesApi.listar());
    } catch (e) {
      setLoadError(e instanceof ApiError ? e.message : "No se pudo conectar con el servidor");
    }
  };

  useEffect(() => {
    cargar();
  }, []);

  const filtered = useMemo(() => {
    if (!clientes) return [];
    const term = q.toLowerCase();
    const termRut = term.replace(/[.\s-]/g, "");
    return clientes.filter((c) => c.nombre.toLowerCase().includes(term)
      || (c.razonSocial ?? "").toLowerCase().includes(term)
      || (termRut !== "" && (c.rut ?? "").toLowerCase().replace(/[.\s-]/g, "").includes(termRut)));
  }, [clientes, q]);

  const { page, setPage, pageItems, totalItems, pageSize } = usePagedList(filtered, 10, q);

  const toggleExpand = async (cliente: Cliente) => {
    if (expanded === cliente.id) {
      setExpanded(null);
      setDetalle(null);
      return;
    }
    setExpanded(cliente.id);
    setDetalle(null);
    setDetalleCargando(true);
    try {
      setDetalle(await clientesApi.obtener(cliente.id));
    } catch {
      toast.error("No se pudo cargar el historial de compras");
    } finally {
      setDetalleCargando(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await clientesApi.eliminar(deleteTarget.id);
      setClientes((prev) => prev?.filter((c) => c.id !== deleteTarget.id) ?? null);
      toast.success("Cliente eliminado");
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "No se pudo eliminar el cliente");
    } finally {
      setDeleteTarget(null);
    }
  };

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <div className="relative flex-1 min-w-[200px]">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" placeholder="Buscar por nombre, razón social o RUT" aria-label="Buscar clientes" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Button
          onClick={() => {
            setModal({ mode: "new" });
          }}
        >
          <Plus size={16} /> Nuevo
        </Button>
      </div>

      {loadError && (
        <div className="font-body text-sm text-center py-10 text-destructive">
          {loadError} — <button className="underline" onClick={cargar}>reintentar</button>
        </div>
      )}
      {!loadError && clientes === null && (
        <div className="space-y-2">
          {[...Array(4)].map((_, i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </div>
      )}
      {!loadError && clientes !== null && filtered.length === 0 && (
        <div className="font-body text-sm text-center py-10 text-muted-foreground">No hay clientes registrados.</div>
      )}

      {!loadError && filtered.length > 0 && (
        <div className="rounded-xl border border-border overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Cliente</TableHead>
                <TableHead>RUT</TableHead>
                <TableHead>Contacto</TableHead>
                <TableHead>Crédito máximo</TableHead>
                <TableHead className="w-24 text-right">Acciones</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pageItems.map((c) => (
                <Fragment key={c.id}>
                  <TableRow className="cursor-pointer" onClick={() => toggleExpand(c)}>
                    <TableCell>
                      <button
                        type="button"
                        className="flex items-center gap-2 rounded text-left hover:text-primary focus-visible:underline"
                        aria-expanded={expanded === c.id}
                        aria-controls={`cliente-detalle-${c.id}`}
                        aria-label={`${expanded === c.id ? "Ocultar" : "Ver"} historial de compras de ${c.nombre}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleExpand(c);
                        }}
                      >
                        <ChevronDown
                          size={14}
                          aria-hidden="true"
                          className={cn("text-muted-foreground transition-transform shrink-0", expanded === c.id && "rotate-180")}
                        />
                        <span className="font-body font-medium text-sm text-foreground">{c.nombre}</span>
                      </button>
                    </TableCell>
                    <TableCell className="font-mono text-xs whitespace-nowrap">
                      {c.rut ?? <span className="text-muted-foreground">—</span>}
                      {c.rut && faltantesFactura(c).length === 0 && <Badge variant="info" className="ml-2 font-body">Factura</Badge>}
                    </TableCell>
                    <TableCell className="font-body text-xs text-muted-foreground">
                      {[c.razonSocial && c.razonSocial !== c.nombre ? c.razonSocial : null, c.giro, c.telefono, c.email,
                        [c.direccion, c.comuna, c.ciudad].filter(Boolean).join(", ")].filter(Boolean).join(" · ") || "Sin datos adicionales"}
                    </TableCell>
                    <TableCell className="tabular-nums">{money(c.limiteCredito)}</TableCell>
                    <TableCell>
                      <div className="flex gap-1 justify-end">
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={(e) => {
                            e.stopPropagation();
                            setModal({ mode: "edit", data: c });
                          }}
                          aria-label="Editar"
                        >
                          <Pencil size={15} />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="text-destructive hover:text-destructive"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDeleteTarget(c);
                          }}
                          aria-label="Eliminar"
                        >
                          <Trash2 size={15} />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                  {expanded === c.id && (
                    <TableRow id={`cliente-detalle-${c.id}`} className="hover:bg-transparent">
                      <TableCell colSpan={5} className="bg-muted/40 whitespace-normal py-3">
                        <div className="font-body text-xs font-medium mb-2 text-muted-foreground">Historial de compras</div>
                        {detalleCargando && <div className="font-body text-xs text-muted-foreground">Cargando…</div>}
                        {!detalleCargando && detalle && detalle.ventas.length === 0 && (
                          <div className="font-body text-xs text-muted-foreground">Este cliente aún no tiene compras.</div>
                        )}
                        {!detalleCargando && detalle && detalle.ventas.length > 0 && (
                          <div className="space-y-1.5">
                            {detalle.ventas.map((v) => (
                              <div key={v.id} className="flex justify-between font-mono text-xs text-muted-foreground">
                                <span>
                                  {new Date(v.fecha).toLocaleDateString(LOCALE)} · {v.pagos.map((p) => ETIQUETAS_PAGO[p.metodoPago] ?? p.metodoPago).join(" + ")} · {v.items.length} ítem(s)
                                </span>
                                <span className="text-primary font-semibold">{money(v.total)}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </TableCell>
                    </TableRow>
                  )}
                </Fragment>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <DataPagination page={page} totalItems={totalItems} pageSize={pageSize} onPageChange={setPage} />

      {modal && <ClienteDialog cliente={modal.mode === "edit" ? modal.data : undefined} cerrar={() => setModal(null)} guardado={(cliente) => {
        setClientes((actual) => modal.mode === "edit"
          ? actual?.map((item) => item.id === cliente.id ? cliente : item) ?? null
          : [...(actual ?? []), cliente]);
        setModal(null);
      }} />}

      <ConfirmDialog
        open={!!deleteTarget}
        title="Eliminar cliente"
        message={`¿Eliminar a "${deleteTarget?.nombre}"?`}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
