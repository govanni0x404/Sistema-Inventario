// Construcción del XML de un DTE (33, 39, 41, 52, 56, 61) con su timbre (TED) y firma XMLDSig.
// El DTE se genera SIN espacio de nombres (<DTE version="1.0">), igual que el ejemplo oficial
// del SII, y se firma aislado; el namespace lo aporta el sobre EnvioDTE/EnvioBOLETA.
const { ErrorDte } = require("./errores");
const {
  TIPOS_BOLETA, TIPOS_SOPORTADOS, LARGOS, RUT_CONSUMIDOR_FINAL, COD_REF, IND_TRASLADO, TASA_IVA,
} = require("./constantes");
const { el, sanearTexto, fechaChile, fechaHoraChile } = require("./xml");
const { normalizarRut } = require("./rut");
const { parseCaf, validarCafParaFolio } = require("./caf");
const { calcularTotales } = require("./totales");
const { construirTed } = require("./timbre");
const { firmarXml } = require("./firma");

const RAZON_SOCIAL_CONSUMIDOR_FINAL = "CONSUMIDOR FINAL";

function t(valor, maximo) {
  return sanearTexto(valor, maximo);
}

function obligatorio(valor, mensaje) {
  if (valor === undefined || valor === null || String(valor).trim() === "") {
    throw new ErrorDte(mensaje, { codigo: "DATOS_INCOMPLETOS" });
  }
  return valor;
}

function idDocumento(tipo, folio) {
  return `F${folio}T${tipo}`;
}

function construirIdDoc({ tipo, folio, fecha, esBoleta, calculo, formaPago, fechaVencimiento, terminoPago, traslado, indicadorServicio }) {
  if (esBoleta) {
    return el("IdDoc", [
      el("TipoDTE", tipo),
      el("Folio", folio),
      el("FchEmis", fecha),
      el("IndServicio", indicadorServicio ?? 3),
      tipo === 39 && !calculo.montosBrutos ? el("IndMntNeto", 2) : "",
      el("FchVenc", fechaVencimiento ? fechaChile(fechaVencimiento) : null),
    ]);
  }
  let fmaPago = formaPago ?? null;
  if (tipo === 33 && !fmaPago) fmaPago = 1; // Obligatorio en facturas desde 2017 (1 = contado).
  return el("IdDoc", [
    el("TipoDTE", tipo),
    el("Folio", folio),
    el("FchEmis", fecha),
    tipo === 52 ? el("TipoDespacho", traslado?.tipoDespacho) : "",
    tipo === 52 ? el("IndTraslado", traslado?.indicador) : "",
    calculo.montosBrutos ? el("MntBruto", 1) : "",
    tipo === 52 ? "" : el("FmaPago", fmaPago),
    el("TermPagoGlosa", t(terminoPago, LARGOS.TermPagoGlosa)),
    el("FchVenc", fechaVencimiento ? fechaChile(fechaVencimiento) : null),
  ]);
}

function construirEmisor(emisor, esBoleta) {
  const rut = normalizarRut(obligatorio(emisor?.rut, "Falta el RUT del emisor"), "RUT del emisor");
  const razonSocial = t(obligatorio(emisor.razonSocial, "Falta la razón social del emisor"), LARGOS.RznSoc);
  const giro = t(emisor.giro, LARGOS.GiroEmis);
  if (esBoleta) {
    return el("Emisor", [
      el("RUTEmisor", rut),
      el("RznSocEmisor", razonSocial),
      el("GiroEmisor", giro),
      el("CdgSIISucur", emisor.codigoSucursalSii),
      el("DirOrigen", t(emisor.direccion, LARGOS.DirOrigen)),
      el("CmnaOrigen", t(emisor.comuna, LARGOS.CmnaOrigen)),
      el("CiudadOrigen", t(emisor.ciudad, LARGOS.CiudadOrigen)),
    ]);
  }
  obligatorio(giro, "Falta el giro del emisor");
  const actecos = [].concat(emisor.acteco ?? []).filter((a) => a !== null && a !== "");
  if (!actecos.length) throw new ErrorDte("Falta el código de actividad económica (Acteco) del emisor", { codigo: "DATOS_INCOMPLETOS" });
  if (actecos.length > 4) throw new ErrorDte("Máximo 4 códigos de actividad económica", { codigo: "DATOS_INCOMPLETOS" });
  obligatorio(emisor.direccion, "Falta la dirección del emisor");
  obligatorio(emisor.comuna, "Falta la comuna del emisor");
  const telefonos = [].concat(emisor.telefono ?? []).slice(0, 2);
  return el("Emisor", [
    el("RUTEmisor", rut),
    el("RznSoc", razonSocial),
    el("GiroEmis", giro),
    ...telefonos.map((f) => el("Telefono", t(f, LARGOS.Telefono))),
    el("CorreoEmisor", t(emisor.correo, LARGOS.CorreoEmisor)),
    ...actecos.map((a) => el("Acteco", Number(a))),
    el("Sucursal", t(emisor.sucursal, LARGOS.Sucursal)),
    el("CdgSIISucur", emisor.codigoSucursalSii),
    el("DirOrigen", t(emisor.direccion, LARGOS.DirOrigen)),
    el("CmnaOrigen", t(emisor.comuna, LARGOS.CmnaOrigen)),
    el("CiudadOrigen", t(emisor.ciudad, LARGOS.CiudadOrigen)),
    el("CdgVendedor", t(emisor.codigoVendedor, LARGOS.CdgVendedor)),
  ]);
}

function construirReceptor(receptor, esBoleta) {
  if (esBoleta) {
    return el("Receptor", [
      el("RUTRecep", receptor.rut),
      el("CdgIntRecep", t(receptor.codigoInterno, LARGOS.CdgIntRecep)),
      el("RznSocRecep", t(receptor.razonSocial, LARGOS.RznSocRecep)),
      el("Contacto", t(receptor.contacto, LARGOS.Contacto)),
      el("CorreoRecep", t(receptor.correo, LARGOS.CorreoRecep)),
      el("DirRecep", t(receptor.direccion, LARGOS.DirRecep)),
      el("CmnaRecep", t(receptor.comuna, LARGOS.CmnaRecep)),
      el("CiudadRecep", t(receptor.ciudad, LARGOS.CiudadRecep)),
    ]);
  }
  return el("Receptor", [
    el("RUTRecep", receptor.rut),
    el("CdgIntRecep", t(receptor.codigoInterno, LARGOS.CdgIntRecep)),
    el("RznSocRecep", t(receptor.razonSocial, LARGOS.RznSocRecep)),
    el("GiroRecep", t(receptor.giro, LARGOS.GiroRecep)),
    el("Contacto", t(receptor.contacto, LARGOS.Contacto)),
    el("CorreoRecep", t(receptor.correo, LARGOS.CorreoRecep)),
    el("DirRecep", t(receptor.direccion, LARGOS.DirRecep)),
    el("CmnaRecep", t(receptor.comuna, LARGOS.CmnaRecep)),
    el("CiudadRecep", t(receptor.ciudad, LARGOS.CiudadRecep)),
  ]);
}

function construirTransporte(traslado) {
  if (!traslado) return "";
  const chofer = traslado.chofer && traslado.chofer.rut
    ? el("Chofer", [
      el("RUTChofer", normalizarRut(traslado.chofer.rut, "RUT del chofer")),
      el("NombreChofer", t(obligatorio(traslado.chofer.nombre, "Falta el nombre del chofer"), LARGOS.NombreChofer)),
    ])
    : "";
  return el("Transporte", [
    el("Patente", t(traslado.patente, LARGOS.Patente)),
    el("RUTTrans", traslado.rutTransportista ? normalizarRut(traslado.rutTransportista, "RUT del transportista") : null),
    chofer,
    el("DirDest", t(traslado.direccionDestino, LARGOS.DirDest)),
    el("CmnaDest", t(traslado.comunaDestino, LARGOS.CmnaDest)),
    el("CiudadDest", t(traslado.ciudadDestino, LARGOS.CiudadDest)),
  ]);
}

function construirTotales(calculo, esBoleta) {
  const tot = calculo.totales;
  if (esBoleta) {
    return el("Totales", [
      el("MntNeto", tot.mntNeto),
      el("MntExe", tot.mntExe),
      el("IVA", tot.iva),
      el("MntTotal", tot.mntTotal, null, { obligatorio: true }),
    ]);
  }
  return el("Totales", [
    el("MntNeto", tot.mntNeto),
    el("MntExe", tot.mntExe),
    el("TasaIVA", tot.tasaIva),
    el("IVA", tot.iva),
    el("MntTotal", String(tot.mntTotal)),
  ]);
}

function construirDetalle(linea) {
  return el("Detalle", [
    el("NroLinDet", linea.numero),
    linea.codigo && linea.codigo.valor
      ? el("CdgItem", [el("TpoCodigo", t(linea.codigo.tipo, LARGOS.TpoCodigo)), el("VlrCodigo", t(linea.codigo.valor, LARGOS.VlrCodigo))])
      : "",
    el("IndExe", linea.indExe),
    el("NmbItem", t(linea.nombre, LARGOS.NmbItem)),
    el("DscItem", t(linea.descripcion, LARGOS.DscItem)),
    el("QtyItem", linea.cantidad),
    el("UnmdItem", t(linea.unidad, LARGOS.UnmdItem)),
    el("PrcItem", linea.precio),
    el("DescuentoPct", linea.descuentoPct),
    el("DescuentoMonto", linea.descuentoMonto),
    el("RecargoPct", linea.recargoPct),
    el("RecargoMonto", linea.recargoMonto),
    el("MontoItem", String(linea.montoItem)),
  ]);
}

function construirDscRcg(global) {
  return el("DscRcgGlobal", [
    el("NroLinDR", global.numero),
    el("TpoMov", global.movimiento),
    el("GlosaDR", t(global.glosa, LARGOS.GlosaDR)),
    el("TpoValor", global.tipoValor),
    el("ValorDR", global.valor),
    el("IndExeDR", global.indExe),
  ]);
}

function construirReferencia(ref, n, esBoleta) {
  if (esBoleta) {
    return el("Referencia", [
      el("NroLinRef", n),
      el("TpoDocRef", ref.tipoDocumento !== undefined ? String(ref.tipoDocumento) : null),
      el("FolioRef", ref.folio !== undefined ? t(ref.folio, LARGOS.FolioRef) : null),
      el("CodRef", ref.codigo !== undefined ? t(ref.codigo, LARGOS.CodRefBoleta) : null),
      el("RazonRef", t(ref.razon, LARGOS.RazonRef)),
      el("CodVndor", t(ref.codigoVendedor, 8)),
      el("CodCaja", t(ref.codigoCaja, 8)),
    ]);
  }
  obligatorio(ref.tipoDocumento, `La referencia ${n} no indica el tipo de documento (TpoDocRef)`);
  obligatorio(ref.folio, `La referencia ${n} no indica el folio (FolioRef)`);
  obligatorio(ref.fecha, `La referencia ${n} no indica la fecha (FchRef)`);
  return el("Referencia", [
    el("NroLinRef", n),
    el("TpoDocRef", String(ref.tipoDocumento).slice(0, 3)),
    el("IndGlobal", ref.global ? 1 : null),
    el("FolioRef", t(ref.folio, LARGOS.FolioRef)),
    el("RUTOtr", ref.rutOtro ? normalizarRut(ref.rutOtro, "RUT de la referencia") : null),
    el("FchRef", fechaChile(ref.fecha)),
    el("CodRef", ref.codigo),
    el("RazonRef", t(ref.razon, LARGOS.RazonRef)),
  ]);
}

// Construye, timbra y firma un DTE.
// Opciones principales (ver README): tipo, folio, fechaEmision, emisor, receptor, items,
// descuentosGlobales (o descuentoGlobal), referencias, montosBrutos, formaPago,
// fechaVencimiento, traslado (guías), indicadorServicio (boletas), caf, certificado
// ({ keyPem, certPem }), timestamp (Date para TSTED/TmstFirma), sinFirma (solo pruebas).
function construirDte(opciones = {}) {
  const tipo = Number(opciones.tipo);
  if (!TIPOS_SOPORTADOS.includes(tipo)) {
    throw new ErrorDte(`Tipo de documento no soportado: ${opciones.tipo}`, { codigo: "TIPO_NO_SOPORTADO" });
  }
  const esBoleta = TIPOS_BOLETA.includes(tipo);
  const folio = Number(opciones.folio);
  if (!Number.isInteger(folio) || folio < 1) throw new ErrorDte("Folio inválido", { codigo: "DATOS_INCOMPLETOS" });
  const fecha = fechaChile(opciones.fechaEmision ?? new Date());
  const momento = opciones.timestamp ? new Date(opciones.timestamp) : new Date();
  const timestamp = fechaHoraChile(momento);

  const caf = opciones.caf && opciones.caf.cafXmlPlano ? opciones.caf : parseCaf(obligatorio(opciones.caf, "Falta el CAF para timbrar el documento"));
  const rutEmisor = normalizarRut(obligatorio(opciones.emisor?.rut, "Falta el RUT del emisor"), "RUT del emisor");
  validarCafParaFolio(caf, { tipoDte: tipo, folio, rutEmisor, fecha });

  // Receptor: en boletas se admite el RUT genérico de consumidor final.
  const receptorEntrada = opciones.receptor || {};
  const receptor = { ...receptorEntrada };
  if (esBoleta) {
    receptor.rut = normalizarRut(receptorEntrada.rut || RUT_CONSUMIDOR_FINAL, "RUT del receptor");
    if (!t(receptor.razonSocial, LARGOS.RznSocRecep)) receptor.razonSocial = RAZON_SOCIAL_CONSUMIDOR_FINAL;
  } else {
    receptor.rut = normalizarRut(obligatorio(receptorEntrada.rut, "Falta el RUT del receptor"), "RUT del receptor");
    obligatorio(t(receptor.razonSocial, LARGOS.RznSocRecep), "Falta la razón social del receptor");
    if (tipo !== 52 || receptor.rut !== rutEmisor) {
      obligatorio(t(receptor.giro, LARGOS.GiroRecep), "Falta el giro del receptor");
    }
    obligatorio(t(receptor.direccion, LARGOS.DirRecep), "Falta la dirección del receptor");
    obligatorio(t(receptor.comuna, LARGOS.CmnaRecep), "Falta la comuna del receptor");
  }

  const referencias = [].concat(opciones.referencias ?? []);
  let codRef = null;
  if ([56, 61].includes(tipo)) {
    const conCodigo = referencias.find((r) => r && r.codigo !== undefined && r.codigo !== null);
    if (!conCodigo) {
      throw new ErrorDte("Las notas de crédito/débito deben referenciar el documento que modifican (con CodRef 1, 2 o 3)", { codigo: "REFERENCIA_REQUERIDA" });
    }
    codRef = Number(conCodigo.codigo);
    if (![COD_REF.ANULA, COD_REF.CORRIGE_TEXTO, COD_REF.CORRIGE_MONTOS].includes(codRef)) {
      throw new ErrorDte("CodRef debe ser 1 (anula), 2 (corrige texto) o 3 (corrige montos)", { codigo: "REFERENCIA_REQUERIDA" });
    }
  }
  if (referencias.length > 40) throw new ErrorDte("Máximo 40 referencias", { codigo: "DATOS_INCOMPLETOS" });

  const traslado = opciones.traslado || null;
  if (tipo === 52) {
    const ind = Number(traslado?.indicador);
    if (!IND_TRASLADO[ind]) throw new ErrorDte("La guía de despacho requiere traslado.indicador (IndTraslado 1 a 9)", { codigo: "DATOS_INCOMPLETOS" });
  }

  const descuentosGlobales = opciones.descuentosGlobales ?? (opciones.descuentoGlobal ? [opciones.descuentoGlobal] : []);
  const calculo = calcularTotales({
    tipo,
    items: opciones.items,
    descuentosGlobales,
    montosBrutos: opciones.montosBrutos,
    tasaIva: opciones.tasaIva ?? TASA_IVA,
    codRef,
  });

  const id = idDocumento(tipo, folio);
  const ted = construirTed({
    caf,
    tipo,
    folio,
    fechaEmision: fecha,
    rutEmisor,
    rutReceptor: receptor.rut,
    razonSocialReceptor: receptor.razonSocial,
    montoTotal: calculo.totales.mntTotal,
    item1: calculo.lineas[0].nombre,
    timestamp,
  });

  const encabezado = el("Encabezado", [
    construirIdDoc({
      tipo,
      folio,
      fecha,
      esBoleta,
      calculo,
      formaPago: opciones.formaPago,
      fechaVencimiento: opciones.fechaVencimiento,
      terminoPago: opciones.terminoPago,
      traslado,
      indicadorServicio: opciones.indicadorServicio,
    }),
    construirEmisor({ ...opciones.emisor, rut: rutEmisor }, esBoleta),
    construirReceptor(receptor, esBoleta),
    tipo === 52 ? construirTransporte(traslado) : "",
    construirTotales(calculo, esBoleta),
  ]);

  const documento = `<Documento ID="${id}">`
    + encabezado
    + calculo.lineas.map(construirDetalle).join("")
    + calculo.descuentosGlobales.map(construirDscRcg).join("")
    + referencias.map((r, i) => construirReferencia(r, i + 1, esBoleta)).join("")
    + ted.xml
    + `<TmstFirma>${timestamp}</TmstFirma>`
    + "</Documento>";
  const sinFirmar = `<DTE version="1.0">${documento}</DTE>`;

  let xml = sinFirmar;
  if (!opciones.sinFirma) {
    const certificado = opciones.certificado;
    if (!certificado || !certificado.keyPem || !certificado.certPem) {
      throw new ErrorDte("Falta el certificado digital ({ keyPem, certPem }) para firmar el DTE", { codigo: "CERTIFICADO_REQUERIDO" });
    }
    xml = firmarXml(sinFirmar, id, certificado);
  }

  return {
    xml,
    id,
    tipo,
    folio,
    fechaEmision: fecha,
    timestamp,
    ted: ted.xml,
    totales: calculo.totales,
    lineas: calculo.lineas,
    descuentosGlobales: calculo.descuentosGlobales,
    montosBrutos: calculo.montosBrutos,
    rutEmisor,
    rutReceptor: receptor.rut,
  };
}

module.exports = { construirDte, idDocumento };
