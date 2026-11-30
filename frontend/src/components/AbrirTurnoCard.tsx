import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { toast } from "sonner";
import { ArrowRight, Banknote, CalendarDays, LockKeyhole } from "lucide-react";
import { tiposTurnoApi } from "../api/tiposTurno";
import { turnosApi } from "../api/turnos";
import { cajasApi } from "../api/cajas";
import { ApiError } from "../api/client";
import type { Caja, TipoTurno, TurnoCaja } from "../types/turno";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { fechaCompleta, hoyStr } from "@/lib/fechas";
import { money } from "@/lib/format";
import { useNegocio } from "@/context/NegocioContext";

const FONDO_MAXIMO = 10_000_000;

export default function AbrirTurnoCard({ onAbierto }: {
  onAbierto: (turno: TurnoCaja) => void;
}) {
  const { negocio } = useNegocio();
  const [opciones, setOpciones] = useState<{ cajas: Caja[]; tipos: TipoTurno[] } | "error" | null>(null);
  const [intento, setIntento] = useState(0);
  const [cajaId, setCajaId] = useState("");
  const [tipoTurnoId, setTipoTurnoId] = useState("");
  const [montoInicial, setMontoInicial] = useState<string | null>(null);
  const [errorFondo, setErrorFondo] = useState("");
  const [abriendo, setAbriendo] = useState(false);
  const [fecha, setFecha] = useState(hoyStr);

  useEffect(() => {
    // La fecha mostrada es la de Chile (America/Santiago); basta revisarla cada minuto y al volver a la ventana.
    const actualizarFecha = () => setFecha(hoyStr());
    const intervalo = window.setInterval(actualizarFecha, 60_000);
    window.addEventListener("focus", actualizarFecha);
    return () => {
      window.clearInterval(intervalo);
      window.removeEventListener("focus", actualizarFecha);
    };
  }, []);

  useEffect(() => {
    let vigente = true;
    Promise.all([cajasApi.listar(), tiposTurnoApi.listar(true)])
      .then(([cajas, tipos]) => { if (vigente) setOpciones({ cajas, tipos }); })
      .catch(() => { if (vigente) setOpciones("error"); });
    return () => { vigente = false; };
  }, [intento]);

  const cajas = opciones && opciones !== "error" ? opciones.cajas : [];
  const tipos = opciones && opciones !== "error" ? opciones.tipos : [];
  const caja = cajas.find((item) => item.id === cajaId) ?? cajas[0];
  const turnoAbierto = caja?.turnoAbierto;
  const tipo = tipos.some((item) => item.id === tipoTurnoId) ? tipoTurnoId : turnoAbierto?.tipoTurnoId ?? "";
  const tipoInactivo = turnoAbierto && !tipos.some((item) => item.id === turnoAbierto.tipoTurnoId);
  const fondo = montoInicial ?? (turnoAbierto ? String(turnoAbierto.montoInicial) : "");
  const monto = Number(fondo);
  const fondoValido = !errorFondo && fondo !== "" && (
    monto === turnoAbierto?.montoInicial || (Number.isInteger(monto) && monto >= 0 && monto <= FONDO_MAXIMO)
  );
  const hayCambios = turnoAbierto && (tipo !== turnoAbierto.tipoTurnoId || monto !== turnoAbierto.montoInicial);
  const datosEmpresa = [
    { etiqueta: "RUT", valor: negocio.rut?.trim() || "Sin registrar" },
    { etiqueta: "Giro", valor: negocio.giro },
    { etiqueta: "Dirección", valor: negocio.direccion },
    { etiqueta: "Teléfono", valor: negocio.telefono },
    { etiqueta: "Correo", valor: negocio.email },
  ].filter(({ valor }) => valor?.trim());

  function limpiarCampos() {
    setTipoTurnoId("");
    setMontoInicial(null);
    setErrorFondo("");
  }

  function cambiarFondo(valor: string) {
    if (!/^\d*$/.test(valor)) {
      setErrorFondo("Ingresa el monto en pesos enteros, sin puntos ni comas.");
      return;
    }
    if (Number(valor) > FONDO_MAXIMO) {
      setErrorFondo(`El fondo no puede superar ${money(FONDO_MAXIMO)}.`);
      return;
    }
    setErrorFondo("");
    setMontoInicial(valor.replace(/^0+(?=\d)/, ""));
  }

  function recargarOpciones() {
    limpiarCampos();
    setOpciones(null);
    setIntento((n) => n + 1);
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!caja || abriendo || !tipo || !fondoValido) return;
    setAbriendo(true);
    try {
      const datos = { tipoTurnoId: tipo, montoInicial: monto };
      let turno: TurnoCaja | null;
      if (!turnoAbierto) {
        turno = await turnosApi.abrir({ cajaId: caja.id, ...datos });
        toast.success("Caja abierta");
      } else if (hayCambios) {
        turno = await turnosApi.editar(turnoAbierto.id, {
          ...datos,
          anterior: { tipoTurnoId: turnoAbierto.tipoTurnoId, montoInicial: turnoAbierto.montoInicial },
        });
        toast.success("Turno actualizado");
      } else {
        turno = await turnosApi.actual(caja.id);
      }
      if (!turno || (turnoAbierto && turno.id !== turnoAbierto.id)) {
        toast.info("El turno de esta caja cambió. Revisa las opciones actualizadas.");
        recargarOpciones();
        return;
      }
      onAbierto(turno);
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "No se pudo guardar el turno");
      if (e instanceof ApiError && [404, 409].includes(e.status)) recargarOpciones();
    } finally {
      setAbriendo(false);
    }
  };

  return (
    <section aria-labelledby="apertura-caja" className="cash-opening caja-vista-fija grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)] place-items-center px-4 py-12 sm:px-6">
      <Card className="max-h-full w-full max-w-[48rem] gap-0 overflow-x-hidden overflow-y-auto overscroll-contain rounded-[1.75rem] border-white/25 shadow-2xl">
        <CardHeader className="shrink-0 gap-0 bg-linear-to-br from-hero to-sidebar-accent p-5 text-hero-foreground sm:p-7">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
            <div className="flex items-center gap-3">
              <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-sidebar-primary text-sidebar-primary-foreground" aria-hidden="true">
                <LockKeyhole size={20} />
              </span>
              <h1 id="apertura-caja" className="font-display text-2xl leading-tight font-bold tracking-tight sm:text-3xl">Abrir caja</h1>
            </div>
            <time dateTime={fecha} className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/8 px-3 py-2 text-sm font-medium">
              <CalendarDays size={16} className="shrink-0 text-sidebar-primary" aria-hidden="true" />
              {fechaCompleta(fecha)}
            </time>
          </div>
          <div className="min-w-0 rounded-2xl border border-white/15 bg-white/8 p-4 sm:p-5">
            <p className="text-sm text-hero-muted">Empresa</p>
            <p className="mt-1 font-display text-3xl leading-tight font-bold tracking-tight [overflow-wrap:anywhere] sm:text-4xl">{negocio.nombre}</p>
            {datosEmpresa.length > 0 && (
              <dl className="mt-4 grid gap-x-5 gap-y-3 text-sm sm:grid-cols-2">
                {datosEmpresa.map(({ etiqueta, valor }) => (
                  <div key={etiqueta} className="min-w-0">
                    <dt className="text-xs text-hero-muted">{etiqueta}</dt>
                    <dd className="mt-0.5 font-medium [overflow-wrap:anywhere]">{valor}</dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
        </CardHeader>
        <CardContent className="shrink-0 p-5 sm:p-7">
          <form onSubmit={handleSubmit} className="space-y-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="min-w-0 space-y-2">
                <Label htmlFor="apertura-caja-registro" className="text-base">Caja</Label>
                <Select value={caja?.id ?? ""} onValueChange={(id) => { setCajaId(id); limpiarCampos(); }} disabled={abriendo || !cajas.length}>
                  <SelectTrigger id="apertura-caja-registro" className="w-full px-4 text-lg font-semibold data-[size=default]:h-15">
                    <SelectValue placeholder="Selecciona una caja" />
                  </SelectTrigger>
                  <SelectContent>
                    {cajas.map((item) => (
                      <SelectItem key={item.id} value={item.id}>{item.nombre}{item.turnoAbierto ? " · Abierta" : ""}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="min-w-0 space-y-2">
                <Label htmlFor="apertura-tipo-turno" className="text-base">Tipo de turno</Label>
                <Select value={tipo} onValueChange={setTipoTurnoId} disabled={abriendo || !caja || !tipos.length}>
                  <SelectTrigger id="apertura-tipo-turno" className="w-full px-4 text-lg font-semibold data-[size=default]:h-15">
                    <SelectValue placeholder="Selecciona un turno" />
                  </SelectTrigger>
                  <SelectContent>
                    {tipoInactivo && <SelectItem value={turnoAbierto.tipoTurnoId} disabled>{turnoAbierto.nombre} · Inactivo</SelectItem>}
                    {tipos.map((t) => <SelectItem key={t.id} value={t.id}>{t.nombre}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid items-center gap-4 rounded-xl border bg-muted/55 p-4 sm:grid-cols-2 sm:p-5">
              <div className="flex items-center gap-3">
                <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary" aria-hidden="true"><Banknote size={20} /></span>
                <div>
                  <Label htmlFor="apertura-fondo" className="text-base">Fondo inicial del turno</Label>
                  <p id="apertura-fondo-ayuda" className="mt-1 text-sm text-muted-foreground">{turnoAbierto ? "Si corriges el fondo, el arqueo usará el nuevo monto." : "Ingresa el efectivo con el que partes."}</p>
                </div>
              </div>
              <div className="space-y-1.5">
                <div className="relative">
                  <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-4 flex items-center text-lg text-muted-foreground">$</span>
                  <Input id="apertura-fondo" aria-describedby="apertura-fondo-ayuda apertura-fondo-limite" aria-invalid={!!errorFondo}
                    type="text" inputMode="numeric" placeholder="0" className="h-14 pl-9 text-lg font-semibold tabular-nums md:text-lg"
                    value={fondo} onChange={(e) => cambiarFondo(e.target.value)} required disabled={!caja || abriendo} />
                </div>
                <p id="apertura-fondo-limite" aria-live="polite" className={errorFondo ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
                  {errorFondo || `Máximo ${money(FONDO_MAXIMO)}`}
                </p>
              </div>
            </div>
            {!opciones && <p role="status" className="text-sm text-muted-foreground">Cargando cajas y turnos…</p>}
            {opciones === "error" && (
              <p role="alert" className="text-sm text-destructive">No se pudieron cargar las opciones. <button type="button" className="underline" onClick={recargarOpciones}>Reintentar</button></p>
            )}
            {opciones && opciones !== "error" && caja && !turnoAbierto && !tipos.length && (
              <p className="text-sm text-muted-foreground">Pídele a un administrador que configure un tipo de turno en Mantención → Turnos.</p>
            )}
            <Button type="submit" disabled={abriendo || !caja || !tipo || !fondoValido} className="h-12 w-full text-base font-semibold">
              {abriendo ? "Un momento…" : hayCambios ? "Guardar y continuar" : turnoAbierto ? "Continuar turno" : "Abrir caja"}
              {!abriendo && <ArrowRight size={16} aria-hidden="true" />}
            </Button>
          </form>
        </CardContent>
      </Card>
    </section>
  );
}
