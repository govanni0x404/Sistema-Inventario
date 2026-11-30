import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ApiError } from "@/api/client";
import { creditosApi, type VentaFiada } from "@/api/creditos";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { aCentavos, LOCALE, money } from "@/lib/format";
import { idOperacion } from "@/lib/idOperacion";
import { folioComprobante } from "@/lib/printTicket";
import type { Cliente } from "@/types/cliente";
import { ETIQUETAS_PAGO, type MetodoPago } from "@/types/venta";

export default function CajaCreditosDialog({ clientes, clienteInicial, turnoCajaId, cerrar }: {
  clientes: Cliente[];
  clienteInicial: string;
  turnoCajaId: string;
  cerrar: () => void;
}) {
  const [cliente, setCliente] = useState(clienteInicial);
  const [resultado, setResultado] = useState<{ clave: string; ventas?: VentaFiada[]; error?: string }>();
  const [recarga, setRecarga] = useState(0);
  const [seleccionadas, setSeleccionadas] = useState<string[]>([]);
  const [metodoPago, setMetodoPago] = useState<MetodoPago>("efectivo");
  const [guardando, setGuardando] = useState(false);
  const intento = useRef<{ datos: string; id: string } | null>(null);
  const clave = `${cliente}:${recarga}`;
  const actual = resultado?.clave === clave ? resultado : null;
  const pendientes = actual?.ventas?.filter((venta) => venta.saldo > 0) ?? [];
  const elegirTodas = pendientes.length > 0 && seleccionadas.length === pendientes.length;
  const ventasParaCobrar = pendientes.filter((venta) => seleccionadas.includes(venta.id));
  const total = ventasParaCobrar.reduce((suma, venta) => suma + aCentavos(venta.saldo), 0) / 100;

  useEffect(() => {
    if (!cliente) return;
    let vigente = true;
    creditosApi.listar(cliente).then((ventas) => {
      if (vigente) setResultado({ clave, ventas });
    }).catch((e) => {
      if (vigente) setResultado({ clave, error: e instanceof ApiError ? e.message : "No se pudieron cargar los créditos." });
    });
    return () => { vigente = false; };
  }, [cliente, clave]);

  function actualizar() {
    setSeleccionadas([]);
    setRecarga((n) => n + 1);
  }

  async function registrar() {
    if (!ventasParaCobrar.length || guardando) return;
    const items = ventasParaCobrar.map((venta) => ({ ventaId: venta.id, saldo: venta.saldo }));
    const datos = JSON.stringify({ cliente, metodoPago, items });
    if (intento.current?.datos !== datos) intento.current = { datos, id: idOperacion() };
    setGuardando(true);
    try {
      const cobro = await creditosApi.cobrar(cliente, { id: intento.current.id, turnoCajaId, metodoPago, items });
      intento.current = null;
      actualizar();
      toast.success(`Pago de ${money(cobro.total)} registrado`);
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "No se pudo registrar el pago.");
      if (e instanceof ApiError && e.status === 409) actualizar();
    } finally { setGuardando(false); }
  }

  return (
    <Dialog open onOpenChange={(abierto) => { if (!abierto && !guardando) cerrar(); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg" showCloseButton={!guardando}>
        <DialogHeader>
          <DialogTitle>Créditos de clientes</DialogTitle>
          <DialogDescription>Selecciona un cliente y las ventas a crédito que va a pagar.</DialogDescription>
        </DialogHeader>
        <Select value={cliente} onValueChange={(valor) => { setCliente(valor); setSeleccionadas([]); }} disabled={guardando}>
          <SelectTrigger aria-label="Cliente del crédito" className="w-full"><SelectValue placeholder="Selecciona un cliente" /></SelectTrigger>
          <SelectContent>{clientes.map((item) => <SelectItem key={item.id} value={item.id}>{item.nombre}</SelectItem>)}</SelectContent>
        </Select>
        {cliente && !actual && <p role="status" className="text-sm text-muted-foreground">Cargando créditos…</p>}
        {actual?.error && <p role="alert" className="text-sm text-destructive">{actual.error} <button type="button" className="underline" onClick={actualizar}>Reintentar</button></p>}
        {actual?.ventas?.length === 0 && <p className="text-sm text-muted-foreground">Este cliente aún no tiene ventas a crédito.</p>}
        {!!actual?.ventas?.length && (
          <fieldset disabled={guardando} className="space-y-2">
            <legend className="sr-only">Ventas a crédito</legend>
            {!!pendientes.length && <label className="flex items-center gap-2 text-sm font-semibold">
              <input type="checkbox" checked={elegirTodas} onChange={() => setSeleccionadas(elegirTodas ? [] : pendientes.map((venta) => venta.id))} /> Seleccionar todas las pendientes
            </label>}
            <ul className="max-h-[38dvh] divide-y overflow-y-auto rounded-lg border">
              {actual.ventas.map((venta) => (
                <li key={venta.id}>
                  <label className="flex items-center gap-2 px-3 py-2 text-sm">
                    {venta.saldo > 0 && <input type="checkbox" checked={seleccionadas.includes(venta.id)}
                      onChange={() => setSeleccionadas((seleccion) => seleccion.includes(venta.id) ? seleccion.filter((id) => id !== venta.id) : [...seleccion, venta.id])} />}
                    <span className="min-w-0 flex-1">
                      <strong className="block">Venta #{folioComprobante(venta.id)}</strong>
                      <span className="text-xs text-muted-foreground">{new Date(venta.fecha).toLocaleDateString(LOCALE)} · {money(venta.total)} total</span>
                    </span>
                    <span className="text-right tabular-nums">{venta.saldo > 0 ? `${money(venta.saldo)} pendiente` : venta.pago ? `Pagada · ${ETIQUETAS_PAGO[venta.pago.metodoPago]}` : "Sin saldo"}</span>
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
        )}
        {!!pendientes.length && <>
          <Select value={metodoPago} onValueChange={(valor: MetodoPago) => setMetodoPago(valor)} disabled={guardando}>
            <SelectTrigger aria-label="Forma de pago del crédito" className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>{Object.entries(ETIQUETAS_PAGO).filter(([metodo]) => metodo !== "tarjeta").map(([metodo, nombre]) => (
              <SelectItem key={metodo} value={metodo}>{nombre}</SelectItem>
            ))}</SelectContent>
          </Select>
          <DialogFooter><Button type="button" disabled={!ventasParaCobrar.length || guardando} onClick={registrar}>
            {guardando ? "Registrando…" : `Registrar pago ${money(total)}`}
          </Button></DialogFooter>
        </>}
      </DialogContent>
    </Dialog>
  );
}
