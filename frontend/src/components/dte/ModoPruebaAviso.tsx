import { FlaskConical } from "lucide-react";
import { Link } from "react-router-dom";
import { cn } from "@/lib/utils";

/** Aviso permanente mientras el modo prueba está activo (lo exige el contrato del backend). */
export default function ModoPruebaAviso({ className, conEnlace = false, compacto = false }: { className?: string; conEnlace?: boolean; compacto?: boolean }) {
  return (
    <div role="status" className={cn("flex items-start gap-3 rounded-xl border border-warning/40 bg-warning/10 text-foreground", compacto ? "px-3 py-2" : "p-4", className)}>
      <span aria-hidden="true" className={cn("grid shrink-0 place-items-center rounded-full bg-warning/20 text-warning", compacto ? "size-6" : "size-9")}>
        <FlaskConical size={compacto ? 13 : 17} />
      </span>
      <div className={cn("min-w-0", compacto ? "text-xs" : "text-sm")}>
        <p className="font-semibold text-warning">MODO PRUEBA – sin validez tributaria</p>
        {!compacto && (
          <p className="mt-0.5 text-foreground/80">
            Las boletas, facturas y notas que emitas ahora usan un certificado y folios de prueba. Se imprimen con la marca
            «PRUEBA» y <strong>nunca se envían al SII</strong>: no sirven como documento tributario para tus clientes.
          </p>
        )}
        {conEnlace && (
          <Link to="/facturacion/configuracion" className="mt-1 inline-block font-medium text-primary underline-offset-4 hover:underline">
            Ver configuración de facturación
          </Link>
        )}
      </div>
    </div>
  );
}
