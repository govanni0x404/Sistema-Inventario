import { api } from "./client";
import type {
  Caf, ConsultaEnvioRespuesta, Disponibilidad, DocumentoDetalle, DocumentoListado, EmisorInput, EmisorRespuesta,
  EnviarPendientesRespuesta, EnvioDocumentoRespuesta, EnvioSii, FiltrosDocumentos, GuiaInput, ImpresionDte, NotaInput,
  Paginado, ResumenFolios,
} from "../types/dte";

function query(params: Record<string, string | number | boolean | undefined | null>) {
  const qs = new URLSearchParams();
  for (const [clave, valor] of Object.entries(params)) {
    if (valor !== undefined && valor !== null && valor !== "") qs.set(clave, String(valor));
  }
  const texto = qs.toString();
  return texto ? `?${texto}` : "";
}

// Facturación electrónica (SII). Contrato: backend/src/lib/dte/API-INTEGRACION.md.
export const dteApi = {
  estado: () => api.get<Disponibilidad>("/dte/estado"),

  emisor: () => api.get<EmisorRespuesta>("/dte/emisor"),
  guardarEmisor: (data: EmisorInput) => api.put<EmisorRespuesta>("/dte/emisor", data),
  cargarCertificado: (archivo: string, password: string) => api.post<EmisorRespuesta>("/dte/certificado", { archivo, password }),
  eliminarCertificado: () => api.delete<EmisorRespuesta>("/dte/certificado"),

  cafs: (params?: { tipo?: number; ambiente?: string }) => api.get<Caf[]>(`/dte/cafs${query(params ?? {})}`),
  cargarCaf: (xml: string) => api.post<Caf>("/dte/cafs", { xml }),
  eliminarCaf: (id: string) => api.delete<{ eliminado: boolean; desactivado: boolean }>(`/dte/cafs/${id}`),
  folios: () => api.get<ResumenFolios>("/dte/folios"),

  activarModoPrueba: () => api.post<EmisorRespuesta>("/dte/modo-prueba/activar", {}),
  desactivarModoPrueba: () => api.post<EmisorRespuesta>("/dte/modo-prueba/desactivar", {}),

  documentos: (filtros: FiltrosDocumentos) => api.get<Paginado<DocumentoListado>>(`/dte/documentos${query(filtros)}`),
  documento: (id: string) => api.get<DocumentoDetalle>(`/dte/documentos/${id}`),
  xml: (id: string, signal: AbortSignal) => api.getBlob(`/dte/documentos/${id}/xml`, signal),
  impresion: (id: string) => api.get<ImpresionDte>(`/dte/documentos/${id}/impresion`),
  reemitir: (id: string) => api.post<DocumentoDetalle>(`/dte/documentos/${id}/reemitir`, {}),
  enviar: (id: string) => api.post<EnvioDocumentoRespuesta>(`/dte/documentos/${id}/enviar`, {}),

  crearGuia: (data: GuiaInput) => api.post<DocumentoDetalle>("/dte/guias", data),
  crearNota: (data: NotaInput) => api.post<DocumentoDetalle>("/dte/notas", data),

  envios: (params: { estado?: string; pagina?: number; porPagina?: number }) => api.get<Paginado<EnvioSii>>(`/dte/envios${query(params)}`),
  consultarEnvio: (id: string) => api.post<ConsultaEnvioRespuesta>(`/dte/envios/${id}/consultar`, {}),
  enviarPendientes: () => api.post<EnviarPendientesRespuesta>("/dte/envios/pendientes", {}),
};
