// Representación impresa de los documentos tributarios electrónicos (Instructivo de emisión SII).
// Datos desde GET /api/dte/documentos/:id/impresion; el timbre se dibuja como PDF417 con bwip-js
// (se carga con import() dinámico solo al imprimir).
import { toast } from "sonner";
import { dteApi } from "../api/dte";
import { ApiError } from "../api/client";
import type { ImpresionDte, TipoDte } from "../types/dte";
import { escapeHtml } from "./printTicket";
import { formatearRut } from "./rut";
import { LOCALE } from "./format";

export type FormatoDte = "ticket" | "carta";
export const FORMATOS_DTE: Record<FormatoDte, string> = { ticket: "Ticket 80 mm", carta: "Hoja carta / A4" };

/** Boletas en ticket térmico; facturas, guías y notas en hoja carta. */
export const formatoPorDefecto = (tipoDte: TipoDte): FormatoDte => (tipoDte === 39 ? "ticket" : "carta");

const RUT_CONSUMIDOR_FINAL = "66666666-6";
const pesos = new Intl.NumberFormat(LOCALE, { style: "currency", currency: "CLP", maximumFractionDigits: 0 });
const numero = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 6 });
const $ = (n: number | null | undefined) => pesos.format(Number(n ?? 0));
const fechaDte = (f: string) => /^\d{4}-\d{2}-\d{2}$/.test(f) ? f.split("-").reverse().join("-") : f;
const rut = (r: string | null | undefined) => (r ? formatearRut(r) : "");
const e = (v: string | number | null | undefined) => escapeHtml(v === null || v === undefined ? "" : String(v));

/** Abre la ventana de impresión de inmediato (dentro del clic) para que el navegador no la bloquee. */
export function abrirVentanaDte(formato: FormatoDte) {
  const ventana = window.open("", "_blank", formato === "ticket" ? "width=420,height=720" : "width=900,height=900");
  if (!ventana) return null;
  ventana.opener = null;
  ventana.document.open();
  ventana.document.write(`<!doctype html><html lang="es"><head><meta charset="utf-8" /><title>Preparando documento…</title></head>
<body style="font-family: system-ui, sans-serif; padding: 24px; color: #333">Preparando el documento tributario…</body></html>`);
  ventana.document.close();
  return ventana;
}

/** Dibuja el timbre PDF417 (SVG) con los bytes ISO-8859-1 del TED, según el contrato del backend. */
export async function timbrePdf417Svg(timbre: ImpresionDte["timbre"]) {
  const { toSVG } = await import("bwip-js/browser");
  // atob devuelve una cadena "binaria" (un carácter por byte): es lo que bwip-js espera con binarytext.
  const binario = atob(timbre.tedBase64);
  const opciones = {
    bcid: "pdf417",
    text: binario,
    binarytext: true,
    eclevel: timbre.pdf417.eclevel ?? 5,
    columns: timbre.pdf417.columnasSugeridas ?? 12,
    rowmult: timbre.pdf417.relacionFila ?? 3,
    scale: 2,
    paddingwidth: 4,
    paddingheight: 4,
  };
  return toSVG(opciones as Parameters<typeof toSVG>[0]);
}

function bloqueTimbre(datos: ImpresionDte, svg: string) {
  const { timbre } = datos;
  return `<div class="timbre">
    <div class="pdf417">${svg}</div>
    <div class="leyenda-timbre">${e(timbre.leyenda)}</div>
    ${timbre.resolucion ? `<div>${e(timbre.resolucion)}</div>` : ""}
    <div>${e(timbre.verificacion)}</div>
  </div>`;
}

function recuadroSii(datos: ImpresionDte) {
  const { documento, emisor } = datos;
  return `<div class="recuadro">
    <div>R.U.T.: ${e(rut(emisor?.rut))}</div>
    <div class="nombre-doc">${e(documento.nombreTipo)}</div>
    <div>N° ${e(documento.folio)}</div>
  </div>
  <div class="sii">S.I.I. - ${e(emisor?.comuna ?? "")}</div>`;
}

function avisoPrueba(datos: ImpresionDte) {
  return datos.leyendaPrueba ? `<div class="aviso-prueba">${e(datos.leyendaPrueba)}</div>` : "";
}

const esBoleta = (datos: ImpresionDte) => datos.documento.tipoDte === 39;
const mostrarReceptor = (datos: ImpresionDte) => !esBoleta(datos) || (datos.receptor.rut && datos.receptor.rut !== RUT_CONSUMIDOR_FINAL);

function filasTotales(datos: ImpresionDte) {
  const t = datos.totales;
  const filas: [string, string][] = [];
  for (const g of datos.descuentosGlobales) {
    filas.push([`${g.tipo === "recargo" ? "Recargo" : "Descuento"}${g.glosa ? ` (${g.glosa})` : ""}`, `${g.tipo === "recargo" ? "" : "-"}${$(g.monto)}`]);
  }
  if (t.neto) filas.push(["Monto neto", $(t.neto)]);
  if (t.exento) filas.push(["Monto exento", $(t.exento)]);
  if (t.iva || t.neto) filas.push([`IVA${t.tasaIva !== null ? ` ${numero.format(t.tasaIva)} %` : ""}`, $(t.iva)]);
  return filas;
}

function textoTraslado(datos: ImpresionDte) {
  const t = datos.traslado;
  if (!t) return "";
  const partes = [
    `Tipo de traslado: ${e(t.indicador)} - ${e(t.glosaIndicador ?? "")}`,
    t.tipoDespacho ? `Tipo de despacho: ${e(t.tipoDespacho)}` : "",
    t.patente ? `Patente: ${e(t.patente)}` : "",
    t.rutTransportista ? `RUT transportista: ${e(rut(t.rutTransportista))}` : "",
    t.chofer ? `Chofer: ${e(t.chofer.nombre)} (${e(rut(t.chofer.rut))})` : "",
    t.direccionDestino ? `Destino: ${e([t.direccionDestino, t.comunaDestino, t.ciudadDestino].filter(Boolean).join(", "))}` : "",
  ].filter(Boolean);
  return partes.join("<br />");
}

function htmlTicket(datos: ImpresionDte, svg: string) {
  const { documento, emisor, receptor } = datos;
  const lineas = datos.lineas.map((l) => `
    <div class="fila"><span>${e(l.nombre)}${l.exento ? " (EX)" : ""}</span><span>${$(l.montoItem)}</span></div>
    <div class="fila det"><span>${numero.format(l.cantidad)}${l.unidad ? ` ${e(l.unidad)}` : ""}${l.precio !== null ? ` × ${$(l.precio)}` : ""}${l.descuentoMonto ? ` · desc. ${$(l.descuentoMonto)}` : ""}${l.codigo ? ` · ${e(l.codigo)}` : ""}</span></div>`).join("");
  const totales = filasTotales(datos).map(([k, v]) => `<div class="fila"><span>${e(k)}</span><span>${e(v)}</span></div>`).join("");
  const referencias = datos.referencias.map((r) => `<div class="meta">Ref.: ${e(r.nombreTipo)} N° ${e(r.folio)} del ${e(fechaDte(r.fecha))}${r.razon ? ` · ${e(r.razon)}` : ""}</div>`).join("");
  return `
  ${avisoPrueba(datos)}
  ${recuadroSii(datos)}
  <div class="emisor">
    <strong>${e(emisor?.razonSocial)}</strong><br />
    ${e(emisor?.giro)}<br />
    ${e([emisor?.direccion, emisor?.comuna, emisor?.ciudad].filter(Boolean).join(", "))}
    ${emisor?.sucursalSii ? `<br />Sucursal SII: ${e(emisor.sucursalSii)}` : ""}
  </div>
  <div class="linea"></div>
  <div class="meta">Fecha de emisión: ${e(fechaDte(documento.fechaEmision))}</div>
  ${mostrarReceptor(datos) ? `
    <div class="meta">Señor(es): ${e(receptor.razonSocial)}</div>
    <div class="meta">R.U.T.: ${e(rut(receptor.rut))}</div>
    ${receptor.giro ? `<div class="meta">Giro: ${e(receptor.giro)}</div>` : ""}
    ${receptor.direccion ? `<div class="meta">Dirección: ${e([receptor.direccion, receptor.comuna, receptor.ciudad].filter(Boolean).join(", "))}</div>` : ""}` : ""}
  ${datos.formaPago ? `<div class="meta">Forma de pago: ${e(datos.formaPago.glosa)}</div>` : ""}
  ${datos.traslado ? `<div class="meta">${textoTraslado(datos)}</div>` : ""}
  ${referencias}
  <div class="linea"></div>
  ${lineas}
  <div class="linea"></div>
  ${totales}
  <div class="fila total"><span>TOTAL</span><span>${$(datos.totales.total)}</span></div>
  ${esBoleta(datos) && datos.totales.iva ? `<div class="meta centro">El IVA de esta boleta es ${$(datos.totales.iva)}</div>` : ""}
  <div class="linea"></div>
  ${bloqueTimbre(datos, svg)}
  ${avisoPrueba(datos)}`;
}

function htmlCarta(datos: ImpresionDte, svg: string) {
  const { documento, emisor, receptor } = datos;
  const conDescuentos = datos.lineas.some((l) => l.descuentoMonto || l.recargoMonto);
  const lineas = datos.lineas.map((l) => `<tr>
      <td>${e(l.codigo ?? "")}</td>
      <td>${e(l.nombre)}${l.exento ? " <em>(exento)</em>" : ""}${l.descripcion ? `<div class="desc">${e(l.descripcion)}</div>` : ""}</td>
      <td class="num">${numero.format(l.cantidad)}${l.unidad ? ` ${e(l.unidad)}` : ""}</td>
      <td class="num">${l.precio !== null ? $(l.precio) : ""}</td>
      ${conDescuentos ? `<td class="num">${l.descuentoMonto ? `-${$(l.descuentoMonto)}` : l.recargoMonto ? `+${$(l.recargoMonto)}` : ""}</td>` : ""}
      <td class="num">${$(l.montoItem)}</td>
    </tr>`).join("");
  const totales = filasTotales(datos).map(([k, v]) => `<tr><th>${e(k)}</th><td class="num">${e(v)}</td></tr>`).join("");
  const referencias = datos.referencias.length ? `
    <table class="tabla refs">
      <thead><tr><th>Referencia</th><th>Folio</th><th>Fecha</th><th>Razón</th></tr></thead>
      <tbody>${datos.referencias.map((r) => `<tr><td>${e(r.nombreTipo)}</td><td>${e(r.folio)}</td><td>${e(fechaDte(r.fecha))}</td><td>${e(r.razon ?? "")}</td></tr>`).join("")}</tbody>
    </table>` : "";
  return `
  ${datos.leyendaPrueba ? `<div class="marca-agua" aria-hidden="true">PRUEBA<br /><span>SIN VALIDEZ TRIBUTARIA</span></div>` : ""}
  ${avisoPrueba(datos)}
  <header class="cabecera">
    <div class="emisor">
      <div class="razon">${e(emisor?.razonSocial)}</div>
      <div>${e(emisor?.giro)}</div>
      <div>${e([emisor?.direccion, emisor?.comuna, emisor?.ciudad].filter(Boolean).join(", "))}</div>
      ${emisor?.actecos?.length ? `<div class="sub">Actividad económica: ${e(emisor.actecos.join(", "))}</div>` : ""}
      ${emisor?.sucursalSii ? `<div class="sub">Sucursal SII: ${e(emisor.sucursalSii)}</div>` : ""}
    </div>
    <div class="caja-sii">${recuadroSii(datos)}</div>
  </header>
  <section class="receptor">
    <div><span>Fecha de emisión</span>${e(fechaDte(documento.fechaEmision))}</div>
    ${mostrarReceptor(datos) ? `
    <div><span>Señor(es)</span>${e(receptor.razonSocial)}</div>
    <div><span>R.U.T.</span>${e(rut(receptor.rut))}</div>
    <div><span>Giro</span>${e(receptor.giro ?? "")}</div>
    <div><span>Dirección</span>${e(receptor.direccion ?? "")}</div>
    <div><span>Comuna</span>${e(receptor.comuna ?? "")}</div>
    <div><span>Ciudad</span>${e(receptor.ciudad ?? "")}</div>` : ""}
    ${datos.formaPago ? `<div><span>Forma de pago</span>${e(datos.formaPago.glosa)}</div>` : ""}
  </section>
  ${datos.traslado ? `<section class="traslado">${textoTraslado(datos)}</section>` : ""}
  <table class="tabla">
    <thead><tr><th>Código</th><th>Descripción</th><th class="num">Cantidad</th><th class="num">Precio</th>${conDescuentos ? `<th class="num">Desc./Rec.</th>` : ""}<th class="num">Valor</th></tr></thead>
    <tbody>${lineas}</tbody>
  </table>
  ${referencias}
  <section class="pie">
    ${bloqueTimbre(datos, svg)}
    <table class="totales">
      <tbody>${totales}<tr class="total"><th>TOTAL</th><td class="num">${$(datos.totales.total)}</td></tr></tbody>
    </table>
  </section>`;
}

const ESTILOS_COMUNES = `
  * { box-sizing: border-box; }
  body { color: #111; margin: 0 auto; overflow-wrap: anywhere; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .recuadro { border: 3px solid #d00000; color: #d00000; text-align: center; font-weight: bold; padding: 8px 6px; line-height: 1.5; }
  .nombre-doc { font-size: 1.05em; letter-spacing: 0.5px; }
  .sii { color: #d00000; text-align: center; font-weight: bold; margin-top: 4px; }
  .aviso-prueba { border: 2px dashed #111; text-align: center; font-weight: bold; padding: 6px; margin: 6px 0; letter-spacing: 0.5px; }
  .timbre { text-align: center; font-size: 0.85em; }
  .pdf417 svg { width: 100%; max-width: 9cm; height: auto; max-height: 3cm; display: block; margin: 0 auto 4px; }
  .leyenda-timbre { font-weight: bold; }
`;

function documentoHtml(datos: ImpresionDte, svg: string, formato: FormatoDte) {
  const titulo = `${datos.documento.nombreTipo} N° ${datos.documento.folio}${datos.leyendaPrueba ? " (PRUEBA)" : ""}`;
  const estilos = formato === "ticket" ? `
  @page { size: 80mm auto; margin: 3mm; }
  ${ESTILOS_COMUNES}
  body { font-family: "Courier New", ui-monospace, monospace; font-size: 11.5px; width: 72mm; max-width: 100%; padding: 6px 0; }
  .emisor { text-align: center; margin-top: 8px; }
  .linea { border-top: 1px dashed #777; margin: 7px 0; }
  .fila { display: flex; justify-content: space-between; gap: 8px; }
  .fila span:last-child:not(:only-child) { white-space: nowrap; }
  .det { color: #444; font-size: 10.5px; margin-bottom: 3px; }
  .meta { margin-bottom: 2px; }
  .centro { text-align: center; }
  .total { font-size: 14px; font-weight: bold; margin-top: 4px; }
  .pdf417 svg { max-width: 68mm; }
  ` : `
  @page { size: letter; margin: 12mm; }
  ${ESTILOS_COMUNES}
  body { font-family: Arial, Helvetica, sans-serif; font-size: 11px; max-width: 190mm; padding: 8px; position: relative; }
  .cabecera { display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; }
  .emisor { flex: 1; line-height: 1.45; }
  .emisor .razon { font-size: 15px; font-weight: bold; }
  .emisor .sub { color: #444; font-size: 10px; }
  .caja-sii { width: 70mm; flex-shrink: 0; font-size: 13px; }
  .receptor { display: grid; grid-template-columns: 1fr 1fr; gap: 3px 18px; border: 1px solid #999; border-radius: 4px; padding: 8px 10px; margin: 14px 0 10px; }
  .receptor span { display: inline-block; min-width: 92px; color: #444; font-weight: bold; }
  .receptor span::after { content: ":"; }
  .traslado { border: 1px solid #999; border-radius: 4px; padding: 6px 10px; margin-bottom: 10px; line-height: 1.5; }
  .tabla { width: 100%; border-collapse: collapse; margin-bottom: 10px; }
  .tabla th { background: #eee; text-align: left; font-size: 10px; text-transform: uppercase; }
  .tabla th, .tabla td { border: 1px solid #bbb; padding: 4px 6px; vertical-align: top; }
  .desc { color: #555; font-size: 10px; }
  .num { text-align: right; white-space: nowrap; }
  .pie { display: flex; justify-content: space-between; align-items: flex-start; gap: 18px; margin-top: 6px; page-break-inside: avoid; }
  .timbre { width: 9cm; }
  .totales { border-collapse: collapse; min-width: 65mm; }
  .totales th { text-align: left; padding: 3px 10px 3px 0; font-weight: normal; }
  .totales td { padding: 3px 0; }
  .totales .total th, .totales .total td { font-weight: bold; font-size: 14px; border-top: 2px solid #111; padding-top: 5px; }
  .marca-agua { position: fixed; top: 38%; left: 0; right: 0; text-align: center; transform: rotate(-28deg); font-size: 96px; font-weight: 900;
    color: rgba(208, 0, 0, 0.12); letter-spacing: 8px; pointer-events: none; line-height: 1; z-index: 0; }
  .marca-agua span { font-size: 30px; letter-spacing: 3px; }
  `;
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<title>${e(titulo)}</title>
<style>${estilos}</style>
</head>
<body>
${formato === "ticket" ? htmlTicket(datos, svg) : htmlCarta(datos, svg)}
<script>
  window.onload = function () { window.print(); };
  window.onafterprint = function () { window.close(); };
</script>
</body>
</html>`;
}

/**
 * Imprime un documento tributario. Llama a `abrirVentanaDte` dentro del clic y pásala como `ventana`
 * cuando haya trabajo asíncrono antes (p. ej. tras crear la venta), para evitar el bloqueo de ventanas.
 * Devuelve false si el navegador bloqueó la ventana; lanza un error si no se pudieron obtener los datos.
 */
export async function imprimirDocumentoDte(documentoId: string, opciones: { formato?: FormatoDte; tipoDte?: TipoDte; ventana?: Window | null } = {}) {
  const formato = opciones.formato ?? (opciones.tipoDte ? formatoPorDefecto(opciones.tipoDte) : "carta");
  const ventana = opciones.ventana === undefined ? abrirVentanaDte(formato) : opciones.ventana;
  if (!ventana) return false;
  try {
    const datos = await dteApi.impresion(documentoId);
    const svg = await timbrePdf417Svg(datos.timbre);
    if (ventana.closed) return true;
    ventana.document.open();
    ventana.document.write(documentoHtml(datos, svg, formato));
    ventana.document.close();
    return true;
  } catch (error) {
    ventana.close();
    throw error;
  }
}

/** Imprime (o reimprime) un documento tributario; incluye el timbre PDF417. */
export async function imprimirDte(documentoId: string, tipoDte: TipoDte, formato = formatoPorDefecto(tipoDte), ventana?: Window | null) {
  try {
    const ok = await imprimirDocumentoDte(documentoId, { formato, ventana: ventana === undefined ? abrirVentanaDte(formato) : ventana });
    if (!ok) toast.warning("Permite las ventanas emergentes para imprimir el documento.");
    return ok;
  } catch (error) {
    toast.error(error instanceof ApiError ? error.message : "No se pudo preparar la impresión del documento");
    return false;
  }
}
