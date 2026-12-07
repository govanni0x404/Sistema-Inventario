// Cálculo de líneas de detalle y totales de un DTE según las reglas del SII
// (Formato DTE v2.2 y Formato Boletas v4.00). Todos los montos son enteros en pesos (CLP).
//
//  - MontoItem = round(QtyItem * PrcItem) - DescuentoMonto + RecargoMonto.
//  - Descuentos/recargos globales (DscRcgGlobal) afectan a los ítems afectos o, con
//    IndExeDR=1, a los exentos. En porcentaje se calculan sobre la suma de esas líneas.
//  - Precios netos (facturas, guías y notas por defecto):
//      MntNeto = afectos, IVA = round(MntNeto * tasa / 100), MntTotal = MntNeto + IVA + MntExe.
//  - Precios brutos (boletas por defecto; facturas/notas con MntBruto=1):
//      MntNeto = round(afectos / (1 + tasa/100)), IVA = afectos - MntNeto,
//      MntTotal = afectos + MntExe (el total coincide con lo cobrado al cliente).
//  - Boleta exenta (41): todo es exento, MntTotal = MntExe.
// La aritmética usa BigInt con 6 decimales fijos para evitar errores de punto flotante.
const { ErrorDte } = require("./errores");
const { TASA_IVA, TIPOS_SOPORTADOS, TIPOS_BOLETA, COD_REF } = require("./constantes");

const ESCALA = 1_000_000n; // 6 decimales (Dec12_6Type)

function aEscalado(valor, campo, { decimales = 6, permitirCero = true } = {}) {
  if (valor === undefined || valor === null || valor === "") return null;
  const texto = typeof valor === "number" ? valor.toFixed(Math.min(decimales + 2, 20)) : String(valor).trim();
  if (!/^\d+(\.\d+)?$/.test(texto)) {
    throw new ErrorDte(`${campo} debe ser un número positivo (recibido "${valor}")`, { codigo: "MONTO_INVALIDO" });
  }
  const [ent, frac = ""] = texto.split(".");
  // Redondeo half-up a `decimales` decimales.
  const fracRellena = (frac + "0".repeat(7)).slice(0, 7);
  let escalado = BigInt(ent) * ESCALA + BigInt(fracRellena.slice(0, 6));
  if (Number(fracRellena[6]) >= 5) escalado += 1n;
  const paso = 10n ** BigInt(6 - decimales);
  if (paso > 1n) escalado = ((escalado + paso / 2n) / paso) * paso;
  if (!permitirCero && escalado === 0n) {
    throw new ErrorDte(`${campo} debe ser mayor a cero`, { codigo: "MONTO_INVALIDO" });
  }
  return escalado;
}

function escaladoATexto(escalado) {
  const ent = escalado / ESCALA;
  const frac = (escalado % ESCALA).toString().padStart(6, "0").replace(/0+$/, "");
  return frac ? `${ent}.${frac}` : `${ent}`;
}

// round(a * b) con a y b escalados a 6 decimales -> entero (half-up, valores >= 0).
function multiplicarRedondear(a, b) {
  const producto = a * b; // escala 1e12
  const escala2 = ESCALA * ESCALA;
  return Number((producto + escala2 / 2n) / escala2);
}

// round(base * pct / 100), con pct escalado a 6 decimales.
function porcentajeDe(base, pctEscalado) {
  const divisor = 100n * ESCALA;
  return Number((BigInt(base) * pctEscalado + divisor / 2n) / divisor);
}

function entero(valor, campo) {
  if (valor === undefined || valor === null || valor === "") return 0;
  const n = Number(valor);
  if (!Number.isInteger(n) || n < 0) {
    throw new ErrorDte(`${campo} debe ser un entero mayor o igual a cero (pesos)`, { codigo: "MONTO_INVALIDO" });
  }
  return n;
}

// Separa IVA de un monto bruto: neto = round(bruto / (1 + tasa/100)), iva = bruto - neto.
function netoDesdeBruto(bruto, tasa = TASA_IVA) {
  const tasaEsc = aEscalado(tasa, "Tasa IVA", { decimales: 2 });
  const divisor = 100n * ESCALA + tasaEsc;
  const neto = Number((BigInt(bruto) * 100n * ESCALA * 2n + divisor) / (2n * divisor));
  return { neto, iva: bruto - neto };
}

function ivaDesdeNeto(neto, tasa = TASA_IVA) {
  return porcentajeDe(neto, aEscalado(tasa, "Tasa IVA", { decimales: 2 }));
}

function normalizarCodigo(codigo) {
  if (!codigo) return null;
  if (typeof codigo === "object") return { tipo: String(codigo.tipo || "INT1"), valor: String(codigo.valor ?? "") };
  return { tipo: "INT1", valor: String(codigo) };
}

// Calcula líneas y totales.
//   tipo: 33 | 39 | 41 | 52 | 56 | 61
//   items: [{ nombre, descripcion?, codigo?, unidad?, cantidad?=1, precio, descuentoPct?,
//             descuentoMonto?, recargoPct?, recargoMonto?, exento? }]
//   descuentosGlobales: [{ tipo: "%"|"$", valor, glosa?, exento?, movimiento?: "D"|"R" }]
//   montosBrutos: precios con IVA incluido (por defecto true en boletas, false en el resto).
//   codRef: código de referencia de la nota (2 = corrige texto permite montos en cero).
function calcularTotales({
  tipo,
  items,
  descuentosGlobales = [],
  montosBrutos,
  tasaIva = TASA_IVA,
  codRef,
} = {}) {
  const tipoNum = Number(tipo);
  if (!TIPOS_SOPORTADOS.includes(tipoNum)) {
    throw new ErrorDte(`Tipo de documento no soportado: ${tipo}`, { codigo: "TIPO_NO_SOPORTADO" });
  }
  const esBoleta = TIPOS_BOLETA.includes(tipoNum);
  const todoExento = tipoNum === 41;
  const brutos = todoExento ? false : (montosBrutos ?? esBoleta);
  const maxLineas = esBoleta ? 1000 : 60;
  const permiteCero = tipoNum === 52 || ([56, 61].includes(tipoNum) && Number(codRef) === COD_REF.CORRIGE_TEXTO);

  if (!Array.isArray(items) || items.length === 0) {
    throw new ErrorDte("El documento debe tener al menos un ítem", { codigo: "SIN_ITEMS" });
  }
  if (items.length > maxLineas) {
    throw new ErrorDte(`El documento tipo ${tipoNum} admite máximo ${maxLineas} líneas de detalle`, { codigo: "DEMASIADOS_ITEMS" });
  }

  let sumaAfecta = 0;
  let sumaExenta = 0;
  let hayAfectos = false;
  const lineas = items.map((item, i) => {
    const n = i + 1;
    const nombre = String(item?.nombre ?? "").trim();
    if (!nombre) throw new ErrorDte(`El ítem ${n} no tiene nombre`, { codigo: "ITEM_INVALIDO" });
    const cantidad = aEscalado(item.cantidad ?? 1, `Cantidad del ítem ${n}`, { permitirCero: false });
    const precio = aEscalado(item.precio ?? 0, `Precio del ítem ${n}`);
    const exento = todoExento || Boolean(item.exento);
    const bruto = multiplicarRedondear(cantidad, precio);
    if (bruto === 0 && !permiteCero) {
      throw new ErrorDte(`El ítem ${n} ("${nombre}") tiene monto cero; solo se permite en guías o notas que corrigen texto`, { codigo: "ITEM_INVALIDO" });
    }

    const descuentoPct = aEscalado(item.descuentoPct, `Descuento % del ítem ${n}`, { decimales: 2 });
    if (descuentoPct !== null && descuentoPct > 100n * ESCALA) {
      throw new ErrorDte(`El descuento del ítem ${n} no puede superar 100%`, { codigo: "ITEM_INVALIDO" });
    }
    let descuentoMonto = entero(item.descuentoMonto, `Descuento del ítem ${n}`);
    if (descuentoPct !== null && descuentoPct > 0n) descuentoMonto = porcentajeDe(bruto, descuentoPct);
    const recargoPct = aEscalado(item.recargoPct, `Recargo % del ítem ${n}`, { decimales: 2 });
    let recargoMonto = entero(item.recargoMonto, `Recargo del ítem ${n}`);
    if (recargoPct !== null && recargoPct > 0n) recargoMonto = porcentajeDe(bruto, recargoPct);

    const montoItem = bruto - descuentoMonto + recargoMonto;
    if (montoItem < 0) {
      throw new ErrorDte(`El descuento del ítem ${n} supera su valor`, { codigo: "ITEM_INVALIDO" });
    }
    if (exento) sumaExenta += montoItem;
    else {
      sumaAfecta += montoItem;
      hayAfectos = true;
    }
    return {
      numero: n,
      nombre,
      descripcion: item.descripcion ? String(item.descripcion) : null,
      codigo: normalizarCodigo(item.codigo),
      unidad: item.unidad ? String(item.unidad) : null,
      cantidad: escaladoATexto(cantidad),
      precio: precio > 0n ? escaladoATexto(precio) : null,
      descuentoPct: descuentoPct && descuentoPct > 0n ? escaladoATexto(descuentoPct) : null,
      descuentoMonto: descuentoMonto > 0 ? descuentoMonto : null,
      recargoPct: recargoPct && recargoPct > 0n ? escaladoATexto(recargoPct) : null,
      recargoMonto: recargoMonto > 0 ? recargoMonto : null,
      exento,
      // IndExe=1 marca ítems exentos en documentos afectos (no aplica a la boleta exenta).
      indExe: exento && !todoExento ? 1 : null,
      montoItem,
    };
  });

  if (descuentosGlobales.length > 20) {
    throw new ErrorDte("Máximo 20 descuentos/recargos globales", { codigo: "DESCUENTO_INVALIDO" });
  }
  let afecto = sumaAfecta;
  let exento = sumaExenta;
  const globales = descuentosGlobales.map((d, i) => {
    const n = i + 1;
    const movimiento = (d.movimiento || "D").toUpperCase();
    if (!["D", "R"].includes(movimiento)) throw new ErrorDte(`Movimiento global ${n} inválido (use D o R)`, { codigo: "DESCUENTO_INVALIDO" });
    const tipoValor = d.tipo === "%" ? "%" : d.tipo === "$" ? "$" : null;
    if (!tipoValor) throw new ErrorDte(`Tipo de descuento global ${n} inválido (use "%" o "$")`, { codigo: "DESCUENTO_INVALIDO" });
    const aExento = todoExento || Boolean(d.exento);
    const base = aExento ? sumaExenta : sumaAfecta;
    let monto;
    let valor;
    if (tipoValor === "%") {
      const pct = aEscalado(d.valor, `Porcentaje global ${n}`, { decimales: 2, permitirCero: false });
      if (pct > 100n * ESCALA) throw new ErrorDte(`El porcentaje global ${n} no puede superar 100%`, { codigo: "DESCUENTO_INVALIDO" });
      monto = porcentajeDe(base, pct);
      valor = escaladoATexto(pct);
    } else {
      monto = entero(d.valor, `Monto global ${n}`);
      if (monto === 0) throw new ErrorDte(`El monto global ${n} debe ser mayor a cero`, { codigo: "DESCUENTO_INVALIDO" });
      valor = String(monto);
    }
    const signo = movimiento === "D" ? -1 : 1;
    if (aExento) exento += signo * monto;
    else afecto += signo * monto;
    return {
      numero: n,
      movimiento,
      glosa: d.glosa ? String(d.glosa) : null,
      tipoValor,
      valor,
      exento: aExento,
      indExe: aExento && !todoExento ? 1 : null,
      monto,
    };
  });
  if (afecto < 0 || exento < 0) {
    throw new ErrorDte("Los descuentos globales superan el total del documento", { codigo: "DESCUENTO_INVALIDO" });
  }

  const totales = { mntNeto: null, mntExe: null, tasaIva: null, iva: null, mntTotal: 0 };
  if (todoExento) {
    totales.mntExe = exento;
    totales.mntTotal = exento;
  } else {
    if (hayAfectos && afecto > 0) {
      if (brutos) {
        const { neto, iva } = netoDesdeBruto(afecto, tasaIva);
        totales.mntNeto = neto;
        totales.iva = iva;
      } else {
        totales.mntNeto = afecto;
        totales.iva = ivaDesdeNeto(afecto, tasaIva);
      }
      totales.tasaIva = String(tasaIva);
    }
    if (exento > 0) totales.mntExe = exento;
    totales.mntTotal = (totales.mntNeto ?? 0) + (totales.iva ?? 0) + exento;
  }

  return {
    tipo: tipoNum,
    montosBrutos: brutos,
    lineas,
    descuentosGlobales: globales,
    totales,
  };
}

module.exports = {
  calcularTotales,
  netoDesdeBruto,
  ivaDesdeNeto,
  // Exportados para pruebas.
  _interno: { aEscalado, escaladoATexto, multiplicarRedondear, porcentajeDe },
};
