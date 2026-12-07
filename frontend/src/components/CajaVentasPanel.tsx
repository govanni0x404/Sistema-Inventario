import { useEffect, useState, type FormEvent } from "react";
import { Printer, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { ApiError } from "@/api/client";
import { ventasApi } from "@/api/ventas";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";
import { Input } from "./ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "./ui/sheet";
import DataPagination from "./DataPagination";
import { useNegocio } from "@/context/NegocioContext";
import { LOCALE, money } from "@/lib/format";
import { idOperacion } from "@/lib/idOperacion";
import { abrirVentanaComprobante, folioComprobante, printNotaCredito, printTicket } from "@/lib/printTicket";
import type { TurnoCaja } from "@/types/turno";
import type { Venta } from "@/types/venta";
import { abrirVentanaDte, formatoPorDefecto, imprimirDte } from "@/lib/printDte";
import ImprimirDteButton from "./dte/ImprimirDteButton";
import { PruebaBadge } from "./dte/EstadoDteBadge";

function totalmenteDevuelta(venta: Venta) {
  const cantidades = new Map<string, number>();
  for (const devolucion of venta.devoluciones ?? []) {
    for (const item of devolucion.items) {
      cantidades.set(item.ventaItemId, (cantidades.get(item.ventaItemId) ?? 0) + item.cantidad);
    }
  }
  return venta.items.every((item) => (cantidades.get(item.id) ?? 0) >= item.cantidad);
}

export default function CajaVentasPanel({ turno, modo, cerrar, actualizarStock }: {
  turno: TurnoCaja;
  modo: "reimprimir" | "anular";
  cerrar: () => void;
  actualizarStock: () => void;
}) {
  const { negocio } = useNegocio();
  const [pagina, setPagina] = useState(1);
  const [entrada, setEntrada] = useState("");
  const [folio, setFolio] = useState("");
  const [recarga, setRecarga] = useState(0);
  const [resultado, setResultado] = useState<{ clave: string; datos?: Awaited<ReturnType<typeof ventasApi.listarCaja>>; error?: string }>();
  const [pendiente, setPendiente] = useState<{ venta: Venta; clave: string } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const clave = `${turno.cajaId}:${pagina}:${folio}:${recarga}`;
  const actual = resultado?.clave === clave ? resultado : undefined;
  const notas = modo === "anular";

  useEffect(() => {
    let vigente = true;
    ventasApi.listarCaja(turno.cajaId, pagina, folio).then((datos) => {
      if (vigente) setResultado({ clave, datos });
    }).catch((e) => {
      if (vigente) setResultado({ clave, error: e instanceof ApiError ? e.message : "No se pudieron cargar las ventas" });
    });
    return () => { vigente = false; };
  }, [turno.cajaId, pagina, folio, clave]);

  function buscar(e: FormEvent) {
    e.preventDefault();
    setPagina(1);
    setFolio(entrada.trim());
  }

  async function confirmar() {
    if (!pendiente || ocupado) return;
    const { venta, clave } = pendiente;
    // Con boleta/factura la devolución emite una nota de crédito electrónica (61): se imprime esa.
    const ventana = venta.documento ? abrirVentanaDte(formatoPorDefecto(venta.documento.tipoDte)) : abrirVentanaComprobante();
    setOcupado(true);
    try {
      const devolucion = await ventasApi.anular(venta.id, { turnoCajaId: turno.id, claveIdempotencia: clave });
      setPendiente(null);
      setRecarga((n) => n + 1);
      actualizarStock();
      if (devolucion.documento) {
        const nota = devolucion.documento;
        toast.success(`Venta anulada. ${nota.nombreTipo} N° ${nota.folio} emitida${nota.esPrueba ? " (prueba)" : ""}`);
        void imprimirDte(nota.id, nota.tipoDte, formatoPorDefecto(venta.documento?.tipoDte ?? nota.tipoDte), ventana);
        return;
      }
      try {
        if (!printNotaCredito(venta, devolucion, negocio, ventana)) throw new Error("Ventana bloqueada");
        toast.success("Venta anulada y nota de crédito interna emitida");
      } catch {
        ventana?.close();
        toast.warning("Nota de crédito emitida. Usa Imprimir nota para abrirla.");
      }
    } catch (e) {
      ventana?.close();
      toast.error(e instanceof ApiError ? e.message : "No se pudo anular la venta");
    } finally { setOcupado(false); }
  }

  return <>
    <Sheet open onOpenChange={(abierto) => { if (!abierto && !pendiente && !ocupado) cerrar(); }}>
      <SheetContent className="w-full sm:max-w-lg">
        <SheetHeader className="border-b px-5 pt-5 pb-4">
          <SheetTitle>{notas ? "Notas de crédito" : "Reimprimir comprobantes"}</SheetTitle>
          <SheetDescription>Ventas de {turno.caja.nombre}</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 pb-5">
          <form onSubmit={buscar} className="flex gap-2">
            <Input aria-label="Folio del comprobante" placeholder="Buscar por folio" maxLength={36} value={entrada}
              onChange={(e) => { if (/^[a-f\d-]*$/i.test(e.target.value)) setEntrada(e.target.value); }} />
            <Button variant="outline" type="submit">Buscar</Button>
          </form>
          {!actual && <p role="status" className="text-sm text-muted-foreground">Cargando ventas…</p>}
          {actual?.error && <p role="alert" className="text-sm text-destructive">{actual.error}. <button type="button" className="underline" onClick={() => setRecarga((n) => n + 1)}>Reintentar</button></p>}
          {actual?.datos?.filas.length === 0 && <p className="rounded-lg border p-4 text-sm text-muted-foreground">No hay ventas para mostrar.</p>}
          {actual?.datos && <>
            <ul className="divide-y rounded-xl border">
              {actual.datos.filas.map((venta) => {
                const anulada = totalmenteDevuelta(venta);
                const ultimaNota = venta.devoluciones?.[0];
                return <li key={venta.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-3">
                  <div className="min-w-0 text-sm">
                    <p className="font-semibold">
                      {venta.documento ? `${venta.documento.nombreTipo} N° ${venta.documento.folio}` : `#${folioComprobante(venta.id)}`} · {money(venta.total)}
                      {venta.documento?.esPrueba && <PruebaBadge corto className="ml-2 align-middle" />}
                    </p>
                    <p className="text-xs text-muted-foreground">{venta.cliente?.nombre ?? "Cliente general"} · {new Date(venta.fecha).toLocaleString(LOCALE, { dateStyle: "short", timeStyle: "short" })}</p>
                  </div>
                  {notas ? (anulada ? ultimaNota && (ultimaNota.documento
                    ? <ImprimirDteButton documentoId={ultimaNota.documento.id} tipoDte={ultimaNota.documento.tipoDte} label="Imprimir nota" />
                    : <Button type="button" size="sm" variant="outline" onClick={() => {
                      if (!printNotaCredito(venta, ultimaNota, negocio)) toast.warning("Permite las ventanas emergentes para imprimir la nota");
                    }}><Printer size={15} /> Imprimir nota</Button>) : <Button type="button" size="sm" variant="outline" className="text-destructive"
                    onClick={() => setPendiente({ venta, clave: idOperacion() })}><Undo2 size={15} /> Anular</Button>) :
                    venta.documento ? <ImprimirDteButton documentoId={venta.documento.id} tipoDte={venta.documento.tipoDte} label="Reimprimir" /> :
                    <Button type="button" size="sm" variant="outline" onClick={() => {
                      if (!printTicket(venta, negocio)) toast.warning("Permite las ventanas emergentes para reimprimir");
                    }}><Printer size={15} /> Reimprimir</Button>}
                </li>;
              })}
            </ul>
            <DataPagination page={pagina} totalItems={actual.datos.total} pageSize={actual.datos.porPagina} onPageChange={setPagina} />
          </>}
        </div>
      </SheetContent>
    </Sheet>
    <Dialog open={!!pendiente} onOpenChange={(abierto) => { if (!abierto && !ocupado) setPendiente(null); }}>
      <DialogContent showCloseButton={!ocupado}>
        <DialogHeader>
          <DialogTitle>¿Anular venta #{pendiente ? folioComprobante(pendiente.venta.id) : ""}?</DialogTitle>
          <DialogDescription>
            Se devolverán al stock las unidades pendientes y se emitirá {pendiente?.venta.documento
              ? `una nota de crédito electrónica que anula la ${pendiente.venta.documento.nombreTipo.toLowerCase()} N° ${pendiente.venta.documento.folio}`
              : "una nota de crédito interna"}.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={ocupado} onClick={() => setPendiente(null)}>Cancelar</Button>
          <Button type="button" variant="destructive" disabled={ocupado} onClick={confirmar}>{ocupado ? "Anulando…" : "Anular e imprimir"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}
