import type { VentaItem, VentaPago } from "./venta";

export interface Cliente {
  id: string;
  nombre: string;
  telefono: string | null;
  email: string | null;
  direccion: string | null;
  rut?: string | null;
  razonSocial?: string | null;
  giro?: string | null;
  comuna?: string | null;
  ciudad?: string | null;
  limiteCredito: number;
  creadoEn: string;
}

export interface ClienteConVentas extends Cliente {
  ventas: {
    id: string;
    fecha: string;
    total: number;
    pagos: VentaPago[];
    items: VentaItem[];
  }[];
}

export type ClienteInput = {
  nombre: string;
  telefono?: string | null;
  email?: string | null;
  direccion?: string | null;
  rut?: string | null;
  razonSocial?: string | null;
  giro?: string | null;
  comuna?: string | null;
  ciudad?: string | null;
  limiteCredito?: number;
};

/** Campos del cliente que exige la factura electrónica (clave = sufijo de "cliente.*" en los errores del backend). */
export const CAMPOS_FACTURA = {
  rut: "RUT",
  razonSocial: "Razón social",
  giro: "Giro",
  direccion: "Dirección",
  comuna: "Comuna",
} as const;
export type CampoFactura = keyof typeof CAMPOS_FACTURA;
