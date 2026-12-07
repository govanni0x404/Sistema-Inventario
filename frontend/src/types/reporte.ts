export interface RangoReporte {
  desde: string;
  hasta: string;
  dias: number;
}

export type AgrupacionPeriodo = "dia" | "semana" | "mes";

export interface MetricasPeriodo {
  cantidadVentas: number;
  bruto: number;
  descuentos: number;
  devoluciones: number;
  neto: number;
  iva: number;
  total: number;
  ticketPromedio: number;
  cantidadDevoluciones: number;
  cortesias: number;
}

export interface VentasPeriodoResponse {
  rango: RangoReporte;
  agrupacion: AgrupacionPeriodo;
  zonaHoraria: string;
  filas: (MetricasPeriodo & { periodo: string })[];
  resumen: MetricasPeriodo;
}

export interface MetricasVenta {
  unidadesVendidas: number;
  unidadesDevueltas: number;
  unidades: number;
  ventaTotal: number;
  ventaNeta: number;
  iva: number;
  costo: number;
  utilidad: number;
  margenPct: number;
  costoEstimado: boolean;
}

export type OrdenProductos = "venta" | "utilidad" | "unidades" | "margen";

export interface ReporteProducto extends MetricasVenta {
  productoId: string;
  nombre: string;
  sku: string;
  codigoBarras: string | null;
  categoria: string | null;
}

export interface ProductosReporteResponse {
  rango: RangoReporte;
  orden: OrdenProductos;
  filas: ReporteProducto[];
  truncado: boolean;
  resumen: MetricasVenta & { productos: number };
}

export interface ReporteCategoria extends MetricasVenta {
  categoriaId: string | null;
  categoria: string;
  productos: number;
}

export interface CategoriasReporteResponse {
  rango: RangoReporte;
  filas: ReporteCategoria[];
  resumen: MetricasVenta;
}

export interface MetricasVendedor {
  cantidadVentas: number;
  ventas: number;
  descuentos: number;
  devoluciones: number;
  neto: number;
  ticketPromedio: number;
  cortesias: number;
}

export interface VendedoresReporteResponse {
  rango: RangoReporte;
  filas: (MetricasVendedor & { usuarioId: string | null; nombre: string })[];
  resumen: MetricasVendedor;
}

export interface ReporteMedioPago {
  metodoPago: string;
  operaciones: number;
  cobrado: number;
  reembolsado: number;
  neto: number;
  participacionPct: number;
}

export interface MediosPagoReporteResponse {
  rango: RangoReporte;
  filas: ReporteMedioPago[];
  resumen: { operaciones: number; cobrado: number; reembolsado: number; neto: number };
  ventasCredito: { cantidad: number; total: number };
}

export interface InventarioBodega {
  bodegaId: string;
  nombre: string;
  principal: boolean;
  activo: boolean;
  productos: number;
  unidades: number;
  valor: number;
  sinCosto: number;
  negativos: number;
}

export interface ProductoSinMovimiento {
  bodegaId: string;
  bodega: string;
  productoId: string;
  nombre: string;
  sku: string;
  codigoBarras: string | null;
  cantidad: number;
  costoUnitario: number;
  valor: number;
  ultimoMovimiento: string | null;
}

export interface ProductoBajoMinimo {
  bodegaId: string;
  bodega: string;
  productoId: string;
  nombre: string;
  sku: string;
  codigoBarras: string | null;
  cantidad: number;
  minimo: number;
  faltante: number;
  costoReposicion: number;
}

export interface InventarioReporteResponse {
  generadoEn: string;
  bodegas: InventarioBodega[];
  resumen: { productos: number; unidades: number; valor: number; sinCosto: number; negativos: number };
  sinMovimiento: { dias: number; total: number; valor: number; truncado: boolean; filas: ProductoSinMovimiento[] };
  bajoMinimo: { total: number; truncado: boolean; filas: ProductoBajoMinimo[] };
}

export interface MetricasCompra {
  ordenes: number;
  ordenado: number;
  anuladas: number;
  recepciones: number;
  unidadesRecibidas: number;
  recibido: number;
  devoluciones: number;
  unidadesDevueltas: number;
  devuelto: number;
  neto: number;
}

export interface ComprasReporteResponse {
  rango: RangoReporte;
  filas: (MetricasCompra & { proveedorId: string; nombre: string })[];
  resumen: MetricasCompra;
}

export interface OpcionFiltro {
  id: string;
  nombre: string;
  activo?: boolean;
  activa?: boolean;
}

export interface FiltrosReporteResponse {
  cajas: OpcionFiltro[];
  bodegas: OpcionFiltro[];
  categorias: OpcionFiltro[];
  proveedores: OpcionFiltro[];
}

/** Período del reporte: preset de días o rango personalizado (AAAA-MM-DD). */
export type PeriodoReporte = { dias: number } | { desde: string; hasta: string };
