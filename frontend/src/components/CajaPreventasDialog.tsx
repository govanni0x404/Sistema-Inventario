import { useEffect, useState } from "react";
import { ApiError } from "@/api/client";
import { cotizacionesApi } from "@/api/cotizaciones";
import { money } from "@/lib/format";
import { fechaCompleta } from "@/lib/fechas";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/dialog";
import DataPagination from "./DataPagination";

export default function CajaPreventasDialog({ cerrar, recibir }: { cerrar: () => void; recibir: (id: string) => void }) {
  const [pagina, setPagina] = useState(1);
  const [recarga, setRecarga] = useState(0);
  const [resultado, setResultado] = useState<{ clave: string; datos?: Awaited<ReturnType<typeof cotizacionesApi.listar>>; error?: string }>();
  const clave = `${pagina}:${recarga}`;
  const actual = resultado?.clave === clave ? resultado : undefined;

  useEffect(() => {
    let vigente = true;
    cotizacionesApi.listar(new URLSearchParams({ estado: "vigente", pagina: String(pagina) })).then((datos) => {
      if (!vigente) return;
      const ultima = Math.max(1, Math.ceil(datos.total / datos.porPagina));
      if (pagina > ultima) setPagina(ultima);
      else setResultado({ clave, datos });
    }).catch((e) => {
      if (vigente) setResultado({ clave, error: e instanceof ApiError ? e.message : "No se pudieron cargar las preventas" });
    });
    return () => { vigente = false; };
  }, [clave, pagina]);

  return <Dialog open onOpenChange={(abierto) => { if (!abierto) cerrar(); }}>
    <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>Recibir preventa</DialogTitle>
        <DialogDescription>Elige una preventa vigente para cargar sus productos en Caja.</DialogDescription>
      </DialogHeader>
      {!actual && <p role="status" className="text-sm text-muted-foreground">Cargando preventas…</p>}
      {actual?.error && <p role="alert" className="text-sm text-destructive">{actual.error}. <button type="button" className="underline" onClick={() => setRecarga((n) => n + 1)}>Reintentar</button></p>}
      {actual?.datos?.filas.length === 0 && <p className="rounded-lg border p-4 text-sm text-muted-foreground">No hay preventas vigentes.</p>}
      {!!actual?.datos?.filas.length && <>
        <ul className="divide-y rounded-lg border">
          {actual.datos.filas.map((preventa) => <li key={preventa.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
            <div className="text-sm">
              <p className="font-semibold">#{preventa.folio} · {preventa.clienteNombre} · {money(preventa.total)}</p>
              <p className="text-xs text-muted-foreground">Vigente hasta {fechaCompleta(preventa.vigenteHasta)}</p>
            </div>
            <Button type="button" size="sm" onClick={() => recibir(preventa.id)}>Recibir</Button>
          </li>)}
        </ul>
        <DataPagination page={pagina} totalItems={actual.datos.total} pageSize={actual.datos.porPagina} onPageChange={setPagina} />
      </>}
    </DialogContent>
  </Dialog>;
}
