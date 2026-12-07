import { CircleAlert, FileWarning, FlaskConical, Pencil } from "lucide-react";
import { Link } from "react-router-dom";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { DOCUMENTOS_VENTA, type DocumentoVenta } from "@/types/negocio";
import { motivoNoDisponible, type EstadoDisponibilidad } from "@/lib/disponibilidadDte";
import type { CampoFactura } from "@/types/cliente";
import { listarCamposFactura } from "@/lib/clienteFactura";

/** Selector del documento de venta: comprobante interno, boleta o factura según GET /api/dte/estado. */
export default function CajaDocumentoSelect({ valor, cambiar, disponibilidad, cortesia, deshabilitado, reintentar }: {
  valor: DocumentoVenta;
  cambiar: (valor: DocumentoVenta) => void;
  disponibilidad: EstadoDisponibilidad;
  cortesia: boolean;
  deshabilitado: boolean;
  reintentar: () => void;
}) {
  const modoPrueba = disponibilidad !== null && disponibilidad !== "error" && disponibilidad.modoPrueba;
  const motivoActual = motivoNoDisponible(valor, disponibilidad);
  return (
    <div className="min-w-0">
      <Label htmlFor="caja-documento" className="mb-1 flex items-center gap-1.5 text-xs text-muted-foreground">
        Documento de venta
        {modoPrueba && valor !== "interno" && (
          <span className="inline-flex items-center gap-1 rounded-full bg-warning/15 px-1.5 text-[0.65rem] font-semibold text-warning uppercase">
            <FlaskConical size={10} aria-hidden="true" /> Prueba
          </span>
        )}
      </Label>
      <Select value={cortesia ? "interno" : valor} disabled={deshabilitado || cortesia} onValueChange={(v) => cambiar(v as DocumentoVenta)}>
        <SelectTrigger id="caja-documento" size="sm" className="w-full min-w-44 bg-card" aria-describedby="caja-documento-ayuda"
          title={cortesia ? "Las cortesías siempre quedan como comprobante interno" : undefined}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {(Object.keys(DOCUMENTOS_VENTA) as DocumentoVenta[]).map((tipo) => {
            const motivo = motivoNoDisponible(tipo, disponibilidad);
            return (
              <SelectItem key={tipo} value={tipo} disabled={!!motivo && tipo !== valor} title={motivo ?? undefined}>
                <span className="flex flex-col">
                  <span>{DOCUMENTOS_VENTA[tipo]}{tipo !== "interno" && modoPrueba ? " · prueba" : ""}</span>
                  {motivo && <span className="text-[0.7rem] text-muted-foreground">No disponible: {motivo}</span>}
                </span>
              </SelectItem>
            );
          })}
        </SelectContent>
      </Select>
      <p id="caja-documento-ayuda" className="sr-only">
        {cortesia ? "Las cortesías siempre quedan como comprobante interno." : motivoActual ? `No disponible: ${motivoActual}` : ""}
      </p>
      {!cortesia && motivoActual && disponibilidad !== null && (
        <p role="alert" className="mt-1 flex max-w-64 items-start gap-1 text-[0.7rem] text-destructive">
          <CircleAlert size={12} aria-hidden="true" className="mt-0.5 shrink-0" />
          <span>
            {motivoActual}.{" "}
            {disponibilidad === "error"
              ? <button type="button" className="underline" onClick={reintentar}>Reintentar</button>
              : <button type="button" className="underline" onClick={() => cambiar("interno")}>Usar comprobante interno</button>}
          </span>
        </p>
      )}
    </div>
  );
}

/** Aviso en el panel de pago cuando se eligió factura y el cliente no tiene los datos que pide el SII. */
export function CajaFacturaAviso({ hayCliente, faltan, puedeEditar, completar }: {
  hayCliente: boolean;
  faltan: CampoFactura[];
  puedeEditar: boolean;
  completar: () => void;
}) {
  if (hayCliente && faltan.length === 0) return null;
  return (
    <div role="alert" className="space-y-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2.5 text-sm">
      <p className="flex items-start gap-2 font-semibold text-warning">
        <FileWarning size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
        {hayCliente ? "Faltan datos del cliente para la factura" : "La factura requiere un cliente"}
      </p>
      <p className="text-foreground/80">
        {hayCliente
          ? <>Completa: <strong>{listarCamposFactura(faltan)}</strong>.</>
          : "Elige o crea un cliente con RUT, razón social, giro, dirección y comuna."}
      </p>
      {hayCliente && (puedeEditar
        ? <Button type="button" size="sm" variant="outline" onClick={completar}><Pencil size={14} /> Completar datos del cliente</Button>
        : <p className="text-xs text-muted-foreground">Pide a alguien con acceso a <Link to="/clientes" className="underline">Clientes</Link> que complete estos datos.</p>)}
    </div>
  );
}
