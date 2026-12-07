import { DOCUMENTOS_VENTA, type DocumentoVenta } from "@/types/negocio";
import type { Disponibilidad } from "@/types/dte";

export type EstadoDisponibilidad = Disponibilidad | "error" | null;

/** Motivo por el que no se puede emitir el documento (null si está disponible). */
export function motivoNoDisponible(tipo: DocumentoVenta, disponibilidad: EstadoDisponibilidad): string | null {
  if (tipo === "interno") return null;
  if (disponibilidad === null) return "Consultando la facturación electrónica…";
  if (disponibilidad === "error") return "No se pudo consultar la facturación electrónica";
  const estado = disponibilidad[tipo];
  return estado.disponible ? null : estado.motivo ?? `${DOCUMENTOS_VENTA[tipo]} no disponible`;
}
