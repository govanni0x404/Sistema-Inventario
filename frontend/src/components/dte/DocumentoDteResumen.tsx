import { FileText } from "lucide-react";
import { cn } from "@/lib/utils";
import { money } from "@/lib/format";
import type { DocumentoResumen } from "@/types/dte";
import { EstadoDteBadge, PruebaBadge } from "./EstadoDteBadge";
import ImprimirDteButton from "./ImprimirDteButton";

/** Tarjeta compacta de un documento tributario (boleta, factura o nota) con su estado y botón de impresión. */
export default function DocumentoDteResumen({ documento, titulo, conMonto = true, imprimir = true, className }: {
  documento: DocumentoResumen;
  titulo?: string;
  conMonto?: boolean;
  imprimir?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border bg-card px-3 py-2.5", documento.esPrueba && "border-warning/40 bg-warning/5", className)}>
      <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary"><FileText size={16} /></span>
      <div className="min-w-0 flex-1 basis-44">
        {titulo && <p className="text-xs text-muted-foreground">{titulo}</p>}
        <p className="text-sm font-semibold">
          {documento.nombreTipo} <span className="font-mono">N° {documento.folio}</span>
          {conMonto && <span className="ml-2 font-mono text-xs font-normal text-muted-foreground">{money(documento.montoTotal)}</span>}
        </p>
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          <EstadoDteBadge estado={documento.estado} glosa={documento.glosaSii} />
          {documento.esPrueba && <PruebaBadge />}
        </div>
      </div>
      {imprimir && <ImprimirDteButton documentoId={documento.id} tipoDte={documento.tipoDte} />}
    </div>
  );
}
