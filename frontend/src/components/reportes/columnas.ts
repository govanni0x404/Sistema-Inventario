import type { ReactNode } from "react";
import { LOCALE, money } from "@/lib/format";
import type { FormatoColumna, HojaReporte, ValorCelda } from "@/lib/exportarReporte";

export interface ColumnaReporte<T> {
  clave: string;
  titulo: string;
  formato: FormatoColumna;
  /** Valor crudo: se usa para ordenar y exportar. */
  valor: (fila: T) => ValorCelda;
  /** Presentación en pantalla (por defecto, el valor formateado). */
  mostrar?: (fila: T) => ReactNode;
  className?: string;
}

const entero = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 0 });
const decimal = new Intl.NumberFormat(LOCALE, { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export function formatearValor(valor: ValorCelda, formato: FormatoColumna) {
  if (valor === null || valor === "") return "—";
  if (typeof valor !== "number") return valor;
  if (formato === "dinero") return money(valor);
  if (formato === "porcentaje") return `${decimal.format(valor)} %`;
  if (formato === "entero") return entero.format(valor);
  return String(valor);
}

/** Convierte columnas + filas al formato de exportación (Excel / CSV). */
export function aHoja<T>(nombre: string, columnas: ColumnaReporte<T>[], filas: T[], total?: Partial<Record<string, ValorCelda>>, nota?: string): HojaReporte {
  return {
    nombre,
    nota,
    encabezados: columnas.map(({ titulo, formato }) => ({ titulo, formato })),
    filas: filas.map((fila) => columnas.map((columna) => columna.valor(fila))),
    total: total ? columnas.map((columna, indice) => total[columna.clave] ?? (indice === 0 ? "Total" : null)) : undefined,
  };
}


/** Toma solo los campos numéricos de un resumen para usarlos como fila de totales. */
export function totales(resumen: object): Record<string, number> {
  return Object.fromEntries(Object.entries(resumen).filter(([, valor]) => typeof valor === "number"));
}
