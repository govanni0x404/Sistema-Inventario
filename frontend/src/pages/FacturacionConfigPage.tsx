import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { toast } from "sonner";
import {
  AlertTriangle, BadgeCheck, Building2, CheckCircle2, Circle, FileKey2, FileUp, FlaskConical, KeyRound, ListChecks, Trash2, Upload,
} from "lucide-react";
import { dteApi } from "../api/dte";
import { ApiError } from "../api/client";
import {
  ALERTAS_FOLIO, TIPOS_DTE, type Caf, type EmisorConfigurado, type EmisorInput, type EmisorRespuesta, type ResumenFolios,
} from "../types/dte";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import ConfirmDialog from "../components/ConfirmDialog";
import ModoPruebaAviso from "../components/dte/ModoPruebaAviso";
import { formatearRut, rutValido } from "../lib/rut";
import { fechaCompleta } from "../lib/fechas";
import { cn } from "@/lib/utils";

type Datos = { emisor: EmisorRespuesta; folios: ResumenFolios; cafs: Caf[] };

const mensaje = (e: unknown, defecto: string) => (e instanceof ApiError ? e.message : defecto);
const fieldErrors = (e: unknown) => (e instanceof ApiError ? (e.detalles as { fieldErrors?: Record<string, string[]> } | undefined)?.fieldErrors : undefined);

function Tarjeta({ titulo, icono, descripcion, children, acciones, className }: {
  titulo: string; icono: ReactNode; descripcion?: ReactNode; children: ReactNode; acciones?: ReactNode; className?: string;
}) {
  return (
    <section className={cn("space-y-4 rounded-xl border bg-card p-4 shadow-card sm:p-5", className)}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2.5 font-display text-lg font-bold tracking-tight">
            <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/12 text-primary">{icono}</span>
            {titulo}
          </h2>
          {descripcion && <div className="mt-1 text-sm text-muted-foreground">{descripcion}</div>}
        </div>
        {acciones}
      </div>
      {children}
    </section>
  );
}

// ---- Checklist para el dueño ----------------------------------------------------------------------

function Checklist({ datos }: { datos: Datos }) {
  const e = datos.emisor;
  const conf = e.configurado ? e : null;
  const cafsReales = datos.cafs.some((c) => !c.esPrueba && c.activo);
  const pasos: { hecho: boolean; titulo: string; detalle: ReactNode }[] = [
    {
      hecho: !!conf,
      titulo: "Datos de tu empresa (emisor)",
      detalle: "RUT, razón social, giro, código de actividad económica (Acteco), dirección y comuna, tal como están registrados en el SII. Se completan abajo.",
    },
    {
      hecho: !!conf?.certificado.cargado && !conf.certificado.vencido,
      titulo: "Certificado digital (firma electrónica)",
      detalle: <>Se compra a una entidad acreditada (p. ej. E-Cert, Acepta, E-Sign). Te entregan un archivo <strong>.pfx</strong> o <strong>.p12</strong> con su contraseña. Debe estar a nombre del representante o de quien firma los documentos.</>,
    },
    {
      hecho: !!conf?.fechaResolucion,
      titulo: "Inscripción como facturador electrónico con «sistema propio»",
      detalle: <>En <strong>sii.cl → Factura electrónica → Sistema de facturación propio o de mercado</strong> postula a tu empresa. El SII te habilita el ambiente de certificación y te da una fecha y número de resolución (en certificación el número es 0).</>,
    },
    {
      hecho: cafsReales,
      titulo: "Solicitar folios (CAF) al SII",
      detalle: <>En el sitio del SII pide «Timbraje electrónico» para cada tipo (boleta 39, factura 33, nota de crédito 61, nota de débito 56, guía 52) y descarga el archivo <strong>FoliosSII…xml</strong>. Se carga más abajo. Primero en certificación y, una vez autorizado, en producción.</>,
    },
    {
      hecho: conf?.ambiente === "produccion",
      titulo: "Set de pruebas y certificación",
      detalle: "El SII te entrega un set de casos de prueba que se emiten y envían en certificación, más la simulación y la muestra impresa. Cuando el SII aprueba, te autoriza a emitir en producción.",
    },
    {
      hecho: !!conf?.habilitado && conf.ambiente === "produccion" && !conf.modoPrueba,
      titulo: "Pasar a producción y habilitar",
      detalle: "Cambia el ambiente a Producción, carga los CAF de producción y activa «Emitir documentos reales». Desde ahí, las boletas y facturas de Caja tienen validez tributaria.",
    },
  ];
  const hechos = pasos.filter((p) => p.hecho).length;
  return (
    <Tarjeta titulo="¿Qué necesito para facturar de verdad?" icono={<ListChecks size={17} />}
      descripcion={<>Llevas <strong className="text-foreground">{hechos} de {pasos.length}</strong> pasos. Mientras tanto puedes usar el <strong className="text-foreground">modo prueba</strong> para conocer el sistema sin validez tributaria.</>}>
      <ol className="space-y-3">
        {pasos.map((p, i) => (
          <li key={p.titulo} className="flex gap-3">
            <span aria-hidden="true" className={cn("mt-0.5 grid size-6 shrink-0 place-items-center rounded-full", p.hecho ? "bg-success/15 text-success" : "bg-muted text-muted-foreground")}>
              {p.hecho ? <CheckCircle2 size={15} /> : <Circle size={15} />}
            </span>
            <div className="min-w-0">
              <p className="text-sm font-semibold">
                {i + 1}. {p.titulo} <span className="sr-only">{p.hecho ? "(listo)" : "(pendiente)"}</span>
                {p.hecho && <Badge variant="success" className="ml-2 align-middle">Listo</Badge>}
              </p>
              <p className="text-sm text-muted-foreground">{p.detalle}</p>
            </div>
          </li>
        ))}
      </ol>
    </Tarjeta>
  );
}

// ---- Modo prueba ----------------------------------------------------------------------------------

function ModoPrueba({ emisor, actualizar }: { emisor: EmisorRespuesta; actualizar: (e: EmisorRespuesta) => void }) {
  const [confirmar, setConfirmar] = useState<"activar" | "desactivar" | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const activo = emisor.modoPrueba;
  const bloqueo = !emisor.configurado ? "Primero guarda los datos del emisor."
    : !activo && emisor.ambiente !== "certificacion" ? "El modo prueba solo está disponible en ambiente de certificación." : null;

  async function ejecutar() {
    const accion = confirmar;
    setConfirmar(null);
    setOcupado(true);
    try {
      const r = accion === "activar" ? await dteApi.activarModoPrueba() : await dteApi.desactivarModoPrueba();
      actualizar(r);
      toast.success(accion === "activar" ? "Modo prueba activado: ya puedes emitir boletas y facturas de prueba" : "Modo prueba desactivado");
    } catch (e) {
      toast.error(mensaje(e, "No se pudo cambiar el modo prueba"));
    } finally {
      setOcupado(false);
    }
  }

  return (
    <Tarjeta titulo="Modo prueba" icono={<FlaskConical size={17} />} className={activo ? "border-warning/50" : undefined}
      descripcion="Para probar Caja, impresión y notas sin tener aún certificado ni folios del SII."
      acciones={activo ? <Badge variant="warning">Activo</Badge> : <Badge variant="outline">Inactivo</Badge>}>
      <ul className="list-disc space-y-1 pl-5 text-sm text-foreground/85">
        <li>Crea un certificado de prueba y 1.000 folios falsos para boleta, factura, guía y notas, con el RUT de tu empresa.</li>
        <li>Todo lo emitido queda marcado <strong>«PRUEBA – sin validez tributaria»</strong> en pantalla y en lo impreso.</li>
        <li>Los documentos de prueba <strong>nunca se envían al SII</strong>. No los entregues como boleta o factura real.</li>
        <li>Al desactivarlo se borran los folios y el certificado de prueba; los documentos de prueba emitidos se conservan.</li>
      </ul>
      {bloqueo && <p className="text-sm text-muted-foreground">{bloqueo}</p>}
      <Button variant={activo ? "outline" : "default"} disabled={ocupado || !!bloqueo} onClick={() => setConfirmar(activo ? "desactivar" : "activar")}>
        <FlaskConical size={16} /> {ocupado ? "Procesando…" : activo ? "Desactivar modo prueba" : "Activar modo prueba"}
      </Button>
      <ConfirmDialog open={!!confirmar}
        title={confirmar === "activar" ? "¿Activar el modo prueba?" : "¿Desactivar el modo prueba?"}
        message={confirmar === "activar"
          ? "Las boletas y facturas que se emitan en Caja serán de prueba, sin validez tributaria, hasta que lo desactives."
          : "Se eliminarán los folios y el certificado de prueba. Para volver a emitir boletas o facturas necesitarás certificado y CAF reales."}
        confirmLabel={confirmar === "activar" ? "Activar" : "Desactivar"}
        onCancel={() => setConfirmar(null)} onConfirm={ejecutar} />
    </Tarjeta>
  );
}

// ---- Emisor ---------------------------------------------------------------------------------------

type FormEmisor = {
  rut: string; razonSocial: string; giro: string; actecos: string[]; direccion: string; comuna: string; ciudad: string;
  codigoSucursal: string; fechaResolucion: string; numeroResolucion: string; ambiente: "certificacion" | "produccion"; habilitado: boolean;
};

function formInicial(e: EmisorRespuesta): FormEmisor {
  if (e.configurado) {
    return {
      rut: formatearRut(e.rut), razonSocial: e.razonSocial, giro: e.giro,
      actecos: [...e.actecos.map(String), "", "", "", ""].slice(0, 4), direccion: e.direccion, comuna: e.comuna,
      ciudad: e.ciudad ?? "", codigoSucursal: e.codigoSucursal ? String(e.codigoSucursal) : "", fechaResolucion: e.fechaResolucion ?? "",
      numeroResolucion: String(e.numeroResolucion ?? 0), ambiente: e.ambiente, habilitado: e.habilitado,
    };
  }
  return {
    rut: e.sugerido.rut ? formatearRut(e.sugerido.rut) : "", razonSocial: e.sugerido.razonSocial ?? "", giro: e.sugerido.giro ?? "",
    actecos: ["", "", "", ""], direccion: e.sugerido.direccion ?? "", comuna: "", ciudad: "", codigoSucursal: "",
    fechaResolucion: "", numeroResolucion: "0", ambiente: "certificacion", habilitado: false,
  };
}

function EmisorForm({ emisor, actualizar }: { emisor: EmisorRespuesta; actualizar: (e: EmisorRespuesta) => void }) {
  const id = useId();
  const [form, setForm] = useState(() => formInicial(emisor));
  const [errores, setErrores] = useState<Record<string, string[]>>();
  const [guardando, setGuardando] = useState(false);
  const [confirmarProduccion, setConfirmarProduccion] = useState(false);
  const set = <K extends keyof FormEmisor>(k: K, v: FormEmisor[K]) => setForm((f) => ({ ...f, [k]: v }));
  const rutInvalido = form.rut.trim() !== "" && !rutValido(form.rut);
  const actecos = form.actecos.map((a) => a.trim()).filter(Boolean);
  const pasaAProduccion = form.ambiente === "produccion" && (!emisor.configurado || emisor.ambiente !== "produccion");
  const faltantes = emisor.faltantes;

  async function guardar(e?: FormEvent) {
    e?.preventDefault();
    if (rutInvalido) { toast.error("El RUT no es válido: revisa el dígito verificador"); return; }
    if (!actecos.length) { toast.error("Indica al menos un código de actividad económica (Acteco)"); return; }
    if (pasaAProduccion && !confirmarProduccion) { setConfirmarProduccion(true); return; }
    setConfirmarProduccion(false);
    const data: EmisorInput = {
      rut: form.rut.trim(), razonSocial: form.razonSocial.trim(), giro: form.giro.trim(),
      actecos: actecos.map(Number), direccion: form.direccion.trim(), comuna: form.comuna.trim(),
      ciudad: form.ciudad.trim() || null, codigoSucursal: form.codigoSucursal ? Number(form.codigoSucursal) : null,
      fechaResolucion: form.fechaResolucion || null, numeroResolucion: Number(form.numeroResolucion || 0),
      ambiente: form.ambiente, habilitado: form.habilitado,
    };
    setGuardando(true);
    setErrores(undefined);
    try {
      actualizar(await dteApi.guardarEmisor(data));
      toast.success("Datos del emisor guardados");
    } catch (err) {
      setErrores(fieldErrors(err));
      toast.error(mensaje(err, "No se pudieron guardar los datos del emisor"));
    } finally {
      setGuardando(false);
    }
  }

  const campo = (k: "rut" | "razonSocial" | "giro" | "direccion" | "comuna" | "ciudad", label: string, max: number, extra?: { placeholder?: string; opcional?: boolean }) => {
    const campoId = `${id}-${k}`;
    const error = k === "rut" && rutInvalido ? "RUT inválido (revisa el dígito verificador)" : errores?.[k]?.[0];
    return (
      <div className="space-y-1.5">
        <Label htmlFor={campoId}>{label}{extra?.opcional && <span className="text-xs font-normal text-muted-foreground">(opcional)</span>}</Label>
        <Input id={campoId} value={form[k]} maxLength={max} required={!extra?.opcional} placeholder={extra?.placeholder}
          aria-invalid={!!error} aria-describedby={error ? `${campoId}-error` : undefined}
          onChange={(e) => set(k, e.target.value)}
          onBlur={k === "rut" ? () => set("rut", formatearRut(form.rut.trim())) : undefined} />
        {error && <p id={`${campoId}-error`} className="text-xs text-destructive">{error}</p>}
      </div>
    );
  };

  return (
    <Tarjeta titulo="Datos del emisor" icono={<Building2 size={17} />}
      descripcion="Tal como figuran en el SII. Aparecen en cada boleta, factura, guía y nota.">
      {!emisor.configurado && <p className="rounded-lg bg-info/8 px-3 py-2 text-sm">Precargamos lo que había en Configuración del negocio. Revisa y guarda.</p>}
      <form onSubmit={guardar} className="space-y-4">
        <fieldset disabled={guardando} className="grid gap-4 sm:grid-cols-2">
          <legend className="sr-only">Datos del emisor</legend>
          {campo("rut", "RUT de la empresa", 12, { placeholder: "76.123.456-0" })}
          {campo("razonSocial", "Razón social", 100)}
          {campo("giro", "Giro", 80)}
          <div className="space-y-1.5 sm:col-span-2">
            <p id={`${id}-actecos`} className="text-sm font-medium">Códigos de actividad económica (Acteco) <span className="text-xs font-normal text-muted-foreground">— 1 a 4, los encuentras en sii.cl</span></p>
            <div role="group" aria-labelledby={`${id}-actecos`} className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {form.actecos.map((a, i) => (
                <Input key={i} value={a} inputMode="numeric" maxLength={6} aria-label={`Acteco ${i + 1}${i === 0 ? " (obligatorio)" : " (opcional)"}`} placeholder={i === 0 ? "Ej. 471100" : "Opcional"}
                  onChange={(e) => { if (/^\d{0,6}$/.test(e.target.value)) set("actecos", form.actecos.map((x, j) => (j === i ? e.target.value : x))); }} />
              ))}
            </div>
            {errores?.actecos?.[0] && <p className="text-xs text-destructive">{errores.actecos[0]}</p>}
          </div>
          {campo("direccion", "Dirección", 70)}
          {campo("comuna", "Comuna", 20)}
          {campo("ciudad", "Ciudad", 20, { opcional: true })}
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-sucursal`}>Código de sucursal SII <span className="text-xs font-normal text-muted-foreground">(opcional)</span></Label>
            <Input id={`${id}-sucursal`} inputMode="numeric" value={form.codigoSucursal} onChange={(e) => { if (/^\d{0,9}$/.test(e.target.value)) set("codigoSucursal", e.target.value); }} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-fecha-res`}>Fecha de resolución SII</Label>
            <Input id={`${id}-fecha-res`} type="date" value={form.fechaResolucion} onChange={(e) => set("fechaResolucion", e.target.value)} aria-describedby={`${id}-res-ayuda`} />
            {errores?.fechaResolucion?.[0] && <p className="text-xs text-destructive">{errores.fechaResolucion[0]}</p>}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-num-res`}>Número de resolución</Label>
            <Input id={`${id}-num-res`} type="number" min={0} step={1} value={form.numeroResolucion} onChange={(e) => set("numeroResolucion", e.target.value)} aria-describedby={`${id}-res-ayuda`} />
            <p id={`${id}-res-ayuda`} className="text-xs text-muted-foreground">En certificación el número es 0. Se imprime como «Res. Ex. SII N° … de …».</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-ambiente`}>Ambiente del SII</Label>
            <Select value={form.ambiente} onValueChange={(v) => set("ambiente", v as FormEmisor["ambiente"])}>
              <SelectTrigger id={`${id}-ambiente`} className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="certificacion">Certificación (pruebas oficiales del SII)</SelectItem>
                <SelectItem value="produccion" disabled={emisor.modoPrueba}>Producción (documentos reales){emisor.modoPrueba ? " — desactiva el modo prueba" : ""}</SelectItem>
              </SelectContent>
            </Select>
            {form.ambiente === "produccion" && (
              <p role="alert" className="flex items-start gap-1.5 text-xs font-medium text-destructive">
                <AlertTriangle size={13} aria-hidden="true" className="mt-0.5 shrink-0" />
                Producción emite documentos con validez tributaria que se informan al SII. Úsala solo cuando el SII te haya autorizado.
              </p>
            )}
          </div>
          <div className="flex items-start gap-3 rounded-lg border p-3 sm:col-span-2">
            <div className="grid flex-1 gap-1">
              <Label htmlFor={`${id}-habilitado`} className="cursor-pointer font-semibold">Emitir documentos reales</Label>
              <p id={`${id}-habilitado-ayuda`} className="text-xs text-muted-foreground">
                Activa la emisión de boletas y facturas con certificado y folios reales. {faltantes.length > 0 && <>Falta: <strong>{faltantes.join(", ")}</strong>.</>}
                {emisor.modoPrueba && " Mientras el modo prueba esté activo, todo se emite como prueba."}
              </p>
            </div>
            <Switch id={`${id}-habilitado`} checked={form.habilitado} onCheckedChange={(v) => set("habilitado", v)} aria-describedby={`${id}-habilitado-ayuda`} />
          </div>
        </fieldset>
        <div className="flex justify-end">
          <Button type="submit" disabled={guardando}>{guardando ? "Guardando…" : "Guardar datos del emisor"}</Button>
        </div>
      </form>
      <Dialog open={confirmarProduccion} onOpenChange={(o) => { if (!o) setConfirmarProduccion(false); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive"><AlertTriangle size={18} aria-hidden="true" /> ¿Pasar a producción?</DialogTitle>
            <DialogDescription>
              Desde ahora los documentos se emitirán con <strong>validez tributaria</strong> y se enviarán al SII. Hazlo solo si el SII ya aprobó
              tu certificación. Necesitarás cargar los CAF de producción (los de certificación no sirven) y revisar la fecha y número de resolución.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmarProduccion(false)}>Cancelar</Button>
            <Button variant="destructive" onClick={() => void guardar()}>Sí, pasar a producción</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Tarjeta>
  );
}

// ---- Certificado ----------------------------------------------------------------------------------

function leerBase64(archivo: File) {
  return new Promise<string>((resolve, reject) => {
    const lector = new FileReader();
    lector.onload = () => resolve(String(lector.result));
    lector.onerror = () => reject(new Error("No se pudo leer el archivo"));
    lector.readAsDataURL(archivo);
  });
}

function Certificado({ emisor, actualizar }: { emisor: EmisorRespuesta; actualizar: (e: EmisorRespuesta) => void }) {
  const id = useId();
  const archivoRef = useRef<HTMLInputElement>(null);
  const [archivo, setArchivo] = useState<File | null>(null);
  const [password, setPassword] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [quitar, setQuitar] = useState(false);
  const cert = emisor.configurado ? emisor.certificado : null;

  async function subir(e: FormEvent) {
    e.preventDefault();
    if (!archivo) { toast.error("Elige el archivo .pfx o .p12"); return; }
    if (archivo.size > 290_000) { toast.error("El archivo es demasiado grande para un certificado digital"); return; }
    setOcupado(true);
    try {
      const contenido = await leerBase64(archivo);
      actualizar(await dteApi.cargarCertificado(contenido, password));
      toast.success("Certificado digital cargado");
      setArchivo(null);
      setPassword("");
      if (archivoRef.current) archivoRef.current.value = "";
    } catch (err) {
      toast.error(mensaje(err, "No se pudo cargar el certificado"));
    } finally {
      setOcupado(false);
    }
  }

  async function eliminar() {
    setQuitar(false);
    setOcupado(true);
    try {
      actualizar(await dteApi.eliminarCertificado());
      toast.success("Certificado eliminado. La emisión real quedó deshabilitada.");
    } catch (err) {
      toast.error(mensaje(err, "No se pudo eliminar el certificado"));
    } finally {
      setOcupado(false);
    }
  }

  return (
    <Tarjeta titulo="Certificado digital" icono={<KeyRound size={17} />}
      descripcion="Firma los documentos. Nunca se muestra ni se descarga el archivo ni su contraseña.">
      {cert?.cargado ? (
        <div className={cn("space-y-2 rounded-lg border p-3", cert.vencido ? "border-destructive/40 bg-destructive/5" : "border-success/30 bg-success/5")}>
          <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
            <BadgeCheck size={16} aria-hidden="true" className={cert.vencido ? "text-destructive" : "text-success"} />
            {cert.titular ?? "Titular sin nombre"}
            {cert.vencido ? <Badge variant="destructive">Vencido</Badge>
              : cert.diasRestantes !== null && cert.diasRestantes < 30 ? <Badge variant="warning">Vence en {cert.diasRestantes} días</Badge>
              : <Badge variant="success">Vigente</Badge>}
          </p>
          <dl className="grid gap-1 text-sm sm:grid-cols-2">
            <div><dt className="inline text-muted-foreground">RUT titular: </dt><dd className="inline font-mono">{cert.rut ? formatearRut(cert.rut) : "—"}</dd></div>
            <div><dt className="inline text-muted-foreground">Válido hasta: </dt><dd className="inline">{cert.validoHasta ? new Date(cert.validoHasta).toLocaleDateString("es-CL", { dateStyle: "long" }) : "—"}</dd></div>
          </dl>
          <Button variant="outline" size="sm" className="text-destructive" disabled={ocupado} onClick={() => setQuitar(true)}><Trash2 size={14} /> Quitar certificado</Button>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          Aún no hay certificado cargado.{emisor.configurado && emisor.certificadoPruebaCargado ? " (El modo prueba usa su propio certificado de prueba.)" : ""}
        </p>
      )}
      {!emisor.configurado ? <p className="text-sm text-muted-foreground">Primero guarda los datos del emisor.</p> : (
        <form onSubmit={subir} className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-archivo`}>{cert?.cargado ? "Reemplazar por otro archivo" : "Archivo .pfx o .p12"}</Label>
            <Input id={`${id}-archivo`} ref={archivoRef} type="file" accept=".pfx,.p12,application/x-pkcs12" disabled={ocupado}
              onChange={(e) => setArchivo(e.target.files?.[0] ?? null)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-password`}>Contraseña del certificado</Label>
            <Input id={`${id}-password`} type="password" autoComplete="off" value={password} disabled={ocupado} onChange={(e) => setPassword(e.target.value)} />
          </div>
          <div className="sm:col-span-2">
            <Button type="submit" disabled={ocupado || !archivo}><Upload size={16} /> {ocupado ? "Cargando…" : "Cargar certificado"}</Button>
          </div>
        </form>
      )}
      <ConfirmDialog open={quitar} title="¿Quitar el certificado digital?"
        message="La emisión de documentos reales quedará deshabilitada hasta que cargues otro certificado."
        confirmLabel="Quitar" onCancel={() => setQuitar(false)} onConfirm={eliminar} />
    </Tarjeta>
  );
}

// ---- CAF y folios ---------------------------------------------------------------------------------

/** Lee el XML del CAF respetando la codificación declarada (el SII los entrega en ISO-8859-1). */
async function leerXml(archivo: File) {
  const bytes = await archivo.arrayBuffer();
  const cabecera = new TextDecoder("latin1").decode(bytes.slice(0, 200));
  const codificacion = /encoding=["']([\w-]+)["']/i.exec(cabecera)?.[1] ?? "ISO-8859-1";
  try {
    return new TextDecoder(codificacion).decode(bytes);
  } catch {
    return new TextDecoder("latin1").decode(bytes);
  }
}

const fechaCorta = (f: string | null) => (f ? fechaCompleta(f) : "—");

function Folios({ datos, esAdmin, recargar, emisor }: { datos: Datos; esAdmin: boolean; recargar: () => void; emisor: EmisorRespuesta }) {
  const id = useId();
  const archivoRef = useRef<HTMLInputElement>(null);
  const [subiendo, setSubiendo] = useState(false);
  const [borrar, setBorrar] = useState<Caf | null>(null);
  const hoy = new Date().toISOString().slice(0, 10);

  async function subir(archivo: File | undefined) {
    if (!archivo) return;
    setSubiendo(true);
    try {
      const caf = await dteApi.cargarCaf(await leerXml(archivo));
      toast.success(`CAF cargado: ${caf.nombreTipo}, folios ${caf.folioDesde} a ${caf.folioHasta}`);
      recargar();
    } catch (e) {
      toast.error(mensaje(e, "No se pudo cargar el CAF"));
    } finally {
      setSubiendo(false);
      if (archivoRef.current) archivoRef.current.value = "";
    }
  }

  async function eliminar() {
    const caf = borrar;
    setBorrar(null);
    if (!caf) return;
    try {
      const r = await dteApi.eliminarCaf(caf.id);
      toast.success(r.eliminado ? "CAF eliminado" : "CAF desactivado (ya tenía folios usados)");
      recargar();
    } catch (e) {
      toast.error(mensaje(e, "No se pudo eliminar el CAF"));
    }
  }

  return (
    <Tarjeta titulo="Folios autorizados (CAF)" icono={<FileKey2 size={17} />}
      descripcion={<>Ambiente actual: <strong className="text-foreground">{datos.folios.modoPrueba ? "modo prueba" : datos.folios.ambiente === "produccion" ? "producción" : "certificación"}</strong>. Cada documento usa un folio; cuando se acaban hay que pedir más al SII.</>}
      acciones={esAdmin && (
        <div>
          <input ref={archivoRef} id={`${id}-caf`} type="file" accept=".xml,text/xml,application/xml" className="sr-only"
            disabled={subiendo || emisor.modoPrueba || !emisor.configurado} onChange={(e) => void subir(e.target.files?.[0])} />
          <Button type="button" disabled={subiendo || emisor.modoPrueba || !emisor.configurado} onClick={() => archivoRef.current?.click()}
            title={emisor.modoPrueba ? "Desactiva el modo prueba antes de cargar CAF reales del SII" : !emisor.configurado ? "Primero guarda los datos del emisor" : undefined}>
            <FileUp size={16} /> {subiendo ? "Cargando…" : "Cargar CAF (.xml)"}
          </Button>
        </div>
      )}>
      <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-5" aria-label="Resumen de folios por tipo">
        {datos.folios.tipos.map((t) => {
          const grave = t.alertas.includes("sin_folios") || t.alertas.includes("caf_vencido");
          return (
            <li key={t.tipoDte} className={cn("rounded-xl border p-3", grave ? "border-destructive/30 bg-destructive/5" : t.alertas.length ? "border-warning/40 bg-warning/5" : "bg-muted/40")}>
              <p className="text-xs text-muted-foreground">{t.tipoDte} · {TIPOS_DTE[t.tipoDte]?.nombre ?? t.nombre}</p>
              <p className="font-display text-2xl font-bold tabular-nums">{t.disponibles.toLocaleString("es-CL")}</p>
              <p className="text-xs text-muted-foreground">
                {t.proximoFolio ? `Próximo folio ${t.proximoFolio}` : "Sin folio disponible"}{t.venceEn ? ` · vence ${fechaCorta(t.venceEn)}` : ""}
              </p>
              {t.alertas.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {t.alertas.map((a) => <Badge key={a} variant={a === "sin_folios" || a === "caf_vencido" ? "destructive" : "warning"}>{ALERTAS_FOLIO[a]}</Badge>)}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {datos.cafs.length === 0 ? (
        <p className="text-sm text-muted-foreground">No hay CAF cargados en este ambiente{emisor.modoPrueba ? "" : ". Descárgalos desde sii.cl (Timbraje electrónico) y cárgalos aquí"}.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Tipo</TableHead>
                <TableHead>Rango</TableHead>
                <TableHead>Siguiente</TableHead>
                <TableHead className="text-right">Restantes</TableHead>
                <TableHead>Autorizado</TableHead>
                <TableHead>Vence</TableHead>
                <TableHead>Estado</TableHead>
                {esAdmin && <TableHead><span className="sr-only">Acciones</span></TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {datos.cafs.map((c) => {
                const vencido = !!c.venceEn && c.venceEn <= hoy;
                return (
                  <TableRow key={c.id}>
                    <TableCell className="text-sm">{c.tipoDte} · {TIPOS_DTE[c.tipoDte]?.corto ?? c.nombreTipo}</TableCell>
                    <TableCell className="font-mono text-xs">{c.folioDesde}–{c.folioHasta}</TableCell>
                    <TableCell className="font-mono text-xs">{c.disponibles > 0 ? c.siguienteFolio : "—"}</TableCell>
                    <TableCell className="text-right font-mono text-xs">{c.disponibles}</TableCell>
                    <TableCell className="text-xs whitespace-nowrap">{fechaCorta(c.fechaAutorizacion)}</TableCell>
                    <TableCell className="text-xs whitespace-nowrap">{c.venceEn ? fechaCorta(c.venceEn) : "No vence"}</TableCell>
                    <TableCell>
                      {c.esPrueba ? <Badge variant="warning">Prueba</Badge>
                        : vencido ? <Badge variant="destructive">Vencido</Badge>
                        : !c.activo ? <Badge variant="outline">{c.disponibles === 0 ? "Agotado" : "Desactivado"}</Badge>
                        : <Badge variant="success">Activo</Badge>}
                    </TableCell>
                    {esAdmin && (
                      <TableCell>
                        {!c.esPrueba && c.activo && (
                          <Button variant="ghost" size="icon" className="text-destructive hover:text-destructive" aria-label={`Eliminar CAF ${c.tipoDte} folios ${c.folioDesde} a ${c.folioHasta}`}
                            onClick={() => setBorrar(c)}><Trash2 size={15} /></Button>
                        )}
                      </TableCell>
                    )}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
      <p className="text-xs text-muted-foreground">Facturas y notas: el CAF vence 180 días después de autorizado. Boletas y guías no vencen. Se avisa cuando quedan menos de 20 folios o faltan menos de 30 días.</p>
      <ConfirmDialog open={!!borrar} title="¿Eliminar este CAF?"
        message={borrar ? `Folios ${borrar.folioDesde} a ${borrar.folioHasta}. Si ya se usaron folios, solo se desactiva.` : ""}
        onCancel={() => setBorrar(null)} onConfirm={eliminar} />
    </Tarjeta>
  );
}

// ---- Página -----------------------------------------------------------------------------------------

export default function FacturacionConfigPage() {
  const [datos, setDatos] = useState<Datos | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ultima = useRef(0);

  const cargar = useCallback(async () => {
    const carga = ++ultima.current;
    try {
      const [emisor, folios, cafs] = await Promise.all([dteApi.emisor(), dteApi.folios(), dteApi.cafs()]);
      if (carga === ultima.current) { setDatos({ emisor, folios, cafs }); setError(null); }
    } catch (e) {
      if (carga === ultima.current) setError(mensaje(e, "No se pudo conectar con el servidor"));
    }
  }, []);

  useEffect(() => { void cargar(); }, [cargar]);

  // Las acciones devuelven el emisor actualizado; folios y CAF se recargan aparte.
  const actualizar = (emisor: EmisorRespuesta) => {
    setDatos((d) => (d ? { ...d, emisor } : d));
    void cargar();
  };

  if (error && !datos) {
    return (
      <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 px-4 py-4">
        <p className="text-sm text-destructive">No se pudo cargar la configuración de facturación. {error}</p>
        <Button variant="outline" size="sm" onClick={() => { setError(null); void cargar(); }}>Reintentar</Button>
      </div>
    );
  }
  if (!datos) {
    return (
      <div role="status" aria-label="Cargando configuración" className="grid gap-4 lg:grid-cols-2">
        {[...Array(4)].map((_, i) => <Skeleton key={i} className="h-56 w-full rounded-xl" />)}
      </div>
    );
  }

  const { emisor } = datos;
  const conf = emisor.configurado ? (emisor as EmisorConfigurado) : null;
  const disp = emisor.disponibilidad;

  return (
    <div className="space-y-5">
      {emisor.modoPrueba && <ModoPruebaAviso />}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-muted/40 px-4 py-3 text-sm">
        <span className="font-semibold">Estado:</span>
        {emisor.modoPrueba ? <Badge variant="warning">Modo prueba</Badge>
          : conf?.habilitado ? <Badge variant="success">Emisión real habilitada</Badge>
          : <Badge variant="outline">Emisión real deshabilitada</Badge>}
        <Badge variant={conf?.ambiente === "produccion" ? "destructive" : "info"}>{conf?.ambiente === "produccion" ? "Producción" : "Certificación"}</Badge>
        <span className="text-muted-foreground">
          Boleta: {disp.boleta.disponible ? `disponible (${disp.boleta.folios} folios)` : disp.boleta.motivo} · Factura: {disp.factura.disponible ? `disponible (${disp.factura.folios} folios)` : disp.factura.motivo}
        </span>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error} <button type="button" className="underline" onClick={() => void cargar()}>Reintentar</button></p>}

      <div className="grid gap-5 xl:grid-cols-2">
        <div className="space-y-5">
          <Checklist datos={datos} />
          <ModoPrueba emisor={emisor} actualizar={actualizar} />
        </div>
        <div className="space-y-5">
          <EmisorForm key={conf?.actualizadoEn ?? "nuevo"} emisor={emisor} actualizar={actualizar} />
          <Certificado emisor={emisor} actualizar={actualizar} />
        </div>
      </div>
      <Folios datos={datos} esAdmin recargar={() => void cargar()} emisor={emisor} />
    </div>
  );
}
