import { api } from "./client";
import type { MetodoPago } from "@/types/venta";

export type VentaFiada = {
  id: string;
  fecha: string;
  total: number;
  saldo: number;
  pago: { monto: number; metodoPago: MetodoPago; fecha: string } | null;
};

export const creditosApi = {
  resumen: (clienteId: string) => api.get<{ limite: number; pendiente: number; disponible: number }>(`/creditos/${clienteId}/resumen`),
  listar: (clienteId: string) => api.get<VentaFiada[]>(`/creditos/${clienteId}`),
  cobrar: (clienteId: string, datos: {
    id: string; turnoCajaId: string; metodoPago: MetodoPago; items: { ventaId: string; saldo: number }[];
  }) => api.post<{ id: string; total: number }>(`/creditos/${clienteId}`, datos),
};
