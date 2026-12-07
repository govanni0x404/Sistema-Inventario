import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { LOCALE } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { ValorCelda } from "@/lib/exportarReporte";
import { formatearValor, type ColumnaReporte } from "./columnas";

type Orden = { clave: string; descendente: boolean } | null;

function comparar(a: ValorCelda, b: ValorCelda) {
  if (a === null || a === "") return b === null || b === "" ? 0 : 1;
  if (b === null || b === "") return -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b), LOCALE, { numeric: true, sensitivity: "base" });
}

export default function TablaReporte<T>({
  etiqueta,
  columnas,
  filas,
  claveFila,
  total,
  vacio = "Sin datos para los filtros seleccionados.",
  ordenInicial = null,
}: {
  etiqueta: string;
  columnas: ColumnaReporte<T>[];
  filas: T[];
  claveFila: (fila: T) => string;
  total?: Partial<Record<string, ValorCelda>>;
  vacio?: string;
  ordenInicial?: Orden;
}) {
  const [orden, setOrden] = useState<Orden>(ordenInicial);
  const ordenadas = useMemo(() => {
    const columna = orden && columnas.find((c) => c.clave === orden.clave);
    if (!columna) return filas;
    // Los vacíos quedan al final en ambos sentidos.
    return [...filas].sort((a, b) => {
      const va = columna.valor(a);
      const vb = columna.valor(b);
      if (va === null || vb === null) return comparar(va, vb);
      return orden.descendente ? comparar(vb, va) : comparar(va, vb);
    });
  }, [filas, columnas, orden]);

  const alternar = (columna: ColumnaReporte<T>) => {
    setOrden((actual) => actual?.clave === columna.clave
      ? { clave: columna.clave, descendente: !actual.descendente }
      : { clave: columna.clave, descendente: columna.formato !== "texto" });
  };

  if (filas.length === 0) {
    return <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">{vacio}</p>;
  }

  return (
    <div className="max-h-[32rem] overflow-auto rounded-lg border print:max-h-none print:overflow-visible print:border-0">
      <Table aria-label={etiqueta} className="text-[13px] print:text-[10px]">
        <TableHeader className="sticky top-0 z-10 bg-card print:static">
          <TableRow>
            {columnas.map((columna) => {
              const activa = orden?.clave === columna.clave;
              const Icono = !activa ? ArrowUpDown : orden.descendente ? ArrowDown : ArrowUp;
              return (
                <TableHead
                  key={columna.clave}
                  aria-sort={activa ? (orden.descendente ? "descending" : "ascending") : "none"}
                  className={cn(columna.formato !== "texto" && "text-right", "whitespace-nowrap", columna.className)}
                >
                  <button
                    type="button"
                    onClick={() => alternar(columna)}
                    className={cn(
                      "inline-flex items-center gap-1 rounded-sm font-semibold hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary",
                      columna.formato !== "texto" && "flex-row-reverse",
                      activa && "text-foreground",
                    )}
                  >
                    {columna.titulo}
                    <Icono size={12} aria-hidden="true" className={cn("shrink-0 print:hidden", !activa && "opacity-40")} />
                  </button>
                </TableHead>
              );
            })}
          </TableRow>
        </TableHeader>
        <TableBody>
          {ordenadas.map((fila) => (
            <TableRow key={claveFila(fila)} className="print:break-inside-avoid">
              {columnas.map((columna) => (
                <TableCell
                  key={columna.clave}
                  className={cn(
                    columna.formato === "texto" ? "max-w-72 whitespace-normal [overflow-wrap:anywhere]" : "money text-right tabular-nums",
                    columna.className,
                  )}
                >
                  {columna.mostrar ? columna.mostrar(fila) : formatearValor(columna.valor(fila), columna.formato)}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
        {total && (
          <TableFooter className="sticky bottom-0 bg-muted print:static">
            <TableRow>
              {columnas.map((columna, indice) => (
                <TableCell key={columna.clave} className={cn("font-semibold", columna.formato !== "texto" && "money text-right tabular-nums")}>
                  {columna.clave in total ? formatearValor(total[columna.clave] ?? null, columna.formato) : indice === 0 ? "Total" : ""}
                </TableCell>
              ))}
            </TableRow>
          </TableFooter>
        )}
      </Table>
    </div>
  );
}
