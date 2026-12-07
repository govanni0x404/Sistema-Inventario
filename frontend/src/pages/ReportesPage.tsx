import { useEffect, useEffectEvent, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import {
  AlertTriangle, Banknote, Boxes, CalendarRange, ChartNoAxesCombined, Download, FileSpreadsheet, FileText, Info, Package, Printer,
  Receipt, RefreshCw, RotateCcw, ShoppingBag, Tags, TrendingUp, Truck, Undo2, UserRound, Wallet, Warehouse,
  type LucideIcon,
} from "lucide-react";
import { reportesApi } from "@/api/reportes";
import { ApiError } from "@/api/client";
import { useNegocio } from "@/context/NegocioContext";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import RangoFechasSelector, { type RangoPreset } from "@/components/RangoFechasSelector";
import StatTile from "@/components/dashboard/StatTile";
import SalesLineChart from "@/components/dashboard/SalesLineChart";
import MagnitudeBarChart from "@/components/dashboard/MagnitudeBarChart";
import PaymentMixChart from "@/components/dashboard/PaymentMixChart";
import TablaReporte from "@/components/reportes/TablaReporte";
import { aHoja, totales, type ColumnaReporte } from "@/components/reportes/columnas";
import { exportarExcel, exportarHojaCsv, nombreArchivo, type DocumentoReporte, type HojaReporte } from "@/lib/exportarReporte";
import { fechaCompleta, fechaCorta, hoyStr, validarRango } from "@/lib/fechas";
import { LOCALE, money } from "@/lib/format";
import { ETIQUETAS_PAGO, type MetodoPago } from "@/types/venta";
import type {
  AgrupacionPeriodo, CategoriasReporteResponse, ComprasReporteResponse, FiltrosReporteResponse, InventarioReporteResponse,
  MediosPagoReporteResponse, OrdenProductos, PeriodoReporte, ProductoBajoMinimo, ProductoSinMovimiento, ProductosReporteResponse,
  RangoReporte, ReporteCategoria, ReporteMedioPago, ReporteProducto, VendedoresReporteResponse, VentasPeriodoResponse,
} from "@/types/reporte";

// ─── Configuración de pestañas ───────────────────────────────────────────────────────────

type Pestana = "periodo" | "productos" | "categorias" | "vendedores" | "medios" | "inventario" | "compras";

const PESTANAS: { id: Pestana; label: string; titulo: string; icon: LucideIcon; usaRango: boolean }[] = [
  { id: "periodo", label: "Por período", titulo: "Ventas por período", icon: CalendarRange, usaRango: true },
  { id: "productos", label: "Productos", titulo: "Ventas y utilidad por producto", icon: Package, usaRango: true },
  { id: "categorias", label: "Categorías", titulo: "Ventas por categoría", icon: Tags, usaRango: true },
  { id: "vendedores", label: "Vendedores", titulo: "Ventas por vendedor", icon: UserRound, usaRango: true },
  { id: "medios", label: "Medios de pago", titulo: "Ventas por medio de pago", icon: Wallet, usaRango: true },
  { id: "inventario", label: "Inventario", titulo: "Inventario valorizado", icon: Warehouse, usaRango: false },
  { id: "compras", label: "Compras", titulo: "Compras por proveedor", icon: Truck, usaRango: true },
];
const esPestana = (valor: string | null): valor is Pestana => PESTANAS.some((p) => p.id === valor);

const TODAS = "todas";
const SIN_CATEGORIA = "sin-categoria";
const LIMITE_TABLA = 1000;

const AGRUPACIONES: Record<AgrupacionPeriodo, string> = { dia: "Por día", semana: "Por semana", mes: "Por mes" };
const ORDENES: Record<OrdenProductos, string> = { venta: "Mayor venta", utilidad: "Mayor utilidad", unidades: "Más unidades", margen: "Mayor margen %" };
const DIAS_SIN_MOVIMIENTO = [30, 60, 90, 180, 365];

const mesLargo = new Intl.DateTimeFormat(LOCALE, { month: "long", year: "numeric", timeZone: "UTC" });
const fechaHora = new Intl.DateTimeFormat(LOCALE, { dateStyle: "medium", timeStyle: "short", timeZone: "America/Santiago" });
const fechaDia = new Intl.DateTimeFormat(LOCALE, { dateStyle: "medium", timeZone: "America/Santiago" });
const entero = new Intl.NumberFormat(LOCALE);
const pct = (valor: number) => `${new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 1 }).format(valor)} %`;
const etiquetaPago = (metodo: string) => ETIQUETAS_PAGO[metodo as MetodoPago] ?? metodo;

function etiquetaPeriodo(periodo: string, agrupacion: AgrupacionPeriodo) {
  if (agrupacion === "mes") {
    const texto = mesLargo.format(new Date(`${periodo}T00:00:00Z`));
    return texto.charAt(0).toUpperCase() + texto.slice(1);
  }
  return agrupacion === "semana" ? `Semana del ${fechaCorta(periodo)}` : fechaCorta(periodo);
}

function textoRango(rango: RangoReporte) {
  return rango.desde === rango.hasta ? fechaCompleta(rango.desde) : `${fechaCompleta(rango.desde)} al ${fechaCompleta(rango.hasta)}`;
}

// ─── Carga con descarte de respuestas obsoletas (patrón clave/vigente del Dashboard) ─────

type Resultado<T> = { clave: string; datos: T } | { clave: string; error: string } | null;

function useReporte<T>(activo: boolean, clave: string, cargar: () => Promise<T>) {
  const [resultado, setResultado] = useState<Resultado<T>>(null);
  // `clave` resume todos los parámetros de `cargar`: solo un cambio de clave vuelve a consultar.
  const consultar = useEffectEvent(cargar);
  useEffect(() => {
    if (!activo) return;
    let vigente = true;
    consultar()
      .then((datos) => { if (vigente) setResultado({ clave, datos }); })
      .catch((error) => {
        if (vigente) setResultado({ clave, error: error instanceof ApiError ? error.message : "No se pudo conectar con el servidor." });
      });
    return () => { vigente = false; };
  }, [activo, clave]);
  const actual = resultado?.clave === clave ? resultado : null;
  return {
    datos: actual && "datos" in actual ? actual.datos : null,
    error: actual && "error" in actual ? actual.error : null,
  };
}

// ─── Columnas de cada reporte (se usan en pantalla y al exportar) ────────────────────────

const conBadgeEstimado = (fila: { costoEstimado: boolean }, contenido: ReactNode) => (
  <span className="inline-flex flex-wrap items-center gap-1.5">
    {contenido}
    {fila.costoEstimado && <Badge variant="outline" className="border-warning/40 px-1.5 py-0 text-[10px] text-warning">Costo estimado</Badge>}
  </span>
);

type FilaPeriodo = VentasPeriodoResponse["filas"][number];
const columnasPeriodo = (agrupacion: AgrupacionPeriodo): ColumnaReporte<FilaPeriodo>[] => [
  { clave: "periodo", titulo: "Período", formato: "texto", valor: (f) => f.periodo, mostrar: (f) => etiquetaPeriodo(f.periodo, agrupacion) },
  { clave: "cantidadVentas", titulo: "Ventas", formato: "entero", valor: (f) => f.cantidadVentas },
  { clave: "bruto", titulo: "Bruto", formato: "dinero", valor: (f) => f.bruto },
  { clave: "descuentos", titulo: "Descuentos", formato: "dinero", valor: (f) => f.descuentos },
  { clave: "devoluciones", titulo: "Devoluciones", formato: "dinero", valor: (f) => f.devoluciones },
  { clave: "neto", titulo: "Neto", formato: "dinero", valor: (f) => f.neto },
  { clave: "iva", titulo: "IVA", formato: "dinero", valor: (f) => f.iva },
  { clave: "total", titulo: "Total", formato: "dinero", valor: (f) => f.total, className: "font-semibold" },
  { clave: "ticketPromedio", titulo: "Ticket promedio", formato: "dinero", valor: (f) => f.ticketPromedio },
  { clave: "cortesias", titulo: "Cortesías", formato: "entero", valor: (f) => f.cortesias },
];

const metricasVentaColumnas = <T extends ReporteProducto | ReporteCategoria>(): ColumnaReporte<T>[] => [
  { clave: "unidades", titulo: "Unidades", formato: "entero", valor: (f) => f.unidades },
  { clave: "unidadesDevueltas", titulo: "Devueltas", formato: "entero", valor: (f) => f.unidadesDevueltas },
  { clave: "ventaTotal", titulo: "Venta (con IVA)", formato: "dinero", valor: (f) => f.ventaTotal },
  { clave: "ventaNeta", titulo: "Venta neta", formato: "dinero", valor: (f) => f.ventaNeta },
  { clave: "costo", titulo: "Costo", formato: "dinero", valor: (f) => f.costo },
  { clave: "utilidad", titulo: "Utilidad", formato: "dinero", valor: (f) => f.utilidad, className: "font-semibold" },
  { clave: "margenPct", titulo: "Margen", formato: "porcentaje", valor: (f) => f.margenPct },
];

const columnasProductos: ColumnaReporte<ReporteProducto>[] = [
  { clave: "nombre", titulo: "Producto", formato: "texto", valor: (f) => f.nombre, mostrar: (f) => conBadgeEstimado(f, <span className="font-medium">{f.nombre}</span>) },
  { clave: "sku", titulo: "SKU", formato: "texto", valor: (f) => f.sku, className: "font-mono text-xs" },
  { clave: "categoria", titulo: "Categoría", formato: "texto", valor: (f) => f.categoria ?? "Sin categoría" },
  ...metricasVentaColumnas<ReporteProducto>(),
];

const columnasCategorias: ColumnaReporte<ReporteCategoria>[] = [
  { clave: "categoria", titulo: "Categoría", formato: "texto", valor: (f) => f.categoria, mostrar: (f) => conBadgeEstimado(f, <span className="font-medium">{f.categoria}</span>) },
  { clave: "productos", titulo: "Productos", formato: "entero", valor: (f) => f.productos },
  ...metricasVentaColumnas<ReporteCategoria>(),
];

type FilaVendedor = VendedoresReporteResponse["filas"][number];
const columnasVendedores: ColumnaReporte<FilaVendedor>[] = [
  { clave: "nombre", titulo: "Vendedor", formato: "texto", valor: (f) => f.nombre },
  { clave: "cantidadVentas", titulo: "Ventas", formato: "entero", valor: (f) => f.cantidadVentas },
  { clave: "ventas", titulo: "Monto vendido", formato: "dinero", valor: (f) => f.ventas },
  { clave: "descuentos", titulo: "Descuentos", formato: "dinero", valor: (f) => f.descuentos },
  { clave: "devoluciones", titulo: "Devoluciones", formato: "dinero", valor: (f) => f.devoluciones },
  { clave: "neto", titulo: "Total neto", formato: "dinero", valor: (f) => f.neto, className: "font-semibold" },
  { clave: "ticketPromedio", titulo: "Ticket promedio", formato: "dinero", valor: (f) => f.ticketPromedio },
  { clave: "cortesias", titulo: "Cortesías", formato: "entero", valor: (f) => f.cortesias },
];

const columnasMedios: ColumnaReporte<ReporteMedioPago>[] = [
  { clave: "metodoPago", titulo: "Medio de pago", formato: "texto", valor: (f) => etiquetaPago(f.metodoPago) },
  { clave: "operaciones", titulo: "Cobros", formato: "entero", valor: (f) => f.operaciones },
  { clave: "cobrado", titulo: "Cobrado", formato: "dinero", valor: (f) => f.cobrado },
  { clave: "reembolsado", titulo: "Reembolsado", formato: "dinero", valor: (f) => f.reembolsado },
  { clave: "neto", titulo: "Neto", formato: "dinero", valor: (f) => f.neto, className: "font-semibold" },
  { clave: "participacionPct", titulo: "Participación", formato: "porcentaje", valor: (f) => f.participacionPct },
];

type FilaBodega = InventarioReporteResponse["bodegas"][number];
const columnasBodegas: ColumnaReporte<FilaBodega>[] = [
  {
    clave: "nombre", titulo: "Bodega", formato: "texto", valor: (f) => f.nombre,
    mostrar: (f) => (
      <span className="inline-flex flex-wrap items-center gap-1.5 font-medium">
        {f.nombre}
        {f.principal && <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">Principal</Badge>}
        {!f.activo && <Badge variant="outline" className="px-1.5 py-0 text-[10px]">Inactiva</Badge>}
      </span>
    ),
  },
  { clave: "productos", titulo: "Productos con stock", formato: "entero", valor: (f) => f.productos },
  { clave: "unidades", titulo: "Unidades", formato: "entero", valor: (f) => f.unidades },
  { clave: "valor", titulo: "Valor al costo", formato: "dinero", valor: (f) => f.valor, className: "font-semibold" },
  { clave: "sinCosto", titulo: "Sin costo", formato: "entero", valor: (f) => f.sinCosto },
  { clave: "negativos", titulo: "Saldos negativos", formato: "entero", valor: (f) => f.negativos },
];

const columnasSinMovimiento: ColumnaReporte<ProductoSinMovimiento>[] = [
  { clave: "nombre", titulo: "Producto", formato: "texto", valor: (f) => f.nombre, className: "font-medium" },
  { clave: "sku", titulo: "SKU", formato: "texto", valor: (f) => f.sku, className: "font-mono text-xs" },
  { clave: "bodega", titulo: "Bodega", formato: "texto", valor: (f) => f.bodega },
  { clave: "cantidad", titulo: "Stock", formato: "entero", valor: (f) => f.cantidad },
  { clave: "costoUnitario", titulo: "Costo unitario", formato: "dinero", valor: (f) => f.costoUnitario },
  { clave: "valor", titulo: "Valor inmovilizado", formato: "dinero", valor: (f) => f.valor, className: "font-semibold" },
  {
    clave: "ultimoMovimiento", titulo: "Último movimiento", formato: "texto",
    valor: (f) => f.ultimoMovimiento ? f.ultimoMovimiento.slice(0, 10) : null,
    mostrar: (f) => f.ultimoMovimiento ? fechaDia.format(new Date(f.ultimoMovimiento)) : <span className="text-muted-foreground">Sin registros</span>,
  },
];

const columnasBajoMinimo: ColumnaReporte<ProductoBajoMinimo>[] = [
  { clave: "nombre", titulo: "Producto", formato: "texto", valor: (f) => f.nombre, className: "font-medium" },
  { clave: "sku", titulo: "SKU", formato: "texto", valor: (f) => f.sku, className: "font-mono text-xs" },
  { clave: "bodega", titulo: "Bodega", formato: "texto", valor: (f) => f.bodega },
  { clave: "cantidad", titulo: "Stock", formato: "entero", valor: (f) => f.cantidad },
  { clave: "minimo", titulo: "Mínimo", formato: "entero", valor: (f) => f.minimo },
  { clave: "faltante", titulo: "Faltan", formato: "entero", valor: (f) => f.faltante, className: "font-semibold" },
  { clave: "costoReposicion", titulo: "Costo de reponer", formato: "dinero", valor: (f) => f.costoReposicion },
];

type FilaCompra = ComprasReporteResponse["filas"][number];
const columnasCompras: ColumnaReporte<FilaCompra>[] = [
  { clave: "nombre", titulo: "Proveedor", formato: "texto", valor: (f) => f.nombre, className: "font-medium" },
  { clave: "ordenes", titulo: "Órdenes", formato: "entero", valor: (f) => f.ordenes },
  { clave: "ordenado", titulo: "Monto ordenado", formato: "dinero", valor: (f) => f.ordenado },
  { clave: "recepciones", titulo: "Recepciones", formato: "entero", valor: (f) => f.recepciones },
  { clave: "unidadesRecibidas", titulo: "Unid. recibidas", formato: "entero", valor: (f) => f.unidadesRecibidas },
  { clave: "recibido", titulo: "Recibido", formato: "dinero", valor: (f) => f.recibido },
  { clave: "devuelto", titulo: "Devuelto", formato: "dinero", valor: (f) => f.devuelto },
  { clave: "neto", titulo: "Compra neta", formato: "dinero", valor: (f) => f.neto, className: "font-semibold" },
  { clave: "anuladas", titulo: "Anuladas", formato: "entero", valor: (f) => f.anuladas },
];

// ─── Notas metodológicas ─────────────────────────────────────────────────────────────────

const NOTA_VENTAS = "Las ventas se cuentan por la fecha del ticket y las devoluciones (incluidas las anulaciones) por la fecha en que se registraron. Las cortesías no suman ingresos.";
const NOTA_UTILIDAD = "La utilidad es la venta neta (sin IVA) menos el costo unitario registrado al vender. El IVA se calcula según el tipo de impuesto actual de cada producto.";
const NOTA_COSTO_ESTIMADO = "Algunas ventas antiguas no guardaron su costo: para ellas se usa el costo actual del producto (marcadas como «Costo estimado»).";
const NOTA_INVENTARIO = "Foto actual de las existencias, valorizada al costo actual de cada producto (no se lleva historial de costo promedio). No depende del período seleccionado.";
const NOTA_MEDIOS = "Incluye pagos de tickets y cobros de créditos del período, menos reembolsos por el mismo medio. Las ventas a crédito se cuentan cuando se cobran.";
const NOTA_COMPRAS = "«Ordenado» considera órdenes creadas en el período (sin borradores ni anuladas). Recepciones y devoluciones se valorizan al costo unitario de la orden.";

// ─── Componentes de presentación ─────────────────────────────────────────────────────────

function Nota({ children, tono = "info" }: { children: ReactNode; tono?: "info" | "warning" }) {
  const Icono = tono === "warning" ? AlertTriangle : Info;
  return (
    <p className={`flex items-start gap-2 rounded-lg px-3 py-2 text-xs ${tono === "warning" ? "bg-warning/10 text-foreground" : "bg-muted/60 text-muted-foreground"}`}>
      <Icono size={14} aria-hidden="true" className={`mt-0.5 shrink-0 ${tono === "warning" ? "text-warning" : "text-info"}`} />
      <span>{children}</span>
    </p>
  );
}

function Seccion({ titulo, descripcion, acciones, children }: { titulo: string; descripcion?: string; acciones?: ReactNode; children: ReactNode }) {
  return (
    <Card className="min-w-0 gap-4 p-4 sm:p-5 print:break-inside-avoid-page print:border-0 print:p-0 print:shadow-none">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold tracking-tight">{titulo}</h2>
          {descripcion && <p className="mt-1 text-xs text-muted-foreground">{descripcion}</p>}
        </div>
        {acciones}
      </div>
      {children}
    </Card>
  );
}

const Tiles = ({ children }: { children: ReactNode }) => (
  <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 print:grid-cols-4">{children}</div>
);

function Cargando() {
  return (
    <div role="status" aria-label="Cargando reporte" className="space-y-3">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-28" />)}</div>
      <Skeleton className="h-64" />
    </div>
  );
}

// ─── Página ──────────────────────────────────────────────────────────────────────────────

export default function ReportesPage() {
  const { negocio } = useNegocio();
  const [params, setParams] = useSearchParams();
  const pestanaParam = params.get("reporte");
  const pestana: Pestana = esPestana(pestanaParam) ? pestanaParam : "periodo";
  const config = PESTANAS.find((p) => p.id === pestana)!;

  const [rango, setRango] = useState<RangoPreset>("30");
  const [desdeCustom, setDesdeCustom] = useState(hoyStr);
  const [hastaCustom, setHastaCustom] = useState(hoyStr);
  const [cajaId, setCajaId] = useState(TODAS);
  const [bodegaId, setBodegaId] = useState(TODAS);
  const [proveedorId, setProveedorId] = useState(TODAS);
  const [categoriaId, setCategoriaId] = useState(TODAS);
  const [agrupacion, setAgrupacion] = useState<AgrupacionPeriodo>("dia");
  const [orden, setOrden] = useState<OrdenProductos>("venta");
  const [topN, setTopN] = useState(10);
  const [diasSinMovimiento, setDiasSinMovimiento] = useState(90);
  const [metrica, setMetrica] = useState<"total" | "cantidad">("total");
  const [intento, setIntento] = useState(0);
  const [filtros, setFiltros] = useState<FiltrosReporteResponse | null>(null);
  const [exportando, setExportando] = useState(false);

  useEffect(() => {
    let vigente = true;
    reportesApi.filtros().then((datos) => { if (vigente) setFiltros(datos); }).catch(() => undefined);
    return () => { vigente = false; };
  }, []);

  // Al imprimir se fuerza el tema claro (con Ctrl+P o con el botón) y se restaura después.
  useEffect(() => {
    const raiz = document.documentElement;
    let eraOscuro = false;
    const antes = () => { eraOscuro = raiz.classList.contains("dark"); raiz.classList.remove("dark"); };
    const despues = () => { if (eraOscuro) raiz.classList.add("dark"); };
    window.addEventListener("beforeprint", antes);
    window.addEventListener("afterprint", despues);
    return () => { window.removeEventListener("beforeprint", antes); window.removeEventListener("afterprint", despues); };
  }, []);

  const desde = rango === "custom" ? desdeCustom : "";
  const hasta = rango === "custom" ? hastaCustom : "";
  const rangoInvalido = rango === "custom" ? validarRango(desde, hasta) : null;
  const periodo: PeriodoReporte = rango === "custom" ? { desde, hasta } : { dias: Number(rango) };
  const opcional = (valor: string) => (valor === TODAS ? undefined : valor);
  const claveBase = `${rango}:${desde}:${hasta}:${intento}`;
  const conRango = !rangoInvalido;

  const caja = opcional(cajaId);
  const rPeriodo = useReporte(pestana === "periodo" && conRango, `${claveBase}:${agrupacion}:${cajaId}`,
    () => reportesApi.ventasPeriodo(periodo, { agrupacion, cajaId: caja }));
  const rProductos = useReporte(pestana === "productos" && conRango, `${claveBase}:${cajaId}:${categoriaId}:${orden}`,
    () => reportesApi.productos(periodo, { cajaId: caja, categoriaId: opcional(categoriaId), orden, limite: LIMITE_TABLA }));
  const rCategorias = useReporte(pestana === "categorias" && conRango, `${claveBase}:${cajaId}`,
    () => reportesApi.categorias(periodo, { cajaId: caja }));
  const rVendedores = useReporte(pestana === "vendedores" && conRango, `${claveBase}:${cajaId}`,
    () => reportesApi.vendedores(periodo, { cajaId: caja }));
  const rMedios = useReporte(pestana === "medios" && conRango, `${claveBase}:${cajaId}`,
    () => reportesApi.mediosPago(periodo, { cajaId: caja }));
  const rInventario = useReporte(pestana === "inventario", `${intento}:${bodegaId}:${diasSinMovimiento}`,
    () => reportesApi.inventario({ bodegaId: opcional(bodegaId), diasSinMovimiento, limite: LIMITE_TABLA }));
  const rCompras = useReporte(pestana === "compras" && conRango, `${claveBase}:${bodegaId}:${proveedorId}`,
    () => reportesApi.compras(periodo, { bodegaId: opcional(bodegaId), proveedorId: opcional(proveedorId) }));

  const estados = { periodo: rPeriodo, productos: rProductos, categorias: rCategorias, vendedores: rVendedores, medios: rMedios, inventario: rInventario, compras: rCompras };
  const estado = estados[pestana];
  const error = config.usaRango && rangoInvalido ? null : estado.error;
  const cargando = !estado.datos && !error && !(config.usaRango && rangoInvalido);

  const nombreDe = (lista: { id: string; nombre: string }[] | undefined, valor: string) => lista?.find((x) => x.id === valor)?.nombre ?? "—";
  const usaCaja = ["periodo", "productos", "categorias", "vendedores", "medios"].includes(pestana);
  const usaBodega = pestana === "inventario" || pestana === "compras";
  const filtrosTexto = [
    usaCaja && `Caja: ${cajaId === TODAS ? "todas" : nombreDe(filtros?.cajas, cajaId)}`,
    usaBodega && `Bodega: ${bodegaId === TODAS ? "todas" : nombreDe(filtros?.bodegas, bodegaId)}`,
    pestana === "productos" && categoriaId !== TODAS && `Categoría: ${categoriaId === SIN_CATEGORIA ? "sin categoría" : nombreDe(filtros?.categorias, categoriaId)}`,
    pestana === "compras" && proveedorId !== TODAS && `Proveedor: ${nombreDe(filtros?.proveedores, proveedorId)}`,
    pestana === "periodo" && `Agrupación: ${AGRUPACIONES[agrupacion].toLowerCase()}`,
    pestana === "inventario" && `Sin movimiento: ${diasSinMovimiento} días`,
  ].filter(Boolean) as string[];

  const rangoDatos = estado.datos && "rango" in estado.datos ? estado.datos.rango : null;
  const detalle = [
    negocio.nombre + (negocio.rut ? ` · RUT ${negocio.rut}` : ""),
    rangoDatos ? `Período: ${textoRango(rangoDatos)}` : "Existencias a la fecha de emisión",
    ...(filtrosTexto.length ? [filtrosTexto.join(" · ")] : []),
    `Emitido: ${fechaHora.format(new Date())}`,
  ];

  const hojas = construirHojas(pestana, estados, agrupacion);
  const documento: DocumentoReporte | null = hojas ? { titulo: config.titulo, detalle, hojas } : null;
  const sufijo = rangoDatos ? `${rangoDatos.desde}_${rangoDatos.hasta}` : hoyStr();

  async function descargarExcel() {
    if (!documento) return;
    setExportando(true);
    try {
      await exportarExcel(documento, nombreArchivo(`${config.titulo} ${sufijo}`, "xlsx"));
    } catch {
      toast.error("No se pudo generar el archivo Excel.");
    } finally {
      setExportando(false);
    }
  }

  function descargarCsv(hoja: HojaReporte) {
    if (hoja.filas.length === 0) {
      toast.info("La tabla no tiene filas para exportar.");
      return;
    }
    exportarHojaCsv(hoja, nombreArchivo(`${config.titulo} ${hoja.nombre} ${sufijo}`, "csv"));
  }

  const selectorCaja = (
    <FiltroSelect id="filtro-caja" etiqueta="Caja" valor={cajaId} onChange={setCajaId}
      opciones={[{ id: TODAS, nombre: "Todas las cajas" }, ...(filtros?.cajas ?? [])]} />
  );
  const selectorBodega = (
    <FiltroSelect id="filtro-bodega" etiqueta="Bodega" valor={bodegaId} onChange={setBodegaId}
      opciones={[{ id: TODAS, nombre: "Todas las bodegas" }, ...(filtros?.bodegas ?? [])]} />
  );

  return (
    <div className="space-y-3">
      <style>{`
        @media print {
          @page { size: A4 landscape; margin: 10mm; }
          aside { display: none !important; }
          body * { visibility: hidden !important; }
          #reporte-imprimible, #reporte-imprimible * { visibility: visible !important; }
          #reporte-imprimible { position: absolute; left: 0; top: 0; width: 100%; }
          #reporte-imprimible { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        }
      `}</style>

      <Card className="gap-3 p-3 sm:p-4 print:hidden">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-end gap-3">
            {config.usaRango ? (
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">Período</Label>
                <RangoFechasSelector {...{ rango, setRango, desdeCustom, setDesdeCustom, hastaCustom, setHastaCustom }} />
              </div>
            ) : (
              <p className="flex items-center gap-2 rounded-lg bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
                <Boxes size={14} aria-hidden="true" /> Existencias actuales
              </p>
            )}
            {usaCaja && selectorCaja}
            {usaBodega && selectorBodega}
            {pestana === "periodo" && (
              <FiltroSelect id="filtro-agrupacion" etiqueta="Agrupar" valor={agrupacion} onChange={(v) => setAgrupacion(v as AgrupacionPeriodo)}
                opciones={Object.entries(AGRUPACIONES).map(([id, nombre]) => ({ id, nombre }))} ancho="w-36" />
            )}
            {pestana === "productos" && (
              <>
                <FiltroSelect id="filtro-categoria" etiqueta="Categoría" valor={categoriaId} onChange={setCategoriaId}
                  opciones={[{ id: TODAS, nombre: "Todas las categorías" }, { id: SIN_CATEGORIA, nombre: "Sin categoría" }, ...(filtros?.categorias ?? [])]} />
                <FiltroSelect id="filtro-orden" etiqueta="Ordenar por" valor={orden} onChange={(v) => setOrden(v as OrdenProductos)}
                  opciones={Object.entries(ORDENES).map(([id, nombre]) => ({ id, nombre }))} ancho="w-40" />
                <FiltroSelect id="filtro-top" etiqueta="Gráfico" valor={String(topN)} onChange={(v) => setTopN(Number(v))}
                  opciones={[5, 10, 20].map((n) => ({ id: String(n), nombre: `Top ${n}` }))} ancho="w-28" />
              </>
            )}
            {pestana === "inventario" && (
              <FiltroSelect id="filtro-dias" etiqueta="Sin movimiento en" valor={String(diasSinMovimiento)} onChange={(v) => setDiasSinMovimiento(Number(v))}
                opciones={DIAS_SIN_MOVIMIENTO.map((n) => ({ id: String(n), nombre: `${n} días` }))} ancho="w-32" />
            )}
            {pestana === "compras" && (
              <FiltroSelect id="filtro-proveedor" etiqueta="Proveedor" valor={proveedorId} onChange={setProveedorId}
                opciones={[{ id: TODAS, nombre: "Todos los proveedores" }, ...(filtros?.proveedores ?? [])]} />
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="ghost" size="sm" onClick={() => setIntento((n) => n + 1)} aria-label="Actualizar reporte">
              <RefreshCw size={15} aria-hidden="true" /> Actualizar
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" disabled={!documento || exportando}>
                  <Download size={15} aria-hidden="true" /> {exportando ? "Generando…" : "Exportar"}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                <DropdownMenuItem onSelect={() => void descargarExcel()}>
                  <FileSpreadsheet size={15} aria-hidden="true" /> Excel (.xlsx){documento && documento.hojas.length > 1 ? " — todas las tablas" : ""}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuLabel className="text-xs text-muted-foreground">CSV</DropdownMenuLabel>
                {documento?.hojas.map((hoja) => (
                  <DropdownMenuItem key={hoja.nombre} onSelect={() => descargarCsv(hoja)}>
                    <FileText size={15} aria-hidden="true" /> {hoja.nombre}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <Button variant="outline" size="sm" onClick={() => window.print()} disabled={!estado.datos}>
              <Printer size={15} aria-hidden="true" /> Imprimir / PDF
            </Button>
          </div>
        </div>
      </Card>

      <Tabs value={pestana} onValueChange={(valor) => setParams((actual) => { const p = new URLSearchParams(actual); p.set("reporte", valor); return p; }, { replace: true })}>
        <div className="-mx-1 overflow-x-auto px-1 pb-1 print:hidden">
          <TabsList className="h-auto w-max">
            {PESTANAS.map(({ id, label, icon: Icono }) => (
              <TabsTrigger key={id} value={id} className="px-3 py-1.5">
                <Icono size={15} aria-hidden="true" /> {label}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
      </Tabs>

      <div id="reporte-imprimible" className="space-y-3">
        <header className="hidden border-b pb-2 print:block">
          <h1 className="font-display text-xl font-bold">{config.titulo}</h1>
          {detalle.map((linea) => <p key={linea} className="text-[11px] text-muted-foreground">{linea}</p>)}
        </header>

        {config.usaRango && rangoInvalido && <p role="status" className="rounded-lg border bg-card px-4 py-3 text-sm text-muted-foreground">{rangoInvalido}</p>}
        {error && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-card px-4 py-4">
            <p className="text-sm text-destructive">{error}</p>
            <Button variant="outline" size="sm" onClick={() => setIntento((n) => n + 1)}>Reintentar</Button>
          </div>
        )}
        {cargando && <Cargando />}

        {pestana === "periodo" && rPeriodo.datos && (
          <VistaPeriodo datos={rPeriodo.datos} metrica={metrica} setMetrica={setMetrica} />
        )}
        {pestana === "productos" && rProductos.datos && <VistaProductos datos={rProductos.datos} topN={topN} />}
        {pestana === "categorias" && rCategorias.datos && <VistaCategorias datos={rCategorias.datos} />}
        {pestana === "vendedores" && rVendedores.datos && <VistaVendedores datos={rVendedores.datos} />}
        {pestana === "medios" && rMedios.datos && <VistaMedios datos={rMedios.datos} />}
        {pestana === "inventario" && rInventario.datos && <VistaInventario datos={rInventario.datos} />}
        {pestana === "compras" && rCompras.datos && <VistaCompras datos={rCompras.datos} />}
      </div>
    </div>
  );
}

function FiltroSelect({ id, etiqueta, valor, onChange, opciones, ancho = "w-48" }: {
  id: string;
  etiqueta: string;
  valor: string;
  onChange: (valor: string) => void;
  opciones: { id: string; nombre: string }[];
  ancho?: string;
}) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-xs text-muted-foreground">{etiqueta}</Label>
      <Select value={valor} onValueChange={onChange}>
        <SelectTrigger id={id} className={`${ancho} max-w-full bg-card`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {opciones.map((opcion) => <SelectItem key={opcion.id} value={opcion.id}>{opcion.nombre}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  );
}

// ─── Hojas para exportar ─────────────────────────────────────────────────────────────────

type Estados = {
  periodo: { datos: VentasPeriodoResponse | null };
  productos: { datos: ProductosReporteResponse | null };
  categorias: { datos: CategoriasReporteResponse | null };
  vendedores: { datos: VendedoresReporteResponse | null };
  medios: { datos: MediosPagoReporteResponse | null };
  inventario: { datos: InventarioReporteResponse | null };
  compras: { datos: ComprasReporteResponse | null };
};

function construirHojas(pestana: Pestana, estados: Estados, agrupacion: AgrupacionPeriodo): HojaReporte[] | null {
  switch (pestana) {
    case "periodo": {
      const d = estados.periodo.datos;
      return d && [aHoja("Ventas por período", columnasPeriodo(d.agrupacion ?? agrupacion), d.filas, totales(d.resumen), NOTA_VENTAS)];
    }
    case "productos": {
      const d = estados.productos.datos;
      return d && [aHoja("Productos", columnasProductos, d.filas, totales(d.resumen),
        [NOTA_UTILIDAD, d.resumen.costoEstimado ? NOTA_COSTO_ESTIMADO : "", d.truncado ? `Se muestran los primeros ${d.filas.length} productos.` : ""].filter(Boolean).join(" "))];
    }
    case "categorias": {
      const d = estados.categorias.datos;
      return d && [aHoja("Categorías", columnasCategorias, d.filas, totales(d.resumen), NOTA_UTILIDAD)];
    }
    case "vendedores": {
      const d = estados.vendedores.datos;
      return d && [aHoja("Vendedores", columnasVendedores, d.filas, totales(d.resumen), NOTA_VENTAS)];
    }
    case "medios": {
      const d = estados.medios.datos;
      return d && [aHoja("Medios de pago", columnasMedios, d.filas, { ...totales(d.resumen), participacionPct: d.filas.length ? 100 : null }, NOTA_MEDIOS)];
    }
    case "inventario": {
      const d = estados.inventario.datos;
      return d && [
        aHoja("Valorización por bodega", columnasBodegas, d.bodegas, totales(d.resumen), NOTA_INVENTARIO),
        aHoja(`Sin movimiento ${d.sinMovimiento.dias} días`, columnasSinMovimiento, d.sinMovimiento.filas, { cantidad: null, valor: d.sinMovimiento.valor }),
        aHoja("Bajo stock mínimo", columnasBajoMinimo, d.bajoMinimo.filas),
      ];
    }
    case "compras": {
      const d = estados.compras.datos;
      return d && [aHoja("Compras por proveedor", columnasCompras, d.filas, totales(d.resumen), NOTA_COMPRAS)];
    }
  }
}

// ─── Vistas de cada reporte ──────────────────────────────────────────────────────────────

function VistaPeriodo({ datos, metrica, setMetrica }: { datos: VentasPeriodoResponse; metrica: "total" | "cantidad"; setMetrica: (m: "total" | "cantidad") => void }) {
  const { resumen } = datos;
  const pctDescuento = resumen.bruto > 0 ? (resumen.descuentos / resumen.bruto) * 100 : 0;
  return (
    <>
      <Tiles>
        <StatTile label="Total del período" value={money(resumen.total)} sublabel={`Neto ${money(resumen.neto)} + IVA ${money(resumen.iva)}`} icon={<ChartNoAxesCombined size={17} />} tone="success" />
        <StatTile label="Ventas" value={entero.format(resumen.cantidadVentas)} sublabel={`Ticket promedio ${money(resumen.ticketPromedio)}`} icon={<Receipt size={17} />} tone="info" />
        <StatTile label="Descuentos" value={money(resumen.descuentos)} sublabel={`${pct(pctDescuento)} del bruto (${money(resumen.bruto)})`} icon={<Tags size={17} />} />
        <StatTile label="Devoluciones" value={money(resumen.devoluciones)} sublabel={`${resumen.cantidadDevoluciones} registradas · ${resumen.cortesias} cortesías`} icon={<Undo2 size={17} />} tone={resumen.devoluciones > 0 ? "warning" : "primary"} />
      </Tiles>
      <Seccion
        titulo="Evolución"
        descripcion={`${textoRango(datos.rango)} · ${AGRUPACIONES[datos.agrupacion].toLowerCase()}`}
        acciones={(
          <div role="group" aria-label="Métrica del gráfico" className="flex gap-1 rounded-lg bg-muted p-1 print:hidden">
            <Button size="sm" variant={metrica === "total" ? "default" : "ghost"} aria-pressed={metrica === "total"} onClick={() => setMetrica("total")}>Monto</Button>
            <Button size="sm" variant={metrica === "cantidad" ? "default" : "ghost"} aria-pressed={metrica === "cantidad"} onClick={() => setMetrica("cantidad")}>Cantidad</Button>
          </div>
        )}
      >
        <SalesLineChart
          key={`${datos.rango.desde}:${datos.rango.hasta}:${datos.agrupacion}`}
          data={datos.filas.map((f) => ({ fecha: f.periodo, total: Math.max(0, f.total), cantidad: f.cantidadVentas }))}
          metric={metrica}
        />
      </Seccion>
      <Seccion titulo="Detalle por período" descripcion="Total = bruto − descuentos − devoluciones. Neto = total sin IVA.">
        <Nota>{NOTA_VENTAS}</Nota>
        <TablaReporte etiqueta="Ventas por período" columnas={columnasPeriodo(datos.agrupacion)} filas={datos.filas} claveFila={(f) => f.periodo} total={totales(datos.resumen)} />
      </Seccion>
    </>
  );
}

function TilesUtilidad({ resumen }: { resumen: ProductosReporteResponse["resumen"] | CategoriasReporteResponse["resumen"] }) {
  return (
    <Tiles>
      <StatTile label="Venta (con IVA)" value={money(resumen.ventaTotal)} sublabel={`${entero.format(resumen.unidades)} unidades netas`} icon={<ShoppingBag size={17} />} tone="info" />
      <StatTile label="Venta neta (sin IVA)" value={money(resumen.ventaNeta)} sublabel={`IVA ${money(resumen.iva)}`} icon={<Receipt size={17} />} />
      <StatTile label="Costo de lo vendido" value={money(resumen.costo)} sublabel={resumen.costoEstimado ? "Incluye costos estimados" : "Costo registrado al vender"} icon={<Banknote size={17} />} tone={resumen.costoEstimado ? "warning" : "primary"} />
      <StatTile label="Utilidad" value={money(resumen.utilidad)} sublabel={`Margen ${pct(resumen.margenPct)}`} icon={<TrendingUp size={17} />} tone={resumen.utilidad >= 0 ? "success" : "warning"} />
    </Tiles>
  );
}

function VistaProductos({ datos, topN }: { datos: ProductosReporteResponse; topN: number }) {
  const valorGrafico = (f: ReporteProducto) => datos.orden === "utilidad" ? f.utilidad : datos.orden === "unidades" ? f.unidades : datos.orden === "margen" ? f.margenPct : f.ventaTotal;
  const formato = datos.orden === "unidades" ? (n: number) => `${entero.format(n)} u.` : datos.orden === "margen" ? pct : money;
  return (
    <>
      <TilesUtilidad resumen={datos.resumen} />
      <Seccion titulo={`Top ${topN}: ${ORDENES[datos.orden].toLowerCase()}`} descripcion={`${textoRango(datos.rango)} · ${datos.resumen.productos} productos con movimiento`}>
        <MagnitudeBarChart
          items={datos.filas.slice(0, topN).map((f) => ({
            key: f.productoId, label: f.nombre, value: valorGrafico(f),
            sublabel: `${entero.format(f.unidades)} u. · venta ${money(f.ventaTotal)} · utilidad ${money(f.utilidad)} (${pct(f.margenPct)})`,
          }))}
          formatValue={formato}
          emptyLabel="No hay ventas de productos en este período."
        />
      </Seccion>
      <Seccion titulo="Todos los productos" descripcion={datos.truncado ? `Se muestran los primeros ${datos.filas.length} productos; los totales consideran todos.` : "Haz clic en un encabezado para ordenar."}>
        <Nota>{NOTA_UTILIDAD}</Nota>
        {datos.resumen.costoEstimado && <Nota tono="warning">{NOTA_COSTO_ESTIMADO}</Nota>}
        <TablaReporte etiqueta="Ventas y utilidad por producto" columnas={columnasProductos} filas={datos.filas} claveFila={(f) => f.productoId} total={totales(datos.resumen)} />
      </Seccion>
    </>
  );
}

function VistaCategorias({ datos }: { datos: CategoriasReporteResponse }) {
  return (
    <>
      <TilesUtilidad resumen={datos.resumen} />
      <div className="grid gap-3 xl:grid-cols-2 print:grid-cols-1">
        <Seccion titulo="Venta por categoría" descripcion="Monto con IVA, descontadas las devoluciones.">
          <MagnitudeBarChart
            items={datos.filas.map((f) => ({ key: f.categoriaId ?? "sin", label: f.categoria, value: f.ventaTotal, sublabel: `${entero.format(f.unidades)} u. · ${f.productos} productos` }))}
            formatValue={money}
          />
        </Seccion>
        <Seccion titulo="Utilidad por categoría" descripcion="Venta neta sin IVA menos costo.">
          <MagnitudeBarChart
            items={[...datos.filas].sort((a, b) => b.utilidad - a.utilidad).map((f) => ({ key: f.categoriaId ?? "sin", label: f.categoria, value: f.utilidad, sublabel: `Margen ${pct(f.margenPct)}` }))}
            formatValue={money}
          />
        </Seccion>
      </div>
      <Seccion titulo="Detalle por categoría">
        <Nota>{NOTA_UTILIDAD}</Nota>
        {datos.resumen.costoEstimado && <Nota tono="warning">{NOTA_COSTO_ESTIMADO}</Nota>}
        <TablaReporte etiqueta="Ventas por categoría" columnas={columnasCategorias} filas={datos.filas} claveFila={(f) => f.categoriaId ?? "sin-categoria"} total={totales(datos.resumen)} />
      </Seccion>
    </>
  );
}

function VistaVendedores({ datos }: { datos: VendedoresReporteResponse }) {
  const { resumen } = datos;
  return (
    <>
      <Tiles>
        <StatTile label="Total neto" value={money(resumen.neto)} sublabel={`${datos.filas.length} vendedores`} icon={<ChartNoAxesCombined size={17} />} tone="success" />
        <StatTile label="Ventas" value={entero.format(resumen.cantidadVentas)} sublabel={`Ticket promedio ${money(resumen.ticketPromedio)}`} icon={<Receipt size={17} />} tone="info" />
        <StatTile label="Descuentos otorgados" value={money(resumen.descuentos)} icon={<Tags size={17} />} />
        <StatTile label="Devoluciones" value={money(resumen.devoluciones)} sublabel={`${resumen.cortesias} cortesías`} icon={<RotateCcw size={17} />} tone={resumen.devoluciones > 0 ? "warning" : "primary"} />
      </Tiles>
      <Seccion titulo="Total neto por vendedor" descripcion={textoRango(datos.rango)}>
        <MagnitudeBarChart
          items={datos.filas.map((f) => ({ key: f.usuarioId ?? "sin-usuario", label: f.nombre, value: f.neto, sublabel: `${f.cantidadVentas} ventas · ticket ${money(f.ticketPromedio)}` }))}
          formatValue={money}
          emptyLabel="No hay ventas en este período."
        />
      </Seccion>
      <Seccion titulo="Detalle por vendedor" descripcion="Las devoluciones se asignan a quien realizó la venta original.">
        <TablaReporte etiqueta="Ventas por vendedor" columnas={columnasVendedores} filas={datos.filas} claveFila={(f) => f.usuarioId ?? "sin-usuario"} total={totales(datos.resumen)} />
      </Seccion>
    </>
  );
}

function VistaMedios({ datos }: { datos: MediosPagoReporteResponse }) {
  const { resumen } = datos;
  return (
    <>
      <Tiles>
        <StatTile label="Cobrado" value={money(resumen.cobrado)} sublabel={`${entero.format(resumen.operaciones)} cobros`} icon={<Wallet size={17} />} tone="info" />
        <StatTile label="Reembolsado" value={money(resumen.reembolsado)} icon={<Undo2 size={17} />} tone={resumen.reembolsado > 0 ? "warning" : "primary"} />
        <StatTile label="Neto recaudado" value={money(resumen.neto)} icon={<Banknote size={17} />} tone="success" />
        <StatTile label="Ventas a crédito" value={money(datos.ventasCredito.total)} sublabel={`${datos.ventasCredito.cantidad} ventas por cobrar en el período`} icon={<Receipt size={17} />} />
      </Tiles>
      <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] print:grid-cols-1">
        <Seccion titulo="Participación por medio" descripcion="Sobre el neto recaudado.">
          <PaymentMixChart payments={datos.filas.map((f) => ({ metodoPago: f.metodoPago, total: f.neto }))} />
        </Seccion>
        <Seccion titulo="Detalle por medio de pago">
          <Nota>{NOTA_MEDIOS}</Nota>
          <TablaReporte etiqueta="Ventas por medio de pago" columnas={columnasMedios} filas={datos.filas} claveFila={(f) => f.metodoPago}
            total={{ ...totales(resumen), participacionPct: datos.filas.length ? 100 : null }} />
        </Seccion>
      </div>
    </>
  );
}

function VistaInventario({ datos }: { datos: InventarioReporteResponse }) {
  const { resumen, sinMovimiento, bajoMinimo } = datos;
  return (
    <>
      <Tiles>
        <StatTile label="Valor del inventario" value={money(resumen.valor)} sublabel={`${entero.format(resumen.unidades)} unidades en ${datos.bodegas.length} bodegas`} icon={<Warehouse size={17} />} tone="info" />
        <StatTile label="Productos con stock" value={entero.format(resumen.productos)} sublabel={resumen.sinCosto ? `${resumen.sinCosto} sin costo registrado` : "Todos con costo"} icon={<Package size={17} />} tone={resumen.sinCosto ? "warning" : "primary"} />
        <StatTile label={`Sin movimiento (${sinMovimiento.dias} días)`} value={money(sinMovimiento.valor)} sublabel={`${entero.format(sinMovimiento.total)} productos inmovilizados`} icon={<Boxes size={17} />} tone={sinMovimiento.total ? "warning" : "success"} />
        <StatTile label="Bajo stock mínimo" value={entero.format(bajoMinimo.total)} sublabel="En el mínimo o por debajo" icon={<AlertTriangle size={17} />} tone={bajoMinimo.total ? "warning" : "success"} />
      </Tiles>
      <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)] print:grid-cols-1">
        <Seccion titulo="Valor por bodega" descripcion={`Generado el ${fechaHora.format(new Date(datos.generadoEn))}`}>
          <MagnitudeBarChart
            items={datos.bodegas.map((b) => ({ key: b.bodegaId, label: b.nombre, value: b.valor, sublabel: `${entero.format(b.unidades)} unidades · ${b.productos} productos` }))}
            formatValue={money}
          />
        </Seccion>
        <Seccion titulo="Valorización por bodega">
          <Nota>{NOTA_INVENTARIO}</Nota>
          <TablaReporte etiqueta="Valorización por bodega" columnas={columnasBodegas} filas={datos.bodegas} claveFila={(f) => f.bodegaId} total={totales(resumen)} />
        </Seccion>
      </div>
      <Seccion
        titulo={`Productos sin movimiento en ${sinMovimiento.dias} días`}
        descripcion={sinMovimiento.truncado ? `Se muestran ${sinMovimiento.filas.length} de ${sinMovimiento.total}, los de mayor valor.` : "Con stock y sin entradas, salidas ni ventas en el plazo."}
      >
        <TablaReporte etiqueta="Productos sin movimiento" columnas={columnasSinMovimiento} filas={sinMovimiento.filas} claveFila={(f) => `${f.bodegaId}:${f.productoId}`}
          total={{ valor: sinMovimiento.valor }} vacio="Todos los productos con stock tuvieron movimiento en el plazo." />
      </Seccion>
      <Seccion
        titulo="Productos bajo stock mínimo"
        descripcion={bajoMinimo.truncado ? `Se muestran ${bajoMinimo.filas.length} de ${bajoMinimo.total}.` : "Productos activos en bodegas activas con mínimo configurado."}
      >
        <TablaReporte etiqueta="Productos bajo stock mínimo" columnas={columnasBajoMinimo} filas={bajoMinimo.filas} claveFila={(f) => `${f.bodegaId}:${f.productoId}`}
          vacio="Ningún producto está en su mínimo o por debajo." />
      </Seccion>
    </>
  );
}

function VistaCompras({ datos }: { datos: ComprasReporteResponse }) {
  const { resumen } = datos;
  return (
    <>
      <Tiles>
        <StatTile label="Monto ordenado" value={money(resumen.ordenado)} sublabel={`${resumen.ordenes} órdenes · ${resumen.anuladas} anuladas`} icon={<FileText size={17} />} tone="info" />
        <StatTile label="Recibido" value={money(resumen.recibido)} sublabel={`${resumen.recepciones} recepciones · ${entero.format(resumen.unidadesRecibidas)} u.`} icon={<Truck size={17} />} />
        <StatTile label="Devuelto a proveedores" value={money(resumen.devuelto)} sublabel={`${resumen.devoluciones} devoluciones · ${entero.format(resumen.unidadesDevueltas)} u.`} icon={<Undo2 size={17} />} tone={resumen.devuelto > 0 ? "warning" : "primary"} />
        <StatTile label="Compra neta" value={money(resumen.neto)} sublabel="Recibido − devuelto" icon={<Banknote size={17} />} tone="success" />
      </Tiles>
      <Seccion titulo="Compra neta por proveedor" descripcion={textoRango(datos.rango)}>
        <MagnitudeBarChart
          items={datos.filas.filter((f) => f.neto !== 0).map((f) => ({ key: f.proveedorId, label: f.nombre, value: f.neto, sublabel: `${f.recepciones} recepciones · ordenado ${money(f.ordenado)}` }))}
          formatValue={money}
          emptyLabel="No hay recepciones en este período."
        />
      </Seccion>
      <Seccion titulo="Detalle por proveedor">
        <Nota>{NOTA_COMPRAS}</Nota>
        <TablaReporte etiqueta="Compras por proveedor" columnas={columnasCompras} filas={datos.filas} claveFila={(f) => f.proveedorId} total={totales(resumen)} />
      </Seccion>
    </>
  );
}
