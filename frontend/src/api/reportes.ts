import { api } from "./client";
import type {
  AgrupacionPeriodo,
  CategoriasReporteResponse,
  ComprasReporteResponse,
  FiltrosReporteResponse,
  InventarioReporteResponse,
  MediosPagoReporteResponse,
  OrdenProductos,
  PeriodoReporte,
  ProductosReporteResponse,
  VendedoresReporteResponse,
  VentasPeriodoResponse,
} from "../types/reporte";

type Extra = Record<string, string | number | undefined>;

function qs(periodo?: PeriodoReporte, extra: Extra = {}) {
  const q = new URLSearchParams();
  if (periodo && "desde" in periodo) {
    q.set("desde", periodo.desde);
    q.set("hasta", periodo.hasta);
  } else if (periodo) {
    q.set("dias", String(periodo.dias));
  }
  for (const [clave, valor] of Object.entries(extra)) {
    if (valor !== undefined && valor !== "") q.set(clave, String(valor));
  }
  const query = q.toString();
  return query ? `?${query}` : "";
}

export const reportesApi = {
  filtros: () => api.get<FiltrosReporteResponse>("/reportes/filtros"),
  ventasPeriodo: (periodo: PeriodoReporte, filtros: { agrupacion: AgrupacionPeriodo; cajaId?: string }) =>
    api.get<VentasPeriodoResponse>(`/reportes/ventas-periodo${qs(periodo, filtros)}`),
  productos: (periodo: PeriodoReporte, filtros: { cajaId?: string; categoriaId?: string; orden?: OrdenProductos; limite?: number }) =>
    api.get<ProductosReporteResponse>(`/reportes/productos${qs(periodo, filtros)}`),
  categorias: (periodo: PeriodoReporte, filtros: { cajaId?: string }) =>
    api.get<CategoriasReporteResponse>(`/reportes/categorias${qs(periodo, filtros)}`),
  vendedores: (periodo: PeriodoReporte, filtros: { cajaId?: string }) =>
    api.get<VendedoresReporteResponse>(`/reportes/vendedores${qs(periodo, filtros)}`),
  mediosPago: (periodo: PeriodoReporte, filtros: { cajaId?: string }) =>
    api.get<MediosPagoReporteResponse>(`/reportes/medios-pago${qs(periodo, filtros)}`),
  inventario: (filtros: { bodegaId?: string; diasSinMovimiento?: number; limite?: number }) =>
    api.get<InventarioReporteResponse>(`/reportes/inventario${qs(undefined, filtros)}`),
  compras: (periodo: PeriodoReporte, filtros: { bodegaId?: string; proveedorId?: string }) =>
    api.get<ComprasReporteResponse>(`/reportes/compras${qs(periodo, filtros)}`),
};
