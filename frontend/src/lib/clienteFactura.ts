import { CAMPOS_FACTURA, type CampoFactura, type Cliente } from "@/types/cliente";
import { rutValido } from "./rut";

/** Campos que faltan en un cliente para emitir factura electrónica (mismas reglas que el backend). */
export function faltantesFactura(cliente: Cliente | undefined): CampoFactura[] {
  if (!cliente) return Object.keys(CAMPOS_FACTURA) as CampoFactura[];
  const faltan: CampoFactura[] = [];
  if (!cliente.rut || !rutValido(cliente.rut)) faltan.push("rut");
  if (!(cliente.razonSocial || cliente.nombre)?.trim()) faltan.push("razonSocial");
  if (!cliente.giro?.trim()) faltan.push("giro");
  if (!cliente.direccion?.trim()) faltan.push("direccion");
  if (!cliente.comuna?.trim()) faltan.push("comuna");
  return faltan;
}

/** "RUT, giro y comuna" */
export const listarCamposFactura = (campos: CampoFactura[]) =>
  new Intl.ListFormat("es", { type: "conjunction" }).format(campos.map((c) => CAMPOS_FACTURA[c]));
