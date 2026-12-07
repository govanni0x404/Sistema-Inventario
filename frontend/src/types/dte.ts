// Facturación electrónica (SII). Tipos según backend/src/lib/dte/API-INTEGRACION.md.
// Todos los montos son pesos enteros con IVA incluido (igual que en Caja).

export type TipoDte = 33 | 39 | 52 | 56 | 61;
export type EstadoDocumento = "generado" | "enviado" | "aceptado" | "reparos" | "rechazado" | "error" | "prueba" | "reemplazado";
export type AmbienteDte = "certificacion" | "produccion" | "prueba";
export type TipoDocumentoDte = "boleta" | "factura" | "guia" | "nota_debito" | "nota_credito";

export const TIPOS_DTE: Record<TipoDte, { nombre: string; corto: string }> = {
  33: { nombre: "Factura electrónica", corto: "Factura" },
  39: { nombre: "Boleta electrónica", corto: "Boleta" },
  52: { nombre: "Guía de despacho electrónica", corto: "Guía" },
  56: { nombre: "Nota de débito electrónica", corto: "N. débito" },
  61: { nombre: "Nota de crédito electrónica", corto: "N. crédito" },
};
export const LISTA_TIPOS_DTE = [33, 39, 52, 56, 61] as const satisfies readonly TipoDte[];

export const ESTADOS_DOCUMENTO: Record<EstadoDocumento, { label: string; ayuda: string }> = {
  prueba: { label: "Prueba", ayuda: "Emitido en modo prueba: sin validez tributaria y nunca se envía al SII." },
  generado: { label: "Generado", ayuda: "Firmado y pendiente de envío al SII (se envía automáticamente)." },
  enviado: { label: "Enviado", ayuda: "El SII recibió el documento y entregó un número de seguimiento (track ID)." },
  aceptado: { label: "Aceptado", ayuda: "El SII aceptó el documento." },
  reparos: { label: "Con reparos", ayuda: "El SII lo aceptó con observaciones." },
  rechazado: { label: "Rechazado", ayuda: "El SII rechazó el documento." },
  error: { label: "Error", ayuda: "No se pudo enviar o no cumplió el esquema del SII." },
  reemplazado: { label: "Reemplazado", ayuda: "Fue rechazado o tuvo error y se reemitió con otro folio." },
};
export const LISTA_ESTADOS = ["prueba", "generado", "enviado", "aceptado", "reparos", "rechazado", "error", "reemplazado"] as const satisfies readonly EstadoDocumento[];

export const AMBIENTES: Record<AmbienteDte, string> = {
  certificacion: "Certificación (pruebas del SII)",
  produccion: "Producción (documentos reales)",
  prueba: "Modo prueba",
};

export type DocumentoResumen = {
  id: string;
  tipoDte: TipoDte;
  tipo: TipoDocumentoDte;
  nombreTipo: string;
  folio: number;
  estado: EstadoDocumento;
  esPrueba: boolean;
  ambiente: AmbienteDte;
  fechaEmision: string;
  montoTotal: number;
  glosaSii: string | null;
  ted?: string;
};

export type DisponibilidadTipo = { disponible: boolean; motivo: string | null; folios: number };
export type Disponibilidad = {
  modoPrueba: boolean;
  ambiente: AmbienteDte | null;
  boleta: DisponibilidadTipo;
  factura: DisponibilidadTipo;
};

export type CertificadoInfo = {
  cargado: boolean;
  titular: string | null;
  rut: string | null;
  validoHasta: string | null;
  huella: string | null;
  vencido: boolean;
  diasRestantes: number | null;
};

export type EmisorSinConfigurar = {
  configurado: false;
  sugerido: { rut: string | null; razonSocial: string | null; giro: string | null; direccion: string | null };
  modoPrueba: false;
  habilitado: false;
  ambiente: "certificacion";
  faltantes: string[];
  disponibilidad: Disponibilidad;
};

export type EmisorConfigurado = {
  configurado: true;
  rut: string;
  razonSocial: string;
  giro: string;
  actecos: number[];
  direccion: string;
  comuna: string;
  ciudad: string | null;
  codigoSucursal: number | null;
  fechaResolucion: string | null;
  numeroResolucion: number;
  ambiente: "certificacion" | "produccion";
  rutEnvia: string | null;
  certificadoTitular: string | null;
  certificadoRut: string | null;
  certificadoValidoHasta: string | null;
  certificadoHuella: string | null;
  modoPrueba: boolean;
  habilitado: boolean;
  actualizadoEn: string;
  certificado: CertificadoInfo;
  certificadoPruebaCargado: boolean;
  faltantes: string[];
  disponibilidad: Disponibilidad;
};

export type EmisorRespuesta = EmisorSinConfigurar | EmisorConfigurado;

export type EmisorInput = {
  rut: string;
  razonSocial: string;
  giro: string;
  actecos: number[];
  direccion: string;
  comuna: string;
  ciudad?: string | null;
  codigoSucursal?: number | null;
  fechaResolucion?: string | null;
  numeroResolucion?: number;
  ambiente?: "certificacion" | "produccion";
  habilitado?: boolean;
};

export type Caf = {
  id: string;
  tipoDte: TipoDte;
  nombreTipo: string;
  folioDesde: number;
  folioHasta: number;
  siguienteFolio: number;
  disponibles: number;
  usados: number;
  fechaAutorizacion: string;
  venceEn: string | null;
  ambiente: AmbienteDte;
  esPrueba: boolean;
  activo: boolean;
  creadoPor: string | null;
  creadoEn: string;
};

export type AlertaFolio = "sin_folios" | "caf_vencido" | "pocos_folios" | "por_vencer";
export const ALERTAS_FOLIO: Record<AlertaFolio, string> = {
  sin_folios: "Sin folios",
  caf_vencido: "CAF vencido",
  pocos_folios: "Quedan pocos folios",
  por_vencer: "Vence pronto",
};

export type ResumenFolios = {
  ambiente: string;
  modoPrueba: boolean;
  tipos: Array<{
    tipoDte: TipoDte;
    nombre: string;
    disponibles: number;
    proximoFolio: number | null;
    cafsActivos: number;
    venceEn: string | null;
    alertas: AlertaFolio[];
  }>;
};

export type DocumentoListado = DocumentoResumen & {
  receptor: { rut: string; razonSocial: string };
  montoNeto: number;
  montoExento: number;
  iva: number;
  ventaId: string | null;
  devolucionId: string | null;
  documentoReferenciaId: string | null;
  reemplazaAId: string | null;
  reemplazadoPorId: string | null;
  intentos: number;
  envio: { id: string; trackId: string | null; estado: string } | null;
  emitidoPor: string | null;
  creadoEn: string;
};

export type LineaDte = {
  numero: number;
  nombre: string;
  descripcion: string | null;
  codigo: { tipo: string; valor: string } | null;
  unidad: string | null;
  cantidad: string;
  precio: string | null;
  descuentoPct: string | null;
  descuentoMonto: number | null;
  recargoPct: string | null;
  recargoMonto: number | null;
  exento: boolean;
  montoItem: number;
};

export type IndTraslado = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
export type TipoDespacho = 1 | 2 | 3;

export type Traslado = {
  indicador: IndTraslado;
  tipoDespacho?: TipoDespacho;
  patente?: string;
  rutTransportista?: string;
  chofer?: { rut: string; nombre: string };
  direccionDestino?: string;
  comunaDestino?: string;
  ciudadDestino?: string;
};

export const IND_TRASLADO: Record<IndTraslado, string> = {
  1: "Operación constituye venta",
  2: "Ventas por efectuar",
  3: "Consignaciones",
  4: "Entrega gratuita",
  5: "Traslado interno",
  6: "Otros traslados no venta",
  7: "Guía de devolución",
  8: "Traslado para exportación (no venta)",
  9: "Venta para exportación",
};

export const TIPOS_DESPACHO: Record<TipoDespacho, string> = {
  1: "Por cuenta del receptor",
  2: "Del emisor a instalaciones del cliente",
  3: "Del emisor a otras instalaciones",
};

export type ReferenciaDte = {
  tipoDocumento: number;
  nombreTipo: string | null;
  folio: number | string;
  fecha: string;
  codigo?: 1 | 2 | 3;
  razon?: string;
};

export const COD_REF: Record<1 | 2 | 3, string> = {
  1: "Anula el documento",
  2: "Corrige texto",
  3: "Corrige montos",
};

export type DocumentoDetalle = Omit<DocumentoListado, "receptor"> & {
  receptor: { rut: string; razonSocial: string; giro: string | null; direccion: string | null; comuna: string | null; ciudad: string | null };
  lineas: LineaDte[];
  descuentosGlobales: Array<{ numero: number; movimiento: "D" | "R"; glosa: string | null; tipoValor: "%" | "$"; valor: string; exento: boolean; monto: number }>;
  montosBrutos: boolean;
  formaPago: 1 | 2 | null;
  referencias: ReferenciaDte[];
  traslado: Traslado | null;
  ted: string;
  documentoReferencia: DocumentoResumen | null;
  documentosRelacionados: DocumentoResumen[];
  reemplazaA: DocumentoResumen | null;
  reemplazadoPor: DocumentoResumen | null;
};

export type Paginado<T> = { total: number; pagina: number; porPagina: number; filas: T[] };

export type FiltrosDocumentos = {
  tipo?: TipoDte;
  estado?: EstadoDocumento;
  desde?: string;
  hasta?: string;
  folio?: number;
  esPrueba?: boolean;
  pagina?: number;
  porPagina?: number;
};

export type EstadoEnvio = "enviado" | "recibido" | "pendiente" | "aceptado" | "reparos" | "rechazado" | "error";
export const ESTADOS_ENVIO: Record<EstadoEnvio, string> = {
  enviado: "Enviado",
  recibido: "Recibido",
  pendiente: "Pendiente",
  aceptado: "Aceptado",
  reparos: "Con reparos",
  rechazado: "Rechazado",
  error: "Error",
};

export type EnvioSii = {
  id: string;
  tipo: "dte" | "boleta";
  ambiente: string;
  trackId: string | null;
  estado: EstadoEnvio;
  glosa: string | null;
  intentosConsulta: number;
  proximaConsulta: string | null;
  creadoEn: string;
  actualizadoEn: string;
  documentos: DocumentoResumen[];
};

export type ImpresionDte = {
  documento: { id: string; tipoDte: TipoDte; nombreTipo: string; folio: number; fechaEmision: string; estado: EstadoDocumento; esPrueba: boolean; ambiente: string };
  emisor: { rut: string; razonSocial: string; giro: string; actecos: number[]; direccion: string; comuna: string; ciudad: string | null; sucursalSii: number | null } | null;
  receptor: { rut: string; razonSocial: string; giro: string | null; direccion: string | null; comuna: string | null; ciudad: string | null };
  lineas: Array<{ numero: number; codigo: string | null; nombre: string; descripcion: string | null; cantidad: number; unidad: string | null; precio: number | null; descuentoMonto: number | null; recargoMonto: number | null; exento: boolean; montoItem: number }>;
  descuentosGlobales: Array<{ glosa: string | null; tipo: "descuento" | "recargo"; monto: number; exento: boolean }>;
  totales: { neto: number; exento: number; iva: number; tasaIva: number | null; total: number; montosBrutos: boolean };
  formaPago: { codigo: number; glosa: string } | null;
  referencias: Array<{ tipoDocumento: number; nombreTipo: string; folio: number | string; fecha: string; codigo: number | null; razon: string | null }>;
  traslado: (Traslado & { glosaIndicador: string | null }) | null;
  timbre: {
    ted: string;
    tedBase64: string;
    pdf417: { eclevel: number; compactacion: string; columnasSugeridas: number; xDimMinMils: number; relacionFila: number; zonaSilencioPulgadas: number };
    leyenda: string;
    resolucion: string | null;
    verificacion: string;
  };
  leyendaPrueba: string | null;
};

export type ItemDteInput = {
  productoId?: string;
  nombre?: string;
  codigo?: string;
  cantidad: number;
  precio?: number;
  exento?: boolean;
};

export type GuiaInput = {
  clienteId?: string;
  receptor?: { rut: string; razonSocial: string; giro?: string; direccion: string; comuna: string; ciudad?: string };
  indTraslado: IndTraslado;
  tipoDespacho?: TipoDespacho;
  items: ItemDteInput[];
  transporte?: {
    patente?: string; rutTransportista?: string; rutChofer?: string; nombreChofer?: string;
    direccionDestino?: string; comunaDestino?: string; ciudadDestino?: string;
  };
};

export type NotaInput = {
  tipoDte: 61 | 56;
  documentoId: string;
  codRef: 1 | 2 | 3;
  razon: string;
  items?: Omit<ItemDteInput, "codigo">[];
};

export type EnvioDocumentoRespuesta = { enviado: boolean; envioId?: string; trackId?: string; error?: string; documentos: number; documento: DocumentoListado };
export type ConsultaEnvioRespuesta = { envioId: string; trackId: string | null; estado: string; codigoSii: string | null; glosa: string | null; envio: EnvioSii };
export type EnviarPendientesRespuesta = {
  omitido: string | null;
  envios: Array<{ enviado: boolean; envioId?: string; trackId?: string; error?: string; documentos: number }>;
};
