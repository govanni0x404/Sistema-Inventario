import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { FileText, RefreshCw, Send, Settings2, Truck } from "lucide-react";
import { dteApi } from "../api/dte";
import { ApiError } from "../api/client";
import { useAuth } from "../context/AuthContext";
import {
  ESTADOS_DOCUMENTO, ESTADOS_ENVIO, LISTA_ESTADOS, LISTA_TIPOS_DTE, TIPOS_DTE,
  type Disponibilidad, type DocumentoListado, type EnvioSii, type EstadoDocumento, type EstadoEnvio, type FiltrosDocumentos, type Paginado, type TipoDte,
} from "../types/dte";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import DataPagination from "../components/DataPagination";
import { EstadoDteBadge, EstadoEnvioBadge, PruebaBadge } from "../components/dte/EstadoDteBadge";
import ImprimirDteButton from "../components/dte/ImprimirDteButton";
import DocumentoDteDetalle from "../components/dte/DocumentoDteDetalle";
import ModoPruebaAviso from "../components/dte/ModoPruebaAviso";
import { formatearRut } from "../lib/rut";
import { LOCALE, money } from "../lib/format";

const TODOS = "todos";
const POR_PAGINA = 25;

function ErrorCarga({ mensaje, reintentar }: { mensaje: string; reintentar: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-card px-4 py-4">
      <p className="text-sm text-destructive">{mensaje}</p>
      <Button variant="outline" size="sm" onClick={reintentar}>Reintentar</Button>
    </div>
  );
}

function Cargando({ etiqueta }: { etiqueta: string }) {
  return (
    <div role="status" aria-label={etiqueta} className="space-y-2">
      {[...Array(6)].map((_, i) => <Skeleton key={i} className="h-11 w-full" />)}
    </div>
  );
}

const fechaCorta = (f: string) => f.split("-").reverse().join("-");

function Documentos({ abrir, version }: { abrir: (id: string) => void; version: number }) {
  const [tipo, setTipo] = useState(TODOS);
  const [estado, setEstado] = useState(TODOS);
  const [prueba, setPrueba] = useState(TODOS);
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const [folioEntrada, setFolioEntrada] = useState("");
  const [folio, setFolio] = useState("");
  const [pagina, setPagina] = useState(1);
  const [intento, setIntento] = useState(0);
  const [resultado, setResultado] = useState<{ clave: string; datos?: Paginado<DocumentoListado>; error?: string }>();

  const rangoInvalido = desde && hasta && desde > hasta ? "La fecha «desde» debe ser anterior o igual a «hasta»." : null;
  const filtros: FiltrosDocumentos = {
    tipo: tipo === TODOS ? undefined : Number(tipo) as TipoDte,
    estado: estado === TODOS ? undefined : estado as EstadoDocumento,
    esPrueba: prueba === TODOS ? undefined : prueba === "si",
    desde: desde || undefined,
    hasta: hasta || undefined,
    folio: folio ? Number(folio) : undefined,
    pagina,
    porPagina: POR_PAGINA,
  };
  const clave = JSON.stringify({ filtros, intento, version });

  useEffect(() => {
    if (rangoInvalido) return;
    let vigente = true;
    dteApi.documentos(JSON.parse(clave).filtros as FiltrosDocumentos)
      .then((datos) => { if (vigente) setResultado({ clave, datos }); })
      .catch((e) => { if (vigente) setResultado({ clave, error: e instanceof ApiError ? e.message : "No se pudo conectar con el servidor" }); });
    return () => { vigente = false; };
  }, [clave, rangoInvalido]);

  const actual = resultado?.clave === clave ? resultado : undefined;
  const filtro = (setter: (v: string) => void) => (v: string) => { setter(v); setPagina(1); };

  const buscarFolio = (e: FormEvent) => {
    e.preventDefault();
    setFolio(folioEntrada.trim());
    setPagina(1);
  };

  const limpiar = () => {
    setTipo(TODOS); setEstado(TODOS); setPrueba(TODOS); setDesde(""); setHasta(""); setFolio(""); setFolioEntrada(""); setPagina(1);
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[repeat(3,minmax(0,1fr))_auto_auto] xl:grid-cols-[repeat(6,minmax(0,1fr))_auto]">
        <div className="space-y-1">
          <Label htmlFor="dte-filtro-tipo" className="text-xs">Tipo</Label>
          <Select value={tipo} onValueChange={filtro(setTipo)}>
            <SelectTrigger id="dte-filtro-tipo" className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={TODOS}>Todos los tipos</SelectItem>
              {LISTA_TIPOS_DTE.map((t) => <SelectItem key={t} value={String(t)}>{t} · {TIPOS_DTE[t].nombre}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="dte-filtro-estado" className="text-xs">Estado</Label>
          <Select value={estado} onValueChange={filtro(setEstado)}>
            <SelectTrigger id="dte-filtro-estado" className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={TODOS}>Todos los estados</SelectItem>
              {LISTA_ESTADOS.map((e) => <SelectItem key={e} value={e}>{ESTADOS_DOCUMENTO[e].label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="dte-filtro-prueba" className="text-xs">Documentos</Label>
          <Select value={prueba} onValueChange={filtro(setPrueba)}>
            <SelectTrigger id="dte-filtro-prueba" className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={TODOS}>Reales y de prueba</SelectItem>
              <SelectItem value="no">Solo reales</SelectItem>
              <SelectItem value="si">Solo de prueba</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="dte-filtro-desde" className="text-xs">Emitidos desde</Label>
          <Input id="dte-filtro-desde" type="date" value={desde} max={hasta || undefined} onChange={(e) => filtro(setDesde)(e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="dte-filtro-hasta" className="text-xs">Hasta</Label>
          <Input id="dte-filtro-hasta" type="date" value={hasta} min={desde || undefined} onChange={(e) => filtro(setHasta)(e.target.value)} />
        </div>
        <form onSubmit={buscarFolio} className="space-y-1">
          <Label htmlFor="dte-filtro-folio" className="text-xs">Folio</Label>
          <div className="flex gap-1.5">
            <Input id="dte-filtro-folio" inputMode="numeric" value={folioEntrada} placeholder="N°" className="min-w-0"
              onChange={(e) => { if (/^\d{0,10}$/.test(e.target.value)) setFolioEntrada(e.target.value); }} />
            <Button type="submit" variant="outline">Buscar</Button>
          </div>
        </form>
        <div className="flex items-end">
          <Button type="button" variant="ghost" onClick={limpiar}>Limpiar</Button>
        </div>
      </div>

      {rangoInvalido && <p role="status" className="rounded-lg border px-4 py-3 text-sm text-muted-foreground">{rangoInvalido}</p>}
      {!rangoInvalido && !actual && <Cargando etiqueta="Cargando documentos" />}
      {actual?.error && <ErrorCarga mensaje={`No se pudieron cargar los documentos. ${actual.error}`} reintentar={() => setIntento((n) => n + 1)} />}
      {actual?.datos && actual.datos.filas.length === 0 && (
        <p className="py-10 text-center text-sm text-muted-foreground">No hay documentos que coincidan con los filtros.</p>
      )}
      {actual?.datos && actual.datos.filas.length > 0 && (
        <>
          <div className="overflow-x-auto rounded-xl border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Documento</TableHead>
                  <TableHead>Fecha</TableHead>
                  <TableHead>Receptor</TableHead>
                  <TableHead>Estado</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead><span className="sr-only">Acciones</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {actual.datos.filas.map((d) => (
                  <TableRow key={d.id} className="cursor-pointer" onClick={() => abrir(d.id)}>
                    <TableCell>
                      <button type="button" className="text-left hover:text-primary focus-visible:underline" onClick={(e) => { e.stopPropagation(); abrir(d.id); }}
                        aria-label={`Ver ${d.nombreTipo} N° ${d.folio}`}>
                        <span className="block text-sm font-medium">{TIPOS_DTE[d.tipoDte]?.corto ?? d.nombreTipo} <span className="font-mono">N° {d.folio}</span></span>
                        <span className="block text-xs text-muted-foreground">Tipo {d.tipoDte}{d.ventaId ? " · venta en Caja" : ""}{d.documentoReferenciaId ? " · nota" : ""}</span>
                      </button>
                    </TableCell>
                    <TableCell className="font-mono text-xs whitespace-nowrap text-muted-foreground">{fechaCorta(d.fechaEmision)}</TableCell>
                    <TableCell className="max-w-56">
                      <span className="block truncate text-sm">{d.receptor.razonSocial || "—"}</span>
                      <span className="block font-mono text-xs text-muted-foreground">{formatearRut(d.receptor.rut)}</span>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap items-center gap-1">
                        <EstadoDteBadge estado={d.estado} glosa={d.glosaSii} />
                        {d.esPrueba && <PruebaBadge corto />}
                      </div>
                      {d.glosaSii && <p className="mt-1 max-w-56 truncate text-xs text-muted-foreground" title={d.glosaSii}>{d.glosaSii}</p>}
                    </TableCell>
                    <TableCell className="money text-right font-mono text-sm font-semibold">{money(d.montoTotal)}</TableCell>
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      <ImprimirDteButton documentoId={d.id} tipoDte={d.tipoDte} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <DataPagination page={actual.datos.pagina} totalItems={actual.datos.total} pageSize={actual.datos.porPagina} onPageChange={setPagina} />
        </>
      )}
    </div>
  );
}

function Envios({ abrir, version, cambio }: { abrir: (id: string) => void; version: number; cambio: () => void }) {
  const [estado, setEstado] = useState(TODOS);
  const [pagina, setPagina] = useState(1);
  const [intento, setIntento] = useState(0);
  const [consultando, setConsultando] = useState<string | null>(null);
  const [resultado, setResultado] = useState<{ clave: string; datos?: Paginado<EnvioSii>; error?: string }>();
  const clave = `${estado}:${pagina}:${intento}:${version}`;

  useEffect(() => {
    let vigente = true;
    dteApi.envios({ estado: estado === TODOS ? undefined : estado, pagina, porPagina: POR_PAGINA })
      .then((datos) => { if (vigente) setResultado({ clave, datos }); })
      .catch((e) => { if (vigente) setResultado({ clave, error: e instanceof ApiError ? e.message : "No se pudo conectar con el servidor" }); });
    return () => { vigente = false; };
  }, [estado, pagina, clave]);

  const actual = resultado?.clave === clave ? resultado : undefined;

  async function consultar(envio: EnvioSii) {
    if (consultando) return;
    setConsultando(envio.id);
    try {
      const r = await dteApi.consultarEnvio(envio.id);
      toast.success(`Envío ${r.trackId ?? ""}: ${ESTADOS_ENVIO[r.estado as EstadoEnvio] ?? r.estado}${r.glosa ? ` · ${r.glosa}` : ""}`);
      cambio();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "No se pudo consultar el estado en el SII");
    } finally {
      setConsultando(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="max-w-xs space-y-1">
        <Label htmlFor="dte-envio-estado" className="text-xs">Estado del envío</Label>
        <Select value={estado} onValueChange={(v) => { setEstado(v); setPagina(1); }}>
          <SelectTrigger id="dte-envio-estado" className="w-full"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={TODOS}>Todos</SelectItem>
            {(Object.keys(ESTADOS_ENVIO) as EstadoEnvio[]).map((e) => <SelectItem key={e} value={e}>{ESTADOS_ENVIO[e]}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      {!actual && <Cargando etiqueta="Cargando envíos" />}
      {actual?.error && <ErrorCarga mensaje={`No se pudieron cargar los envíos. ${actual.error}`} reintentar={() => setIntento((n) => n + 1)} />}
      {actual?.datos && actual.datos.filas.length === 0 && (
        <p className="py-10 text-center text-sm text-muted-foreground">Aún no hay envíos al SII. Los documentos de prueba nunca se envían.</p>
      )}
      {actual?.datos && actual.datos.filas.length > 0 && (
        <>
          <ul className="space-y-2">
            {actual.datos.filas.map((envio) => (
              <li key={envio.id} className="rounded-xl border bg-card p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                      {envio.tipo === "boleta" ? "Sobre de boletas" : "Sobre EnvioDTE"}
                      <EstadoEnvioBadge estado={envio.estado} />
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Track ID <span className="font-mono">{envio.trackId ?? "—"}</span> · {envio.ambiente === "produccion" ? "Producción" : "Certificación"} ·{" "}
                      {new Date(envio.creadoEn).toLocaleString(LOCALE, { dateStyle: "medium", timeStyle: "short" })}
                      {envio.proximaConsulta && <> · próxima consulta automática {new Date(envio.proximaConsulta).toLocaleTimeString(LOCALE, { timeStyle: "short" })}</>}
                    </p>
                    {envio.glosa && <p className="mt-1 text-xs [overflow-wrap:anywhere]">SII: {envio.glosa}</p>}
                  </div>
                  {envio.trackId && (
                    <Button variant="outline" size="sm" disabled={!!consultando} onClick={() => consultar(envio)}>
                      <RefreshCw size={14} className={consultando === envio.id ? "animate-spin motion-reduce:animate-none" : undefined} />
                      {consultando === envio.id ? "Consultando…" : "Consultar estado"}
                    </Button>
                  )}
                </div>
                {envio.documentos.length > 0 && (
                  <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Documentos del envío">
                    {envio.documentos.map((d) => (
                      <li key={d.id}>
                        <button type="button" onClick={() => abrir(d.id)}
                          className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs hover:border-primary/40 hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring">
                          {TIPOS_DTE[d.tipoDte]?.corto ?? d.tipoDte} N° {d.folio}
                          <span className="text-muted-foreground">· {ESTADOS_DOCUMENTO[d.estado]?.label ?? d.estado}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
          <DataPagination page={actual.datos.pagina} totalItems={actual.datos.total} pageSize={actual.datos.porPagina} onPageChange={setPagina} />
        </>
      )}
    </div>
  );
}

export default function DocumentosTributariosPage() {
  const { usuario } = useAuth();
  const esAdmin = usuario?.rol === "admin";
  const [abierto, setAbierto] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [enviando, setEnviando] = useState(false);
  const [disponibilidad, setDisponibilidad] = useState<Disponibilidad | null>(null);
  const cambio = () => setVersion((n) => n + 1);

  useEffect(() => {
    let vigente = true;
    dteApi.estado().then((d) => { if (vigente) setDisponibilidad(d); }).catch(() => undefined);
    return () => { vigente = false; };
  }, [version]);

  async function enviarPendientes() {
    if (enviando) return;
    setEnviando(true);
    try {
      const r = await dteApi.enviarPendientes();
      if (r.omitido) toast.info(r.omitido);
      else if (!r.envios.length) toast.info("No hay documentos pendientes de envío.");
      else {
        const ok = r.envios.filter((e) => e.enviado).length;
        const fallidos = r.envios.filter((e) => !e.enviado);
        if (ok) toast.success(`${ok} ${ok === 1 ? "envío realizado" : "envíos realizados"} al SII`);
        if (fallidos.length) toast.error(`${fallidos.length} ${fallidos.length === 1 ? "envío falló" : "envíos fallaron"}`, { description: fallidos.map((f) => f.error).filter(Boolean).join(" · ") });
      }
      cambio();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "No se pudo enviar los documentos pendientes");
    } finally {
      setEnviando(false);
    }
  }

  return (
    <div className="space-y-4">
      {disponibilidad?.modoPrueba && <ModoPruebaAviso conEnlace={esAdmin} />}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button asChild variant="outline"><Link to="/facturacion/guias"><Truck size={16} /> Nueva guía de despacho</Link></Button>
        {esAdmin && <Button asChild variant="outline"><Link to="/facturacion/configuracion"><Settings2 size={16} /> Configuración</Link></Button>}
        {esAdmin && (
          <Button onClick={enviarPendientes} disabled={enviando || disponibilidad?.modoPrueba}
            title={disponibilidad?.modoPrueba ? "En modo prueba los documentos no se envían al SII" : "Envía ahora los documentos pendientes (el servidor también lo hace cada ~2 minutos)"}>
            <Send size={16} /> {enviando ? "Enviando…" : "Enviar pendientes"}
          </Button>
        )}
      </div>
      <Tabs defaultValue="documentos" className="gap-4">
        <TabsList>
          <TabsTrigger value="documentos"><FileText size={15} /> Documentos</TabsTrigger>
          <TabsTrigger value="envios"><Send size={15} /> Envíos al SII</TabsTrigger>
        </TabsList>
        <TabsContent value="documentos"><Documentos abrir={setAbierto} version={version} /></TabsContent>
        <TabsContent value="envios"><Envios abrir={setAbierto} version={version} cambio={cambio} /></TabsContent>
      </Tabs>
      <DocumentoDteDetalle key={abierto ?? "ninguno"} documentoId={abierto} cerrar={() => setAbierto(null)} cambio={cambio} />
    </div>
  );
}
