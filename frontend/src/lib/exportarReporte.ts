import { exportarCsv } from "./exportCsv";

export type FormatoColumna = "dinero" | "entero" | "porcentaje" | "texto";
export type ValorCelda = string | number | null;

/** Tabla lista para exportar: encabezados con su formato y filas de valores crudos. */
export interface HojaReporte {
  nombre: string;
  encabezados: { titulo: string; formato: FormatoColumna }[];
  filas: ValorCelda[][];
  total?: ValorCelda[];
  nota?: string;
}

export interface DocumentoReporte {
  titulo: string;
  /** Líneas descriptivas: negocio, período, filtros, fecha de emisión. */
  detalle: string[];
  hojas: HojaReporte[];
}

const FORMATO_EXCEL: Record<FormatoColumna, string | undefined> = {
  dinero: '"$"#,##0;-"$"#,##0',
  entero: "#,##0",
  porcentaje: '0.0"%"',
  texto: undefined,
};

export const nombreArchivo = (titulo: string, extension: string) => {
  const base = titulo
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return `${base || "reporte"}.${extension}`;
};

// Excel no admite ciertos caracteres en el nombre de una hoja y lo limita a 31 caracteres.
const nombreHoja = (nombre: string, usados: Set<string>) => {
  const base = nombre.replace(/[\\/?*[\]:]/g, " ").slice(0, 31).trim() || "Hoja";
  let candidato = base;
  for (let n = 2; usados.has(candidato); n++) candidato = `${base.slice(0, 27)} (${n})`;
  usados.add(candidato);
  return candidato;
};

/**
 * Genera un .xlsx con una hoja por tabla. La librería se carga bajo demanda (import dinámico)
 * para no sumar su peso al bundle principal.
 */
export async function exportarExcel(documento: DocumentoReporte, archivo: string) {
  const { default: writeXlsxFile } = await import("write-excel-file/browser");
  const usados = new Set<string>();
  const hojas = documento.hojas.map((hoja) => {
    const ancho = Math.max(hoja.encabezados.length, 1);
    const celdaTexto = (value: string, extra: Record<string, unknown> = {}) => ({ value, type: String, ...extra });
    const filas = [
      [celdaTexto(documento.titulo, { fontWeight: "bold", fontSize: 14, columnSpan: ancho })],
      ...documento.detalle.map((linea) => [celdaTexto(linea, { columnSpan: ancho, textColor: "#555555" })]),
      ...(hoja.nota ? [[celdaTexto(hoja.nota, { columnSpan: ancho, fontStyle: "italic", textColor: "#555555" })]] : []),
      [],
      hoja.encabezados.map(({ titulo, formato }) => celdaTexto(titulo, {
        fontWeight: "bold", backgroundColor: "#E8ECF4", align: formato === "texto" ? "left" : "right", wrap: true,
      })),
      ...hoja.filas.map((fila) => fila.map((valor, indice) => celda(valor, hoja.encabezados[indice]?.formato ?? "texto"))),
      ...(hoja.total ? [hoja.total.map((valor, indice) => ({
        ...celda(valor, hoja.encabezados[indice]?.formato ?? "texto"), fontWeight: "bold", topBorderStyle: "thin",
      }))] : []),
    ];
    return {
      sheet: nombreHoja(hoja.nombre, usados),
      data: filas,
      columns: hoja.encabezados.map(({ formato, titulo }) => ({ width: formato === "texto" ? Math.max(18, Math.min(40, titulo.length + 4)) : 15 })),
    };
  });
  // Los tipos de la librería no modelan bien celdas vacías ni filas en blanco; la estructura es la documentada.
  await writeXlsxFile(hojas as never, { fontFamily: "Calibri", fontSize: 11 } as never).toFile(archivo);
}

function celda(valor: ValorCelda, formato: FormatoColumna) {
  if (valor === null || valor === "") return null;
  if (typeof valor === "number" && formato !== "texto") return { value: valor, type: Number, format: FORMATO_EXCEL[formato] };
  return { value: String(valor), type: String };
}

/** CSV de una sola tabla (con BOM para que Excel reconozca los acentos). */
export function exportarHojaCsv(hoja: HojaReporte, archivo: string) {
  const titulos = hoja.encabezados.map((e) => e.titulo);
  const registro = (fila: ValorCelda[]) => Object.fromEntries(titulos.map((titulo, indice) => [titulo, fila[indice] ?? ""]));
  exportarCsv(archivo, [...hoja.filas.map(registro), ...(hoja.total ? [registro(hoja.total)] : [])]);
}
