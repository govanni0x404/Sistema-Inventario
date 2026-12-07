// Utilidades XML de bajo nivel para los DTE: construcción de elementos con escape y
// truncado, saneamiento a ISO-8859-1, parseo, canonicalización C14N inclusiva
// (http://www.w3.org/TR/2001/REC-xml-c14n-20010315, sin comentarios) y aplanado del timbre.
const { DOMParser } = require("@xmldom/xmldom");
const iconv = require("iconv-lite");
const { ErrorDte } = require("./errores");

const DECLARACION_ISO = '<?xml version="1.0" encoding="ISO-8859-1"?>';

// Reemplazos de caracteres tipográficos comunes que no existen en ISO-8859-1.
const REEMPLAZOS = {
  "‘": "'", "’": "'", "‚": "'", "‛": "'",
  "“": '"', "”": '"', "„": '"',
  "–": "-", "—": "-", "−": "-",
  "…": "...", "•": "-", "€": "EUR", "™": "TM",
  " ": " ",
};

// Deja el texto apto para el SII: NFC, sin caracteres de control, solo ISO-8859-1,
// espacios colapsados y recortado a `maximo` caracteres (el largo se mide antes del escape,
// igual que maxLength del esquema).
function sanearTexto(valor, maximo) {
  if (valor === undefined || valor === null) return "";
  let texto = String(valor).normalize("NFC");
  texto = texto.replace(/[‘-„–—−…•€™ ]/g, (c) => REEMPLAZOS[c] ?? "");
  texto = texto.replace(/[\r\n\t]+/g, " ");
  // eslint-disable-next-line no-control-regex
  texto = texto.replace(/[\u0000-\u001F\u007F-\u009F]/g, "");
  // Cualquier carácter fuera de Latin-1 se intenta reducir a su forma base (ej. "ő" -> "o").
  texto = Array.from(texto).map((c) => {
    if (c.codePointAt(0) <= 0xff) return c;
    const base = c.normalize("NFD").replace(/[̀-ͯ]/g, "");
    return Array.from(base).every((b) => b.codePointAt(0) <= 0xff) ? base : "";
  }).join("");
  texto = texto.replace(/ {2,}/g, " ").trim();
  if (maximo && texto.length > maximo) texto = texto.slice(0, maximo).trimEnd();
  return texto;
}

// Escape de las 5 entidades predefinidas, como exige el SII (Instructivo de emisión, A.2.4).
function escaparTexto(texto) {
  return String(texto)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function escaparAtributo(texto) {
  return escaparTexto(texto);
}

function vacio(valor) {
  return valor === undefined || valor === null || valor === "" || (Array.isArray(valor) && valor.length === 0);
}

// Construye un elemento. `contenido` puede ser texto/número (se escapa), un arreglo de
// fragmentos XML ya construidos (se concatenan) o un objeto { xml } con XML crudo.
// Si el contenido está vacío devuelve "" (el elemento se omite), salvo `{ obligatorio: true }`.
function el(nombre, contenido, atributos, { obligatorio = false } = {}) {
  const attrs = atributos
    ? Object.entries(atributos)
      .filter(([, v]) => !vacio(v))
      .map(([k, v]) => ` ${k}="${escaparAtributo(v)}"`).join("")
    : "";
  if (vacio(contenido)) {
    return obligatorio ? `<${nombre}${attrs}></${nombre}>` : "";
  }
  let cuerpo;
  if (Array.isArray(contenido)) cuerpo = contenido.filter(Boolean).join("");
  else if (typeof contenido === "object" && typeof contenido.xml === "string") cuerpo = contenido.xml;
  else cuerpo = escaparTexto(contenido);
  if (cuerpo === "" && !obligatorio) return "";
  return `<${nombre}${attrs}>${cuerpo}</${nombre}>`;
}

function parsearXml(texto, descripcion = "XML") {
  const errores = [];
  const parser = new DOMParser({
    onError: (nivel, mensaje) => {
      if (nivel !== "warning") errores.push(String(mensaje));
    },
  });
  let doc;
  try {
    doc = parser.parseFromString(String(texto), "text/xml");
  } catch (error) {
    throw new ErrorDte(`${descripcion} mal formado: ${error.message}`, { codigo: "XML_INVALIDO" });
  }
  if (errores.length || !doc || !doc.documentElement) {
    throw new ErrorDte(`${descripcion} mal formado: ${errores[0] || "sin elemento raíz"}`, { codigo: "XML_INVALIDO" });
  }
  return doc;
}

// Decodifica un Buffer XML respetando la codificación declarada. Sin declaración intenta
// UTF-8 estricto y, si falla, ISO-8859-1 (los CAF del SII suelen venir en Latin-1).
function decodificarXml(entrada) {
  if (typeof entrada === "string") return entrada;
  if (!Buffer.isBuffer(entrada)) {
    throw new ErrorDte("Se esperaba un string o Buffer con XML", { codigo: "XML_INVALIDO" });
  }
  const cabecera = entrada.subarray(0, 200).toString("latin1");
  const declarada = /encoding\s*=\s*["']([^"']+)["']/i.exec(cabecera)?.[1]?.toLowerCase();
  if (declarada && /8859-1|latin/.test(declarada)) return iconv.decode(entrada, "latin1");
  if (declarada && /utf-?8/.test(declarada)) return entrada.toString("utf8").replace(/^﻿/, "");
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(entrada).replace(/^﻿/, "");
  } catch {
    return iconv.decode(entrada, "latin1");
  }
}

function quitarDeclaracion(xml) {
  return String(xml).replace(/^﻿?\s*<\?xml[^?]*\?>\s*/, "");
}

// Serializa a Buffer ISO-8859-1 (lo que se envía al SII o se guarda en disco).
function aIso88591(xml, { declaracion = true } = {}) {
  const cuerpo = quitarDeclaracion(xml);
  return iconv.encode(declaracion ? `${DECLARACION_ISO}\n${cuerpo}` : cuerpo, "latin1");
}

// Aplanado del SII para el timbre: elimina todo lo que hay entre el cierre de un tag y la
// apertura del siguiente (saltos de línea, blancos y tabs), sin tocar el contenido de texto.
function aplanar(xml) {
  return String(xml).replace(/>\s+</g, "><").trim();
}

// ---------------------------------------------------------------------------------------
// C14N inclusivo (sin comentarios) sobre nodos de @xmldom/xmldom.

function declaracionesPropias(elemento) {
  const mapa = new Map();
  const attrs = elemento.attributes;
  for (let i = 0; i < (attrs ? attrs.length : 0); i++) {
    const a = attrs.item(i);
    if (a.name === "xmlns") mapa.set("", a.value);
    else if (a.name.startsWith("xmlns:")) mapa.set(a.name.slice(6), a.value);
  }
  return mapa;
}

// Espacios de nombres visibles en `elemento`, considerando ancestros hasta `detenerEn`
// (inclusive). Si `detenerEn` es null se recorre hasta la raíz del documento.
function espaciosEnAlcance(elemento, detenerEn = null) {
  const cadena = [];
  let nodo = elemento;
  while (nodo && nodo.nodeType === 1) {
    cadena.unshift(nodo);
    if (detenerEn && nodo === detenerEn) break;
    nodo = nodo.parentNode;
  }
  const alcance = new Map();
  for (const n of cadena) {
    for (const [prefijo, uri] of declaracionesPropias(n)) alcance.set(prefijo, uri);
  }
  return alcance;
}

function escaparTextoC14n(texto) {
  return texto.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\r/g, "&#xD;");
}

function escaparAtributoC14n(texto) {
  return texto
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/"/g, "&quot;")
    .replace(/\t/g, "&#x9;")
    .replace(/\n/g, "&#xA;")
    .replace(/\r/g, "&#xD;");
}

function comparar(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function c14nElemento(elemento, alcance, renderizados, excluir, salida) {
  if (excluir && excluir.includes(elemento)) return;
  // Alcance de este elemento = alcance heredado + declaraciones propias.
  const propio = new Map(alcance);
  for (const [prefijo, uri] of declaracionesPropias(elemento)) propio.set(prefijo, uri);

  const nsSalida = [];
  for (const [prefijo, uri] of propio) {
    if (prefijo === "xml") continue;
    if (prefijo === "") {
      const previo = renderizados.get("") ?? "";
      if (uri === "" ? previo !== "" : previo !== uri) nsSalida.push(["", uri]);
    } else if (renderizados.get(prefijo) !== uri) {
      nsSalida.push([prefijo, uri]);
    }
  }
  nsSalida.sort((a, b) => comparar(a[0], b[0]));

  const atributos = [];
  const attrs = elemento.attributes;
  for (let i = 0; i < (attrs ? attrs.length : 0); i++) {
    const a = attrs.item(i);
    if (a.name === "xmlns" || a.name.startsWith("xmlns:")) continue;
    atributos.push(a);
  }
  atributos.sort((a, b) => comparar(a.namespaceURI || "", b.namespaceURI || "")
    || comparar(a.localName || a.name, b.localName || b.name));

  salida.push(`<${elemento.tagName}`);
  for (const [prefijo, uri] of nsSalida) {
    salida.push(prefijo === "" ? ` xmlns="${escaparAtributoC14n(uri)}"` : ` xmlns:${prefijo}="${escaparAtributoC14n(uri)}"`);
  }
  for (const a of atributos) salida.push(` ${a.name}="${escaparAtributoC14n(a.value)}"`);
  salida.push(">");

  const hijosRenderizados = new Map(renderizados);
  for (const [prefijo, uri] of nsSalida) hijosRenderizados.set(prefijo, uri);

  for (let hijo = elemento.firstChild; hijo; hijo = hijo.nextSibling) {
    if (hijo.nodeType === 1) c14nElemento(hijo, propio, hijosRenderizados, excluir, salida);
    else if (hijo.nodeType === 3 || hijo.nodeType === 4) salida.push(escaparTextoC14n(hijo.data));
    else if (hijo.nodeType === 7) salida.push(`<?${hijo.target}${hijo.data ? ` ${hijo.data}` : ""}?>`);
    // Comentarios (8) se omiten: C14N sin comentarios.
  }
  salida.push(`</${elemento.tagName}>`);
}

// Canonicaliza `elemento` como subconjunto de documento. Los espacios de nombres en alcance
// heredados de los ancestros se emiten en el ápice (C14N inclusivo). Con `detenerEn` se
// ignoran las declaraciones por encima de ese elemento (modo "DTE aislado" del SII).
// `excluir` permite omitir nodos (transformación enveloped-signature).
function canonicalizar(elemento, { detenerEn = null, excluir = null } = {}) {
  let heredado = new Map();
  if (detenerEn !== elemento && elemento.parentNode && elemento.parentNode.nodeType === 1) {
    heredado = espaciosEnAlcance(elemento.parentNode, detenerEn);
  }
  const salida = [];
  c14nElemento(elemento, heredado, new Map(), excluir ? [].concat(excluir) : null, salida);
  return salida.join("");
}

// Busca un elemento por atributo ID (los DTE usan "ID"; se acepta también "Id"/"id").
function buscarPorId(doc, id) {
  const pila = [doc.documentElement];
  while (pila.length) {
    const nodo = pila.pop();
    if (nodo.nodeType !== 1) continue;
    if (nodo.getAttribute("ID") === id || nodo.getAttribute("Id") === id || nodo.getAttribute("id") === id) return nodo;
    for (let h = nodo.lastChild; h; h = h.previousSibling) if (h.nodeType === 1) pila.push(h);
  }
  return null;
}

function hijos(elemento, nombre) {
  const lista = [];
  for (let h = elemento.firstChild; h; h = h.nextSibling) {
    if (h.nodeType === 1 && (h.localName || h.tagName) === nombre) lista.push(h);
  }
  return lista;
}

function hijo(elemento, nombre) {
  return hijos(elemento, nombre)[0] || null;
}

// Texto del primer descendiente con ese nombre local (o null).
function textoDe(raiz, nombre) {
  const nodo = raiz.getElementsByTagName(nombre)[0]
    || (raiz.getElementsByTagNameNS ? raiz.getElementsByTagNameNS("*", nombre)[0] : null);
  return nodo ? nodo.textContent : null;
}

function envolverBase64(b64, ancho = 76) {
  const limpio = String(b64).replace(/\s+/g, "");
  return limpio.match(new RegExp(`.{1,${ancho}}`, "g"))?.join("\n") ?? "";
}

// Fecha/hora local de Chile (America/Santiago) en formato AAAA-MM-DDTHH:MI:SS.
function fechaHoraChile(fecha = new Date()) {
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Santiago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(fecha instanceof Date ? fecha : new Date(fecha));
  const p = Object.fromEntries(partes.map(({ type, value }) => [type, value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`;
}

function fechaChile(fecha = new Date()) {
  if (typeof fecha === "string" && /^\d{4}-\d{2}-\d{2}$/.test(fecha)) return fecha;
  return fechaHoraChile(fecha).slice(0, 10);
}

module.exports = {
  DECLARACION_ISO,
  sanearTexto,
  escaparTexto,
  el,
  parsearXml,
  decodificarXml,
  quitarDeclaracion,
  aIso88591,
  aplanar,
  canonicalizar,
  espaciosEnAlcance,
  buscarPorId,
  hijos,
  hijo,
  textoDe,
  envolverBase64,
  fechaHoraChile,
  fechaChile,
};
