import { useEffect, useId, useMemo, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { CheckCircle2, ChevronDown, FilePlus2, Truck, UserRound } from "lucide-react";
import { dteApi } from "../api/dte";
import { clientesApi } from "../api/clientes";
import { ApiError } from "../api/client";
import type { Cliente } from "../types/cliente";
import { IND_TRASLADO, TIPOS_DESPACHO, type Disponibilidad, type DocumentoDetalle, type GuiaInput, type IndTraslado, type TipoDespacho } from "../types/dte";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import ItemsDteEditor from "../components/dte/ItemsDteEditor";
import DocumentoDteResumen from "../components/dte/DocumentoDteResumen";
import ModoPruebaAviso from "../components/dte/ModoPruebaAviso";
import { errorItems, itemsParaApi, totalItems, type ItemEditable } from "../lib/itemsDte";
import { abrirVentanaDte, imprimirDte } from "../lib/printDte";
import { formatearRut, rutValido } from "../lib/rut";
import { matchesSearch, normalizeSearch } from "../lib/search";
import { money } from "../lib/format";
import { cn } from "@/lib/utils";

type ModoReceptor = "cliente" | "manual" | "propio";
type CampoReceptor = "rut" | "razonSocial" | "giro" | "direccion" | "comuna" | "ciudad";
type CampoTransporte = "patente" | "rutTransportista" | "rutChofer" | "nombreChofer" | "direccionDestino" | "comunaDestino" | "ciudadDestino";

const RECEPTOR_VACIO: Record<CampoReceptor, string> = { rut: "", razonSocial: "", giro: "", direccion: "", comuna: "", ciudad: "" };
const TRANSPORTE_VACIO: Record<CampoTransporte, string> = { patente: "", rutTransportista: "", rutChofer: "", nombreChofer: "", direccionDestino: "", comunaDestino: "", ciudadDestino: "" };

const CAMPOS_RECEPTOR: { key: CampoReceptor; label: string; max: number; requerido?: boolean; placeholder?: string }[] = [
  { key: "rut", label: "RUT", max: 12, requerido: true, placeholder: "12.345.678-5" },
  { key: "razonSocial", label: "Razón social", max: 100, requerido: true },
  { key: "giro", label: "Giro", max: 40 },
  { key: "direccion", label: "Dirección", max: 70, requerido: true },
  { key: "comuna", label: "Comuna", max: 20, requerido: true },
  { key: "ciudad", label: "Ciudad", max: 20 },
];

const CAMPOS_TRANSPORTE: { key: CampoTransporte; label: string; max: number; rut?: boolean }[] = [
  { key: "patente", label: "Patente del vehículo", max: 8 },
  { key: "rutTransportista", label: "RUT transportista", max: 12, rut: true },
  { key: "rutChofer", label: "RUT chofer", max: 12, rut: true },
  { key: "nombreChofer", label: "Nombre chofer", max: 30 },
  { key: "direccionDestino", label: "Dirección de destino", max: 70 },
  { key: "comunaDestino", label: "Comuna de destino", max: 20 },
  { key: "ciudadDestino", label: "Ciudad de destino", max: 20 },
];

function Seccion({ titulo, icono, children, descripcion }: { titulo: string; icono: ReactNode; descripcion?: string; children: ReactNode }) {
  return (
    <section className="space-y-4 rounded-xl border bg-card p-4 shadow-card sm:p-5">
      <div>
        <h2 className="flex items-center gap-2.5 font-display text-lg font-bold tracking-tight">
          <span aria-hidden="true" className="grid size-8 place-items-center rounded-lg bg-primary/12 text-primary">{icono}</span>
          {titulo}
        </h2>
        {descripcion && <p className="mt-1 text-sm text-muted-foreground">{descripcion}</p>}
      </div>
      {children}
    </section>
  );
}

export default function GuiasDespachoPage() {
  const id = useId();
  const [modo, setModo] = useState<ModoReceptor>("cliente");
  const [clientes, setClientes] = useState<Cliente[] | null>(null);
  const [errorClientes, setErrorClientes] = useState<string | null>(null);
  const [intentoClientes, setIntentoClientes] = useState(0);
  const [buscarCliente, setBuscarCliente] = useState("");
  const [clienteId, setClienteId] = useState("");
  const [receptor, setReceptor] = useState(RECEPTOR_VACIO);
  const [indTraslado, setIndTraslado] = useState<IndTraslado>(1);
  const [tipoDespacho, setTipoDespacho] = useState<TipoDespacho | "ninguno">("ninguno");
  const [transporte, setTransporte] = useState(TRANSPORTE_VACIO);
  const [items, setItems] = useState<ItemEditable[]>([]);
  const [guardando, setGuardando] = useState(false);
  const [errores, setErrores] = useState<Record<string, string[]>>();
  const [emitida, setEmitida] = useState<DocumentoDetalle | null>(null);
  const [disponibilidad, setDisponibilidad] = useState<Disponibilidad | null>(null);

  useEffect(() => {
    let vigente = true;
    clientesApi.listar()
      .then((c) => { if (vigente) { setClientes(c); setErrorClientes(null); } })
      .catch((e) => { if (vigente) setErrorClientes(e instanceof ApiError ? e.message : "No se pudieron cargar los clientes"); });
    return () => { vigente = false; };
  }, [intentoClientes]);

  useEffect(() => {
    let vigente = true;
    dteApi.estado().then((d) => { if (vigente) setDisponibilidad(d); }).catch(() => undefined);
    return () => { vigente = false; };
  }, []);

  const candidatos = useMemo(() => {
    const term = normalizeSearch(buscarCliente);
    return (clientes ?? []).filter((c) => !term || matchesSearch(term, [c.nombre, c.razonSocial, c.rut])).slice(0, 30);
  }, [clientes, buscarCliente]);
  const cliente = clientes?.find((c) => c.id === clienteId);
  const faltanCliente = cliente ? [
    !cliente.rut || !rutValido(cliente.rut) ? "RUT" : null,
    !cliente.direccion?.trim() ? "dirección" : null,
    !cliente.comuna?.trim() ? "comuna" : null,
    !cliente.giro?.trim() ? "giro" : null,
  ].filter(Boolean) as string[] : [];

  const problemaItems = errorItems(items);
  const rutsInvalidos = [
    modo === "manual" && receptor.rut.trim() && !rutValido(receptor.rut) ? "rut" : null,
    ...(["rutTransportista", "rutChofer"] as const).map((k) => transporte[k].trim() && !rutValido(transporte[k]) ? k : null),
  ].filter(Boolean) as string[];

  function validar(): string | null {
    if (modo === "cliente" && !clienteId) return "Elige un cliente o ingresa el receptor a mano.";
    if (modo === "cliente" && cliente && (!cliente.rut || !rutValido(cliente.rut))) return "El cliente no tiene un RUT válido: complétalo en Clientes o ingresa el receptor a mano.";
    if (modo === "manual") {
      for (const c of CAMPOS_RECEPTOR) if (c.requerido && !receptor[c.key].trim()) return `Falta ${c.label.toLowerCase()} del receptor.`;
    }
    if (modo === "propio" && indTraslado !== 5) return "Solo el traslado interno (5) puede emitirse sin receptor.";
    if (rutsInvalidos.length) return "Hay un RUT inválido: revisa el dígito verificador.";
    if (transporte.rutChofer.trim() && !transporte.nombreChofer.trim()) return "Indica el nombre del chofer.";
    return problemaItems;
  }

  async function emitir(e: FormEvent) {
    e.preventDefault();
    const problema = validar();
    if (problema) {
      toast.error(problema);
      return;
    }
    const opcional = (v: string) => v.trim() || undefined;
    const t = transporte;
    const transporteApi = Object.fromEntries(Object.entries({
      patente: opcional(t.patente)?.toUpperCase(),
      rutTransportista: opcional(t.rutTransportista) && formatearRut(t.rutTransportista.trim()),
      rutChofer: opcional(t.rutChofer) && formatearRut(t.rutChofer.trim()),
      nombreChofer: opcional(t.nombreChofer),
      direccionDestino: opcional(t.direccionDestino),
      comunaDestino: opcional(t.comunaDestino),
      ciudadDestino: opcional(t.ciudadDestino),
    }).filter(([, v]) => v));
    const data: GuiaInput = {
      indTraslado,
      ...(tipoDespacho !== "ninguno" && { tipoDespacho }),
      ...(modo === "cliente" && { clienteId }),
      ...(modo === "manual" && {
        receptor: {
          rut: formatearRut(receptor.rut.trim()),
          razonSocial: receptor.razonSocial.trim(),
          giro: opcional(receptor.giro),
          direccion: receptor.direccion.trim(),
          comuna: receptor.comuna.trim(),
          ciudad: opcional(receptor.ciudad),
        },
      }),
      items: itemsParaApi(items),
      ...(Object.keys(transporteApi).length && { transporte: transporteApi }),
    };
    // La ventana de impresión se abre dentro del clic para que el navegador no la bloquee.
    const ventana = abrirVentanaDte("carta");
    setGuardando(true);
    setErrores(undefined);
    try {
      const guia = await dteApi.crearGuia(data);
      setEmitida(guia);
      toast.success(`Guía de despacho N° ${guia.folio} emitida${guia.esPrueba ? " (prueba)" : ""}`);
      void imprimirDte(guia.id, guia.tipoDte, "carta", ventana);
    } catch (error) {
      ventana?.close();
      if (error instanceof ApiError) setErrores((error.detalles as { fieldErrors?: Record<string, string[]> } | undefined)?.fieldErrors);
      toast.error(error instanceof ApiError ? error.message : "No se pudo emitir la guía");
    } finally {
      setGuardando(false);
    }
  }

  function nueva() {
    setEmitida(null);
    setItems([]);
    setTransporte(TRANSPORTE_VACIO);
    setReceptor(RECEPTOR_VACIO);
    setClienteId("");
    setErrores(undefined);
  }

  if (emitida) {
    return (
      <div className="mx-auto max-w-2xl space-y-4 py-4">
        <div className="flex items-center gap-3">
          <span aria-hidden="true" className="grid size-10 place-items-center rounded-full bg-success/15 text-success"><CheckCircle2 size={20} /></span>
          <div>
            <h2 className="font-display text-xl font-bold">Guía de despacho emitida</h2>
            <p className="text-sm text-muted-foreground">Recuerda: la guía no mueve stock. Registra los traslados entre bodegas en Entradas y salidas.</p>
          </div>
        </div>
        <DocumentoDteResumen documento={emitida} titulo={`Receptor: ${emitida.receptor.razonSocial}`} />
        <div className="flex flex-wrap gap-2">
          <Button onClick={nueva}><FilePlus2 size={16} /> Emitir otra guía</Button>
          <Button asChild variant="outline"><Link to="/facturacion/documentos">Ver documentos tributarios</Link></Button>
        </div>
      </div>
    );
  }

  const errorCampo = (k: string) => errores?.[k]?.[0] ?? errores?.[`receptor.${k}`]?.[0];

  return (
    <form onSubmit={emitir} className="space-y-5">
      {disponibilidad?.modoPrueba && <ModoPruebaAviso />}
      <p className="rounded-lg bg-info/8 px-4 py-3 text-sm text-foreground/80">
        La guía de despacho respalda el traslado de mercadería. <strong>No descuenta stock</strong>: es solo el documento tributario.
      </p>

      <fieldset disabled={guardando} className="grid gap-5 xl:grid-cols-2">
        <Seccion titulo="Receptor" icono={<UserRound size={17} />} descripcion="¿A quién va dirigida la mercadería?">
          <div role="radiogroup" aria-label="Origen de los datos del receptor" className="grid gap-2 sm:grid-cols-3">
            {([["cliente", "Cliente registrado"], ["manual", "Ingresar a mano"], ["propio", "Mi empresa (traslado interno)"]] as const).map(([valor, texto]) => (
              <label key={valor} className={cn("flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                modo === valor && "border-primary bg-primary/5")}>
                <input type="radio" name={`${id}-modo`} className="accent-[var(--primary)]" checked={modo === valor}
                  onChange={() => { setModo(valor); if (valor === "propio") setIndTraslado(5); }} />
                {texto}
              </label>
            ))}
          </div>

          {modo === "cliente" && (
            <div className="space-y-2">
              <Label htmlFor={`${id}-buscar-cliente`}>Buscar cliente</Label>
              <Input id={`${id}-buscar-cliente`} value={buscarCliente} onChange={(e) => setBuscarCliente(e.target.value)} placeholder="Nombre, razón social o RUT" />
              {!clientes && !errorClientes && <p role="status" className="text-xs text-muted-foreground">Cargando clientes…</p>}
              {errorClientes && <p role="alert" className="text-xs text-destructive">{errorClientes}. <button type="button" className="underline" onClick={() => { setErrorClientes(null); setIntentoClientes((n) => n + 1); }}>Reintentar</button></p>}
              {clientes && (
                <ul role="listbox" aria-label="Clientes" className="max-h-60 divide-y overflow-y-auto rounded-lg border">
                  {candidatos.map((c) => (
                    <li key={c.id} role="option" aria-selected={c.id === clienteId}>
                      <button type="button" onClick={() => setClienteId(c.id)}
                        className={cn("w-full px-3 py-2 text-left text-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-none", c.id === clienteId && "bg-primary/8")}>
                        <span className="block font-medium">{c.razonSocial || c.nombre}</span>
                        <span className="block text-xs text-muted-foreground">{[c.rut ?? "Sin RUT", c.direccion, c.comuna].filter(Boolean).join(" · ")}</span>
                      </button>
                    </li>
                  ))}
                  {!candidatos.length && <li className="p-3 text-sm text-muted-foreground">No se encontraron clientes.</li>}
                </ul>
              )}
              {cliente && faltanCliente.length > 0 && (
                <p role="alert" className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
                  A <strong>{cliente.nombre}</strong> le falta: {faltanCliente.join(", ")}. Complétalo en <Link to="/clientes" className="underline">Clientes</Link> o ingresa el receptor a mano.
                  {faltanCliente.length === 1 && faltanCliente[0] === "giro" && " (El giro es obligatorio salvo traslados a tu mismo RUT.)"}
                </p>
              )}
            </div>
          )}

          {modo === "manual" && (
            <div className="grid gap-3 sm:grid-cols-2">
              {CAMPOS_RECEPTOR.map((c) => {
                const campoId = `${id}-receptor-${c.key}`;
                const error = c.key === "rut" && rutsInvalidos.includes("rut") ? "RUT inválido (revisa el dígito verificador)" : errorCampo(c.key);
                return (
                  <div key={c.key} className="space-y-1">
                    <Label htmlFor={campoId}>{c.label}{!c.requerido && <span className="text-xs font-normal text-muted-foreground">(opcional)</span>}</Label>
                    <Input id={campoId} value={receptor[c.key]} maxLength={c.max} required={c.requerido} placeholder={c.placeholder}
                      aria-invalid={!!error} aria-describedby={error ? `${campoId}-error` : undefined}
                      onChange={(e) => setReceptor((r) => ({ ...r, [c.key]: e.target.value }))}
                      onBlur={c.key === "rut" ? () => setReceptor((r) => ({ ...r, rut: formatearRut(r.rut.trim()) })) : undefined} />
                    {error && <p id={`${campoId}-error`} className="text-xs text-destructive">{error}</p>}
                  </div>
                );
              })}
              <p className="text-xs text-muted-foreground sm:col-span-2">El giro es obligatorio salvo que el traslado sea a tu mismo RUT.</p>
            </div>
          )}

          {modo === "propio" && (
            <p className="rounded-lg bg-muted px-3 py-2 text-sm">El receptor será tu propia empresa (datos del emisor). Solo para el <strong>traslado interno</strong> entre locales o bodegas.</p>
          )}
        </Seccion>

        <Seccion titulo="Traslado" icono={<Truck size={17} />} descripcion="Motivo del traslado según el SII.">
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-ind`}>Tipo de traslado</Label>
            <Select value={String(indTraslado)} onValueChange={(v) => setIndTraslado(Number(v) as IndTraslado)}>
              <SelectTrigger id={`${id}-ind`} className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                {(Object.keys(IND_TRASLADO) as unknown as IndTraslado[]).map((k) => (
                  <SelectItem key={k} value={String(k)} disabled={modo === "propio" && Number(k) !== 5}>{k} · {IND_TRASLADO[k]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {errorCampo("indTraslado") && <p className="text-xs text-destructive">{errorCampo("indTraslado")}</p>}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-despacho`}>Tipo de despacho <span className="text-xs font-normal text-muted-foreground">(opcional)</span></Label>
            <Select value={String(tipoDespacho)} onValueChange={(v) => setTipoDespacho(v === "ninguno" ? "ninguno" : Number(v) as TipoDespacho)}>
              <SelectTrigger id={`${id}-despacho`} className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="ninguno">Sin especificar</SelectItem>
                {(Object.keys(TIPOS_DESPACHO) as unknown as TipoDespacho[]).map((k) => <SelectItem key={k} value={String(k)}>{k} · {TIPOS_DESPACHO[k]}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <Collapsible>
            <CollapsibleTrigger asChild>
              <Button type="button" variant="ghost" className="group -ml-3">
                <ChevronDown size={15} className="transition-transform group-data-[state=open]:rotate-180" /> Datos de transporte (opcional)
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent className="grid gap-3 pt-2 sm:grid-cols-2">
              {CAMPOS_TRANSPORTE.map((c) => {
                const campoId = `${id}-transporte-${c.key}`;
                const error = rutsInvalidos.includes(c.key) ? "RUT inválido" : errores?.[`transporte.${c.key}`]?.[0];
                return (
                  <div key={c.key} className="space-y-1">
                    <Label htmlFor={campoId}>{c.label}</Label>
                    <Input id={campoId} value={transporte[c.key]} maxLength={c.max} aria-invalid={!!error}
                      onChange={(e) => setTransporte((t) => ({ ...t, [c.key]: e.target.value }))}
                      onBlur={c.rut ? () => setTransporte((t) => ({ ...t, [c.key]: formatearRut(t[c.key].trim()) })) : undefined} />
                    {error && <p className="text-xs text-destructive">{error}</p>}
                  </div>
                );
              })}
            </CollapsibleContent>
          </Collapsible>
        </Seccion>
      </fieldset>

      <fieldset disabled={guardando}>
        <Seccion titulo="Mercadería" icono={<FilePlus2 size={17} />} descripcion="Productos y cantidades que se trasladan (máximo 60 líneas).">
          <ItemsDteEditor items={items} cambiar={setItems}
            ayudaPrecio="Precio unitario en pesos enteros con IVA incluido. Déjalo vacío o en 0 para una guía sin valores (p. ej. traslados internos)." />
          {errores?.items?.[0] && <p className="text-xs text-destructive">{errores.items[0]}</p>}
        </Seccion>
      </fieldset>

      <div className="flex flex-wrap items-center justify-end gap-3">
        <p className="text-sm">Total valorizado: <strong className="money font-mono">{money(totalItems(items))}</strong></p>
        <Button type="submit" size="lg" disabled={guardando || items.length === 0}>
          <Truck size={17} /> {guardando ? "Emitiendo…" : "Emitir guía e imprimir"}
        </Button>
      </div>
    </form>
  );
}
