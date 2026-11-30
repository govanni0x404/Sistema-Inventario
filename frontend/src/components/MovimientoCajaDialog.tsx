import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { toast } from "sonner";
import { ArrowDownCircle, ArrowUpCircle, Banknote } from "lucide-react";
import { movimientosCajaApi } from "../api/movimientosCaja";
import { ApiError } from "../api/client";
import type { MovimientoCaja } from "../types/turno";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { LOCALE, money } from "../lib/format";


export default function MovimientoCajaDialog({ turnoCajaId, tipoInicial, onClose }: {
  turnoCajaId: string;
  tipoInicial: "retiro" | "ingreso";
  onClose: () => void;
}) {
  const [movimientos, setMovimientos] = useState<MovimientoCaja[] | "error" | null>(null);
  const [saldo, setSaldo] = useState<number | "error" | null>(null);
  const [recarga, setRecarga] = useState(0);
  const [tipo, setTipo] = useState(tipoInicial);
  const [monto, setMonto] = useState("");
  const [motivo, setMotivo] = useState("");
  const [guardando, setGuardando] = useState(false);
  const importe = Number(monto);
  const superaSaldo = tipo === "retiro" && typeof saldo === "number" && importe > saldo;
  const puedeRegistrar = Number.isSafeInteger(importe) && importe > 0 && importe <= 99_999_999
    && (tipo === "ingreso" || (typeof saldo === "number" && !superaSaldo)) && !!motivo.trim();

  useEffect(() => {
    let vigente = true;
    movimientosCajaApi.listarActual(turnoCajaId)
      .then((items) => { if (vigente) setMovimientos(items); })
      .catch(() => { if (vigente) setMovimientos("error"); });
    movimientosCajaApi.saldo(turnoCajaId)
      .then(({ disponible }) => { if (vigente) setSaldo(disponible); })
      .catch(() => { if (vigente) setSaldo("error"); });
    return () => { vigente = false; };
  }, [turnoCajaId, recarga]);

  const registrar = async (e: FormEvent) => {
    e.preventDefault();
    if (!puedeRegistrar || guardando) return;
    setGuardando(true);
    try {
      await movimientosCajaApi.crear({ turnoCajaId, tipo, monto: Number(monto), motivo: motivo.trim() });
      setMonto("");
      setMotivo("");
      toast.success(tipo === "retiro" ? "Retiro registrado" : "Ingreso registrado");
      setRecarga((n) => n + 1);
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "No se pudo registrar el movimiento");
      if (e instanceof ApiError && e.status === 409) setRecarga((n) => n + 1);
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !guardando && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <div className="flex items-center gap-3">
            <span className="flex items-center justify-center w-9 h-9 rounded-full bg-primary/10 text-primary shrink-0">
              <Banknote size={17} />
            </span>
            <div>
              <DialogTitle>Retiro / ingreso de caja</DialogTitle>
              <DialogDescription>Movimientos de efectivo que no vienen de una venta.</DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <form onSubmit={registrar} className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setTipo("retiro")}
              className={cn(
                "flex items-center justify-center gap-1.5 rounded-lg border py-2 text-sm font-body cursor-pointer transition-colors",
                tipo === "retiro" ? "border-destructive bg-destructive/10 text-destructive" : "border-border text-muted-foreground"
              )}
            >
              <ArrowUpCircle size={15} /> Retiro
            </button>
            <button
              type="button"
              onClick={() => setTipo("ingreso")}
              className={cn(
                "flex items-center justify-center gap-1.5 rounded-lg border py-2 text-sm font-body cursor-pointer transition-colors",
                tipo === "ingreso" ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground"
              )}
            >
              <ArrowDownCircle size={15} /> Ingreso
            </button>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="movimiento-caja-monto">Monto</Label>
            <Input id="movimiento-caja-monto" value={monto} onChange={(e) => { if (/^\d*$/.test(e.target.value)) setMonto(e.target.value); }}
              inputMode="numeric" placeholder="0" aria-invalid={superaSaldo || importe > 99_999_999} aria-describedby="movimiento-caja-saldo" />
            <p id="movimiento-caja-saldo" className="text-xs text-muted-foreground">
              {typeof saldo === "number" ? `Efectivo disponible: ${money(saldo)}` : saldo === null ? "Consultando el efectivo disponible…" : <>
                No se pudo consultar el efectivo. <button type="button" className="underline" onClick={() => setRecarga((n) => n + 1)}>Reintentar</button>
              </>}
            </p>
            {superaSaldo && <p role="alert" className="text-xs text-destructive">El retiro supera el efectivo disponible.</p>}
            {!superaSaldo && importe > 99_999_999 && <p role="alert" className="text-xs text-destructive">Ingresa un monto de hasta $99.999.999.</p>}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="movimiento-caja-motivo">Motivo</Label>
            <Input
              id="movimiento-caja-motivo"
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              placeholder={tipo === "retiro" ? "Ej. Pago a proveedor" : "Ej. Sencillo para cambio"}
            />
          </div>
          <Button type="submit" className="w-full" disabled={guardando || !puedeRegistrar}>
            {guardando ? "Guardando..." : `Registrar ${tipo}`}
          </Button>
        </form>

        <div>
          <div className="mb-2 font-body text-xs font-medium text-muted-foreground">Movimientos del turno actual</div>
          {movimientos === null && <div className="font-body text-xs text-muted-foreground text-center py-4">Cargando…</div>}
          {movimientos === "error" && (
            <p role="alert" className="py-3 text-xs text-destructive">No se pudieron cargar los movimientos. <button type="button" className="underline" onClick={() => setRecarga((n) => n + 1)}>Reintentar</button></p>
          )}
          {Array.isArray(movimientos) && movimientos.length === 0 && (
            <div className="font-body text-xs text-muted-foreground text-center py-4">Aún no hay movimientos.</div>
          )}
          {Array.isArray(movimientos) && movimientos.length > 0 && (
            <div className="rounded-xl border border-border divide-y divide-border overflow-hidden max-h-48 overflow-y-auto">
              {movimientos.map((m) => (
                <div key={m.id} className="flex items-center justify-between gap-3 px-3 py-2 font-body text-xs">
                  <div className="min-w-0">
                    <div className="text-foreground truncate">{m.motivo}</div>
                    <div className="text-muted-foreground mt-0.5">
                      {new Date(m.fecha).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" })}
                      {m.usuario && ` · ${m.usuario.nombre}`}
                    </div>
                  </div>
                  <span className={cn("font-mono font-semibold shrink-0", m.tipo === "retiro" ? "text-destructive" : "text-primary")}>
                    {m.tipo === "retiro" ? "-" : "+"}
                    {money(m.monto)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
