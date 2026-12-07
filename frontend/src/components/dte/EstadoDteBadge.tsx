import { FlaskConical } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { ESTADOS_DOCUMENTO, ESTADOS_ENVIO, type EstadoDocumento, type EstadoEnvio } from "@/types/dte";

type Variante = "default" | "secondary" | "destructive" | "outline" | "warning" | "success" | "info";

const VARIANTE_ESTADO: Record<EstadoDocumento | EstadoEnvio, Variante> = {
  prueba: "warning",
  generado: "secondary",
  pendiente: "secondary",
  enviado: "info",
  recibido: "info",
  aceptado: "success",
  reparos: "warning",
  rechazado: "destructive",
  error: "destructive",
  reemplazado: "outline",
};

/** Estado del documento tributario; la glosa del SII (rechazo, reparo o error) se ve al pasar el cursor o con foco. */
export function EstadoDteBadge({ estado, glosa, className }: { estado: EstadoDocumento; glosa?: string | null; className?: string }) {
  const info = ESTADOS_DOCUMENTO[estado] ?? { label: estado, ayuda: "" };
  const detalle = glosa ? `${info.ayuda} SII: ${glosa}` : info.ayuda;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge variant={VARIANTE_ESTADO[estado] ?? "outline"} tabIndex={0} aria-label={`Estado: ${info.label}. ${detalle}`}
          className={cn("cursor-help focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring", className)}>
          {estado === "prueba" && <FlaskConical aria-hidden="true" />}
          {info.label}
        </Badge>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">{detalle}</TooltipContent>
    </Tooltip>
  );
}

export function EstadoEnvioBadge({ estado }: { estado: EstadoEnvio }) {
  return <Badge variant={VARIANTE_ESTADO[estado] ?? "outline"}>{ESTADOS_ENVIO[estado] ?? estado}</Badge>;
}

/** Sello visible para todo lo emitido en modo prueba. */
export function PruebaBadge({ className, corto = false }: { className?: string; corto?: boolean }) {
  return (
    <Badge variant="warning" className={cn("uppercase tracking-wide", className)}>
      <FlaskConical aria-hidden="true" />
      {corto ? "Prueba" : "Prueba – sin validez tributaria"}
    </Badge>
  );
}
