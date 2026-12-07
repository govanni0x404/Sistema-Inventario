import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { ArrowRight, FileCode, FileMinus, RefreshCw, Repeat, Send } from "lucide-react";
import { dteApi } from "@/api/dte";
import { ApiError } from "@/api/client";
import { COD_REF, IND_TRASLADO, TIPOS_DESPACHO, type DocumentoDetalle, type DocumentoResumen } from "@/types/dte";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import ConfirmDialog from "@/components/ConfirmDialog";
import { formatearRut } from "@/lib/rut";
import { LOCALE, money } from "@/lib/format";
import { fechaCompleta } from "@/lib/fechas";
import { EstadoDteBadge, PruebaBadge } from "./EstadoDteBadge";
import ImprimirDteButton from "./ImprimirDteButton";
import NotaDteDialog from "./NotaDteDialog";

const numero = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 6 });

function Dato({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium [overflow-wrap:anywhere]">{children || "—"}</dd>
    </div>
  );
}

function EnlaceDocumento({ doc, abrir, prefijo }: { doc: DocumentoResumen; abrir: (id: string) => void; prefijo?: string }) {
  return (
    <button type="button" onClick={() => abrir(doc.id)}
      className="flex w-full flex-wrap items-center gap-2 rounded-lg border bg-card px-3 py-2 text-left text-sm hover:border-primary/40 hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring">
      {prefijo && <span className="text-xs text-muted-foreground">{prefijo}</span>}
      <span className="font-medium">{doc.nombreTipo} <span className="font-mono">N° {doc.folio}</span></span>
      <span className="money font-mono text-xs text-muted-foreground">{money(doc.montoTotal)}</span>
      <EstadoDteBadge estado={doc.estado} glosa={doc.glosaSii} />
      {doc.esPrueba && <PruebaBadge corto />}
      <ArrowRight size={14} aria-hidden="true" className="ml-auto text-muted-foreground" />
    </button>
  );
}

async function descargarXml(doc: DocumentoDetalle) {
  const controlador = new AbortController();
  const blob = await dteApi.xml(doc.id, controlador.signal);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `DTE_T${doc.tipoDte}_F${doc.folio}${doc.esPrueba ? "_PRUEBA" : ""}.xml`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Panel lateral con el detalle de un documento tributario y sus acciones. */
// Úsalo con key={documentoId} para empezar de cero al abrir otro documento.
export default function DocumentoDteDetalle({ documentoId, cerrar, cambio }: {
  documentoId: string | null;
  cerrar: () => void;
  /** Se llama cuando una acción cambió documentos (para recargar el listado). */
  cambio: () => void;
}) {
  const [actualId, setActualId] = useState(documentoId);
  const [resultado, setResultado] = useState<{ clave: string; doc?: DocumentoDetalle; error?: string }>();
  const [intento, setIntento] = useState(0);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [nota, setNota] = useState(false);
  const [confirmarReemision, setConfirmarReemision] = useState(false);

  const clave = `${actualId}:${intento}`;
  useEffect(() => {
    if (!actualId) return;
    let vigente = true;
    dteApi.documento(actualId)
      .then((doc) => { if (vigente) setResultado({ clave, doc }); })
      .catch((e) => { if (vigente) setResultado({ clave, error: e instanceof ApiError ? e.message : "No se pudo cargar el documento" }); });
    return () => { vigente = false; };
  }, [actualId, clave]);

  const actual = resultado?.clave === clave ? resultado : undefined;
  const doc = actual?.doc;
  const recargar = () => setIntento((n) => n + 1);

  async function accion(nombre: string, fn: () => Promise<void>) {
    if (ocupado) return;
    setOcupado(nombre);
    try {
      await fn();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "No se pudo completar la acción");
      if (e instanceof ApiError && e.status === 422) { recargar(); cambio(); }
    } finally {
      setOcupado(null);
    }
  }

  const puedeEnviar = doc && !doc.esPrueba && (doc.estado === "generado" || doc.estado === "error") && !doc.envio?.trackId;
  const puedeReemitir = doc && !doc.esPrueba && (doc.estado === "rechazado" || doc.estado === "error");
  const puedeNota = doc && doc.tipoDte === 33 && doc.estado !== "rechazado" && doc.estado !== "reemplazado";

  return (
    <>
      <Sheet open={documentoId !== null} onOpenChange={(o) => { if (!o && !ocupado) cerrar(); }}>
        <SheetContent className="w-full gap-0 sm:max-w-2xl">
          <SheetHeader className="border-b px-5 pt-5 pb-4">
            <SheetTitle>{doc ? `${doc.nombreTipo} N° ${doc.folio}` : "Documento tributario"}</SheetTitle>
            <SheetDescription>
              {doc ? `Emitido el ${fechaCompleta(doc.fechaEmision)}${doc.emitidoPor ? ` por ${doc.emitidoPor}` : ""}` : "Cargando el documento…"}
            </SheetDescription>
            {doc && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1">
                <EstadoDteBadge estado={doc.estado} glosa={doc.glosaSii} />
                {doc.esPrueba && <PruebaBadge />}
              </div>
            )}
          </SheetHeader>
          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
            {!actual && (
              <div role="status" aria-label="Cargando documento" className="space-y-2">
                {[...Array(5)].map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}
              </div>
            )}
            {actual?.error && (
              <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 px-4 py-3">
                <p className="text-sm text-destructive">{actual.error}</p>
                <Button variant="outline" size="sm" onClick={recargar}>Reintentar</Button>
              </div>
            )}
            {doc && (
              <>
                <div className="flex flex-wrap gap-2">
                  <ImprimirDteButton documentoId={doc.id} tipoDte={doc.tipoDte} />
                  <Button variant="outline" size="sm" disabled={!!ocupado} onClick={() => accion("xml", () => descargarXml(doc))}>
                    <FileCode size={14} /> {ocupado === "xml" ? "Descargando…" : "Descargar XML"}
                  </Button>
                  {puedeEnviar && (
                    <Button variant="outline" size="sm" disabled={!!ocupado} onClick={() => accion("enviar", async () => {
                      const r = await dteApi.enviar(doc.id);
                      toast.success(`Documento enviado al SII${r.trackId ? ` (track ID ${r.trackId})` : ""}`);
                      recargar();
                      cambio();
                    })}><Send size={14} /> {ocupado === "enviar" ? "Enviando…" : "Enviar ahora"}</Button>
                  )}
                  {doc.envio && !doc.esPrueba && (
                    <Button variant="outline" size="sm" disabled={!!ocupado} onClick={() => accion("consultar", async () => {
                      const r = await dteApi.consultarEnvio(doc.envio!.id);
                      toast.success(`Estado en el SII: ${r.estado}${r.glosa ? ` · ${r.glosa}` : ""}`);
                      recargar();
                      cambio();
                    })}><RefreshCw size={14} /> {ocupado === "consultar" ? "Consultando…" : "Consultar estado"}</Button>
                  )}
                  {puedeNota && (
                    <Button variant="outline" size="sm" disabled={!!ocupado} onClick={() => setNota(true)}><FileMinus size={14} /> Nota de crédito/débito</Button>
                  )}
                  {puedeReemitir && (
                    <Button variant="outline" size="sm" className="text-warning" disabled={!!ocupado} onClick={() => setConfirmarReemision(true)}>
                      <Repeat size={14} /> {ocupado === "reemitir" ? "Reemitiendo…" : "Reemitir"}
                    </Button>
                  )}
                </div>

                {doc.glosaSii && (
                  <p role="note" className={doc.estado === "rechazado" || doc.estado === "error" ? "rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive" : "rounded-lg border bg-muted px-3 py-2 text-sm"}>
                    <strong>Respuesta del SII:</strong> {doc.glosaSii}
                  </p>
                )}

                {(doc.reemplazadoPor || doc.reemplazaA) && (
                  <section className="space-y-2">
                    <h3 className="text-sm font-semibold">Reemisión</h3>
                    {doc.reemplazadoPor && <EnlaceDocumento doc={doc.reemplazadoPor} abrir={setActualId} prefijo="Reemplazado por" />}
                    {doc.reemplazaA && <EnlaceDocumento doc={doc.reemplazaA} abrir={setActualId} prefijo="Reemplaza a" />}
                  </section>
                )}

                <section>
                  <h3 className="mb-2 text-sm font-semibold">Receptor</h3>
                  <dl className="grid gap-3 rounded-xl bg-muted/60 p-4 sm:grid-cols-2">
                    <Dato label="Razón social">{doc.receptor.razonSocial}</Dato>
                    <Dato label="RUT">{formatearRut(doc.receptor.rut)}</Dato>
                    <Dato label="Giro">{doc.receptor.giro}</Dato>
                    <Dato label="Dirección">{[doc.receptor.direccion, doc.receptor.comuna, doc.receptor.ciudad].filter(Boolean).join(", ")}</Dato>
                    {doc.formaPago && <Dato label="Forma de pago">{doc.formaPago === 2 ? "Crédito" : "Contado"}</Dato>}
                  </dl>
                </section>

                {doc.traslado && (
                  <section>
                    <h3 className="mb-2 text-sm font-semibold">Traslado</h3>
                    <dl className="grid gap-3 rounded-xl bg-muted/60 p-4 sm:grid-cols-2">
                      <Dato label="Tipo de traslado">{`${doc.traslado.indicador} · ${IND_TRASLADO[doc.traslado.indicador] ?? ""}`}</Dato>
                      {doc.traslado.tipoDespacho && <Dato label="Despacho">{TIPOS_DESPACHO[doc.traslado.tipoDespacho]}</Dato>}
                      {doc.traslado.patente && <Dato label="Patente">{doc.traslado.patente}</Dato>}
                      {doc.traslado.rutTransportista && <Dato label="RUT transportista">{formatearRut(doc.traslado.rutTransportista)}</Dato>}
                      {doc.traslado.chofer && <Dato label="Chofer">{`${doc.traslado.chofer.nombre} (${formatearRut(doc.traslado.chofer.rut)})`}</Dato>}
                      {doc.traslado.direccionDestino && <Dato label="Destino">{[doc.traslado.direccionDestino, doc.traslado.comunaDestino, doc.traslado.ciudadDestino].filter(Boolean).join(", ")}</Dato>}
                    </dl>
                  </section>
                )}

                <section>
                  <h3 className="mb-2 text-sm font-semibold">Detalle</h3>
                  <ul className="divide-y overflow-hidden rounded-xl border">
                    {doc.lineas.map((l) => (
                      <li key={l.numero} className="flex items-start justify-between gap-4 px-4 py-3">
                        <div className="min-w-0">
                          <p className="text-sm">{l.nombre}{l.exento && <span className="ml-2 text-xs text-muted-foreground">(exento)</span>}</p>
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            {numero.format(Number(l.cantidad))}{l.unidad ? ` ${l.unidad}` : ""}
                            {l.precio !== null && <> × <span className="money">{money(Number(l.precio))}</span></>}
                            {l.codigo && <span className="ml-2 font-mono">{l.codigo.valor}</span>}
                            {l.descuentoMonto ? <span className="ml-2 text-success">−{money(l.descuentoMonto)} desc.</span> : null}
                            {l.recargoMonto ? <span className="ml-2">+{money(l.recargoMonto)} rec.</span> : null}
                          </p>
                        </div>
                        <span className="money shrink-0 font-mono text-sm font-semibold">{money(l.montoItem)}</span>
                      </li>
                    ))}
                  </ul>
                  <dl className="money mt-3 space-y-1 text-sm">
                    {doc.descuentosGlobales.map((g) => (
                      <div key={g.numero} className="flex justify-between text-muted-foreground">
                        <dt>{g.movimiento === "D" ? "Descuento" : "Recargo"} global{g.glosa ? ` · ${g.glosa}` : ""}</dt>
                        <dd>{g.movimiento === "D" ? "−" : "+"}{money(g.monto)}</dd>
                      </div>
                    ))}
                    {doc.montoNeto > 0 && <div className="flex justify-between text-muted-foreground"><dt>Neto</dt><dd>{money(doc.montoNeto)}</dd></div>}
                    {doc.montoExento > 0 && <div className="flex justify-between text-muted-foreground"><dt>Exento</dt><dd>{money(doc.montoExento)}</dd></div>}
                    {(doc.iva > 0 || doc.montoNeto > 0) && <div className="flex justify-between text-muted-foreground"><dt>IVA</dt><dd>{money(doc.iva)}</dd></div>}
                    <div className="flex justify-between border-t pt-2 text-base font-semibold"><dt>Total</dt><dd className="text-primary">{money(doc.montoTotal)}</dd></div>
                  </dl>
                </section>

                {doc.referencias.length > 0 && (
                  <section>
                    <h3 className="mb-2 text-sm font-semibold">Referencias</h3>
                    <ul className="space-y-1.5 text-sm">
                      {doc.referencias.map((r, i) => (
                        <li key={i} className="rounded-lg border px-3 py-2">
                          <span className="font-medium">{r.nombreTipo ?? `Tipo ${r.tipoDocumento}`} N° {r.folio}</span>
                          <span className="text-muted-foreground"> · {r.fecha}</span>
                          {r.codigo && <span className="text-muted-foreground"> · {COD_REF[r.codigo]}</span>}
                          {r.razon && <p className="text-xs text-muted-foreground">{r.razon}</p>}
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                {(doc.documentoReferencia || doc.documentosRelacionados.length > 0) && (
                  <section className="space-y-2">
                    <h3 className="text-sm font-semibold">Documentos relacionados</h3>
                    {doc.documentoReferencia && <EnlaceDocumento doc={doc.documentoReferencia} abrir={setActualId} prefijo="Corrige a" />}
                    {doc.documentosRelacionados.map((d) => <EnlaceDocumento key={d.id} doc={d} abrir={setActualId} prefijo="Corregido por" />)}
                  </section>
                )}

                <section>
                  <h3 className="mb-2 text-sm font-semibold">Envío al SII</h3>
                  <dl className="grid gap-3 rounded-xl bg-muted/60 p-4 sm:grid-cols-3">
                    <Dato label="Ambiente">{doc.esPrueba ? "Modo prueba (no se envía)" : doc.ambiente === "produccion" ? "Producción" : "Certificación"}</Dato>
                    <Dato label="Track ID">{doc.envio?.trackId ?? (doc.esPrueba ? "No aplica" : "Sin enviar")}</Dato>
                    <Dato label="Intentos de envío">{String(doc.intentos)}</Dato>
                  </dl>
                </section>
              </>
            )}
          </div>
        </SheetContent>
      </Sheet>

      {nota && doc && (
        <NotaDteDialog factura={doc} cerrar={() => setNota(false)} emitida={(n) => {
          setNota(false);
          cambio();
          setActualId(n.id);
        }} />
      )}

      <ConfirmDialog
        open={confirmarReemision}
        title="¿Reemitir este documento?"
        message={doc ? `Se emitirá un documento nuevo con otro folio y fecha de hoy, con el mismo contenido. El ${doc.nombreTipo.toLowerCase()} N° ${doc.folio} quedará como «reemplazado».` : ""}
        confirmLabel="Reemitir"
        onCancel={() => setConfirmarReemision(false)}
        onConfirm={() => {
          setConfirmarReemision(false);
          if (!doc) return;
          void accion("reemitir", async () => {
            const nuevo = await dteApi.reemitir(doc.id);
            toast.success(`Reemitido como ${nuevo.nombreTipo} N° ${nuevo.folio}`);
            cambio();
            setActualId(nuevo.id);
          });
        }}
      />
    </>
  );
}
