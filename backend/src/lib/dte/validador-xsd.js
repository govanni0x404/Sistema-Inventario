// Validación de XML contra los esquemas oficiales del SII (copiados en ./xsd, descargados de
// www.sii.cl/factura_electronica/factura_mercado/schema_dte.zip y schema_envio_bol.zip).
// Usa xmllint compilado a WebAssembly (paquete xmllint-wasm), sin binarios nativos.
const fs = require("node:fs");
const path = require("node:path");
const { ErrorDte } = require("./errores");
const { aIso88591 } = require("./xml");

const DIR = path.join(__dirname, "xsd");

const ESQUEMAS = {
  EnvioDTE: { principal: "dte/EnvioDTE_v10.xsd", auxiliares: ["dte/DTE_v10.xsd", "dte/SiiTypes_v10.xsd", "dte/xmldsignature_v10.xsd"] },
  DTE: { principal: "dte/DTE_v10.xsd", auxiliares: ["dte/SiiTypes_v10.xsd", "dte/xmldsignature_v10.xsd"] },
  EnvioBOLETA: { principal: "boleta/EnvioBOLETA_v11.xsd", auxiliares: ["boleta/xmldsignature_v10.xsd"] },
};

const cache = new Map();
function archivo(relativo) {
  if (!cache.has(relativo)) {
    cache.set(relativo, { fileName: path.basename(relativo), contents: new Uint8Array(fs.readFileSync(path.join(DIR, relativo))) });
  }
  return cache.get(relativo);
}

function cargarXmllint() {
  try {
    // eslint-disable-next-line global-require
    return require("xmllint-wasm");
  } catch {
    throw new ErrorDte("La validación XSD requiere el paquete xmllint-wasm (npm install xmllint-wasm)", { codigo: "XSD_NO_DISPONIBLE" });
  }
}

function esquemaPorRaiz(xml) {
  const sinDecl = String(xml).replace(/^﻿?\s*<\?xml[^?]*\?>\s*/, "");
  const raiz = /^<([A-Za-z_][\w.-]*)/.exec(sinDecl)?.[1];
  if (raiz && ESQUEMAS[raiz]) return raiz;
  throw new ErrorDte(`No hay esquema para el elemento raíz <${raiz || "?"}>`, { codigo: "XSD_NO_DISPONIBLE" });
}

// Valida `xml` (string o Buffer ISO-8859-1). `esquema`: "EnvioDTE" | "EnvioBOLETA" | "DTE";
// por defecto se deduce del elemento raíz. Nota: un DTE suelto sin namespace no valida contra
// DTE_v10.xsd (el esquema exige el namespace del SII); valide el sobre completo.
// Devuelve { valido, errores: [string] }.
async function validarXsd(xml, esquema) {
  const { validateXML } = cargarXmllint();
  const bytes = Buffer.isBuffer(xml) ? xml : aIso88591(xml);
  const nombre = esquema || esquemaPorRaiz(Buffer.isBuffer(xml) ? xml.toString("latin1") : xml);
  const def = ESQUEMAS[nombre];
  if (!def) throw new ErrorDte(`Esquema desconocido: ${nombre}`, { codigo: "XSD_NO_DISPONIBLE" });
  const resultado = await validateXML({
    xml: [{ fileName: "documento.xml", contents: new Uint8Array(bytes) }],
    schema: [archivo(def.principal)],
    preload: def.auxiliares.map(archivo),
  });
  return {
    valido: resultado.valid,
    errores: resultado.errors.map((e) => (typeof e === "string" ? e : e.message || e.rawMessage || JSON.stringify(e))),
  };
}

module.exports = { validarXsd };
