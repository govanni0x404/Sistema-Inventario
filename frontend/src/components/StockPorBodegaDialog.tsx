import { useEffect, useState } from "react";
import { ApiError } from "@/api/client";
import { productosApi } from "@/api/productos";
import type { StockPorBodega } from "@/types/bodega";
import type { Producto } from "@/types/producto";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "./ui/dialog";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "./ui/table";

const numero = new Intl.NumberFormat("es-CL");

function Existencias({ productoId, unidad }: { productoId: string; unidad: string }) {
  const [filas, setFilas] = useState<StockPorBodega[] | null>(null);
  const [error, setError] = useState("");
  const [intento, setIntento] = useState(0);

  useEffect(() => {
    let vigente = true;
    productosApi.stockPorBodega(productoId).then((datos) => {
      if (vigente) setFilas(datos);
    }).catch((e) => {
      if (vigente) setError(e instanceof ApiError ? e.message : "No se pudieron cargar las existencias.");
    });
    return () => { vigente = false; };
  }, [productoId, intento]);

  if (error) return (
    <div className="space-y-2">
      <p role="alert" className="text-sm text-destructive">{error}</p>
      <Button variant="outline" size="sm" onClick={() => { setError(""); setIntento(intento + 1); }}>Reintentar</Button>
    </div>
  );
  if (!filas) return <p role="status" className="text-sm text-muted-foreground">Cargando existencias…</p>;
  if (!filas.length) return <p className="text-sm text-muted-foreground">No hay existencias registradas por bodega.</p>;

  const total = filas.reduce((suma, fila) => suma + fila.cantidad, 0);
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead scope="col">Bodega</TableHead>
          <TableHead scope="col" className="text-right">Existencias</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {filas.map(({ bodega, cantidad }) => (
          <TableRow key={bodega.id}>
            <TableCell className="whitespace-normal">
              <div className="flex flex-wrap items-center gap-2">
                {bodega.nombre}
                {bodega.principal && <Badge variant="secondary">Principal</Badge>}
                {!bodega.activo && <Badge variant="secondary">Inactiva</Badge>}
              </div>
            </TableCell>
            <TableCell className={`text-right tabular-nums ${cantidad < 0 ? "text-destructive" : ""}`}>
              {numero.format(cantidad)} {unidad}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
      <TableFooter>
        <TableRow>
          <TableHead scope="row">Stock total</TableHead>
          <TableCell className="text-right tabular-nums">{numero.format(total)} {unidad}</TableCell>
        </TableRow>
      </TableFooter>
    </Table>
  );
}

export default function StockPorBodegaDialog({ producto }: { producto: Producto }) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button type="button" className="cursor-pointer rounded-sm text-left text-sm font-medium underline decoration-muted-foreground/50 underline-offset-4 hover:text-primary focus-visible:outline-2 focus-visible:outline-ring">
          {producto.nombre}<span className="sr-only">, ver stock por bodega</span>
        </button>
      </DialogTrigger>
      <DialogContent className="max-h-[85dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Stock por bodega</DialogTitle>
          <DialogDescription>{producto.nombre}</DialogDescription>
        </DialogHeader>
        <Existencias productoId={producto.id} unidad={producto.unidad.nombre} />
      </DialogContent>
    </Dialog>
  );
}
