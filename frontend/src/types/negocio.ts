export const DOCUMENTOS_VENTA = {
  interno: "Comprobante interno",
  boleta: "Boleta electrónica",
  factura: "Factura electrónica",
} as const;
export type DocumentoVenta = keyof typeof DOCUMENTOS_VENTA;
/** Documentos que se pueden dejar por defecto en Caja (la factura siempre se elige a mano). */
export type DocumentoVentaDefecto = Exclude<DocumentoVenta, "factura">;

/** Nombre legible del documento de venta; si el tipo no se conoce, cae en el comprobante interno. */
export const nombreDocumento = (tipo: DocumentoVenta | null | undefined) =>
  DOCUMENTOS_VENTA[tipo ?? "interno"] ?? DOCUMENTOS_VENTA.interno;

/** Los documentos internos no tienen validez tributaria y así se indica al imprimirlos. */
export const esDocumentoInterno = (tipo: DocumentoVenta | null | undefined) => (tipo ?? "interno") === "interno";

export interface Negocio {
  nombre: string;
  rut: string | null;
  giro: string | null;
  direccion: string | null;
  telefono: string | null;
  email: string | null;
  mensajeTicket: string | null;
  venderSinStock: boolean;
  agruparProductosCaja: boolean;
  documentoVentaDefecto: DocumentoVentaDefecto;
  descuentoMaximoCaja: number;
}

export type NegocioInput = Partial<Negocio> & { nombre: string };

export interface EstadoSetup {
  necesitaConfiguracion: boolean;
  requiereClave: boolean;
  nombreNegocio: string;
}

export interface SetupInput {
  clave?: string;
  negocio: NegocioInput;
  admin: { nombre: string; email: string; password: string };
}
